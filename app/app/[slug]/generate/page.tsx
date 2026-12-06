import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { db } from "@/lib/db";
import { requireProject } from "@/lib/auth";
import { getSetupStatus } from "@/lib/setup-status";
import { getJobViews } from "@/lib/generation";
import type { PlatformId } from "@/lib/generation-options";
import { GenerateForm } from "./generate-form";

export default async function GeneratePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { project } = await requireProject(slug);
  const [queue, queueCount, setup, connections, jobs] = await Promise.all([
    db.queueItem.findMany({
      where: { projectId: project.id, status: "queued" },
      orderBy: { position: "asc" },
      take: 10,
    }),
    db.queueItem.count({ where: { projectId: project.id, status: "queued" } }),
    getSetupStatus(project.id),
    db.socialConnection.findMany({ where: { projectId: project.id }, select: { provider: true } }),
    getJobViews(project.id),
  ]);
  const missing = setup.steps.filter((s) => !s.optional && !s.done && s.key !== "post");
  const pillars = ((project.campaign?.pillars as Array<{ name: string }> | null) ?? []).map((p) => p.name).filter(Boolean);
  const connected = Array.from(new Set(connections.map((c) => c.provider))) as PlatformId[];

  return (
    <div className="max-w-3xl">
      <div className="mb-6">
        <h2 className="text-xl font-semibold">Generate posts</h2>
        <p className="text-sm text-muted-foreground">
          The AI writes the caption and slides in your brand voice, tailored to each platform, then renders the slides
          in your colors, fonts and logo. You review, edit and schedule each post afterwards.
        </p>
      </div>

      {missing.length > 0 && (
        <div className="mb-6 flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/[0.06] p-4 text-sm">
          <AlertTriangle className="w-4 h-4 text-amber-500 flex-shrink-0 mt-0.5" />
          <div>
            Posts will look and sound generic until you finish:{" "}
            {missing.map((s, i) => (
              <span key={s.key}>
                {i > 0 && (i === missing.length - 1 ? " and " : ", ")}
                <Link href={`/app/${slug}${s.path}`} className="underline font-medium">
                  {s.title.toLowerCase()}
                </Link>
              </span>
            ))}
            .
          </div>
        </div>
      )}

      <GenerateForm
        slug={slug}
        queue={queue.map((q) => ({ id: q.id, topic: q.topic, pillar: q.pillar }))}
        queueCount={queueCount}
        pillars={pillars}
        connected={connected}
        initialJobs={jobs}
      />
    </div>
  );
}
