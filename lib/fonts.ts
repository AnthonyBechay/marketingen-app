// Google Fonts helpers. Brand fonts are stored as family names; the CSS URL
// is derived from them so users never have to hand-edit a fonts URL.

export type BrandFonts = {
  sans: string; // body font
  heading?: string; // headline font (falls back to sans)
  mono: string; // labels / numbers
  googleFontsUrl: string;
};

const SYSTEM_FONTS = new Set(
  [
    "arial",
    "helvetica",
    "helvetica neue",
    "times",
    "times new roman",
    "georgia",
    "verdana",
    "tahoma",
    "system-ui",
    "-apple-system",
    "sans-serif",
    "serif",
    "monospace",
    "segoe ui",
    "courier new",
  ],
);

export function isSystemFont(family: string) {
  return SYSTEM_FONTS.has(family.trim().toLowerCase());
}

const FULL_WEIGHTS = "400;500;600;700;800";

function familyParam(family: string, weights?: string | null) {
  const name = encodeURIComponent(family.trim()).replace(/%20/g, "+");
  return weights ? `family=${name}:wght@${weights}` : `family=${name}`;
}

/**
 * Build one css2 URL for the given families. Each entry can carry the weight
 * list that is known to work for it (see resolveGoogleFont); otherwise the
 * full 400-800 range is requested, which suits the curated presets.
 */
export function googleFontsUrl(
  families: Array<string | { family: string; weights?: string | null } | undefined | null>,
): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const f of families) {
    if (!f) continue;
    const family = (typeof f === "string" ? f : f.family).trim();
    if (!family || isSystemFont(family) || seen.has(family.toLowerCase())) continue;
    seen.add(family.toLowerCase());
    parts.push(familyParam(family, typeof f === "string" ? FULL_WEIGHTS : f.weights));
  }
  if (!parts.length) return "";
  return `https://fonts.googleapis.com/css2?${parts.join("&")}&display=swap`;
}

/**
 * Check a family against Google Fonts. css2 answers 400 for unknown families
 * or weights the family lacks, so try the full range, then 400/700, then the
 * default. Returns the weight list that worked ("" = default only), or null
 * when the family isn't on Google Fonts.
 */
export async function resolveGoogleFont(family: string): Promise<string | null> {
  if (!family || isSystemFont(family)) return null;
  for (const weights of [FULL_WEIGHTS, "400;700", ""]) {
    try {
      const res = await fetch(`https://fonts.googleapis.com/css2?${familyParam(family, weights)}`, {
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) return weights;
    } catch {
      return null;
    }
  }
  return null;
}

/** Bring older brand records ({sans, mono, googleFontsUrl}) up to date. */
export function normalizeFonts(raw: unknown): BrandFonts {
  const f = (raw ?? {}) as Partial<BrandFonts>;
  const sans = f.sans?.trim() || "Inter";
  const mono = f.mono?.trim() || "JetBrains Mono";
  const heading = f.heading?.trim() || undefined;
  const url = f.googleFontsUrl?.trim() || googleFontsUrl([heading, sans, mono]);
  return { sans, mono, heading, googleFontsUrl: url };
}
