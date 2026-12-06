import { z } from "zod";
import { generateStructured } from "./anthropic";
import { ICON_NAMES, type Slide } from "./slides";
import {
  PLATFORM_DEFAULTS,
  TONES,
  type GenerationOptions,
  type PlatformId,
} from "./generation-options";
import { collectNovelIdeas, historyForPrompt, relatedIdeas, type IdeaEntry } from "./idea-memory";

// Schema Claude must follow (sent as a structured-output JSON schema).
// Stats / feature tiles are objects here, not tuples: tuples aren't supported
// by structured outputs. toRenderSlide() converts them to the stored shape.
const slideUnion = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("cover"),
    headline: z.string(),
    sub: z.string().optional(),
    badge: z.string().optional(),
    stats: z.array(z.object({ value: z.string(), label: z.string() })).optional(),
  }),
  z.object({
    type: z.literal("numbered"),
    num: z.number(),
    total: z.number(),
    icon: z.string().optional(),
    accent: z.enum(["primary", "secondary"]).optional(),
    title: z.string(),
    desc: z.string(),
    features: z.array(z.string()),
  }),
  z.object({
    type: z.literal("comparison"),
    title: z.string(),
    bad_label: z.string(),
    bad_value: z.string(),
    bad_detail: z.string(),
    good_label: z.string(),
    good_value: z.string(),
    good_detail: z.string(),
  }),
  z.object({
    type: z.literal("cta"),
    headline: z.string(),
    sub: z.string().optional(),
    button: z.string().optional(),
  }),
  z.object({
    type: z.literal("terminal"),
    lines: z.array(z.string()),
    headline: z.string(),
    sub: z.string(),
    price_value: z.string().optional(),
    price_label: z.string().optional(),
  }),
  z.object({
    type: z.literal("case_study"),
    label: z.string(),
    headline: z.string(),
    body: z.string(),
  }),
  z.object({
    type: z.literal("feature_grid"),
    label: z.string(),
    headline: z.string(),
    stats: z.array(z.object({ value: z.string(), label: z.string() })).optional(),
    features: z
      .array(z.object({ title: z.string(), description: z.string(), highlight: z.boolean().optional() }))
      .optional(),
  }),
  z.object({
    type: z.literal("quote"),
    quote: z.string(),
    author: z.string(),
    role: z.string().optional(),
  }),
  z.object({
    type: z.literal("big_stat"),
    value: z.string(),
    label: z.string(),
    context: z.string().optional(),
  }),
]);

type AiSlide = z.infer<typeof slideUnion>;

export const aiPostSchema = z.object({
  name: z.string(),
  pillar: z.string().optional(),
  topic: z.string(),
  summary: z.string(),
  format: z.enum(["single", "carousel", "story", "case-study", "text"]),
  caption: z.string(),
  alt_text: z.string().optional(),
  slides: z.array(slideUnion),
});

/** Convert the AI's object-shaped slide into the renderer's stored shape. */
export function toRenderSlide(s: AiSlide): Slide {
  if (s.type === "cover") {
    return { ...s, stats: s.stats?.map((x) => [x.value, x.label] as [string, string]) };
  }
  if (s.type === "feature_grid") {
    return {
      ...s,
      stats: s.stats?.map((x) => [x.value, x.label] as [string, string]),
      features: s.features?.map((f) => [f.title, f.description, f.highlight] as [string, string, boolean?]),
    };
  }
  return s;
}

export type AiPost = Omit<z.infer<typeof aiPostSchema>, "slides"> & { slides: Slide[] };

export type GenContext = {
  brand: {
    name: string;
    tagline?: string | null;
    domain?: string | null;
    voice: string;
    audience: string;
    anchors: Record<string, string>;
    hashtagPool: string[];
    ctaDefault: string;
  };
  campaign: {
    name: string;
    goal: string;
    frequency: string;
    formatMix: string;
    pillars: Array<{ name: string; description: string }>;
    toneRules: string[];
  };
  recent: Array<{
    pillar: string | null;
    topic: string;
    summary: string;
    format: string | null;
    platform?: string | null;
    status: "draft" | "scheduled" | "posted" | "cancelled" | "archived";
    postedAt: string | null;
    channels: string[];
  }>;
  /** Everything posted, generated, queued or dropped (see lib/idea-memory). */
  history: IdeaEntry[];
};

// ─── Platform playbooks ────────────────────────────────────────
const PLATFORM_GUIDE: Record<PlatformId, string> = {
  instagram: `PLATFORM: INSTAGRAM
Copy:
- The first line is the hook and must work on its own (Instagram cuts the caption after ~125 characters). No greeting, no "In today's post".
- Conversational, punchy, scannable: short lines, white space between paragraphs.
- End with a clear CTA that suits Instagram (save, share, comment a word, DM, link in bio).
- Hashtags go on the last line, separated from the body by a blank line.
- Max 2,200 characters.
Visual (slides):
- Bold and scroll-stopping: very short headlines (3-8 words), big claims, strong contrast words wrapped in <span class="hl">…</span>.
- One idea per slide, minimal text per slide. Slide 1 must make people swipe.`,
  linkedin: `PLATFORM: LINKEDIN
Copy:
- Professional, credible, insight-led. Write like an experienced operator sharing a lesson, not like an ad.
- The first two lines (~210 characters, before "…see more") carry a sharp insight, a counter-intuitive statement or a concrete result. No clickbait, no hype words ("game-changer", "revolutionary", "unlock").
- Short paragraphs (1-3 sentences), optionally a short list with "→" or numbers. Use concrete numbers and specifics.
- No "link in bio" (LinkedIn has no bio links). End with a thoughtful question or a soft CTA (comment, follow, visit the website).
- Hashtags at the very end, few and professional (CamelCase).
- Max 3,000 characters.
Visual (slides):
- Clean and corporate, like a well-designed report page: precise headlines (6-12 words), sentence case, data and frameworks over hype.
- Prefer numbered, comparison, feature_grid, big_stat, quote and case_study slides. Avoid the terminal slide unless the brand is a software company.`,
};

const LENGTH_GUIDE: Record<GenerationOptions["captionLength"], Record<PlatformId, string>> = {
  short: { instagram: "40-80 words", linkedin: "60-120 words" },
  medium: { instagram: "80-150 words", linkedin: "150-250 words" },
  long: { instagram: "150-250 words", linkedin: "250-400 words" },
};

const EMOJI_GUIDE = {
  none: "Do not use emojis.",
  few: "Use at most 1-3 emojis, only where they add meaning.",
  many: "Use emojis generously as visual bullets and accents.",
};

function formatRule(o: GenerationOptions, platform: PlatformId): string {
  const n = o.slideCount;
  switch (o.format) {
    case "single":
      return `FORMAT (fixed): "single" — exactly 1 slide: a cover slide (stats optional). No other slides.`;
    case "story":
      return `FORMAT (fixed): "story" — exactly 1 slide (cover or terminal), rendered 9:16.`;
    case "carousel":
      return `FORMAT (fixed): "carousel" — exactly ${n} slides. Slide 1 is a cover, slide ${n} is a cta, the middle ${n - 2} slides mix the other types.`;
    case "case-study":
      return `FORMAT (fixed): "case-study" — exactly ${n} slides: cover, then case_study / big_stat / quote / feature_grid slides telling a client story (problem, approach, result), then a cta.`;
    case "text":
      return `FORMAT (fixed): "text" — a text-only post. Return an empty slides array; put all the value in the caption.`;
    default:
      return `FORMAT: choose the best of "single" (1 cover slide), "carousel" (${n} slides, cover first, cta last) or "case-study" (${n} slides)${platform === "linkedin" ? ', or "text" for a pure opinion/story post' : ""}. Prefer a carousel for educational or list content.`;
  }
}

function buildSystemPrompt(ctx: GenContext, platform: PlatformId, o: GenerationOptions): string {
  const pillars = ctx.campaign.pillars.map((p) => `  - ${p.name}: ${p.description}`).join("\n") || "  (none set)";
  const tone = ctx.campaign.toneRules.map((r) => `  - ${r}`).join("\n") || "  (none set)";
  const anchors = Object.entries(ctx.brand.anchors)
    .map(([k, v]) => `${k}: ${v}`)
    .join(", ");
  const hashtags = ctx.brand.hashtagPool.join(" ");
  const recent = ctx.recent.length
    ? ctx.recent
        .map((p) => {
          const where = p.platform ?? (p.channels.length ? p.channels.join("+") : "");
          const when = p.postedAt ? ` · posted ${p.postedAt.slice(0, 10)}` : p.status === "scheduled" ? " · scheduled" : "";
          return `  - [${p.pillar ?? "?"} / ${p.format ?? "?"}${where ? ` / ${where}` : ""}${when}] ${p.topic} — ${p.summary.slice(0, 120)}`;
        })
        .join("\n")
    : "  (none yet)";
  const recentTopics = new Set(ctx.recent.map((r) => r.topic));
  const older = ctx.history.filter((h) => !recentTopics.has(h.topic) && h.state !== "queued");
  const olderText = older.length
    ? older
        .slice(0, 80)
        .map((h) => `  - ${h.topic.replace(/\s+/g, " ").slice(0, 140)}${h.state === "dismissed" ? " (rejected)" : ""}`)
        .join("\n")
    : "";
  const hashtagCount = o.hashtags ?? PLATFORM_DEFAULTS[platform].hashtags;
  const emojis = o.emojis ?? PLATFORM_DEFAULTS[platform].emojis;
  const toneLine =
    o.tone === "brand"
      ? "Follow the brand voice below."
      : `Tone for this post: ${TONES[o.tone]}. Keep it compatible with the brand voice below.`;
  const cta = o.cta.trim() || ctx.brand.ctaDefault;

  return `You are the senior social media copywriter and art director for ${ctx.brand.name}.

ABOUT THE BRAND
${ctx.brand.name}${ctx.brand.tagline ? ` — ${ctx.brand.tagline}` : ""}${ctx.brand.domain ? ` (${ctx.brand.domain})` : ""}
Audience: ${ctx.brand.audience || "(not described; infer from the brand and topic)"}
Key facts / offers: ${anchors || "(none given; never invent prices or statistics about the brand)"}

VOICE
${ctx.brand.voice || "(not described; be clear, confident and specific)"}

CAMPAIGN
Name: ${ctx.campaign.name || "(unnamed)"}
Goal: ${ctx.campaign.goal || "(not set)"}
Format mix: ${ctx.campaign.formatMix}

CONTENT PILLARS (rotate; don't repeat the pillar of the last 2-3 posts unless told to):
${pillars}

HOUSE RULES:
${tone}

${PLATFORM_GUIDE[platform]}

THIS POST'S SETTINGS
- ${toneLine}
- Language: write the caption and every slide in ${o.language}.
- Caption length: ${LENGTH_GUIDE[o.captionLength][platform]} (hashtags not counted).
- ${EMOJI_GUIDE[emojis]}
- Hashtags: ${hashtagCount === 0 ? "none." : `exactly ${hashtagCount}, picked from the pool below when relevant, otherwise relevant niche tags.`}
- CTA: "${cta}" (adapt the wording to the platform if it mentions something the platform lacks).
- ${formatRule(o, platform)}
${o.pillar ? `- Pillar: use "${o.pillar}".` : ""}
${o.extra.trim() ? `- Extra instructions from the user: ${o.extra.trim()}` : ""}

HASHTAG POOL: ${hashtags || "(empty)"}

MEMORY — RECENT POSTS (do NOT repeat these angles, hooks or slide structures):
${recent}
${olderText ? `\nOLDER TOPICS ALREADY COVERED OR REJECTED (don't rewrite these; if this post touches one, take a new angle or go deeper):\n${olderText}\n` : ""}
SLIDE TYPES (text fields accept only <br>, <strong>, <em>, <span class="hl"> for the primary brand color and <span class="hl2"> for the secondary; no other HTML, no inline styles)
- cover: {"type":"cover","headline","sub"?,"badge"?,"stats"?:[{"value","label"}] (max 3)}
- numbered: {"type":"numbered","num","total","icon"?,"accent"?:"primary"|"secondary","title","desc","features":[2-4 short strings]} — icon from [${ICON_NAMES.join(", ")}]; alternate accents.
- comparison: {"type":"comparison","title","bad_label","bad_value","bad_detail","good_label","good_value","good_detail"} — the old way vs the ${ctx.brand.name} way.
- feature_grid: {"type":"feature_grid","label","headline","stats"?:[{"value","label"}] (max 4),"features"?:[{"title","description","highlight"?}] (max 4)}
- big_stat: {"type":"big_stat","value":"73%","label","context"?} — one striking number. Only real or clearly hypothetical numbers.
- quote: {"type":"quote","quote","author","role"?} — testimonial or expert quote; never fabricate a real person's words, use the brand or a generic persona.
- case_study: {"type":"case_study","label","headline","body"} — a paragraph block.
- terminal: {"type":"terminal","lines":[...],"headline","sub","price_value"?,"price_label"?} — only for software/dev brands.
- cta: {"type":"cta","headline","sub"?,"button"?} — closing slide; button text is short.

SLIDE WRITING RULES
- Keep slide text short. Headlines: max ~12 words. Body text: max ~45 words per slide.
- Never put the caption on the slides; slides are visual summaries.
- Numbered slides: "num" counts the numbered slides only, "total" is how many numbered slides there are.
- alt_text: one sentence describing the visual for accessibility.

OUTPUT: fill the response schema. "name" is a short kebab-case slug (max 60 chars).`;
}

export async function generateAiPost(
  idea: string,
  ctx: GenContext,
  opts: {
    platform: PlatformId;
    options: GenerationOptions;
    queueMeta?: { pillar?: string | null; format?: string | null; notes?: string | null };
    angle?: string;
    avoid?: string[];
  },
): Promise<AiPost> {
  const { platform, options, queueMeta } = opts;
  let userMsg = `Topic / idea:\n\n${idea}`;
  if (opts.angle) userMsg += `\n\nAngle for this post: ${opts.angle}`;
  if (queueMeta?.pillar && !options.pillar) userMsg += `\n\nSuggested pillar: ${queueMeta.pillar}`;
  if (queueMeta?.format && options.format === "auto") userMsg += `\nSuggested format: ${queueMeta.format}`;
  if (queueMeta?.notes) userMsg += `\nNotes: ${queueMeta.notes}`;
  const related = relatedIdeas(idea, ctx.history, 4);
  if (related.length) {
    userMsg += `\n\nRelated posts this brand already made (build on them for continuity, e.g. go deeper, a follow-up, a new example or a different format; do NOT repeat their hook, title or main points):\n${related
      .map((r) => `- ${r.state === "posted" ? `posted ${r.date.slice(0, 10)}` : r.state}: ${r.topic}${r.summary ? ` — ${r.summary.slice(0, 140)}` : ""}`)
      .join("\n")}`;
  }
  if (opts.avoid?.length) {
    userMsg += `\n\nOther posts in this same batch (make this one clearly different):\n${opts.avoid.map((a) => `- ${a}`).join("\n")}`;
  }
  userMsg += `\n\nWrite one ${platform === "linkedin" ? "LinkedIn" : "Instagram"} post.`;

  const post = await generateStructured({
    system: buildSystemPrompt(ctx, platform, options),
    user: userMsg,
    schema: aiPostSchema,
  });

  let slides = post.slides.map(toRenderSlide);
  let format = post.format;
  if (options.format !== "auto") format = options.format === "text" && platform === "instagram" ? "single" : options.format;
  if (format === "text") slides = [];
  if ((format === "single" || format === "story") && slides.length > 1) slides = slides.slice(0, 1);
  if (format !== "text" && slides.length === 0) {
    // Instagram needs an image; fall back to a cover built from the topic.
    slides = [{ type: "cover", headline: post.topic }];
  }
  // Instagram caps carousels at 10 images.
  slides = slides.slice(0, 10);
  return { ...post, format, name: post.name.slice(0, 80), slides };
}

// ─── Batch planning ────────────────────────────────────────────
const planSchema = z.object({
  posts: z.array(
    z.object({
      topic: z.string(),
      angle: z.string(),
      pillar: z.string().optional(),
    }),
  ),
});

/**
 * Plan N distinct posts for one theme so a batch doesn't produce N
 * variations of the same post.
 */
export async function planBatch(
  theme: string,
  count: number,
  ctx: GenContext,
  options: GenerationOptions,
): Promise<Array<{ topic: string; angle: string; pillar?: string }>> {
  const pillars = ctx.campaign.pillars.map((p) => `- ${p.name}: ${p.description}`).join("\n");
  const system = `You plan social media content for ${ctx.brand.name}. Audience: ${ctx.brand.audience || "(not described)"}. Campaign goal: ${ctx.campaign.goal || "(not set)"}.
Content pillars:
${pillars || "(none)"}

IDEA MEMORY — everything this brand has done so far. New posts must stay on this campaign and may build on these (follow-ups, deeper dives, new examples), but must never repeat a topic or angle below:
${historyForPrompt(ctx.history)}

Each post must have a clearly different angle (e.g. a how-to, a myth vs fact, a mistake to avoid, a client story, a number-driven insight, a behind-the-scenes, an opinion). Spread them across the pillars${options.pillar ? ` but keep them all in the "${options.pillar}" pillar` : ""}, favoring pillars that were used least recently. Topics are one line each, specific, written in ${options.language}.`;

  const { ideas } = await collectNovelIdeas({
    count,
    history: ctx.history,
    getText: (p: { topic: string; angle: string }) => p.topic,
    ask: async (n, avoid) => {
      const retry = avoid.length
        ? `\n\nThese were too close to earlier posts, so replace them with genuinely new topics:\n${avoid.map((a) => `- "${a.topic}" (repeats "${a.similarTo}")`).join("\n")}`
        : "";
      const { posts } = await generateStructured({
        system,
        user:
          (theme.trim()
            ? `Theme for this batch:\n\n${theme}\n\nPlan ${n} posts.`
            : `No theme given: pick the most useful next topics for the campaign goal. Plan ${n} posts.`) + retry,
        schema: planSchema,
        maxTokens: 6000,
      });
      return posts;
    },
  });
  const out = ideas.slice(0, count);
  while (out.length < count) out.push({ topic: theme || "Brand update", angle: `Variation ${out.length + 1}` });
  return out;
}
