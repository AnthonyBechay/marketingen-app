// Generation settings shared by the Generate form (client) and the
// generation job runner (server). Keep this file free of server imports.

import { z } from "zod";

export const PLATFORM_IDS = ["instagram", "linkedin"] as const;
export type PlatformId = (typeof PLATFORM_IDS)[number];

export const FORMATS = {
  auto: "Let the AI choose",
  single: "Single image",
  carousel: "Carousel",
  story: "Story (9:16)",
  "case-study": "Case study carousel",
  text: "Text only (LinkedIn)",
} as const;

export const TONES = {
  brand: "Brand voice",
  professional: "Professional",
  friendly: "Friendly",
  bold: "Bold",
  educational: "Educational",
  storytelling: "Storytelling",
  playful: "Playful",
  inspirational: "Inspirational",
} as const;

export const CAPTION_LENGTHS = {
  short: "Short",
  medium: "Medium",
  long: "Long",
} as const;

export const EMOJI_LEVELS = {
  none: "None",
  few: "A few",
  many: "Plenty",
} as const;

export const SIZES = {
  feed: "Portrait 4:5",
  square: "Square 1:1",
} as const;

export const generationOptionsSchema = z.object({
  format: z.enum(Object.keys(FORMATS) as [keyof typeof FORMATS, ...Array<keyof typeof FORMATS>]).default("auto"),
  slideCount: z.number().int().min(3).max(10).default(6),
  tone: z.enum(Object.keys(TONES) as [keyof typeof TONES, ...Array<keyof typeof TONES>]).default("brand"),
  captionLength: z.enum(["short", "medium", "long"]).default("medium"),
  hashtags: z.number().int().min(0).max(15).nullable().default(null), // null = platform default
  emojis: z.enum(["none", "few", "many"]).nullable().default(null), // null = platform default
  cta: z.string().max(80).default(""),
  pillar: z.string().max(80).default(""),
  language: z.string().max(40).default("English"),
  size: z.enum(["feed", "square"]).default("feed"),
  extra: z.string().max(1000).default(""),
});
export type GenerationOptions = z.infer<typeof generationOptionsSchema>;

export const generationRequestSchema = z.object({
  source: z.enum(["idea", "queue"]),
  idea: z.string().max(2000).default(""),
  count: z.number().int().min(1).max(10),
  platforms: z.array(z.enum(PLATFORM_IDS)).min(1).max(2),
  options: generationOptionsSchema,
});
export type GenerationRequest = z.infer<typeof generationRequestSchema>;

export const DEFAULT_OPTIONS: GenerationOptions = generationOptionsSchema.parse({});

/** Per-platform defaults when the user leaves a setting on "auto". */
export const PLATFORM_DEFAULTS: Record<PlatformId, { hashtags: number; emojis: "none" | "few" | "many" }> = {
  instagram: { hashtags: 8, emojis: "few" },
  linkedin: { hashtags: 3, emojis: "none" },
};

export const MAX_POSTS_PER_RUN = 12;

const RTL_LANGS = /arab|hebrew|farsi|persian|urdu|عرب/i;
export const isRtlLanguage = (lang: string) => RTL_LANGS.test(lang);
