"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireProject } from "@/lib/auth";
import { r2KeyForLogo, uploadObject } from "@/lib/r2";
import { generateStructured } from "@/lib/anthropic";
import { extractBrandFromWebsite, UnsafeUrlError, type WebsiteBrandKit } from "@/lib/brand-extract";
import { renderSlideImage } from "@/lib/render";
import { googleFontsUrl, normalizeFonts } from "@/lib/fonts";
import type { Brand, Slide } from "@/lib/slides";

const hexColor = z
  .string()
  .trim()
  .regex(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i, "Colors must be hex values like #1a2b3c")
  .transform((v) => (v.length === 4 ? `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}` : v).toLowerCase());

const colorsSchema = z.object({
  bg: hexColor,
  primary: hexColor,
  secondary: hexColor,
  alert: hexColor,
  text: hexColor,
  muted: hexColor,
  dim: hexColor,
});

const fontsSchema = z.object({
  sans: z.string().trim().min(1).max(60),
  heading: z.string().trim().max(60).optional(),
  mono: z.string().trim().min(1).max(60),
  googleFontsUrl: z
    .string()
    .trim()
    .refine((v) => v === "" || v.startsWith("https://fonts.googleapis.com/"), "The fonts URL must be a Google Fonts URL")
    .optional(),
});

const brandSchema = z.object({
  name: z.string().min(1).max(64),
  tagline: z.string().max(200).optional(),
  domain: z.string().max(120).optional(),
  logoSvg: z.string().min(20).max(60000),
  logoImageUrl: z.string().url().nullable().optional(),
  logoTextBefore: z.string().max(32),
  logoTextHighlight: z.string().max(32),
  logoTextAfter: z.string().max(32),
  colors: colorsSchema,
  fonts: fontsSchema,
  voice: z.string().max(2000),
  audience: z.string().max(2000),
  anchors: z.record(z.string(), z.string()),
  hashtagPool: z.array(z.string()).max(40),
  ctaDefault: z.string().max(80),
});

export async function saveBrandAction(slug: string, data: unknown) {
  const { project } = await requireProject(slug);
  const parsed = brandSchema.safeParse(data);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid brand data" };
  }
  const fonts = {
    ...parsed.data.fonts,
    heading: parsed.data.fonts.heading || undefined,
    googleFontsUrl:
      parsed.data.fonts.googleFontsUrl ||
      googleFontsUrl([parsed.data.fonts.heading, parsed.data.fonts.sans, parsed.data.fonts.mono]),
  };
  await db.brand.update({
    where: { projectId: project.id },
    data: { ...parsed.data, fonts },
  });
  revalidatePath(`/app/${slug}`, "layout");
  return { ok: true };
}

const ALLOWED_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/svg+xml",
  "image/webp",
]);
const MAX_LOGO_BYTES = 2 * 1024 * 1024; // 2 MB

function extFromMime(mime: string): string {
  if (mime === "image/svg+xml") return "svg";
  if (mime === "image/jpeg" || mime === "image/jpg") return "jpg";
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  return "png";
}

/**
 * Upload a logo file to R2 and update the project's brand record.
 * Returns the new public URL on success.
 */
export async function uploadLogoAction(slug: string, formData: FormData) {
  const { user, project } = await requireProject(slug);
  const file = formData.get("logo");
  if (!(file instanceof File)) return { error: "No file provided" };
  if (!ALLOWED_MIME.has(file.type)) {
    return { error: `Unsupported file type: ${file.type}. Use PNG, JPG, SVG, or WebP.` };
  }
  if (file.size > MAX_LOGO_BYTES) {
    return { error: `File too large (max ${MAX_LOGO_BYTES / 1024 / 1024} MB).` };
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const key = r2KeyForLogo(user.id, project.id, extFromMime(file.type));
  const url = await uploadObject(key, buffer, file.type, "public, max-age=86400");

  await db.brand.update({
    where: { projectId: project.id },
    data: { logoImageUrl: url },
  });

  revalidatePath(`/app/${slug}/brand`);
  return { ok: true, url };
}

/** Clear the uploaded logo so the inline SVG is used again. */
export async function removeLogoAction(slug: string) {
  const { project } = await requireProject(slug);
  await db.brand.update({
    where: { projectId: project.id },
    data: { logoImageUrl: null },
  });
  revalidatePath(`/app/${slug}/brand`);
  return { ok: true };
}

// ─── AI fill brand from a vibe brief ──────────────────────────────
//
// User describes the vibe ("dark fintech, serious, electric blue accent",
// or "warm food blog, earthy, hand-crafted"). AI returns a complete
// brand-fill payload — colors, voice, audience, anchors, hashtags, CTA.
// The user chooses which sections to apply.

const aiBrandFillSchema = z.object({
  colors: z
    .object({
      bg: z.string(),
      primary: z.string(),
      secondary: z.string(),
      alert: z.string(),
      text: z.string(),
      muted: z.string(),
      dim: z.string(),
    })
    .optional(),
  voice: z.string().optional(),
  audience: z.string().optional(),
  anchors: z.array(z.object({ key: z.string(), value: z.string() })).optional(),
  hashtagPool: z.array(z.string()).optional(),
  ctaDefault: z.string().optional(),
  rationale: z.string().optional(),
});

// anchors come back from the AI as [{key, value}] (structured outputs can't
// express free-form records) and are handed to the form as a record.
export type AiBrandFill = Omit<z.infer<typeof aiBrandFillSchema>, "anchors"> & {
  anchors?: Record<string, string>;
};

export async function aiFillBrandAction(
  slug: string,
  vibe: string,
): Promise<{ ok: true; data: AiBrandFill } | { error: string }> {
  if (!vibe.trim() || vibe.length > 2000) {
    return { error: "Describe the vibe (1-2000 characters)" };
  }
  const { project } = await requireProject(slug);
  const brand = await db.brand.findUnique({ where: { projectId: project.id } });
  if (!brand) return { error: "Brand not found" };

  const system = `You are a brand-identity assistant. Given a free-form vibe description for "${brand.name}", produce a complete brand-fill JSON.

OUTPUT — fill in the response schema:
{
  "colors": {
    "bg": "#hex (the slide background — usually dark for legibility, but match the vibe)",
    "primary": "#hex (main accent, vibrant)",
    "secondary": "#hex (second accent — picks emphasis variation)",
    "alert": "#hex (warning / bad-side. Usually red/orange)",
    "text": "#hex (text on bg — high contrast)",
    "muted": "#hex (secondary text)",
    "dim": "#hex (lowest emphasis)"
  },
  "voice": "2-4 sentence description of how the brand talks. Include things to AVOID.",
  "audience": "Who you're talking to: industry, role, region, what tools they use, what they care about.",
  "anchors": [
    {"key": "key_in_snake_case", "value": "value with number ($1,000)"},
    ...4-6 entries with concrete numbers/value props if the vibe implies them
  ],
  "hashtagPool": ["#Tag1", "#Tag2", ...8-12 relevant tags mixing branded + niche + region],
  "ctaDefault": "Short button copy ending with arrow →",
  "rationale": "1-2 sentence explanation of the choices for the user"
}

Pick ONLY hex colors that work together. The bg should give 7+ contrast ratio against text. The primary/secondary pair should look intentional, not random.

If the vibe doesn't imply pricing anchors or specific hashtags, still propose sensible defaults — the user can edit.`;

  try {
    const parsed = await generateStructured({
      system,
      user: `Vibe:\n\n${vibe}\n\nGenerate the brand fill.`,
      schema: aiBrandFillSchema,
      maxTokens: 8000,
    });
    const { anchors, ...rest } = parsed;
    return {
      ok: true,
      data: {
        ...rest,
        anchors: anchors ? Object.fromEntries(anchors.map((a) => [a.key, a.value])) : undefined,
      },
    };
  } catch (e) {
    return { error: `AI fill failed: ${(e as Error).message}` };
  }
}

// ─── Import brand from a website ──────────────────────────────────

export async function extractBrandFromWebsiteAction(
  slug: string,
  website: string,
): Promise<{ ok: true; data: WebsiteBrandKit } | { error: string }> {
  if (!website.trim() || website.length > 300) return { error: "Enter the website address." };
  if (!process.env.ANTHROPIC_API_KEY) {
    return { error: "ANTHROPIC_API_KEY is not set on the server. Add it to .env (locally) or Coolify, then restart." };
  }
  const { user, project } = await requireProject(slug);
  const brand = await db.brand.findUnique({ where: { projectId: project.id }, select: { name: true } });
  try {
    const data = await extractBrandFromWebsite({
      website,
      brandName: brand?.name ?? project.name,
      userId: user.id,
      projectId: project.id,
    });
    return { ok: true, data };
  } catch (e) {
    if (e instanceof UnsafeUrlError) return { error: e.message };
    const msg = (e as Error).message ?? "unknown error";
    if (/net::|Timeout|timeout/.test(msg)) {
      return { error: "Couldn't load that website (it timed out or refused the connection). Check the address and try again." };
    }
    console.error("[brand-extract]", e);
    return { error: `Couldn't read the website: ${msg}` };
  }
}

// ─── Live preview of slides with the (unsaved) brand ──────────────

const previewSlides: Slide[] = [
  {
    type: "cover",
    headline: "Your next post,<br><span class=\"hl\">on brand</span>",
    sub: "Colors, fonts and logo come straight from your brand settings.",
    badge: "Preview",
  },
  {
    type: "numbered",
    num: 1,
    total: 3,
    icon: "target",
    title: "One clear idea per slide",
    desc: "Short copy, strong hierarchy and your palette on every slide.",
    features: ["Brand colors", "Brand fonts", "Logo on every slide"],
  },
];

export async function previewBrandSlidesAction(
  slug: string,
  data: unknown,
): Promise<{ ok: true; images: Array<{ platform: string; src: string }> } | { error: string }> {
  await requireProject(slug);
  const parsed = brandSchema.safeParse(data);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid brand data" };
  const b = parsed.data;
  const brand: Brand = {
    name: b.name,
    domain: b.domain,
    logoSvg: b.logoSvg,
    logoImageUrl: b.logoImageUrl,
    logoTextBefore: b.logoTextBefore,
    logoTextHighlight: b.logoTextHighlight,
    logoTextAfter: b.logoTextAfter,
    colors: b.colors,
    fonts: normalizeFonts({
      ...b.fonts,
      googleFontsUrl: b.fonts.googleFontsUrl || googleFontsUrl([b.fonts.heading, b.fonts.sans, b.fonts.mono]),
    }),
    ctaDefault: b.ctaDefault,
  };
  try {
    const jobs = [
      { platform: "instagram" as const, slide: previewSlides[0], index: 0 },
      { platform: "instagram" as const, slide: previewSlides[1], index: 1 },
      { platform: "linkedin" as const, slide: previewSlides[0], index: 0 },
      { platform: "linkedin" as const, slide: previewSlides[1], index: 1 },
    ];
    const images = await Promise.all(
      jobs.map(async (j) => {
        const buf = await renderSlideImage(brand, j.slide, { platform: j.platform, index: j.index, total: 3 }, "jpeg");
        return { platform: j.platform, src: `data:image/jpeg;base64,${buf.toString("base64")}` };
      }),
    );
    return { ok: true, images };
  } catch (e) {
    return { error: `Preview failed: ${(e as Error).message}` };
  }
}
