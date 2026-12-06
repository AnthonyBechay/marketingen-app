// Guards for fetching user-supplied URLs from the server (SSRF protection).
// Only public http(s) hosts are allowed: no localhost, private ranges,
// link-local/metadata addresses or internal hostnames.

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export class UnsafeUrlError extends Error {}

function isPrivateIp(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  if (v6 === "::" || v6 === "::1") return true;
  if (v6.startsWith("::ffff:")) return isPrivateIp(v6.slice(7));
  return v6.startsWith("fc") || v6.startsWith("fd") || v6.startsWith("fe80");
}

const hostCache = new Map<string, Promise<boolean>>();

/** True when every address the host resolves to is public. */
export function isPublicHost(hostname: string): Promise<boolean> {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) {
    return Promise.resolve(false);
  }
  if (isIP(host)) return Promise.resolve(!isPrivateIp(host));
  let p = hostCache.get(host);
  if (!p) {
    p = lookup(host, { all: true })
      .then((addrs) => addrs.length > 0 && addrs.every((a) => !isPrivateIp(a.address)))
      .catch(() => false);
    hostCache.set(host, p);
    setTimeout(() => hostCache.delete(host), 5 * 60_000).unref?.();
  }
  return p;
}

/** Normalize "example.com" → "https://example.com/" and check it is public. */
export async function assertPublicUrl(raw: string): Promise<URL> {
  let input = raw.trim();
  if (!/^https?:\/\//i.test(input)) input = `https://${input}`;
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new UnsafeUrlError("That doesn't look like a website address.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UnsafeUrlError("Only http and https websites are supported.");
  }
  if (url.username || url.password) throw new UnsafeUrlError("Website addresses with credentials aren't supported.");
  if (!(await isPublicHost(url.hostname))) {
    throw new UnsafeUrlError("That website can't be reached from the server (it isn't a public address).");
  }
  return url;
}

/** fetch() a public URL, following redirects manually so each hop is checked. */
export async function safeFetch(raw: string, init: RequestInit = {}, maxRedirects = 4): Promise<Response> {
  let url = await assertPublicUrl(raw);
  for (let i = 0; i <= maxRedirects; i++) {
    const res = await fetch(url, { ...init, redirect: "manual", signal: init.signal ?? AbortSignal.timeout(10000) });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      url = await assertPublicUrl(new URL(res.headers.get("location")!, url).toString());
      continue;
    }
    return res;
  }
  throw new UnsafeUrlError("Too many redirects.");
}
