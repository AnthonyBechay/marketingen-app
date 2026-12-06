// Read a client's website and turn it into a brand kit: palette, fonts,
// logo, plus voice/audience suggestions.
//
// 1. Load the site in headless Chromium (every request is checked against
//    the SSRF guard), measure the colors actually painted on screen, the
//    fonts in use and the logo candidates, and take a screenshot.
// 2. Claude looks at the screenshot plus those measurements and maps them
//    onto the brand's palette roles, picks fonts and writes voice/audience.
// 3. We fix contrast programmatically, resolve fonts against Google Fonts
//    and copy the chosen logo into R2.

import { z } from "zod";
import { getBrowser } from "./render";
import { generateStructured, AiError } from "./anthropic";
import { assertPublicUrl, isPublicHost, safeFetch, UnsafeUrlError } from "./safe-url";
import { googleFontsUrl, resolveGoogleFont, type BrandFonts } from "./fonts";
import { contrastRatio, luminance } from "./color";
import type { BrandColors } from "./slides";
import { r2KeyForLogo, uploadObject } from "./r2";

type PageScan = {
  url: string;
  title: string;
  description: string;
  siteName: string;
  themeColor: string;
  headings: string[];
  text: string;
  backgrounds: Array<{ color: string; weight: number }>;
  textColors: Array<{ color: string; weight: number }>;
  accents: Array<{ color: string; weight: number }>;
  cssVars: Array<{ name: string; color: string }>;
  headingFont: string;
  bodyFont: string;
  logos: Array<{ kind: "img" | "svg" | "icon"; src?: string; svg?: string; w: number; h: number; where: string }>;
};

export type WebsiteBrandKit = {
  name?: string;
  tagline?: string;
  domain: string;
  colors: BrandColors;
  fonts: BrandFonts;
  fontNote?: string;
  logoImageUrl?: string;
  wordmark?: { before: string; highlight: string; after: string };
  voice?: string;
  audience?: string;
  anchors?: Record<string, string>;
  hashtagPool?: string[];
  ctaDefault?: string;
  rationale?: string;
  /** Raw palette found on the site, shown so the user can swap colors. */
  sitePalette: string[];
};

// Runs inside the page. Must be self-contained (no closures).
function scanPage(): Omit<PageScan, "url"> {
  const toHex = (c: string): string | null => {
    const m = c.match(/rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)(?:[ ,/]+([\d.]+%?))?\s*\)/);
    if (!m) return null;
    const alpha = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    if (alpha < 0.6) return null;
    return "#" + [m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, "0")).join("");
  };
  const add = (map: Map<string, number>, c: string | null, w: number) => {
    if (c && w > 0) map.set(c, (map.get(c) ?? 0) + w);
  };
  const bgs = new Map<string, number>();
  const texts = new Map<string, number>();
  const accents = new Map<string, number>();
  const vw = window.innerWidth;
  const vh = Math.max(window.innerHeight, 900);

  add(bgs, toHex(getComputedStyle(document.body).backgroundColor) ?? "#ffffff", vw * vh * 0.5);
  add(bgs, toHex(getComputedStyle(document.documentElement).backgroundColor), vw * vh * 0.3);

  const els = Array.from(document.body.querySelectorAll<HTMLElement>("*")).slice(0, 4000);
  for (const el of els) {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.top > vh * 3) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) < 0.5) continue;
    const area = Math.min(r.width, vw) * Math.min(r.height, vh);
    const bg = toHex(cs.backgroundColor);
    const tag = el.tagName.toLowerCase();
    const cls = (typeof el.className === "string" ? el.className : "").toLowerCase();
    const isButton = tag === "button" || (tag === "a" && (cls.includes("btn") || cls.includes("button") || r.height >= 36)) || cls.includes("btn") || el.getAttribute("role") === "button";
    if (bg) {
      add(bgs, bg, area);
      if (isButton || (area < vw * 200 && area > 1500)) add(accents, bg, isButton ? 50000 : area / 4);
    }
    const ownText = Array.from(el.childNodes)
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent ?? "")
      .join("")
      .trim();
    if (ownText) {
      const color = toHex(cs.color);
      add(texts, color, ownText.length * parseFloat(cs.fontSize));
      if (tag === "a" || /^h[1-3]$/.test(tag) || Number(cs.fontWeight) >= 600) add(accents, color, ownText.length * 4);
    }
    if (tag === "svg" && r.width < 80) {
      add(accents, toHex(cs.fill) ?? toHex(cs.color), 200);
    }
  }

  const top = (m: Map<string, number>, n: number) =>
    Array.from(m.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([color, weight]) => ({ color, weight: Math.round(weight) }));

  // CSS custom properties that hold colors (--primary, --brand, ...).
  const cssVars: Array<{ name: string; color: string }> = [];
  const rootStyle = getComputedStyle(document.documentElement);
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList | null = null;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // cross-origin sheet
    }
    for (const rule of Array.from(rules ?? [])) {
      if (!(rule instanceof CSSStyleRule) || !/^(:root|html|body)$/.test(rule.selectorText)) continue;
      for (const name of Array.from(rule.style)) {
        if (!name.startsWith("--") || !/(primary|brand|accent|secondary|main|theme)/i.test(name)) continue;
        const probe = document.createElement("i");
        probe.style.color = rootStyle.getPropertyValue(name).trim();
        document.body.appendChild(probe);
        const hex = toHex(getComputedStyle(probe).color);
        probe.remove();
        if (hex && probe.style.color) cssVars.push({ name, color: hex });
        if (cssVars.length > 20) break;
      }
    }
  }

  const firstFamily = (el: Element | null) =>
    el ? getComputedStyle(el).fontFamily.split(",")[0].replace(/["']/g, "").trim() : "";
  const h = document.querySelector("h1") ?? document.querySelector("h2");
  const p = document.querySelector("main p, article p, p") ?? document.body;

  // Logo candidates.
  const logos: PageScan["logos"] = [];
  const seen = new Set<string>();
  const header = document.querySelector("header, [role=banner], nav");
  const cands = Array.from(document.querySelectorAll<HTMLElement>("img, svg")).filter((el) => {
    const s = `${el.getAttribute("class") ?? ""} ${el.id} ${el.getAttribute("alt") ?? ""} ${el.getAttribute("src") ?? ""} ${el.parentElement?.getAttribute("class") ?? ""} ${el.closest("a")?.getAttribute("href") ?? ""}`.toLowerCase();
    const inHeader = header?.contains(el);
    return /logo|brand/.test(s) || (inHeader && el.closest("a")?.getAttribute("href")?.match(/^(\/|#|https?:\/\/[^/]+\/?$)/));
  });
  for (const el of cands.slice(0, 6)) {
    const r = el.getBoundingClientRect();
    if (r.width < 12 || r.height < 12) continue;
    const where = header?.contains(el) ? "header" : "page";
    if (el.tagName.toLowerCase() === "img") {
      const src = (el as HTMLImageElement).currentSrc || (el as HTMLImageElement).src;
      if (src && !seen.has(src)) {
        seen.add(src);
        logos.push({ kind: "img", src, w: Math.round(r.width), h: Math.round(r.height), where });
      }
    } else {
      const svg = el.cloneNode(true) as SVGElement;
      const cs = getComputedStyle(el);
      if (!svg.getAttribute("viewBox")) svg.setAttribute("viewBox", `0 0 ${Math.round(r.width)} ${Math.round(r.height)}`);
      svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      if (!svg.getAttribute("fill") && cs.fill && cs.fill !== "none") svg.setAttribute("fill", cs.fill);
      svg.setAttribute("color", cs.color);
      const markup = svg.outerHTML;
      if (markup.length < 60000) logos.push({ kind: "svg", svg: markup, w: Math.round(r.width), h: Math.round(r.height), where });
    }
  }
  const icon =
    document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]') ??
    document.querySelector<HTMLLinkElement>('link[rel~="icon"][sizes]') ??
    document.querySelector<HTMLLinkElement>('link[rel~="icon"]');
  if (icon?.href) logos.push({ kind: "icon", src: icon.href, w: 0, h: 0, where: "favicon" });

  const meta = (sel: string) => document.querySelector<HTMLMetaElement>(sel)?.content?.trim() ?? "";
  const text = Array.from(document.querySelectorAll("h1, h2, h3, p, li"))
    .map((e) => (e.textContent ?? "").replace(/\s+/g, " ").trim())
    .filter((t) => t.length > 20)
    .join("\n")
    .slice(0, 4000);

  return {
    title: document.title,
    description: meta('meta[name="description"]') || meta('meta[property="og:description"]'),
    siteName: meta('meta[property="og:site_name"]'),
    themeColor: meta('meta[name="theme-color"]'),
    headings: Array.from(document.querySelectorAll("h1, h2"))
      .map((e) => (e.textContent ?? "").replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .slice(0, 8),
    text,
    backgrounds: top(bgs, 8),
    textColors: top(texts, 6),
    accents: top(accents, 10),
    cssVars,
    headingFont: firstFamily(h),
    bodyFont: firstFamily(p),
    logos,
  };
}

// Sent as source text: some bundlers wrap functions in a __name() helper
// that doesn't exist inside the page, so define a no-op for it.
export const SCAN_SCRIPT = `(() => { const __name = (f) => f; return (${scanPage.toString()})(); })()`;

async function scanWebsite(url: URL): Promise<{ scan: PageScan; screenshot: Buffer }> {
  const browser = await getBrowser();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
    serviceWorkers: "block",
  });
  try {
    // Every request the page makes (redirects, scripts, images) must go to a public host.
    await context.route("**/*", async (route) => {
      const u = route.request().url();
      if (u.startsWith("data:") || u.startsWith("blob:")) return route.continue();
      try {
        const { protocol, hostname } = new URL(u);
        if ((protocol === "http:" || protocol === "https:") && (await isPublicHost(hostname))) return route.continue();
      } catch {}
      return route.abort("blockedbyclient");
    });
    const page = await context.newPage();
    const res = await page.goto(url.toString(), { waitUntil: "domcontentloaded", timeout: 25000 });
    if (!res) throw new UnsafeUrlError("The website didn't respond.");
    if (res.status() >= 400) throw new UnsafeUrlError(`The website answered with HTTP ${res.status()}.`);
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => undefined);
    // Some sites animate in; give them a beat, then scroll once to trigger lazy content.
    await page.waitForTimeout(800);
    const screenshot = await page.screenshot({ type: "jpeg", quality: 70 });
    const scan = await page.evaluate<Omit<PageScan, "url">>(SCAN_SCRIPT);
    return { scan: { ...scan, url: page.url() }, screenshot: Buffer.from(screenshot) };
  } finally {
    await context.close();
  }
}

const hex = z.string().describe("#rrggbb");
const kitSchema = z.object({
  brandName: z.string(),
  tagline: z.string(),
  colors: z.object({
    bg: hex,
    primary: hex,
    secondary: hex,
    alert: hex,
    text: hex,
    muted: hex,
    dim: hex,
  }),
  headingFont: z.string(),
  bodyFont: z.string(),
  logoIndex: z.number().int().describe("index into the logo candidate list, or -1 for none"),
  logoHasWordmark: z.boolean().describe("true if the chosen logo already shows the brand name as text"),
  wordmark: z.object({ before: z.string(), highlight: z.string(), after: z.string() }),
  voice: z.string(),
  audience: z.string(),
  anchors: z.array(z.object({ key: z.string(), value: z.string() })),
  hashtagPool: z.array(z.string()),
  ctaDefault: z.string(),
  rationale: z.string(),
});

const HEX_RE = /^#[0-9a-f]{6}$/i;

function fixPalette(colors: BrandColors): BrandColors {
  const c = { ...colors };
  for (const k of Object.keys(c) as Array<keyof BrandColors>) {
    if (!HEX_RE.test(c[k])) c[k] = k === "bg" ? "#0f172a" : k === "text" ? "#ffffff" : "#3b82f6";
    c[k] = c[k].toLowerCase();
  }
  const dark = luminance(c.bg) < 0.4;
  if (contrastRatio(c.text, c.bg) < 7) c.text = dark ? "#ffffff" : "#0b0b0f";
  if (contrastRatio(c.muted, c.bg) < 4.5) c.muted = dark ? "#b4bcc8" : "#4b5563";
  if (contrastRatio(c.dim, c.bg) < 3) c.dim = dark ? "#8a93a3" : "#6b7280";
  return c;
}

async function copyLogo(
  candidate: PageScan["logos"][number] | undefined,
  userId: string,
  projectId: string,
): Promise<string | undefined> {
  if (!candidate) return undefined;
  try {
    if (candidate.kind === "svg" && candidate.svg) {
      const key = r2KeyForLogo(userId, projectId, "svg");
      return await uploadObject(key, Buffer.from(candidate.svg), "image/svg+xml", "public, max-age=86400");
    }
    if (!candidate.src) return undefined;
    if (candidate.src.startsWith("data:")) {
      const m = /^data:(image\/[a-z+.-]+);base64,(.+)$/i.exec(candidate.src);
      if (!m) return undefined;
      const ext = m[1].includes("svg") ? "svg" : m[1].split("/")[1].replace("jpeg", "jpg");
      return await uploadObject(r2KeyForLogo(userId, projectId, ext), Buffer.from(m[2], "base64"), m[1], "public, max-age=86400");
    }
    const res = await safeFetch(candidate.src);
    const type = (res.headers.get("content-type") ?? "").split(";")[0].trim();
    if (!res.ok || !type.startsWith("image/")) return undefined;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 2 * 1024 * 1024) return undefined;
    const ext = type.includes("svg") ? "svg" : type.includes("png") ? "png" : type.includes("webp") ? "webp" : type.includes("icon") ? "ico" : "jpg";
    if (ext === "ico") return undefined; // Chromium renders .ico poorly in slides
    return await uploadObject(r2KeyForLogo(userId, projectId, ext), buf, type, "public, max-age=86400");
  } catch (e) {
    console.warn("[brand-extract] logo copy failed:", (e as Error).message);
    return undefined;
  }
}

export async function extractBrandFromWebsite({
  website,
  brandName,
  userId,
  projectId,
}: {
  website: string;
  brandName: string;
  userId: string;
  projectId: string;
}): Promise<WebsiteBrandKit> {
  const url = await assertPublicUrl(website);
  const { scan, screenshot } = await scanWebsite(url);

  const logoList = scan.logos
    .map((l, i) => `${i}: ${l.kind} in ${l.where}${l.w ? ` (${l.w}x${l.h}px)` : ""}${l.src ? ` ${l.src.slice(0, 160)}` : ""}`)
    .join("\n");

  const system = `You are a brand designer. From a website screenshot and measurements, build the brand kit used to design that company's Instagram and LinkedIn posts.

Rules:
- Colors MUST come from the measured colors whenever possible (use exact hex values). Only invent a color if no measured color fits the role (e.g. "alert").
- bg: the slide background. Use the site's dominant background, or its darkest/most brand-defining surface if that looks better for social posts. text must have at least 7:1 contrast on bg.
- primary: the most recognisable brand color (buttons, logo, links). secondary: a second accent that works with primary. Never use the bg or text color as primary.
- muted: secondary text on bg; dim: low-emphasis text on bg; alert: a warning red/orange that fits.
- Fonts: return the font family names actually used (measured below) when they are real typefaces; for system fonts or unknown fonts, return the closest Google Font.
- logoIndex: pick the candidate that is the company's main logo (prefer header logos; the favicon is a last resort). -1 if none fits.
- wordmark: the text shown next to the logo on slides. If the logo already contains the name (logoHasWordmark=true) return empty strings. Otherwise split the brand name into before/highlight/after (highlight renders in the primary color; it may be empty).
- voice: 2-4 sentences on how the brand talks, based on the website copy, plus what to avoid.
- audience: who the website is selling to.
- anchors: only facts stated on the site (prices, years in business, number of clients, guarantees). Empty if none. Never invent numbers.
- hashtagPool: 10-15 relevant hashtags (branded + niche + location if obvious).
- ctaDefault: a short CTA in the site's language, ending with →.
- rationale: 1-2 sentences for the user explaining the palette choice.`;

  const measurements = `URL: ${scan.url}
Title: ${scan.title}
Site name: ${scan.siteName}
Description: ${scan.description}
Theme color meta: ${scan.themeColor || "(none)"}
Headings: ${scan.headings.join(" | ")}

Measured background colors (by painted area): ${scan.backgrounds.map((c) => `${c.color} (${c.weight})`).join(", ")}
Measured text colors: ${scan.textColors.map((c) => `${c.color} (${c.weight})`).join(", ")}
Accent candidates (buttons, links, headings, icons): ${scan.accents.map((c) => `${c.color} (${c.weight})`).join(", ")}
CSS color variables: ${scan.cssVars.map((v) => `${v.name}=${v.color}`).join(", ") || "(none)"}

Heading font: ${scan.headingFont || "(unknown)"}
Body font: ${scan.bodyFont || "(unknown)"}

Logo candidates:
${logoList || "(none found)"}

Current brand name in the app: ${brandName}

Website copy (excerpt):
${scan.text.slice(0, 3500)}`;

  let kit: z.infer<typeof kitSchema>;
  try {
    kit = await generateStructured({
      system,
      user: [
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: screenshot.toString("base64") } },
        { type: "text", text: measurements },
      ],
      schema: kitSchema,
      maxTokens: 8000,
    });
  } catch (e) {
    if (e instanceof AiError) throw e;
    throw new AiError((e as Error).message);
  }

  // Fonts: keep the site's fonts when Google serves them; otherwise use the
  // AI's closest match, then fall back to Inter.
  const pick = async (...names: string[]) => {
    for (const n of names) {
      if (!n) continue;
      const weights = await resolveGoogleFont(n);
      if (weights !== null) return { family: n, weights };
    }
    return { family: "Inter", weights: "400;500;600;700;800" };
  };
  const [headingFont, bodyFont] = await Promise.all([
    pick(scan.headingFont, kit.headingFont),
    pick(scan.bodyFont, kit.bodyFont),
  ]);
  const mono = { family: "JetBrains Mono", weights: "400;500;600" };
  const fonts: BrandFonts = {
    heading: headingFont.family,
    sans: bodyFont.family,
    mono: mono.family,
    googleFontsUrl: googleFontsUrl([headingFont, bodyFont, mono]),
  };
  const substituted = [scan.headingFont, scan.bodyFont].filter(
    (f) => f && f !== headingFont.family && f !== bodyFont.family,
  );

  const logoCandidate = kit.logoIndex >= 0 ? scan.logos[kit.logoIndex] : scan.logos.find((l) => l.where === "header");
  const logoImageUrl = await copyLogo(logoCandidate, userId, projectId);

  const sitePalette = Array.from(
    new Set([...scan.accents, ...scan.backgrounds, ...scan.textColors].map((c) => c.color.toLowerCase())),
  ).slice(0, 12);

  return {
    name: kit.brandName || undefined,
    tagline: kit.tagline || undefined,
    domain: url.hostname.replace(/^www\./, ""),
    colors: fixPalette(kit.colors),
    fonts,
    fontNote: substituted.length
      ? `${substituted.join(" and ")} ${substituted.length > 1 ? "aren't" : "isn't"} on Google Fonts, so the closest Google font is used for slides.`
      : undefined,
    logoImageUrl,
    wordmark: logoImageUrl && kit.logoHasWordmark ? { before: "", highlight: "", after: "" } : kit.wordmark,
    voice: kit.voice,
    audience: kit.audience,
    anchors: Object.fromEntries(kit.anchors.filter((a) => a.key && a.value).map((a) => [a.key, a.value])),
    hashtagPool: kit.hashtagPool.map((h) => (h.startsWith("#") ? h : `#${h}`)).slice(0, 20),
    ctaDefault: kit.ctaDefault,
    rationale: kit.rationale,
    sitePalette,
  };
}

export { UnsafeUrlError };

