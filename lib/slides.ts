// Slide renderer: turns a brand + slide spec into a standalone HTML page that
// Playwright screenshots. Two visual systems share the same slide types:
//
//   instagram — bold: glow orbs, film grain, big tight headlines, swipe cue
//   linkedin  — professional: flat background, accent rule, header with logo
//               and page number, footer with domain, calmer type scale
//
// Every color comes from the brand palette (light and dark backgrounds both
// work) and every text field passes through inlineHtml(), so slides stay on
// brand whatever the AI writes.

import { escapeHtml, inlineHtml } from "./html";
import { normalizeFonts, type BrandFonts } from "./fonts";
import { contrastRatio, luminance } from "./color";

export type BrandColors = {
  bg: string;
  primary: string;
  secondary: string;
  alert: string;
  text: string;
  muted: string;
  dim: string;
};

export type Brand = {
  name: string;
  domain?: string | null;
  logoSvg: string; // contains {size} placeholder
  logoImageUrl?: string | null; // takes precedence over logoSvg if set
  logoTextBefore: string;
  logoTextHighlight: string;
  logoTextAfter: string;
  colors: BrandColors;
  fonts: BrandFonts;
  ctaDefault?: string;
};

export type Platform = "instagram" | "linkedin";
export type SlideSize = "feed" | "square" | "story";

export type RenderOptions = {
  platform?: Platform;
  /** Overrides the per-slide size. Story posts force "story". */
  size?: SlideSize;
  index?: number; // 0-based position in the post
  total?: number;
  rtl?: boolean;
};

// ─── Slide spec types (stored in Post.slidesJson) ─────────────
export type CoverSlide = {
  type: "cover";
  headline: string;
  sub?: string;
  badge?: string;
  stats?: Array<[string, string]>;
  swipe?: boolean;
  size?: SlideSize;
};

export type NumberedSlide = {
  type: "numbered";
  num: number;
  total: number;
  icon?: string;
  accent?: "primary" | "secondary" | "blue" | "green";
  title: string;
  desc: string;
  features: string[];
};

export type ComparisonSlide = {
  type: "comparison";
  title: string;
  bad_label: string;
  bad_value: string;
  bad_detail: string;
  good_label: string;
  good_value: string;
  good_detail: string;
};

export type CtaSlide = {
  type: "cta";
  headline: string;
  sub?: string;
  button?: string;
  size?: SlideSize;
};

export type TerminalSlide = {
  type: "terminal";
  lines: string[];
  headline: string;
  sub: string;
  price_value?: string;
  price_label?: string;
};

export type CaseStudySlide = {
  type: "case_study";
  label: string;
  headline: string;
  body: string;
};

export type FeatureGridSlide = {
  type: "feature_grid";
  label: string;
  headline: string;
  stats?: Array<[string, string, string?]>;
  features?: Array<[string, string, boolean?]>;
  swipe?: boolean;
};

export type QuoteSlide = {
  type: "quote";
  quote: string;
  author: string;
  role?: string;
};

export type BigStatSlide = {
  type: "big_stat";
  value: string;
  label: string;
  context?: string;
};

export type Slide =
  | CoverSlide
  | NumberedSlide
  | ComparisonSlide
  | CtaSlide
  | TerminalSlide
  | CaseStudySlide
  | FeatureGridSlide
  | QuoteSlide
  | BigStatSlide;

export const SLIDE_TYPES = [
  "cover",
  "numbered",
  "comparison",
  "cta",
  "terminal",
  "case_study",
  "feature_grid",
  "quote",
  "big_stat",
] as const;

// ─── Color helpers ─────────────────────────────────────────────
/** Readable text color on top of `color`. */
function onColor(color: string, c: BrandColors): string {
  const candidates = [c.text, c.bg, "#ffffff", "#0b0b0f"];
  return candidates.reduce((best, x) => (contrastRatio(x, color) > contrastRatio(best, color) ? x : best));
}

/** Translucent version of any CSS color. */
const mix = (color: string, pct: number) => `color-mix(in srgb, ${color} ${pct}%, transparent)`;

// ─── Logo ──────────────────────────────────────────────────────
function logoMarkup(brand: Brand, size: number): string {
  if (brand.logoImageUrl) {
    // Logos from websites are often wide wordmarks: fix the height, let the
    // width follow (capped).
    return `<img src="${escapeHtml(brand.logoImageUrl)}" style="height:${size}px;width:auto;max-width:${size * 6}px;object-fit:contain;display:block;" alt="${escapeHtml(brand.name)}"/>`;
  }
  return brand.logoSvg.replace(/\{size\}/g, String(size));
}

function wordmark(brand: Brand): string {
  const { logoTextBefore: a, logoTextHighlight: b, logoTextAfter: c } = brand;
  if (!`${a}${b}${c}`.trim()) return "";
  return `<div class="lt">${escapeHtml(a)}<span>${escapeHtml(b)}</span>${escapeHtml(c)}</div>`;
}

function logoRow(brand: Brand, size: number) {
  return `<div class="lr">${logoMarkup(brand, size)}${wordmark(brand)}</div>`;
}

// ─── Icons (Lucide paths) ──────────────────────────────────────
const ICONS: Record<string, string> = {
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
  user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  sparkle: '<polygon points="12 2 15 9 22 9 17 14 19 21 12 17 5 21 7 14 2 9 9 9 12 2"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  rocket: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09Z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/>',
  cart: '<circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/>',
  trending: '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  dollar: '<line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
  zap: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
  brain: '<path d="M9.5 2A2.5 2.5 0 0 1 12 4.5v15a2.5 2.5 0 0 1-4.96.44A2.5 2.5 0 0 1 4 17.5a2.5 2.5 0 0 1-1.98-3.04 3 3 0 0 1 .14-5.36 2.5 2.5 0 0 1 1.32-4.24A2.5 2.5 0 0 1 6.5 2a2.5 2.5 0 0 1 3 0Z"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/>',
  globe: '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
  phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>',
  heart: '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>',
  star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  mail: '<path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/>',
  map: '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>',
  briefcase: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
  chart: '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>',
  lightbulb: '<path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/>',
  gift: '<polyline points="20 12 20 22 4 22 4 12"/><rect x="2" y="7" width="20" height="5"/><line x1="12" y1="22" x2="12" y2="7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/>',
  leaf: '<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/>',
  home: '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
};

export const ICON_NAMES = Object.keys(ICONS);

// ─── Page shell ────────────────────────────────────────────────
const GRAIN =
  'url("data:image/svg+xml,%3Csvg viewBox=\'0 0 256 256\' xmlns=\'http://www.w3.org/2000/svg\'%3E%3Cfilter id=\'n\'%3E%3CfeTurbulence type=\'fractalNoise\' baseFrequency=\'0.9\' numOctaves=\'4\' stitchTiles=\'stitch\'/%3E%3C/filter%3E%3Crect width=\'100%25\' height=\'100%25\' filter=\'url(%23n)\' opacity=\'0.06\'/%3E%3C/svg%3E")';

const DIMENSIONS: Record<SlideSize, { w: number; h: number }> = {
  feed: { w: 1080, h: 1350 },
  square: { w: 1080, h: 1080 },
  story: { w: 1080, h: 1920 },
};

type Ctx = {
  brand: Brand;
  c: BrandColors;
  fonts: BrandFonts;
  platform: Platform;
  w: number;
  h: number;
  size: SlideSize;
  index: number;
  total: number;
  rtl: boolean;
  /** scale factor relative to the 1350px feed canvas */
  k: number;
  onPrimary: string;
  light: boolean;
};

const px = (ctx: Ctx, n: number) => `${Math.round(n * ctx.k)}px`;

function shell(ctx: Ctx, body: string, opts: { padTop?: number; padBottom?: number } = {}) {
  const { c, fonts, platform, w, h } = ctx;
  const heading = fonts.heading || fonts.sans;
  const pad = platform === "linkedin" ? 88 : 72;
  const padTop = opts.padTop ?? (platform === "linkedin" ? 170 : 72);
  const padBottom = opts.padBottom ?? (platform === "linkedin" ? 150 : 96);
  const ig = platform === "instagram";
  const fontLink = fonts.googleFontsUrl ? `<link href="${escapeHtml(fonts.googleFontsUrl)}" rel="stylesheet">` : "";
  return `<!DOCTYPE html>
<html dir="${ctx.rtl ? "rtl" : "ltr"}"><head><meta charset="UTF-8">
${fontLink}
<style>
*{margin:0;padding:0;box-sizing:border-box;}
body{width:${w}px;height:${h}px;background:${c.bg};color:${c.text};font-family:'${fonts.sans}',system-ui,sans-serif;overflow:hidden;position:relative;-webkit-font-smoothing:antialiased;}
${ig ? `body::after{content:'';position:absolute;inset:0;background:${GRAIN};pointer-events:none;z-index:1;opacity:${ctx.light ? 0.5 : 1};}` : ""}
.c{position:relative;z-index:2;width:100%;height:100%;display:flex;flex-direction:column;padding:${padTop}px ${pad}px ${padBottom}px ${pad}px;overflow:hidden;}
.h{font-family:'${heading}','${fonts.sans}',system-ui,sans-serif;font-weight:${ig ? 800 : 700};color:${c.text};letter-spacing:${ig ? "-0.03em" : "-0.015em"};line-height:${ig ? 1.06 : 1.15};}
.mn{font-family:'${fonts.mono}',ui-monospace,monospace;}
.lbl{font-family:'${fonts.mono}',ui-monospace,monospace;text-transform:uppercase;letter-spacing:0.18em;font-size:${px(ctx, 18)};color:${c.primary};font-weight:600;}
.body{color:${c.muted};line-height:1.55;}
.hl{color:${c.primary};}
.hl2{color:${c.secondary};}
strong{color:${c.text};font-weight:700;}
.orb{position:absolute;border-radius:50%;z-index:0;}
.ob{width:520px;height:520px;background:radial-gradient(circle,${mix(c.primary, ctx.light ? 18 : 22)} 0%,transparent 70%);}
.og{width:440px;height:440px;background:radial-gradient(circle,${mix(c.secondary, ctx.light ? 16 : 20)} 0%,transparent 70%);}
.lr{display:flex;align-items:center;gap:14px;}
.lt{font-family:'${heading}','${fonts.sans}',sans-serif;font-size:${px(ctx, 26)};font-weight:700;color:${c.text};}
.lt span{color:${c.primary};}
.dv{width:88px;height:5px;background:${ig ? `linear-gradient(90deg,${c.primary},${c.secondary})` : c.primary};border-radius:3px;margin:${px(ctx, 28)} 0;}
.bd{display:inline-flex;align-items:center;gap:10px;border-radius:100px;padding:10px 22px;font-family:'${fonts.mono}',monospace;font-size:${px(ctx, 18)};width:fit-content;background:${mix(c.secondary, 12)};border:1px solid ${mix(c.secondary, 35)};color:${c.secondary};}
.dot{width:10px;height:10px;border-radius:50%;background:${c.secondary};}
.card{background:${mix(c.text, ctx.light ? 4 : 5)};border:1px solid ${mix(c.text, ctx.light ? 10 : 12)};border-radius:${ig ? 22 : 12}px;padding:${px(ctx, 36)};}
.card-good{background:${mix(c.secondary, 9)};border-color:${mix(c.secondary, 35)};}
.card-bad{background:${mix(c.alert, 6)};border-color:${mix(c.alert, 25)};}
.btn{display:inline-flex;align-items:center;gap:10px;background:${c.primary};color:${ctx.onPrimary};font-weight:700;border-radius:${ig ? 16 : 8}px;}
.ck{display:flex;flex-direction:column;gap:${px(ctx, 20)};}
.ci{display:flex;align-items:flex-start;gap:16px;font-size:${px(ctx, 26)};color:${c.text};line-height:1.4;}
.cx{width:32px;height:32px;border-radius:${ig ? 9 : 6}px;background:${mix(c.secondary, 16)};display:flex;align-items:center;justify-content:center;flex-shrink:0;color:${c.secondary};font-size:17px;font-weight:700;margin-top:3px;}
/* chrome */
.sw{position:absolute;bottom:44px;${ctx.rtl ? "left" : "right"}:72px;z-index:3;font-family:'${fonts.mono}',monospace;font-size:18px;color:${c.dim};display:flex;align-items:center;gap:8px;}
.dots{position:absolute;bottom:52px;${ctx.rtl ? "right" : "left"}:72px;z-index:3;display:flex;gap:8px;}
.dots i{display:block;width:10px;height:10px;border-radius:5px;background:${mix(c.text, 22)};}
.dots i.on{width:28px;background:${c.primary};}
.li-bar{position:absolute;top:0;left:0;right:0;height:10px;background:${c.primary};z-index:3;}
.li-head{position:absolute;top:58px;left:88px;right:88px;display:flex;align-items:center;justify-content:space-between;z-index:3;}
.li-page{font-family:'${fonts.mono}',monospace;font-size:20px;color:${c.dim};letter-spacing:0.08em;}
.li-foot{position:absolute;bottom:56px;left:88px;right:88px;display:flex;align-items:center;justify-content:space-between;z-index:3;border-top:1px solid ${mix(c.text, 14)};padding-top:24px;font-size:20px;color:${c.dim};}
.li-next{width:52px;height:52px;border-radius:26px;background:${c.primary};color:${ctx.onPrimary};display:flex;align-items:center;justify-content:center;font-size:26px;font-weight:700;}
</style></head><body>${chrome(ctx)}${body}</body></html>`;
}

/** Platform frame: logo, progress, swipe cue, footer. */
function chrome(ctx: Ctx): string {
  const { brand, platform, index, total } = ctx;
  const isLast = index >= total - 1;
  const carousel = total > 1;
  if (platform === "linkedin") {
    const page = carousel
      ? `<div class="li-page">${String(index + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}</div>`
      : "";
    const domain = brand.domain ? escapeHtml(brand.domain.replace(/^https?:\/\//, "").replace(/\/$/, "")) : escapeHtml(brand.name);
    const next = carousel && !isLast ? `<div class="li-next">${ctx.rtl ? "←" : "→"}</div>` : "";
    return `<div class="li-bar"></div><div class="li-head">${logoRow(brand, 44)}${page}</div><div class="li-foot"><div>${domain}</div>${next}</div>`;
  }
  const dots = carousel
    ? `<div class="dots">${Array.from({ length: total }, (_, i) => `<i class="${i === index ? "on" : ""}"></i>`).join("")}</div>`
    : "";
  const swipe = carousel && !isLast ? `<div class="sw">Swipe ${ctx.rtl ? "←" : "→"}</div>` : "";
  return dots + swipe;
}

/** Instagram slides carry the logo inside the layout; LinkedIn has it in the header. */
function igLogo(ctx: Ctx, size = 40) {
  return ctx.platform === "instagram" ? `<div style="margin-bottom:${px(ctx, 36)};">${logoRow(ctx.brand, size)}</div>` : "";
}

function orbs(ctx: Ctx, a: string, b?: string) {
  if (ctx.platform !== "instagram") return "";
  return `<div class="orb ob" style="${a}"></div>${b ? `<div class="orb og" style="${b}"></div>` : ""}`;
}

// ─── Slide builders ────────────────────────────────────────────
function renderCover(ctx: Ctx, s: CoverSlide) {
  const { c } = ctx;
  const story = ctx.size === "story";
  const ig = ctx.platform === "instagram";
  const badge = s.badge ? `<div class="bd" style="margin-bottom:${px(ctx, 28)};"><div class="dot"></div>${inlineHtml(s.badge)}</div>` : "";
  const stats = s.stats?.length
    ? `<div style="display:flex;gap:${px(ctx, 56)};margin-top:${px(ctx, 48)};flex-wrap:wrap;">${s.stats
        .slice(0, 3)
        .map(
          ([v, l]) =>
            `<div><div class="h" style="font-size:${px(ctx, 52)};">${inlineHtml(v)}</div><div class="mn" style="font-size:${px(ctx, 17)};color:${c.dim};text-transform:uppercase;letter-spacing:0.1em;margin-top:6px;">${inlineHtml(l)}</div></div>`,
        )
        .join("")}</div>`
    : "";
  const sub = s.sub
    ? `<div class="dv"></div><div class="body" data-fit style="font-size:${px(ctx, story ? 34 : 32)};max-width:860px;">${inlineHtml(s.sub)}</div>`
    : "";
  const fs = story ? 104 : ig ? 84 : 72;
  const body = `${orbs(ctx, "top:-120px;right:-100px;", "bottom:120px;left:-140px;")}
    <div class="c" style="${story ? "justify-content:center;" : ""}">
      ${igLogo(ctx, 44)}
      <div style="margin-top:${story ? "0" : "auto"};${story ? "" : `margin-bottom:${px(ctx, 24)};`}">
        ${badge}
        <div class="h" data-fit style="font-size:${px(ctx, fs)};">${inlineHtml(s.headline)}</div>
        ${sub}${stats}
      </div>
    </div>`;
  return shell(ctx, body, story ? { padTop: 260, padBottom: 300 } : {});
}

function renderNumbered(ctx: Ctx, s: NumberedSlide) {
  const { c } = ctx;
  const secondary = s.accent === "secondary" || s.accent === "green" || (!s.accent && s.num % 2 === 0);
  const stroke = secondary ? c.secondary : c.primary;
  const iconSvg = ICONS[s.icon ?? ""] ?? ICONS.sparkle;
  const num = String(s.num).padStart(2, "0");
  const total = String(s.total).padStart(2, "0");
  const ig = ctx.platform === "instagram";
  const feats = (s.features ?? []).slice(0, 5);
  const body = `
    ${ig ? `<div class="h" style="position:absolute;top:24px;right:56px;font-size:${px(ctx, 200)};color:${mix(c.primary, 7)};z-index:0;">${num}</div>` : ""}
    ${orbs(ctx, `top:${80 + s.num * 30}px;${s.num % 2 ? "right" : "left"}:-140px;`)}
    <div class="c" style="justify-content:center;">
      <div class="lbl" style="margin-bottom:${px(ctx, 24)};">${num} / ${total}</div>
      <div style="width:${px(ctx, 92)};height:${px(ctx, 92)};border-radius:${ig ? 22 : 12}px;background:${mix(stroke, 13)};border:1px solid ${mix(stroke, 30)};display:flex;align-items:center;justify-content:center;margin-bottom:${px(ctx, 36)};">
        <svg width="${Math.round(42 * ctx.k)}" height="${Math.round(42 * ctx.k)}" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${iconSvg}</svg>
      </div>
      <div class="h" data-fit style="font-size:${px(ctx, ig ? 58 : 52)};margin-bottom:${px(ctx, 22)};">${inlineHtml(s.title)}</div>
      <div class="body" data-fit style="font-size:${px(ctx, 31)};max-width:880px;">${inlineHtml(s.desc)}</div>
      ${feats.length ? `<div class="ck" style="margin-top:${px(ctx, 56)};">${feats.map((f) => `<div class="ci"><div class="cx">✓</div><div>${inlineHtml(f)}</div></div>`).join("")}</div>` : ""}
    </div>`;
  return shell(ctx, body);
}

function renderComparison(ctx: Ctx, s: ComparisonSlide) {
  const { c } = ctx;
  const body = `
    ${orbs(ctx, "bottom:-160px;right:-120px;")}
    <div class="c">
      ${igLogo(ctx, 36)}
      <div style="margin:auto 0;">
      <div class="h" data-fit style="font-size:${px(ctx, 58)};margin-bottom:${px(ctx, 44)};">${inlineHtml(s.title)}</div>
      <div style="display:flex;flex-direction:column;gap:${px(ctx, 32)};">
        <div class="card card-bad">
          <div class="lbl" style="color:${c.alert};margin-bottom:12px;">${inlineHtml(s.bad_label)}</div>
          <div class="h" style="font-size:${px(ctx, 54)};color:${c.dim};text-decoration:line-through;text-decoration-thickness:3px;text-decoration-color:${mix(c.alert, 60)};">${inlineHtml(s.bad_value)}</div>
          <div class="body" data-fit style="font-size:${px(ctx, 24)};margin-top:10px;color:${c.dim};">${inlineHtml(s.bad_detail)}</div>
        </div>
        <div class="card card-good">
          <div class="lbl" style="color:${c.secondary};margin-bottom:12px;">${inlineHtml(s.good_label)}</div>
          <div class="h" style="font-size:${px(ctx, 58)};">${inlineHtml(s.good_value)}</div>
          <div class="body" data-fit style="font-size:${px(ctx, 24)};margin-top:10px;">${inlineHtml(s.good_detail)}</div>
        </div>
      </div>
      </div>
    </div>`;
  return shell(ctx, body);
}

function renderCta(ctx: Ctx, s: CtaSlide) {
  const { c, brand } = ctx;
  const story = ctx.size === "story";
  const button = s.button || brand.ctaDefault || "Learn more →";
  const sub = s.sub ? `<div class="body" data-fit style="font-size:${px(ctx, 30)};margin-bottom:${px(ctx, 48)};max-width:760px;">${inlineHtml(s.sub)}</div>` : "";
  const ig = ctx.platform === "instagram";
  const body = `
    ${orbs(ctx, "top:-140px;left:50%;transform:translateX(-50%);width:600px;height:600px;", "bottom:-100px;right:-80px;")}
    <div class="c" style="justify-content:center;align-items:center;text-align:center;">
      <div style="margin-bottom:${px(ctx, 52)};">${logoMarkup(brand, ig ? 64 : 56)}</div>
      <div class="h" data-fit style="font-size:${px(ctx, story ? 80 : ig ? 70 : 62)};margin-bottom:${px(ctx, 26)};max-width:900px;">${inlineHtml(s.headline)}</div>
      ${sub}
      <div class="btn" style="font-size:${px(ctx, 30)};padding:${px(ctx, 24)} ${px(ctx, 56)};">${inlineHtml(button)}</div>
      ${ig ? `<div class="mn" style="font-size:${px(ctx, 20)};margin-top:${px(ctx, 22)};color:${c.dim};">${escapeHtml(brand.domain || brand.name)}</div>` : ""}
    </div>`;
  return shell(ctx, body, story ? { padTop: 260, padBottom: 300 } : {});
}

function renderTerminal(ctx: Ctx, s: TerminalSlide) {
  const { c, brand } = ctx;
  // Terminal output is mono text; allow only escaped content plus simple highlights.
  const lines = s.lines.slice(0, 10).map((l) => inlineHtml(l)).join("<br>");
  const price = s.price_value
    ? `<div style="display:flex;align-items:baseline;gap:12px;margin-top:${px(ctx, 40)};">
        <span class="h" style="font-size:${px(ctx, 64)};color:${c.secondary};">${inlineHtml(s.price_value)}</span>
        <span class="mn" style="font-size:${px(ctx, 20)};color:${c.dim};text-transform:uppercase;letter-spacing:1px;">${inlineHtml(s.price_label ?? "starting at")}</span>
      </div>`
    : "";
  const body = `
    ${orbs(ctx, "bottom:80px;right:-120px;")}
    <div class="c" style="justify-content:center;">
      ${igLogo(ctx, 36)}
      <div style="background:#0d1117;border:1px solid #21262d;border-radius:16px;overflow:hidden;margin-bottom:${px(ctx, 48)};">
        <div style="display:flex;align-items:center;gap:8px;padding:14px 18px;background:#161b22;border-bottom:1px solid #21262d;">
          <div style="width:12px;height:12px;border-radius:50%;background:#ff5f57;"></div>
          <div style="width:12px;height:12px;border-radius:50%;background:#ffbd2e;"></div>
          <div style="width:12px;height:12px;border-radius:50%;background:#28ca41;"></div>
        </div>
        <div class="mn" style="padding:24px;font-size:${px(ctx, 21)};line-height:1.9;color:#c9d1d9;">${lines}</div>
      </div>
      <div class="h" data-fit style="font-size:${px(ctx, 72)};margin-bottom:${px(ctx, 26)};">${inlineHtml(s.headline)}</div>
      <div class="body" data-fit style="font-size:${px(ctx, 30)};max-width:860px;">${inlineHtml(s.sub)}</div>
      ${price}
      <div style="margin-top:${px(ctx, 40)};"><div class="btn" style="font-size:${px(ctx, 26)};padding:18px 38px;">${inlineHtml(brand.ctaDefault || "Learn more →")}</div></div>
    </div>`;
  const story = ctx.size === "story";
  return shell(ctx, body, story ? { padTop: 240, padBottom: 280 } : {});
}

function renderCaseStudy(ctx: Ctx, s: CaseStudySlide) {
  const body = `
    ${orbs(ctx, "top:-100px;right:-140px;")}
    <div class="c">
      ${igLogo(ctx, 36)}
      <div class="lbl" style="margin-bottom:${px(ctx, 18)};">${inlineHtml(s.label)}</div>
      <div class="h" data-fit style="font-size:${px(ctx, ctx.platform === "instagram" ? 60 : 54)};margin-bottom:${px(ctx, 36)};">${inlineHtml(s.headline)}</div>
      <div class="body" data-fit style="font-size:${px(ctx, 31)};line-height:1.6;max-width:880px;">${inlineHtml(s.body)}</div>
    </div>`;
  return shell(ctx, body);
}

function renderFeatureGrid(ctx: Ctx, s: FeatureGridSlide) {
  const { c } = ctx;
  const statColors = [c.primary, c.secondary, c.text, c.primary];
  const stats = s.stats?.length
    ? `<div style="display:grid;grid-template-columns:1fr 1fr;gap:${px(ctx, 22)};margin-top:${px(ctx, 32)};">${s.stats
        .slice(0, 4)
        .map(
          ([v, l], i) =>
            `<div class="card" style="text-align:center;padding:${px(ctx, 30)};"><div class="h" style="font-size:${px(ctx, 50)};color:${statColors[i % 4]};">${inlineHtml(v)}</div><div class="mn" style="font-size:${px(ctx, 15)};color:${c.dim};text-transform:uppercase;letter-spacing:0.1em;margin-top:6px;">${inlineHtml(l)}</div></div>`,
        )
        .join("")}</div>`
    : "";
  const feats = s.features?.length
    ? `<div style="display:grid;grid-template-columns:1fr 1fr;gap:${px(ctx, 20)};margin-top:${px(ctx, 22)};">${s.features
        .slice(0, 4)
        .map(
          ([t, d, hi]) =>
            `<div class="card ${hi ? "card-good" : ""}" style="padding:${px(ctx, 28)};"><div class="h" style="font-size:${px(ctx, 24)};margin-bottom:8px;letter-spacing:0;">${inlineHtml(t)}</div><div class="body" style="font-size:${px(ctx, 19)};line-height:1.45;">${inlineHtml(d)}</div></div>`,
        )
        .join("")}</div>`
    : "";
  const body = `
    ${orbs(ctx, "bottom:80px;left:-120px;")}
    <div class="c" style="justify-content:center;">
      <div class="lbl" style="margin-bottom:${px(ctx, 16)};">${inlineHtml(s.label)}</div>
      <div class="h" data-fit style="font-size:${px(ctx, 54)};margin-bottom:${px(ctx, 12)};">${inlineHtml(s.headline)}</div>
      ${stats}${feats}
    </div>`;
  return shell(ctx, body);
}

function renderQuote(ctx: Ctx, s: QuoteSlide) {
  const { c } = ctx;
  const ig = ctx.platform === "instagram";
  const body = `
    ${orbs(ctx, "top:-120px;left:-120px;", "bottom:-80px;right:-100px;")}
    <div class="c" style="justify-content:center;">
      <div class="h" style="font-size:${px(ctx, 220)};line-height:0.8;color:${mix(c.primary, ig ? 60 : 45)};margin-bottom:-${px(ctx, 30)};">“</div>
      <div class="h" data-fit style="font-size:${px(ctx, ig ? 56 : 48)};font-weight:${ig ? 700 : 600};line-height:1.25;letter-spacing:-0.01em;">${inlineHtml(s.quote)}</div>
      <div style="display:flex;align-items:center;gap:18px;margin-top:${px(ctx, 48)};">
        <div style="width:56px;height:4px;background:${c.primary};border-radius:2px;"></div>
        <div>
          <div style="font-size:${px(ctx, 26)};font-weight:700;color:${c.text};">${inlineHtml(s.author)}</div>
          ${s.role ? `<div class="body" style="font-size:${px(ctx, 21)};">${inlineHtml(s.role)}</div>` : ""}
        </div>
      </div>
    </div>`;
  return shell(ctx, body);
}

function renderBigStat(ctx: Ctx, s: BigStatSlide) {
  const { c } = ctx;
  const ig = ctx.platform === "instagram";
  const body = `
    ${orbs(ctx, "top:20%;left:50%;transform:translateX(-50%);width:700px;height:700px;")}
    <div class="c" style="justify-content:center;">
      ${igLogo(ctx, 36)}
      <div class="h" data-fit style="font-size:${px(ctx, ig ? 230 : 190)};line-height:0.95;color:${c.primary};letter-spacing:-0.04em;">${inlineHtml(s.value)}</div>
      <div class="h" data-fit style="font-size:${px(ctx, 46)};margin-top:${px(ctx, 28)};">${inlineHtml(s.label)}</div>
      ${s.context ? `<div class="dv"></div><div class="body" data-fit style="font-size:${px(ctx, 28)};max-width:820px;">${inlineHtml(s.context)}</div>` : ""}
    </div>`;
  return shell(ctx, body);
}

// ─── Entry point ──────────────────────────────────────────────
function slideSize(slide: Slide, opts: RenderOptions): SlideSize {
  if (opts.size === "story") return "story";
  if ((slide.type === "cover" || slide.type === "cta") && slide.size === "story") return "story";
  if (slide.type === "terminal" && !opts.size) return "story";
  return opts.size ?? "feed";
}

export function renderSlide(
  brand: Brand,
  slide: Slide,
  opts: RenderOptions = {},
): { w: number; h: number; html: string } {
  const size = slideSize(slide, opts);
  const { w, h } = DIMENSIONS[size];
  const c = brand.colors;
  const ctx: Ctx = {
    brand,
    c,
    fonts: normalizeFonts(brand.fonts),
    platform: opts.platform ?? "instagram",
    w,
    h,
    size,
    index: opts.index ?? 0,
    total: opts.total ?? 1,
    rtl: !!opts.rtl,
    k: size === "square" ? 0.86 : 1,
    onPrimary: onColor(c.primary, c),
    light: luminance(c.bg) > 0.4,
  };
  let html: string;
  switch (slide.type) {
    case "cover":
      html = renderCover(ctx, slide);
      break;
    case "numbered":
      html = renderNumbered(ctx, slide);
      break;
    case "comparison":
      html = renderComparison(ctx, slide);
      break;
    case "cta":
      html = renderCta(ctx, slide);
      break;
    case "terminal":
      html = renderTerminal(ctx, slide);
      break;
    case "case_study":
      html = renderCaseStudy(ctx, slide);
      break;
    case "feature_grid":
      html = renderFeatureGrid(ctx, slide);
      break;
    case "quote":
      html = renderQuote(ctx, slide);
      break;
    case "big_stat":
      html = renderBigStat(ctx, slide);
      break;
    default:
      html = renderCaseStudy(ctx, {
        type: "case_study",
        label: "",
        headline: "Unsupported slide",
        body: `Slide type "${escapeHtml((slide as { type?: string }).type)}" is not supported.`,
      });
  }
  return { w, h, html };
}
