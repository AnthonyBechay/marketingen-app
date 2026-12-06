"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import {
  Sparkles,
  ListOrdered,
  Loader2,
  ChevronDown,
  CheckCircle2,
  XCircle,
  Lightbulb,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { ProviderGlyph } from "@/components/provider-glyph";
import {
  CAPTION_LENGTHS,
  DEFAULT_OPTIONS,
  EMOJI_LEVELS,
  FORMATS,
  MAX_POSTS_PER_RUN,
  PLATFORM_DEFAULTS,
  SIZES,
  TONES,
  type GenerationOptions,
  type PlatformId,
} from "@/lib/generation-options";
import type { JobView } from "@/lib/generation";
import { getGenerationJobsAction, startGenerationAction } from "./actions";

const COUNTS = [1, 2, 3, 5, 7, 10];
const LANGUAGES = ["English", "French", "Arabic", "Spanish", "German", "Italian", "Portuguese"];

type Saved = { platforms: PlatformId[]; options: GenerationOptions; count: number };

export function GenerateForm({
  slug,
  queue,
  queueCount,
  pillars,
  connected,
  initialJobs,
}: {
  slug: string;
  queue: Array<{ id: string; topic: string; pillar: string | null }>;
  queueCount: number;
  pillars: string[];
  connected: PlatformId[];
  initialJobs: JobView[];
}) {
  const storageKey = `mg-gen-${slug}`;
  const [source, setSource] = useState<"idea" | "queue">("idea");
  const [idea, setIdea] = useState("");
  const [count, setCount] = useState(1);
  const [platforms, setPlatforms] = useState<PlatformId[]>(connected.length ? connected : ["instagram"]);
  const [options, setOptions] = useState<GenerationOptions>(DEFAULT_OPTIONS);
  const [more, setMore] = useState(false);
  const [pending, startTransition] = useTransition();
  const [jobs, setJobs] = useState<JobView[]>(initialJobs);

  // Restore the last settings used for this project.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return;
      const saved = JSON.parse(raw) as Saved;
      if (saved.platforms?.length) setPlatforms(saved.platforms);
      if (saved.options) setOptions({ ...DEFAULT_OPTIONS, ...saved.options, extra: "" });
      if (saved.count) setCount(saved.count);
    } catch {}
  }, [storageKey]);

  const set = <K extends keyof GenerationOptions>(k: K, v: GenerationOptions[K]) =>
    setOptions((o) => ({ ...o, [k]: v }));

  function togglePlatform(p: PlatformId) {
    setPlatforms((cur) => (cur.includes(p) ? (cur.length > 1 ? cur.filter((x) => x !== p) : cur) : [...cur, p]));
  }

  const effectiveCount = source === "queue" ? Math.min(count, queueCount) : count;
  const total = effectiveCount * platforms.length;
  const textOnlyBlocked = options.format === "text" && platforms.includes("instagram");
  const needsIdea = source === "idea" && count === 1 && idea.trim().length < 3;
  const showSlides = ["auto", "carousel", "case-study"].includes(options.format);

  const refresh = useCallback(async () => {
    const next = await getGenerationJobsAction(slug);
    setJobs(next);
  }, [slug]);

  const running = jobs.some((j) => j.status === "running");
  useEffect(() => {
    if (!running) return;
    const id = setInterval(refresh, 3000);
    return () => clearInterval(id);
  }, [running, refresh]);

  function onGenerate() {
    startTransition(async () => {
      const res = await startGenerationAction(slug, { source, idea, count: effectiveCount, platforms, options });
      if ("error" in res) {
        toast.error(res.error, { duration: 8000 });
        return;
      }
      try {
        localStorage.setItem(storageKey, JSON.stringify({ platforms, options, count } satisfies Saved));
      } catch {}
      toast.success(total > 1 ? `Generating ${total} posts. They appear below as they finish.` : "Generating your post…");
      if (source === "idea") setIdea("");
      await refresh();
    });
  }

  const summary = useMemo(() => {
    const plat = platforms.map((p) => (p === "instagram" ? "Instagram" : "LinkedIn")).join(" + ");
    const fmt = options.format === "auto" ? "AI-chosen format" : FORMATS[options.format].toLowerCase();
    return `${total} ${total === 1 ? "post" : "posts"} · ${plat} · ${fmt}`;
  }, [platforms, options.format, total]);

  return (
    <div className="space-y-6">
      {jobs.length > 0 && <JobsPanel slug={slug} jobs={jobs} />}

      {/* 1. What */}
      <Step n={1} title="What should the posts be about?">
        <div className="inline-flex rounded-lg border border-border p-1 bg-secondary/30">
          <Seg active={source === "idea"} onClick={() => setSource("idea")}>
            <Lightbulb className="w-3.5 h-3.5" /> Describe an idea
          </Seg>
          <Seg active={source === "queue"} onClick={() => setSource("queue")} disabled={queueCount === 0}>
            <ListOrdered className="w-3.5 h-3.5" /> From my idea queue ({queueCount})
          </Seg>
        </div>

        {source === "idea" ? (
          <div className="space-y-2">
            <Textarea
              rows={3}
              placeholder={
                count > 1
                  ? "Theme for the batch, e.g. “Spring menu launch” (optional: leave empty and the AI picks topics from your pillars)"
                  : "e.g. Why every SMB needs a CRM in 2026, aimed at owners still running on spreadsheets"
              }
              value={idea}
              onChange={(e) => setIdea(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              {count > 1
                ? "The AI plans a distinct angle for each post so the batch doesn't repeat itself."
                : "A sentence or two is enough. The AI also reads your recent posts so it doesn't repeat an angle."}
            </p>
          </div>
        ) : (
          <div className="space-y-1.5">
            {queue.slice(0, Math.max(count, 3)).map((q, i) => (
              <div key={q.id} className={cn("flex items-center gap-3 text-sm", i < count ? "" : "text-muted-foreground/60")}>
                <span className="font-mono text-xs text-muted-foreground w-6">#{i + 1}</span>
                <span className="flex-1 truncate">{q.topic}</span>
                {q.pillar && <Badge variant="outline">{q.pillar}</Badge>}
              </div>
            ))}
            <p className="text-xs text-muted-foreground pt-1">
              Uses the next {effectiveCount} {effectiveCount === 1 ? "idea" : "ideas"} and removes them from the{" "}
              <Link href={`/app/${slug}/campaign`} className="underline">
                queue
              </Link>{" "}
              once their posts exist.
            </p>
          </div>
        )}

        <div className="flex items-center gap-3 flex-wrap">
          <Label className="text-sm">How many posts?</Label>
          <div className="inline-flex rounded-lg border border-border p-1 bg-secondary/30">
            {COUNTS.map((n) => (
              <Seg key={n} active={count === n} onClick={() => setCount(n)}>
                {n}
              </Seg>
            ))}
          </div>
        </div>
      </Step>

      {/* 2. Where */}
      <Step n={2} title="Where will they be posted?">
        <div className="grid sm:grid-cols-2 gap-3">
          <PlatformCard
            active={platforms.includes("instagram")}
            onClick={() => togglePlatform("instagram")}
            icon={<ProviderGlyph provider="instagram" className="w-5 h-5" />}
            title="Instagram"
            body="Bold visuals, punchy hook, conversational caption, 8 hashtags."
            connected={connected.includes("instagram")}
          />
          <PlatformCard
            active={platforms.includes("linkedin")}
            onClick={() => togglePlatform("linkedin")}
            icon={<ProviderGlyph provider="linkedin" className="w-5 h-5" />}
            title="LinkedIn"
            body="Clean professional slides, insight-led copy, few hashtags, no emoji."
            connected={connected.includes("linkedin")}
          />
        </div>
        {platforms.length > 1 && (
          <p className="text-xs text-muted-foreground">Each idea gets its own Instagram and LinkedIn version.</p>
        )}
      </Step>

      {/* 3. How */}
      <Step n={3} title="Format and style">
        <div className="grid sm:grid-cols-3 gap-4">
          <Field label="Format">
            <Select value={options.format} onValueChange={(v) => set("format", v as GenerationOptions["format"])}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(FORMATS).map(([k, label]) => (
                  <SelectItem key={k} value={k}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={`Slides per carousel: ${options.slideCount}`}>
            <input
              type="range"
              min={3}
              max={10}
              value={options.slideCount}
              disabled={!showSlides}
              onChange={(e) => set("slideCount", Number(e.target.value))}
              className="w-full accent-[hsl(var(--accent))] mt-3"
            />
          </Field>
          <Field label="Image shape">
            <Select
              value={options.format === "story" ? "story" : options.size}
              onValueChange={(v) => set("size", v as GenerationOptions["size"])}
              disabled={options.format === "story"}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(SIZES).map(([k, label]) => (
                  <SelectItem key={k} value={k}>
                    {label}
                  </SelectItem>
                ))}
                {options.format === "story" && <SelectItem value="story">Story 9:16</SelectItem>}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Tone">
            <Select value={options.tone} onValueChange={(v) => set("tone", v as GenerationOptions["tone"])}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(TONES).map(([k, label]) => (
                  <SelectItem key={k} value={k}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Caption length">
            <div className="inline-flex rounded-lg border border-border p-1 bg-secondary/30 w-full">
              {Object.entries(CAPTION_LENGTHS).map(([k, label]) => (
                <Seg
                  key={k}
                  className="flex-1 justify-center"
                  active={options.captionLength === k}
                  onClick={() => set("captionLength", k as GenerationOptions["captionLength"])}
                >
                  {label}
                </Seg>
              ))}
            </div>
          </Field>
          <Field label="Content pillar">
            <Select value={options.pillar || "__auto"} onValueChange={(v) => set("pillar", v === "__auto" ? "" : v)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__auto">Rotate automatically</SelectItem>
                {pillars.map((p) => (
                  <SelectItem key={p} value={p}>
                    {p}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>

        <button
          type="button"
          onClick={() => setMore((m) => !m)}
          className="text-sm text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
        >
          <ChevronDown className={cn("w-4 h-4 transition-transform", more && "rotate-180")} /> More options (language,
          hashtags, emoji, CTA, instructions)
        </button>

        {more && (
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Language">
              <Input list="mg-languages" value={options.language} onChange={(e) => set("language", e.target.value)} />
              <datalist id="mg-languages">
                {LANGUAGES.map((l) => (
                  <option key={l} value={l} />
                ))}
              </datalist>
            </Field>
            <Field
              label="Hashtags per post"
              hint={`Empty = platform default (Instagram ${PLATFORM_DEFAULTS.instagram.hashtags}, LinkedIn ${PLATFORM_DEFAULTS.linkedin.hashtags}).`}
            >
              <Input
                type="number"
                min={0}
                max={15}
                placeholder="Auto"
                value={options.hashtags ?? ""}
                onChange={(e) =>
                  set("hashtags", e.target.value === "" ? null : Math.max(0, Math.min(15, Number(e.target.value))))
                }
              />
            </Field>
            <Field label="Emoji">
              <div className="inline-flex rounded-lg border border-border p-1 bg-secondary/30 w-full">
                <Seg className="flex-1 justify-center" active={options.emojis === null} onClick={() => set("emojis", null)}>
                  Auto
                </Seg>
                {Object.entries(EMOJI_LEVELS).map(([k, label]) => (
                  <Seg
                    key={k}
                    className="flex-1 justify-center"
                    active={options.emojis === k}
                    onClick={() => set("emojis", k as GenerationOptions["emojis"])}
                  >
                    {label}
                  </Seg>
                ))}
              </div>
            </Field>
            <Field label="Call to action" hint="Empty = your brand's default CTA.">
              <Input value={options.cta} maxLength={80} onChange={(e) => set("cta", e.target.value)} placeholder="e.g. Book a free call →" />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Extra instructions for the AI">
                <Textarea
                  rows={2}
                  maxLength={1000}
                  value={options.extra}
                  onChange={(e) => set("extra", e.target.value)}
                  placeholder="e.g. Mention the 20% launch discount. Don't mention competitors."
                />
              </Field>
            </div>
          </div>
        )}
      </Step>

      <div className="card-surface p-5 flex items-center justify-between gap-4 flex-wrap sticky bottom-4 shadow-lg">
        <div className="text-sm">
          <div className="font-medium">{summary}</div>
          <div className="text-xs text-muted-foreground">
            {total > MAX_POSTS_PER_RUN
              ? `Maximum ${MAX_POSTS_PER_RUN} posts per run.`
              : textOnlyBlocked
                ? "Instagram needs an image: pick another format or LinkedIn only."
                : "Runs in the background, about a minute per post. You can leave this page."}
          </div>
        </div>
        <Button
          size="lg"
          onClick={onGenerate}
          disabled={pending || needsIdea || total === 0 || total > MAX_POSTS_PER_RUN || textOnlyBlocked}
        >
          {pending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          Generate {total > 1 ? `${total} posts` : "post"}
        </Button>
      </div>
    </div>
  );
}

function JobsPanel({ slug, jobs }: { slug: string; jobs: JobView[] }) {
  return (
    <div className="space-y-3" aria-live="polite">
      {jobs.map((job) => {
        const pct = Math.round(((job.completed + job.failed) / Math.max(1, job.total)) * 100);
        return (
          <div key={job.id} className="card-surface p-5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm font-medium">
                {job.status === "running" ? (
                  <Loader2 className="w-4 h-4 animate-spin text-accent" />
                ) : job.status === "done" ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                ) : (
                  <XCircle className="w-4 h-4 text-destructive" />
                )}
                {job.status === "running" ? `${job.stage}…` : job.status === "done" ? "Finished" : job.stage}
              </div>
              <div className="text-xs font-mono text-muted-foreground">
                {job.completed}/{job.total} ready{job.failed ? ` · ${job.failed} failed` : ""}
              </div>
            </div>
            <div className="h-1.5 rounded-full bg-secondary overflow-hidden">
              <div className="h-full bg-accent transition-all" style={{ width: `${Math.max(job.status === "running" ? 4 : 0, pct)}%` }} />
            </div>
            {job.posts.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {job.posts.map((p) => (
                  <Link
                    key={p.id}
                    href={`/app/${slug}/posts/${p.id}`}
                    className="group rounded-lg border border-border overflow-hidden hover:border-accent/50"
                  >
                    {p.thumb ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img src={p.thumb} alt="" className="w-full aspect-[4/5] object-cover" />
                    ) : (
                      <div className="w-full aspect-[4/5] bg-secondary/40 flex items-center justify-center text-xs text-muted-foreground">
                        Text post
                      </div>
                    )}
                    <div className="p-2 space-y-1">
                      <div className="text-xs font-medium line-clamp-2 group-hover:text-accent">{p.topic}</div>
                      <div className="text-[10px] font-mono uppercase text-muted-foreground">
                        {p.platform ?? "post"} · {p.format ?? ""}
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
            {job.errors.length > 0 && (
              <ul className="text-xs text-destructive space-y-1">
                {job.errors.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="card-surface p-6 space-y-4">
      <h3 className="font-semibold flex items-center gap-3">
        <span className="w-6 h-6 rounded-full bg-accent/15 text-accent text-xs font-mono flex items-center justify-center">
          {n}
        </span>
        {title}
      </h3>
      {children}
    </section>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">{label}</Label>
      {children}
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Seg({
  active,
  onClick,
  disabled,
  className,
  children,
}: {
  active: boolean;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "px-3 py-1.5 text-sm rounded-md inline-flex items-center gap-1.5 transition-colors disabled:opacity-40",
        active ? "bg-background shadow-sm font-medium" : "text-muted-foreground hover:text-foreground",
        className,
      )}
    >
      {children}
    </button>
  );
}

function PlatformCard({
  active,
  onClick,
  icon,
  title,
  body,
  connected,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  title: string;
  body: string;
  connected: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "text-left rounded-xl border p-4 flex gap-3 transition-colors",
        active ? "border-accent bg-accent/[0.06]" : "border-border hover:border-accent/40",
      )}
    >
      <div className={cn("mt-0.5", active ? "text-accent" : "text-muted-foreground")}>{icon}</div>
      <div className="flex-1">
        <div className="font-medium flex items-center gap-2">
          {title}
          {connected && <span className="text-[10px] font-mono uppercase text-emerald-500">connected</span>}
        </div>
        <p className="text-xs text-muted-foreground mt-0.5">{body}</p>
      </div>
      <div
        className={cn(
          "w-4 h-4 rounded border mt-1 flex items-center justify-center text-[10px]",
          active ? "bg-accent border-accent text-accent-foreground" : "border-border",
        )}
      >
        {active ? "✓" : ""}
      </div>
    </button>
  );
}
