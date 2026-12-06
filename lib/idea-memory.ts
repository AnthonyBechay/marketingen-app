// Idea memory: everything this project has ever posted, generated, queued or
// thrown away, so new ideas stay on-campaign but never repeat.
//
// Two layers:
//   1. The history goes into the prompt (posted first, then drafts, queue and
//      dismissed ideas) so Claude builds on what's been said.
//   2. A cheap lexical similarity check runs on what comes back, so a
//      near-duplicate topic is dropped even if the model ignores the prompt.

import { db } from "./db";

export type IdeaState = "posted" | "scheduled" | "draft" | "queued" | "dismissed";

export type IdeaEntry = {
  topic: string;
  summary: string;
  pillar: string | null;
  format: string | null;
  platforms: string[];
  state: IdeaState;
  /** Posted date, else created date (ISO). */
  date: string;
};

// ─── Similarity ─────────────────────────────────────────────────

const STOPWORDS = new Set(
  (
    "a an the and or but of to in on for with at by from as is are was were be been being it its this that these those " +
    "your you yours our we us my me i they them their he she his her how what why when where which who whom " +
    "do does did can could should would will just not no yes vs versus into about over under than then so if " +
    "more most less very really all any each every some one two three four five six seven eight nine ten top " +
    "tips tip way ways thing things post posts guide part"
  ).split(" "),
);

function stem(w: string): string {
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}

export function ideaTokens(text: string): string[] {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/<[^>]+>/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter((w) => w && !STOPWORDS.has(w))
    .map(stem);
}

function trigrams(tokens: string[]): Set<string> {
  const s = ` ${tokens.join(" ")} `;
  const out = new Set<string>();
  for (let i = 0; i < s.length - 2; i++) out.add(s.slice(i, i + 3));
  return out;
}

function overlap<T>(a: Set<T>, b: Set<T>): number {
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n;
}

type Prepared = { tokens: Set<string>; grams: Set<string> };

function prepare(text: string): Prepared {
  const t = ideaTokens(text);
  return { tokens: new Set(t), grams: trigrams(t) };
}

function score(a: Prepared, b: Prepared): number {
  if (!a.tokens.size || !b.tokens.size) return 0;
  const shared = overlap(a.tokens, b.tokens);
  // Share of the smaller idea's words found in the other one: catches
  // "X" vs "X for small teams".
  const containment = shared / Math.min(a.tokens.size, b.tokens.size);
  const jaccard = shared / (a.tokens.size + b.tokens.size - shared);
  const dice = (2 * overlap(a.grams, b.grams)) / (a.grams.size + b.grams.size || 1);
  // Containment alone over-fires on short topics, so damp it with Jaccard.
  return Math.max(dice, jaccard, containment * 0.5 + jaccard * 0.5);
}

/** 0 (unrelated) … 1 (same words). */
export function ideaSimilarity(a: string, b: string): number {
  return score(prepare(a), prepare(b));
}

/** At or above this, two topics are the same idea. */
export const DUPLICATE_THRESHOLD = 0.55;
/** At or above this (and below duplicate), a past post is worth building on. */
export const RELATED_THRESHOLD = 0.28;

// ─── Loading the history ───────────────────────────────────────

/** Every idea the project has seen, newest first, one entry per topic. */
export async function loadIdeaHistory(projectId: string): Promise<IdeaEntry[]> {
  const [posts, queue] = await Promise.all([
    db.post.findMany({
      where: { projectId },
      orderBy: { createdAt: "desc" },
      take: 400,
      select: {
        topic: true,
        summary: true,
        pillar: true,
        format: true,
        platform: true,
        status: true,
        postedAt: true,
        createdAt: true,
        targets: { where: { status: "posted" }, select: { provider: true } },
        manualPublications: { select: { platform: true } },
      },
    }),
    db.queueItem.findMany({
      where: { projectId },
      orderBy: { createdAt: "desc" },
      take: 400,
      select: { topic: true, notes: true, pillar: true, format: true, status: true, createdAt: true },
    }),
  ]);

  const byKey = new Map<string, IdeaEntry>();
  const rank: Record<IdeaState, number> = { posted: 5, scheduled: 4, draft: 3, queued: 2, dismissed: 1 };
  const add = (e: IdeaEntry) => {
    const key = ideaTokens(e.topic).join(" ") || e.topic.toLowerCase();
    const prev = byKey.get(key);
    if (!prev) return void byKey.set(key, e);
    // Same topic written for several platforms: merge, keep the "strongest" state.
    prev.platforms = Array.from(new Set([...prev.platforms, ...e.platforms]));
    if (rank[e.state] > rank[prev.state]) {
      prev.state = e.state;
      prev.date = e.date;
    }
    if (!prev.summary && e.summary) prev.summary = e.summary;
  };

  for (const p of posts) {
    const posted = [...p.targets.map((t) => t.provider), ...p.manualPublications.map((m) => m.platform)];
    const state: IdeaState =
      p.status === "posted" || posted.length
        ? "posted"
        : p.status === "scheduled"
          ? "scheduled"
          : p.status === "cancelled" || p.status === "archived"
            ? "dismissed"
            : "draft";
    add({
      topic: p.topic,
      summary: p.summary,
      pillar: p.pillar,
      format: p.format,
      platforms: Array.from(new Set(posted.length ? posted : p.platform ? [p.platform] : [])),
      state,
      date: (p.postedAt ?? p.createdAt).toISOString(),
    });
  }
  for (const q of queue) {
    // "used" queue items already show up as their post.
    if (q.status === "used") continue;
    add({
      topic: q.topic,
      summary: q.notes ?? "",
      pillar: q.pillar,
      format: q.format,
      platforms: [],
      // "posted" = a post that was published and later deleted from the app.
      state: q.status === "dismissed" ? "dismissed" : q.status === "posted" ? "posted" : "queued",
      date: q.createdAt.toISOString(),
    });
  }
  return Array.from(byKey.values()).sort((a, b) => b.date.localeCompare(a.date));
}

// ─── Prompt text ───────────────────────────────────────────────

function line(e: IdeaEntry, withSummary: boolean): string {
  const tags = [e.pillar, e.format, e.platforms.join("+") || null, e.state === "posted" ? `posted ${e.date.slice(0, 10)}` : null]
    .filter(Boolean)
    .join(" / ");
  const summary = withSummary && e.summary ? ` — ${e.summary.replace(/\s+/g, " ").slice(0, 110)}` : "";
  return `  - ${tags ? `[${tags}] ` : ""}${e.topic.replace(/\s+/g, " ").slice(0, 160)}${summary}`;
}

/**
 * The history as prompt text, grouped by state. Caps keep it to a few
 * thousand tokens even for projects with hundreds of posts.
 */
export function historyForPrompt(history: IdeaEntry[], caps = { posted: 80, upcoming: 40, queued: 40, dismissed: 40 }): string {
  const posted = history.filter((e) => e.state === "posted");
  const upcoming = history.filter((e) => e.state === "scheduled" || e.state === "draft");
  const queued = history.filter((e) => e.state === "queued");
  const dismissed = history.filter((e) => e.state === "dismissed");
  const block = (title: string, list: IdeaEntry[], cap: number, summaries: number) =>
    list.length
      ? `${title} (${list.length}${list.length > cap ? `, newest ${cap} shown` : ""}):\n${list
          .slice(0, cap)
          .map((e, i) => line(e, i < summaries))
          .join("\n")}`
      : `${title}: none`;
  return [
    block("ALREADY POSTED", posted, caps.posted, 25),
    block("GENERATED, NOT POSTED YET", upcoming, caps.upcoming, 10),
    block("WAITING IN THE IDEA QUEUE", queued, caps.queued, 0),
    block("REJECTED OR DROPPED BY THE USER (never suggest again)", dismissed, caps.dismissed, 0),
  ].join("\n\n");
}

// ─── Filtering new ideas ───────────────────────────────────────

export type Rejected = { topic: string; similarTo: string; score: number };

/**
 * Drop candidates that repeat history or each other. Order is preserved, so
 * the model's best ideas (listed first) win ties.
 */
export function filterNovel<T>(
  candidates: T[],
  history: IdeaEntry[],
  getText: (c: T) => string,
  threshold = DUPLICATE_THRESHOLD,
): { kept: T[]; rejected: Rejected[] } {
  const past = history.map((h) => ({ topic: h.topic, p: prepare(h.topic) }));
  const kept: T[] = [];
  const keptPrepared: Array<{ topic: string; p: Prepared }> = [];
  const rejected: Rejected[] = [];
  for (const c of candidates) {
    const text = getText(c);
    const p = prepare(text);
    let worst: { topic: string; score: number } | null = null;
    for (const h of [...past, ...keptPrepared]) {
      const s = score(p, h.p);
      if (s >= threshold && (!worst || s > worst.score)) worst = { topic: h.topic, score: s };
    }
    if (worst) rejected.push({ topic: text, similarTo: worst.topic, score: Number(worst.score.toFixed(2)) });
    else {
      kept.push(c);
      keptPrepared.push({ topic: text, p });
    }
  }
  return { kept, rejected };
}

/** Past ideas closest to `idea`, for continuity ("build on, don't repeat"). */
export function relatedIdeas(idea: string, history: IdeaEntry[], k = 4): Array<IdeaEntry & { score: number }> {
  const p = prepare(idea);
  return history
    .filter((h) => h.state !== "dismissed" && h.state !== "queued")
    .map((h) => ({ ...h, score: score(p, prepare(h.topic + " " + h.summary.slice(0, 160))) }))
    .filter((h) => h.score >= RELATED_THRESHOLD)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}

/**
 * Ask for ideas, drop repeats, and ask once more for replacements if too
 * many were dropped. `ask(n, avoid)` must return up to n candidates.
 */
export async function collectNovelIdeas<T>(opts: {
  count: number;
  history: IdeaEntry[];
  getText: (c: T) => string;
  ask: (n: number, avoid: Rejected[]) => Promise<T[]>;
}): Promise<{ ideas: T[]; rejected: Rejected[] }> {
  const { count, history, getText, ask } = opts;
  const first = await ask(count + Math.min(3, Math.ceil(count / 3)), []);
  let { kept, rejected } = filterNovel(first, history, getText);
  if (kept.length < count) {
    const extended: IdeaEntry[] = [
      ...history,
      ...kept.map((k) => ({ topic: getText(k), summary: "", pillar: null, format: null, platforms: [], state: "queued" as const, date: "" })),
    ];
    const second = await ask(count - kept.length + 2, rejected);
    const more = filterNovel(second, extended, getText);
    kept = [...kept, ...more.kept];
    rejected = [...rejected, ...more.rejected];
  }
  return { ideas: kept.slice(0, count), rejected };
}
