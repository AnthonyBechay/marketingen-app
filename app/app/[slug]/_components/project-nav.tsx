"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

// Two groups: day-to-day work first, one-time setup after a divider, so
// the tabs read in the order people actually use them.
const WORK = [
  { path: "", label: "Overview" },
  { path: "/generate", label: "Generate" },
  { path: "/posts", label: "Posts" },
  { path: "/calendar", label: "Calendar" },
];
const SETUP = [
  { path: "/brand", label: "Brand" },
  { path: "/campaign", label: "Campaign & ideas" },
  { path: "/connections", label: "Accounts" },
];

export function ProjectNav({ slug, incomplete = [] }: { slug: string; incomplete?: string[] }) {
  const pathname = usePathname();
  const base = `/app/${slug}`;

  function tab({ path, label }: { path: string; label: string }) {
    const href = `${base}${path}`;
    // Overview is the only exact-match tab; the others activate on prefix
    // so e.g. /posts/[id] highlights "Posts".
    const active = path === "" ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
    return (
      <Link
        key={href}
        href={href}
        className={cn(
          "px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap",
          active
            ? "border-accent text-foreground"
            : "border-transparent text-muted-foreground hover:text-foreground"
        )}
      >
        {label}
        {incomplete.includes(path) && (
          <span className="ml-1.5 inline-block w-1.5 h-1.5 rounded-full bg-amber-500 align-middle" title="Needs setup" />
        )}
      </Link>
    );
  }

  return (
    <nav className="flex items-end gap-1 mt-6 -mb-px overflow-x-auto">
      {WORK.map(tab)}
      <span className="mx-2 mb-2.5 h-5 w-px bg-border flex-shrink-0" aria-hidden />
      <span className="mb-3 mr-1 text-[10px] font-mono uppercase tracking-widest text-muted-foreground/70 whitespace-nowrap">
        Setup
      </span>
      {SETUP.map(tab)}
    </nav>
  );
}
