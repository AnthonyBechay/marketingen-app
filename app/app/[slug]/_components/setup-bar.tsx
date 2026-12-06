"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, Compass } from "lucide-react";
import type { SetupStep } from "@/lib/setup-status";

/**
 * Thin guide shown under the tabs until setup is done: says what to do next
 * and, when the user is already on that page, exactly what to fill in.
 */
export function SetupBar({ slug, steps }: { slug: string; steps: SetupStep[] }) {
  const pathname = usePathname();
  const required = steps.filter((s) => !s.optional);
  const next = required.find((s) => !s.done);
  if (!next) return null;
  const done = required.filter((s) => s.done).length;
  const base = `/app/${slug}`;
  const here = pathname === `${base}${next.path}`;
  // The overview already shows the full checklist.
  if (pathname === base) return null;

  return (
    <div className="border-b border-accent/20 bg-accent/[0.05]">
      <div className="max-w-6xl mx-auto px-6 py-2.5 flex items-center gap-3 text-sm">
        <Compass className="w-4 h-4 text-accent flex-shrink-0" />
        <span className="font-mono text-xs text-muted-foreground whitespace-nowrap">
          Setup {done}/{required.length}
        </span>
        <span className="min-w-0 flex-1 truncate">
          <span className="font-medium">{here ? "Do this here: " : "Next: "}</span>
          {here ? next.hint : next.title}
        </span>
        {!here && (
          <Link href={`${base}${next.path}`} className="text-accent whitespace-nowrap inline-flex items-center gap-1 text-xs font-medium">
            Go <ArrowRight className="w-3 h-3" />
          </Link>
        )}
      </div>
    </div>
  );
}
