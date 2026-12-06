// Post generation pipeline + background jobs.
//
// A "Generate" click creates a GenerationJob row and returns at once; the
// work runs in this Node process (the app is a long-lived standalone server
// on Coolify, so fire-and-forget promises keep running). The Generate page
// polls the job and links each post as soon as it is ready.
//
// If the server restarts mid-run the job can't resume; getJobView() marks
// jobs that stopped updating as failed so the UI never spins forever.

import type { Prisma } from "@/lib/generated/prisma/client";
import { db } from "./db";
import { generateAiPost, planBatch, type GenContext } from "./ai-post";
import { renderAndUploadPost, mapLimit } from "./render";
import { normalizeFonts } from "./fonts";
import { rollupPostStatus } from "./publish-post";
import { slugify } from "./utils";
import { loadIdeaHistory } from "./idea-memory";
import type { Brand, Slide } from "./slides";
import {
  generationRequestSchema,
  isRtlLanguage,
  MAX_POSTS_PER_RUN,
  type GenerationOptions,
  type GenerationRequest,
  type PlatformId,
} from "./generation-options";

export type JobSchedule = {
  /** ISO time of the first post (computed in the user's browser timezone). */
  startIso: string;
  /** Days between consecutive ideas. */
  everyDays: number;
};

export type JobInput = GenerationRequest & { schedule?: JobSchedule };

// ─── Context ───────────────────────────────────────────────────

export function toRenderBrand(brand: {
  name: string;
  domain: string | null;
  logoSvg: string;
  logoImageUrl: string | null;
  logoTextBefore: string;
  logoTextHighlight: string;
  logoTextAfter: string;
  colors: unknown;
  fonts: unknown;
  ctaDefault: string;
}): Brand {
  return {
    name: brand.name,
    domain: brand.domain,
    logoSvg: brand.logoSvg,
    logoImageUrl: brand.logoImageUrl,
    logoTextBefore: brand.logoTextBefore,
    logoTextHighlight: brand.logoTextHighlight,
    logoTextAfter: brand.logoTextAfter,
    colors: brand.colors as Brand["colors"],
    fonts: normalizeFonts(brand.fonts),
    ctaDefault: brand.ctaDefault,
  };
}

export async function loadGenerationContext(projectId: string): Promise<{ brand: Brand; ctx: GenContext }> {
  const [brand, campaign, recentRows, history] = await Promise.all([
    db.brand.findUnique({ where: { projectId } }),
    db.campaign.findUnique({ where: { projectId } }),
    db.post.findMany({
      where: { projectId, status: { not: "archived" } },
      orderBy: [{ postedAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
      take: 15,
      include: {
        targets: { where: { status: "posted" }, select: { provider: true } },
        manualPublications: { select: { platform: true } },
      },
    }),
    loadIdeaHistory(projectId),
  ]);
  if (!brand || !campaign) throw new Error("Brand or campaign missing");

  const ctx: GenContext = {
    brand: {
      name: brand.name,
      tagline: brand.tagline,
      domain: brand.domain,
      voice: brand.voice,
      audience: brand.audience,
      anchors: (brand.anchors as Record<string, string>) ?? {},
      hashtagPool: (brand.hashtagPool as string[]) ?? [],
      ctaDefault: brand.ctaDefault,
    },
    campaign: {
      name: campaign.name,
      goal: campaign.goal,
      frequency: campaign.frequency,
      formatMix: campaign.formatMix,
      pillars: (campaign.pillars as Array<{ name: string; description: string }>) ?? [],
      toneRules: (campaign.toneRules as string[]) ?? [],
    },
    recent: recentRows.map((p) => ({
      pillar: p.pillar,
      topic: p.topic,
      summary: p.summary,
      format: p.format,
      platform: p.platform,
      status: p.status,
      postedAt: p.postedAt?.toISOString() ?? null,
      channels: Array.from(new Set([...p.targets.map((t) => t.provider), ...p.manualPublications.map((m) => m.platform)])),
    })),
    history,
  };
  return { brand: toRenderBrand(brand), ctx };
}

async function uniqueName(projectId: string, base: string): Promise<string> {
  const root = slugify(base) || "post";
  let name = root;
  let i = 1;
  while (await db.post.findUnique({ where: { projectId_name: { projectId, name } } })) {
    name = `${root}-${++i}`;
  }
  return name;
}

/** Render options derived from a post's platform + generation settings. */
export function renderOptionsFor(platform: PlatformId | null, options: Partial<GenerationOptions> | null, format: string | null) {
  return {
    platform: platform ?? "instagram",
    size: format === "story" ? ("story" as const) : (options?.size ?? "feed"),
    rtl: isRtlLanguage(options?.language ?? ""),
  };
}

/** Generate, render and save one post. Returns the new post id. */
export async function generateOnePost({
  userId,
  projectId,
  brand,
  ctx,
  idea,
  platform,
  options,
  queueMeta,
  angle,
  avoid,
  jobId,
}: {
  userId: string;
  projectId: string;
  brand: Brand;
  ctx: GenContext;
  idea: string;
  platform: PlatformId;
  options: GenerationOptions;
  queueMeta?: { pillar?: string | null; format?: string | null; notes?: string | null };
  angle?: string;
  avoid?: string[];
  jobId?: string;
}): Promise<string> {
  const post = await generateAiPost(idea, ctx, { platform, options, queueMeta, angle, avoid });
  const name = await uniqueName(projectId, post.name);
  const urls = post.slides.length
    ? await renderAndUploadPost({
        brand,
        userId,
        projectId,
        postName: name,
        slides: post.slides,
        options: renderOptionsFor(platform, options, post.format),
      })
    : [];

  const created = await db.post.create({
    data: {
      projectId,
      name,
      topic: post.topic,
      summary: post.summary,
      pillar: post.pillar ?? queueMeta?.pillar ?? null,
      format: post.format,
      platform,
      options: options as unknown as Prisma.InputJsonValue,
      jobId: jobId ?? null,
      caption: post.caption,
      slidesJson: post.slides as unknown as Prisma.InputJsonValue,
      imageUrls: urls as unknown as Prisma.InputJsonValue,
    },
  });
  return created.id;
}

/** Re-render an existing post's slides with the current brand. */
export async function rerenderPost(userId: string, projectId: string, postId: string, slides?: Slide[]): Promise<string[]> {
  const post = await db.post.findFirst({ where: { id: postId, projectId } });
  if (!post) throw new Error("Post not found");
  const brandRow = await db.brand.findUnique({ where: { projectId } });
  if (!brandRow) throw new Error("Brand missing");
  const s = slides ?? ((post.slidesJson as unknown as Slide[]) ?? []);
  if (!s.length) return [];
  const urls = await renderAndUploadPost({
    brand: toRenderBrand(brandRow),
    userId,
    projectId,
    postName: post.name,
    slides: s,
    options: renderOptionsFor(post.platform, post.options as Partial<GenerationOptions> | null, post.format),
  });
  await db.post.update({
    where: { id: post.id },
    data: {
      imageUrls: urls as unknown as Prisma.InputJsonValue,
      ...(slides ? { slidesJson: slides as unknown as Prisma.InputJsonValue } : {}),
    },
  });
  return urls;
}

// ─── Jobs ──────────────────────────────────────────────────────

const STALE_MS = 15 * 60 * 1000;

export async function startGenerationJob({
  userId,
  projectId,
  input,
}: {
  userId: string;
  projectId: string;
  input: JobInput;
}): Promise<{ jobId: string } | { error: string }> {
  if (!process.env.ANTHROPIC_API_KEY) {
    return { error: "ANTHROPIC_API_KEY is not set on the server. Add it to .env (locally) or Coolify, then restart." };
  }
  const parsed = generationRequestSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid settings" };
  const req = parsed.data;
  if (req.source === "idea" && req.count === 1 && req.idea.trim().length < 3) {
    return { error: "Describe the idea (at least a few words)." };
  }
  const platforms = req.platforms.filter((p, i, a) => a.indexOf(p) === i);
  if (req.options.format === "text" && platforms.includes("instagram")) {
    return { error: "Instagram posts need an image. Choose another format or LinkedIn only." };
  }

  let count = req.count;
  if (req.source === "queue") {
    const queued = await db.queueItem.count({ where: { projectId, status: "queued" } });
    if (queued === 0) return { error: "Your idea queue is empty. Add ideas in Campaign & ideas, or describe an idea." };
    count = Math.min(count, queued);
  }
  const total = count * platforms.length;
  if (total > MAX_POSTS_PER_RUN) {
    return { error: `That's ${total} posts. The maximum per run is ${MAX_POSTS_PER_RUN}.` };
  }

  const running = await db.generationJob.count({
    where: { projectId, status: "running", updatedAt: { gt: new Date(Date.now() - STALE_MS) } },
  });
  if (running >= 2) return { error: "Two generations are already running for this project. Wait for one to finish." };

  const jobInput: JobInput = { ...req, count, platforms, schedule: input.schedule };
  const job = await db.generationJob.create({
    data: {
      projectId,
      total,
      input: jobInput as unknown as Prisma.InputJsonValue,
      stage: count > 1 && req.source === "idea" ? "Planning the batch" : "Writing",
    },
  });

  // Fire and forget: the promise keeps running after the request returns.
  void runJob(job.id, userId, projectId, jobInput).catch(async (e) => {
    console.error("[generation] job crashed", job.id, e);
    await db.generationJob
      .update({
        where: { id: job.id },
        data: { status: "failed", stage: "Failed", errors: [(e as Error).message] as Prisma.InputJsonValue },
      })
      .catch(() => undefined);
  });

  return { jobId: job.id };
}

async function runJob(jobId: string, userId: string, projectId: string, input: JobInput) {
  const { brand, ctx } = await loadGenerationContext(projectId);

  // 1. Decide the ideas.
  type Item = {
    idea: string;
    angle?: string;
    pillar?: string | null;
    queueItemId?: string;
    queueMeta?: { pillar?: string | null; format?: string | null; notes?: string | null };
  };
  let items: Item[];
  if (input.source === "queue") {
    const queue = await db.queueItem.findMany({
      where: { projectId, status: "queued" },
      orderBy: { position: "asc" },
      take: input.count,
    });
    items = queue.map((q) => ({
      idea: q.topic,
      queueItemId: q.id,
      queueMeta: { pillar: q.pillar, format: q.format, notes: q.notes },
    }));
  } else if (input.count === 1) {
    items = [{ idea: input.idea }];
  } else {
    const plan = await planBatch(input.idea, input.count, ctx, input.options);
    items = plan.map((p) => ({
      idea: input.idea.trim() ? `${input.idea}\n\nThis post: ${p.topic}` : p.topic,
      angle: p.angle,
      pillar: p.pillar,
    }));
  }

  await db.generationJob.update({ where: { id: jobId }, data: { stage: "Writing and rendering" } });

  // 2. Generate (2 at a time to stay friendly with rate limits and RAM).
  const tasks = items.flatMap((item, i) => input.platforms.map((platform) => ({ item, i, platform })));
  const topics = items.map((it) => it.angle ? `${it.idea.split("\n").pop()} (${it.angle})` : it.idea.slice(0, 120));
  // Queue item id -> first post made from it.
  const doneQueueItems = new Map<string, string>();

  // Serialize progress writes so parallel workers don't overwrite each other.
  let progress = Promise.resolve();
  const postIds: string[] = [];
  const errors: string[] = [];
  let completed = 0;
  let failed = 0;
  const record = (fn: () => void) => {
    fn();
    progress = progress.then(() =>
      db.generationJob
        .update({
          where: { id: jobId },
          data: {
            completed,
            failed,
            postIds: postIds as unknown as Prisma.InputJsonValue,
            errors: errors as unknown as Prisma.InputJsonValue,
          },
        })
        .then(() => undefined)
        .catch((e) => console.error("[generation] progress write failed", e)),
    );
  };

  await mapLimit(tasks, 2, async ({ item, i, platform }) => {
    try {
      const options: GenerationOptions = {
        ...input.options,
        pillar: input.options.pillar || item.pillar || "",
      };
      const postId = await generateOnePost({
        userId,
        projectId,
        brand,
        ctx,
        idea: item.idea,
        platform,
        options,
        queueMeta: item.queueMeta,
        angle: item.angle,
        avoid: topics.filter((_, j) => j !== i),
        jobId,
      });
      if (input.schedule) await scheduleForPlatform(projectId, postId, platform, input.schedule, i);
      if (item.queueItemId && !doneQueueItems.has(item.queueItemId)) doneQueueItems.set(item.queueItemId, postId);
      record(() => {
        postIds.push(postId);
        completed++;
      });
    } catch (e) {
      const msg = `${platform === "linkedin" ? "LinkedIn" : "Instagram"} post ${i + 1}: ${(e as Error).message}`;
      console.error("[generation]", msg);
      record(() => {
        errors.push(msg);
        failed++;
      });
    }
  });
  await progress;

  // 3. Take the queue items that produced a post out of the queue. They are
  // kept (status "used") so the idea memory still knows about them.
  const closedAt = new Date();
  for (const [id, postId] of doneQueueItems) {
    await db.queueItem.updateMany({ where: { id, projectId }, data: { status: "used", postId, closedAt } });
  }

  await db.generationJob.update({
    where: { id: jobId },
    data: { status: completed > 0 ? "done" : "failed", stage: completed > 0 ? "Done" : "Failed" },
  });
}

/** Schedule a freshly generated post on the matching connected account. */
async function scheduleForPlatform(projectId: string, postId: string, platform: PlatformId, schedule: JobSchedule, dayIndex: number) {
  const connection = await db.socialConnection.findFirst({ where: { projectId, provider: platform } });
  if (!connection) return;
  const when = new Date(schedule.startIso);
  if (Number.isNaN(when.getTime())) return;
  when.setTime(when.getTime() + dayIndex * schedule.everyDays * 24 * 60 * 60 * 1000);
  await db.postTarget.create({
    data: { postId, connectionId: connection.id, provider: platform, status: "scheduled", scheduledFor: when },
  });
  await rollupPostStatus(postId);
}

export type JobView = {
  id: string;
  status: "running" | "done" | "failed";
  stage: string;
  total: number;
  completed: number;
  failed: number;
  errors: string[];
  posts: Array<{ id: string; topic: string; platform: string | null; format: string | null; thumb: string | null }>;
  createdAt: string;
};

export async function getJobViews(projectId: string, ids?: string[]): Promise<JobView[]> {
  const jobs = await db.generationJob.findMany({
    where: ids ? { projectId, id: { in: ids } } : { projectId, createdAt: { gt: new Date(Date.now() - 6 * 60 * 60 * 1000) } },
    orderBy: { createdAt: "desc" },
    take: 5,
  });
  const allIds = jobs.flatMap((j) => (j.postIds as string[]) ?? []);
  const posts = allIds.length
    ? await db.post.findMany({
        where: { id: { in: allIds }, projectId },
        select: { id: true, topic: true, platform: true, format: true, imageUrls: true },
      })
    : [];
  const byId = new Map(posts.map((p) => [p.id, p]));
  return jobs.map((j) => {
    const stale = j.status === "running" && Date.now() - j.updatedAt.getTime() > STALE_MS;
    return {
      id: j.id,
      status: stale ? "failed" : (j.status as JobView["status"]),
      stage: stale ? "Stopped (the server restarted or timed out)" : j.stage,
      total: j.total,
      completed: j.completed,
      failed: j.failed,
      errors: (j.errors as string[]) ?? [],
      posts: ((j.postIds as string[]) ?? [])
        .map((id) => byId.get(id))
        .filter((p): p is NonNullable<typeof p> => !!p)
        .map((p) => ({
          id: p.id,
          topic: p.topic,
          platform: p.platform,
          format: p.format,
          thumb: ((p.imageUrls as string[]) ?? [])[0] ?? null,
        })),
      createdAt: j.createdAt.toISOString(),
    };
  });
}
