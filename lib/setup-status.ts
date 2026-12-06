import { db } from "@/lib/db";
import { NEUTRAL_COLORS } from "@/lib/defaults";

export type SetupStep = {
  key: "look" | "voice" | "campaign" | "queue" | "accounts" | "post";
  title: string;
  body: string;
  /** What to do on that page, shown when the user is already there. */
  hint: string;
  path: string;
  done: boolean;
  optional?: boolean;
};

/**
 * What a project still needs before generating and publishing works well.
 * Drives the checklist on the overview, the "next step" bar on every
 * project page, the dots on the tabs and the hints on the Generate page.
 */
export async function getSetupStatus(projectId: string): Promise<{ steps: SetupStep[]; complete: boolean }> {
  const [brand, campaign, queued, connections, posts] = await Promise.all([
    db.brand.findUnique({
      where: { projectId },
      select: { voice: true, audience: true, colors: true, logoImageUrl: true, domain: true },
    }),
    db.campaign.findUnique({ where: { projectId }, select: { goal: true } }),
    db.queueItem.count({ where: { projectId, status: "queued" } }),
    db.socialConnection.count({ where: { projectId } }),
    db.post.count({ where: { projectId } }),
  ]);

  const colors = (brand?.colors ?? {}) as Record<string, string>;
  const customColors = Object.entries(NEUTRAL_COLORS).some(([k, v]) => colors[k] && colors[k].toLowerCase() !== v);

  const steps: SetupStep[] = [
    {
      key: "look",
      title: "Set the brand look",
      body: "Paste the client's website and we pull the colors, fonts and logo. Every slide uses them.",
      hint: "Enter the client's website in “Import from the client's website” and click Read website, or upload a logo and pick colors in the tabs below.",
      path: "/brand",
      done: !!brand?.logoImageUrl || customColors,
    },
    {
      key: "voice",
      title: "Describe the voice and audience",
      body: "How the brand talks and who it talks to. The website import drafts both for you.",
      hint: "Open the Voice tab and fill in Voice and Audience (the website import fills them too), then Save brand.",
      path: "/brand",
      done: !!brand?.voice.trim() && !!brand?.audience.trim(),
    },
    {
      key: "campaign",
      title: "Set the campaign goal and pillars",
      body: "What the posts should achieve and the themes to rotate. “Help me build a campaign” drafts it from a short brief.",
      hint: "Click “Help me build a campaign” and describe the goal in a sentence, or fill in the goal and pillars by hand.",
      path: "/campaign",
      // New projects start with generic pillars, so a goal is the signal
      // that the campaign has actually been set up.
      done: !!campaign?.goal.trim(),
    },
    {
      key: "queue",
      title: "Queue some post ideas",
      body: "A backlog the Generate page and “Fill week” pull from. You can also type a fresh idea any time.",
      hint: "Add a few ideas to the queue, or let the AI suggest some.",
      path: "/campaign",
      done: queued > 0 || posts > 0,
      optional: true,
    },
    {
      key: "post",
      title: "Generate your first posts",
      body: "Choose Instagram and/or LinkedIn, how many posts and the format. The AI writes and designs them.",
      hint: "Describe an idea, pick the platforms and settings, then click Generate.",
      path: "/generate",
      done: posts > 0,
    },
    {
      key: "accounts",
      title: "Connect Instagram or LinkedIn",
      body: "Only needed to publish or schedule from the app. You can download posts without it.",
      hint: "Connect the client's Instagram business account or LinkedIn profile/page.",
      path: "/connections",
      done: connections > 0,
      optional: true,
    },
  ];
  return { steps, complete: steps.every((s) => s.done || s.optional) };
}
