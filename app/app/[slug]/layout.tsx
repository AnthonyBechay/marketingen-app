import Link from "next/link";
import { ChevronLeft, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { requireProject } from "@/lib/auth";
import { ProjectNav } from "./_components/project-nav";
import { SetupBar } from "./_components/setup-bar";
import { getSetupStatus } from "@/lib/setup-status";

export default async function ProjectLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { project } = await requireProject(slug);
  const setup = await getSetupStatus(project.id);
  const incomplete = Array.from(new Set(setup.steps.filter((s) => !s.done && !s.optional).map((s) => s.path)));

  return (
    <div>
      <div className="border-b border-border/60">
        <div className="max-w-6xl mx-auto px-6 pt-6">
          <Link
            href="/app"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground mb-3"
          >
            <ChevronLeft className="w-3 h-3" /> All projects
          </Link>
          <div className="flex items-end justify-between gap-4">
            <div className="min-w-0">
              <h1 className="text-2xl font-bold tracking-tight truncate">{project.name}</h1>
              <p className="text-xs font-mono text-muted-foreground">/{project.slug}</p>
            </div>
            <Button asChild>
              <Link href={`/app/${slug}/generate`}>
                <Sparkles className="w-4 h-4" /> New post
              </Link>
            </Button>
          </div>
          <ProjectNav slug={slug} incomplete={incomplete} />
        </div>
      </div>
      <SetupBar slug={slug} steps={setup.steps} />
      <div className="max-w-6xl mx-auto px-6 py-10">{children}</div>
    </div>
  );
}
