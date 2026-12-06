"use server";

import { revalidatePath } from "next/cache";
import { requireProject } from "@/lib/auth";
import { getJobViews, startGenerationJob, type JobInput, type JobView } from "@/lib/generation";

/** Start a background generation run. Returns at once with the job id. */
export async function startGenerationAction(
  slug: string,
  input: JobInput,
): Promise<{ jobId: string } | { error: string }> {
  const { user, project } = await requireProject(slug);
  const res = await startGenerationJob({ userId: user.id, projectId: project.id, input });
  if ("jobId" in res) revalidatePath(`/app/${slug}/generate`);
  return res;
}

/** Polled by the Generate page while jobs run. */
export async function getGenerationJobsAction(slug: string, ids?: string[]): Promise<JobView[]> {
  const { project } = await requireProject(slug);
  const views = await getJobViews(project.id, ids);
  if (views.some((v) => v.status !== "running")) {
    revalidatePath(`/app/${slug}/posts`);
    revalidatePath(`/app/${slug}`);
  }
  return views;
}
