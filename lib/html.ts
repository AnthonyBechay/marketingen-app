// Small HTML helpers for slide rendering.
//
// Slide text comes from the AI (and from the user when they edit slides), and
// it is injected into a page that Playwright screenshots. We only want a tiny
// set of inline formatting tags to survive: line breaks, bold/italic, and the
// two accent highlight spans. Everything else is escaped, which also stops
// stray inline styles (e.g. color:#fff) from breaking light themes.

export function escapeHtml(input: unknown): string {
  return String(input ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const CLASS_ALIASES: Record<string, string> = {
  bl: "hl",
  hl: "hl",
  primary: "hl",
  gn: "hl2",
  hl2: "hl2",
  secondary: "hl2",
};

/**
 * Escape everything, then re-allow: <br>, <strong>/<b>, <em>/<i>, and
 * <span class="hl|hl2"> (legacy "bl"/"gn" are mapped). Unbalanced tags are
 * closed at the end so a bad span can't swallow the rest of the slide.
 */
export function inlineHtml(input: unknown): string {
  let s = escapeHtml(input);
  s = s.replace(/&lt;br\s*\/?&gt;/gi, "<br>");
  s = s.replace(/&lt;(\/?)(strong|b|em|i)&gt;/gi, (_m, close: string, tag: string) => {
    const t = tag.toLowerCase() === "b" ? "strong" : tag.toLowerCase() === "i" ? "em" : tag.toLowerCase();
    return `<${close}${t}>`;
  });
  s = s.replace(
    /&lt;span\s+class=(?:&quot;|&#39;)([a-z0-9]+)(?:&quot;|&#39;)[^&]*?&gt;/gi,
    (_m, cls: string) => `<span class="${CLASS_ALIASES[cls.toLowerCase()] ?? "hl"}">`,
  );
  s = s.replace(/&lt;\/span&gt;/gi, "</span>");
  return balance(s);
}

function balance(html: string): string {
  const stack: string[] = [];
  const out = html.replace(/<(\/?)(strong|em|span)\b[^>]*>/g, (tag, close: string, name: string) => {
    if (!close) {
      stack.push(name);
      return tag;
    }
    const idx = stack.lastIndexOf(name);
    if (idx === -1) return ""; // stray closer
    stack.splice(idx, 1);
    return tag;
  });
  return out + stack.reverse().map((t) => `</${t}>`).join("");
}

/** Plain text (no tags at all) — for captions, alt text, logs. */
export function stripTags(input: string): string {
  return input.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}
