"use server";

// "use server" files may only export async functions.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { Prisma } from "@/lib/generated/prisma/client";
import { db } from "@/lib/db";
import { requireProject } from "@/lib/auth";
import { deletePrefix, postPrefix } from "@/lib/r2";
import { rerenderPost } from "@/lib/generation";
import { SLIDE_TYPES, type Slide } from "@/lib/slides";

type PostStatus = "draft" | "scheduled" | "posted" | "cancelled" | "archived";

export async function setPostStatusAction(
  slug: string,
  postId: string,
  status: PostStatus,
  scheduledFor?: string | null,
) {
  const { project } = await requireProject(slug);

  // Build the patch carefully — only set scheduledFor when status === scheduled,
  // and only set postedAt when status === posted (transitioning).
  const data: {
    status: PostStatus;
    postedAt?: Date | null;
    scheduledFor?: Date | null;
  } = { status };

  if (status === "posted") {
    data.postedAt = new Date();
  } else if (status === "draft" || status === "cancelled" || status === "archived") {
    data.postedAt = null;
  }

  if (status === "scheduled") {
    if (!scheduledFor) {
      return { error: "A scheduled date is required" };
    }
    const dt = new Date(scheduledFor);
    if (Number.isNaN(dt.getTime())) {
      return { error: "Invalid scheduled date" };
    }
    data.scheduledFor = dt;
  } else {
    data.scheduledFor = null;
  }

  await db.post.updateMany({
    where: { id: postId, projectId: project.id },
    data,
  });
  revalidatePath(`/app/${slug}/posts`);
  revalidatePath(`/app/${slug}/posts/${postId}`);
  return { ok: true };
}

export async function deletePostAction(slug: string, postId: string) {
  const { user, project } = await requireProject(slug);
  const post = await db.post.findFirst({ where: { id: postId, projectId: project.id } });
  if (!post) return { error: "Not found" };

  try {
    await deletePrefix(postPrefix(user.id, project.id, post.name) + "/");
  } catch (e) {
    console.error("R2 cleanup failed:", e);
  }

  // Keep the idea in memory so the AI doesn't suggest it again. A posted
  // post stays "posted" there; anything else counts as rejected.
  await db.$transaction([
    db.queueItem.create({
      data: {
        projectId: project.id,
        topic: post.topic,
        pillar: post.pillar,
        format: post.format,
        notes: post.summary || null,
        position: -1,
        status: post.status === "posted" || post.postedAt ? "posted" : "dismissed",
        closedAt: new Date(),
      },
    }),
    db.post.delete({ where: { id: postId } }),
  ]);
  revalidatePath(`/app/${slug}/posts`);
  redirect(`/app/${slug}/posts`);
}

const captionSchema = z.string().max(8000);

export async function updatePostCaptionAction(slug: string, postId: string, caption: string) {
  const { project } = await requireProject(slug);
  const parsed = captionSchema.safeParse(caption);
  if (!parsed.success) return { error: "Caption too long (max 8000 chars)" };

  await db.post.updateMany({
    where: { id: postId, projectId: project.id },
    data: { caption: parsed.data },
  });
  revalidatePath(`/app/${slug}/posts/${postId}`);
  return { ok: true };
}

const imagesSchema = z.array(z.string().url()).max(10);

/**
 * Replace the post's image list with the given URLs (in order). Used by
 * the post detail page after the user uploads a custom photo or reorders
 * slides. The actual upload-to-R2 happens in /api/upload/post-image so
 * we can stream the multipart body directly.
 */
export async function setPostImagesAction(
  slug: string,
  postId: string,
  imageUrls: string[],
) {
  const { project } = await requireProject(slug);
  const parsed = imagesSchema.safeParse(imageUrls);
  if (!parsed.success) return { error: "Invalid image URLs" };

  await db.post.updateMany({
    where: { id: postId, projectId: project.id },
    data: { imageUrls: parsed.data as unknown as Prisma.InputJsonValue },
  });
  revalidatePath(`/app/${slug}/posts/${postId}`);
  return { ok: true };
}

// ─── Slide text editing + re-render ──────────────────────────────

const slideValue: z.ZodType<unknown> = z.union([
  z.string().max(2000),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.union([z.string().max(600), z.number(), z.boolean(), z.null(), z.array(z.union([z.string().max(600), z.boolean(), z.null()])).max(4)])).max(12),
]);
const slidesSchema = z
  .array(z.object({ type: z.enum(SLIDE_TYPES) }).catchall(slideValue))
  .min(1)
  .max(10);

/** Save edited slide text and re-render every slide with the current brand. */
export async function updateSlidesAction(slug: string, postId: string, slides: unknown) {
  const { user, project } = await requireProject(slug);
  const parsed = slidesSchema.safeParse(slides);
  if (!parsed.success) return { error: "Those slides aren't valid." };
  try {
    const urls = await rerenderPost(user.id, project.id, postId, parsed.data as unknown as Slide[]);
    revalidatePath(`/app/${slug}/posts/${postId}`);
    return { ok: true, urls };
  } catch (e) {
    return { error: `Render failed: ${(e as Error).message}` };
  }
}

/** Re-render the post's slides with the brand as it is now (colors, fonts, logo). */
export async function rerenderPostAction(slug: string, postId: string) {
  const { user, project } = await requireProject(slug);
  try {
    const urls = await rerenderPost(user.id, project.id, postId);
    if (!urls.length) return { error: "This post has no generated slides to re-render." };
    revalidatePath(`/app/${slug}/posts/${postId}`);
    return { ok: true, urls };
  } catch (e) {
    return { error: `Render failed: ${(e as Error).message}` };
  }
}
