"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { slugify } from "@/lib/utils";
import { defaultBrand, defaultCampaign } from "@/lib/defaults";
import { deletePrefix, projectPrefix } from "@/lib/r2";

const newProjectSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(64),
  website: z.string().trim().max(300).optional(),
});

export async function createProjectAction(_prev: unknown, formData: FormData) {
  const user = await requireUser();
  const parsed = newProjectSchema.safeParse({
    name: formData.get("name"),
    website: (formData.get("website") as string | null) || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid name" };

  const baseSlug = slugify(parsed.data.name);
  let slug = baseSlug || "project";
  let i = 1;
  while (await db.project.findUnique({ where: { userId_slug: { userId: user.id, slug } } })) {
    slug = `${baseSlug}-${++i}`;
  }

  const project = await db.project.create({
    data: {
      userId: user.id,
      name: parsed.data.name,
      slug,
      brand: { create: defaultBrand(parsed.data.name) },
      campaign: { create: defaultCampaign() },
    },
  });

  revalidatePath("/app");
  // With a website, go straight to the brand page and start the import.
  if (parsed.data.website) {
    redirect(`/app/${project.slug}/brand?website=${encodeURIComponent(parsed.data.website)}`);
  }
  redirect(`/app/${project.slug}`);
}

/**
 * Delete a project — DB cascades remove the brand, campaign, queue items,
 * and posts automatically (see schema.prisma onDelete: Cascade). On top of
 * that we also clean up any R2 objects under the project's prefix
 * (slides + uploaded logos). Best-effort: a failed R2 cleanup logs a
 * warning but does not block the DB delete.
 *
 * Returns { ok } | { error }. Client navigates after success.
 */
export async function deleteProjectAction(
  projectId: string,
): Promise<{ ok: true } | { error: string }> {
  const user = await requireUser();

  // Confirm ownership before doing anything destructive.
  const project = await db.project.findFirst({
    where: { id: projectId, userId: user.id },
    select: { id: true },
  });
  if (!project) return { error: "Project not found" };

  // R2 cleanup first — if the DB delete fails after, we want orphaned objects
  // (recoverable) rather than dangling references in the DB.
  try {
    await deletePrefix(`${projectPrefix(user.id, project.id)}/`);
  } catch (e) {
    console.error("R2 cleanup failed during project delete:", e);
    // Non-fatal — continue with DB delete.
  }

  try {
    await db.project.delete({ where: { id: project.id } });
  } catch (e) {
    console.error("Project DB delete failed:", e);
    return { error: `Could not delete project: ${(e as Error).message}` };
  }

  revalidatePath("/app");
  return { ok: true };
}
