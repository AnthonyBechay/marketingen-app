import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { db } from "@/lib/db";
import { requireProject } from "@/lib/auth";
import { getSetupStatus } from "@/lib/setup-status";
import { GenerateForm } from "./generate-form";

export default async function GeneratePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { project } = await requireProject(slug);
  const [queue, setup] = await Promise.all([
    db.queueItem.findMany({
      where: { projectId: project.id },
      orderBy: { position: "asc" },
      take: 5,
    }),
    getSetupStatus(project.id),
  ]);
  const missing = setup.steps.filter((s) => (s.key === "brand" || s.key === "campaign") && !s.done);

  return (
    <div className="max-w-3xl">
      <div className="mb-6">
        <h2 className="text-xl font-semibold">Generate a post</h2>
        <p className="text-sm text-muted-foreground">
          The AI writes the caption and slides in your brand voice, then the slides are rendered as images. You can
          edit the caption, schedule or publish it on the next page.
        </p>
      </div>

      {missing.length > 0 && (
        <div className="mb-6 flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/[0.06] p-4 text-sm">
          <AlertTriangle className="w-4 h-4 text-amber-500 flex-shrink-0 mt-0.5" />
          <div>
            Posts will be generic until you finish setup:{" "}
            {missing.map((s, i) => (
              <span key={s.key}>
                {i > 0 && " and "}
                <Link href={`/app/${slug}${s.path}`} className="underline">
                  {s.title.toLowerCase()}
                </Link>
              </span>
            ))}
            .
          </div>
        </div>
      )}

      <GenerateForm slug={slug} nextQueue={queue.map((q) => ({ id: q.id, topic: q.topic, pillar: q.pillar }))} />
    </div>
  );
}
