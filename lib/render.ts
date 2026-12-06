import { chromium, type Browser, type Page } from "playwright";
import { type Brand, type Slide, type RenderOptions, renderSlide } from "./slides";
import { uploadObject, r2KeyForSlide } from "./r2";

let _browser: Promise<Browser> | null = null;

export async function getBrowser(): Promise<Browser> {
  if (_browser) {
    const b = await _browser.catch(() => null);
    if (b?.isConnected()) return b;
  }
  _browser = chromium.launch({
    // Optional: use an installed Chrome instead of Playwright's download.
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
  });
  return _browser;
}

/**
 * Shrink any [data-fit] text until the slide's content box no longer
 * overflows, so long AI copy never gets cut off at the bottom.
 */
async function fitText(page: Page) {
  await page.evaluate(() => {
    const box = document.querySelector<HTMLElement>(".c");
    if (!box) return;
    const els = Array.from(document.querySelectorAll<HTMLElement>("[data-fit]"));
    if (!els.length) return;
    const base = els.map((el) => parseFloat(getComputedStyle(el).fontSize));
    let scale = 1;
    while (box.scrollHeight > box.clientHeight + 1 && scale > 0.55) {
      scale -= 0.04;
      els.forEach((el, i) => (el.style.fontSize = `${Math.round(base[i] * scale)}px`));
    }
  });
}

/** Render one slide to an image buffer (JPEG: Instagram only accepts JPEG). */
export async function renderSlideImage(
  brand: Brand,
  slide: Slide,
  opts: RenderOptions,
  type: "jpeg" | "png" = "jpeg",
): Promise<Buffer> {
  const browser = await getBrowser();
  const { w, h, html } = renderSlide(brand, slide, opts);
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  try {
    await page.setContent(html, { waitUntil: "networkidle", timeout: 20000 }).catch(() => undefined);
    // Wait for web fonts and the logo image before measuring.
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(
        Array.from(document.images).map((img) =>
          img.complete ? null : new Promise((r) => ((img.onload = r), (img.onerror = r))),
        ),
      );
    });
    await fitText(page);
    const buf = await page.screenshot({
      type,
      ...(type === "jpeg" ? { quality: 92 } : {}),
      clip: { x: 0, y: 0, width: w, height: h },
    });
    return Buffer.from(buf);
  } finally {
    await page.close();
  }
}

/** Run async jobs with a small concurrency limit, keeping result order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export async function renderAndUploadPost({
  brand,
  userId,
  projectId,
  postName,
  slides,
  options = {},
}: {
  brand: Brand;
  userId: string;
  projectId: string;
  postName: string;
  slides: Slide[];
  options?: Omit<RenderOptions, "index" | "total">;
}): Promise<string[]> {
  // A version stamp in the key: slides are cached as immutable, so a
  // re-render must never reuse an old URL.
  const version = Date.now().toString(36);
  return mapLimit(slides, 3, async (slide, i) => {
    const buf = await renderSlideImage(brand, slide, { ...options, index: i, total: slides.length });
    const key = r2KeyForSlide(userId, projectId, postName, i, slides.length, version);
    return uploadObject(key, buf, "image/jpeg");
  });
}

/** Convert an uploaded image (PNG/WebP/GIF) to JPEG, keeping its size. */
export async function convertToJpeg(buf: Buffer, mime: string): Promise<Buffer> {
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    await page.setContent(
      `<html><body style="margin:0;background:#fff"><img id="i" src="data:${mime};base64,${buf.toString("base64")}" style="display:block"></body></html>`,
    );
    const size = await page.evaluate(async () => {
      const img = document.getElementById("i") as HTMLImageElement;
      if (!img.complete) await new Promise((r) => ((img.onload = r), (img.onerror = r)));
      return { w: img.naturalWidth, h: img.naturalHeight };
    });
    if (!size.w || !size.h) throw new Error("Could not read the image");
    const w = Math.min(size.w, 4000);
    const h = Math.round(size.h * (w / size.w));
    await page.setViewportSize({ width: w, height: h });
    await page.evaluate(([ww, hh]) => {
      const img = document.getElementById("i") as HTMLImageElement;
      img.style.width = `${ww}px`;
      img.style.height = `${hh}px`;
    }, [w, h]);
    return Buffer.from(await page.screenshot({ type: "jpeg", quality: 92, clip: { x: 0, y: 0, width: w, height: h } }));
  } finally {
    await page.close();
  }
}
