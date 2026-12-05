import { db } from "@/lib/db";

export type SetupStep = {
  key: "brand" | "campaign" | "queue" | "accounts" | "post";
  title: string;
  body: string;
  path: string;
  done: boolean;
  optional?: boolean;
};

/**
 * What a project still needs before generating and publishing works well.
 * Drives the checklist on the overview and the hints on the Generate page.
 */
export async function getSetupStatus(projectId: string): Promise<{ steps: SetupStep[]; complete: boolean }> {
  const [brand, campaign, queued, connections, posts] = await Promise.all([
    db.brand.findUnique({ where: { projectId }, select: { voice: true, audience: true } }),
    db.campaign.findUnique({ where: { projectId }, select: { goal: true } }),
    db.queueItem.count({ where: { projectId } }),
    db.socialConnection.count({ where: { projectId } }),
    db.post.count({ where: { projectId } }),
  ]);

  const steps: SetupStep[] = [
    {
      key: "brand",
      title: "Describe your brand",
      body: "Voice and audience shape every post. Colors and logo style the slides. \"Fill from a vibe\" does it in one click.",
      path: "/brand",
      done: !!brand?.voice.trim() && !!brand?.audience.trim(),
    },
    {
      key: "campaign",
      title: "Set your campaign goal and pillars",
      body: "What you want posts to achieve and the themes you rotate through. \"Help me build a campaign\" drafts both from a short brief.",
      path: "/campaign",
      // New projects start with generic pillars, so a goal is the signal
      // that the campaign has actually been set up.
      done: !!campaign?.goal.trim(),
    },
    {
      key: "queue",
      title: "Queue some post ideas",
      body: "Generate pulls the next idea from this list. You can also type a fresh idea any time.",
      path: "/campaign",
      done: queued > 0 || posts > 0,
      optional: true,
    },
    {
      key: "accounts",
      title: "Connect Instagram or LinkedIn",
      body: "Needed only to publish or schedule from the app. You can still generate and download without it.",
      path: "/connections",
      done: connections > 0,
      optional: true,
    },
    {
      key: "post",
      title: "Generate your first post",
      body: "The AI writes the caption and slides, then renders the images.",
      path: "/generate",
      done: posts > 0,
    },
  ];
  return { steps, complete: steps.every((s) => s.done) };
}
