"use client";
import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Sparkles, ArrowRight, ListOrdered, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { generateFromIdeaAction, generateFromQueueAction } from "./actions";

// The server action is a single request, so these stages are approximate:
// they move on a timer to show the work is progressing, not real events.
const STAGES = [
  { after: 0, label: "Writing the caption and slides" },
  { after: 25, label: "Rendering slide images" },
  { after: 45, label: "Uploading and saving" },
  { after: 75, label: "Almost done, long carousels take a bit longer" },
];

function useElapsed(running: boolean) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!running) {
      setSeconds(0);
      return;
    }
    const started = Date.now();
    const id = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(id);
  }, [running]);
  return seconds;
}

export function GenerateForm({
  slug,
  nextQueue,
}: {
  slug: string;
  nextQueue: Array<{ id: string; topic: string; pillar: string | null }>;
}) {
  const [idea, setIdea] = useState("");
  const [pending, startTransition] = useTransition();
  const elapsed = useElapsed(pending);
  const stage = [...STAGES].reverse().find((s) => elapsed >= s.after) ?? STAGES[0];

  function run(action: () => Promise<{ error?: string } | undefined | void>) {
    startTransition(async () => {
      const res = await action();
      // Success redirects to the new post, so any return is an error.
      if (res && "error" in res && res.error) toast.error(res.error, { duration: 10000 });
    });
  }

  if (pending) {
    return (
      <div className="card-surface p-10 text-center space-y-4" aria-live="polite">
        <Loader2 className="w-8 h-8 mx-auto animate-spin text-accent" />
        <div className="font-medium">{stage.label}…</div>
        <div className="text-xs font-mono text-muted-foreground">{elapsed}s · usually 30–90 seconds</div>
        <p className="text-xs text-muted-foreground">Keep this tab open. You&apos;ll be taken to the post when it&apos;s ready.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="card-surface p-6 space-y-4">
        <div className="flex items-start gap-4">
          <div className="w-10 h-10 rounded-xl bg-accent/15 border border-accent/30 flex items-center justify-center flex-shrink-0">
            <Sparkles className="w-5 h-5 text-accent" />
          </div>
          <div className="flex-1">
            <h3 className="font-semibold mb-1">Describe an idea</h3>
            <p className="text-sm text-muted-foreground">
              A sentence or two is enough. The AI also looks at your recent posts so it doesn&apos;t repeat an angle.
            </p>
          </div>
        </div>
        <div className="pl-14 space-y-3">
          <Textarea
            rows={4}
            placeholder="e.g. Why every business needs a CRM in 2026, aimed at SMB owners still using spreadsheets"
            value={idea}
            onChange={(e) => setIdea(e.target.value)}
          />
          <Button onClick={() => run(() => generateFromIdeaAction(slug, idea))} disabled={idea.trim().length < 3}>
            <Sparkles className="w-4 h-4" /> Generate post
          </Button>
        </div>
      </div>

      <div className="card-surface p-6 space-y-4">
        <div className="flex items-start gap-4">
          <div className="w-10 h-10 rounded-xl bg-secondary flex items-center justify-center flex-shrink-0">
            <ListOrdered className="w-5 h-5" />
          </div>
          <div className="flex-1">
            <h3 className="font-semibold mb-1">Or use the next idea from your queue</h3>
            <p className="text-sm text-muted-foreground">
              Takes the top idea from{" "}
              <Link href={`/app/${slug}/campaign`} className="underline">
                Campaign &amp; ideas
              </Link>{" "}
              and removes it from the queue once the post is created.
            </p>
          </div>
        </div>
        {nextQueue.length > 0 ? (
          <>
            <div className="space-y-2 pl-14">
              {nextQueue.map((q, i) => (
                <div key={q.id} className={`flex items-center gap-3 text-sm ${i === 0 ? "font-medium" : "text-muted-foreground"}`}>
                  <span className="font-mono text-xs text-muted-foreground w-6">{i === 0 ? "next" : `#${i + 1}`}</span>
                  <span className="flex-1 truncate">{q.topic}</span>
                  {q.pillar && <Badge variant="outline">{q.pillar}</Badge>}
                </div>
              ))}
            </div>
            <div className="pl-14">
              <Button variant="outline" onClick={() => run(() => generateFromQueueAction(slug))}>
                Generate from “{nextQueue[0].topic.slice(0, 40)}
                {nextQueue[0].topic.length > 40 ? "…" : ""}” <ArrowRight className="w-4 h-4" />
              </Button>
            </div>
          </>
        ) : (
          <p className="pl-14 text-sm text-muted-foreground">
            Your queue is empty.{" "}
            <Link href={`/app/${slug}/campaign`} className="underline">
              Add ideas or let the AI suggest some
            </Link>
            .
          </p>
        )}
      </div>
    </div>
  );
}
