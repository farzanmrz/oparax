import "server-only";

import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from "node:dns";
import type { IncomingMessage } from "node:http";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { parse, serialize } from "parse5";

// The rules of origin/main:lib/verify.py:114-164 (shared.md S15). eve/tools/web_fetch exports only
// its tool definition, not a transport to call directly, so the connection is checked here: every
// address a name resolves to must be public, and the socket connects to the address checked.
const MAX_BYTES = 2_000_000;
const MAX_REDIRECTS = 4;
const TIMEOUT_MS = 6_000;

/** A link on a fetched page: where it goes, its words, and the menu heading it sits under. */
export type PageLink = { url: string; label: string; under: string };

/** The most links one page reports, and the most characters of a link's words. */
export const MAX_LINKS = 200;
const LINK_LABEL_CHARS = 80;

export type FetchPublicResult =
  | { ok: true; finalUrl: string; title: string; text: string; links: PageLink[] }
  | {
      ok: false;
      error: "invalid_url" | "blocked_address" | "unavailable" | "too_large" | "unsupported";
    };

const blocked = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(network, prefix, "ipv4");
}
// No `::ffff:0:0/96` entry: Node's BlockList judges an IPv4-mapped address by the IPv4 rules above,
// and that entry matches every IPv4 address too. 6to4 and Teredo are refused whole, because each can
// carry a private IPv4 address inside it.
for (const [network, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["100::", 64],
  ["2001::", 32],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  blocked.addSubnet(network, prefix, "ipv6");
}

export function isPublic(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  if (family !== 6) return false;
  // An IPv4 address written as IPv6 is judged as the IPv4 address it carries.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return !blocked.check(mapped[1], "ipv4");
  return !blocked.check(address, "ipv6");
}

class BlockedAddress extends Error {}

/** The socket's own lookup: refuses the connection unless every resolved address is public. */
export function checkedLookup(
  hostname: string,
  options: LookupOptions,
  callback: (
    error: NodeJS.ErrnoException | null,
    address: string | LookupAddress[],
    family?: number,
  ) => void,
): void {
  dnsLookup(hostname, { all: true }, (error, addresses) => {
    if (error) return callback(error, "");
    if (addresses.length === 0 || !addresses.every((entry) => isPublic(entry.address))) {
      return callback(new BlockedAddress(hostname), "");
    }
    if (options.all) return callback(null, addresses);
    const family =
      options.family === "IPv4" ? 4 : options.family === "IPv6" ? 6 : options.family || 0;
    const first = addresses.find((entry) => !family || entry.family === family);
    if (!first) return callback(new BlockedAddress(hostname), "");
    callback(null, first.address, first.family);
  });
}

export function parseTarget(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || (url.port && url.port !== "443")) return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  // LinkedIn is read on the bot's computer with the owner's login, never fetched.
  if (host === "linkedin.com" || host.endsWith(".linkedin.com")) return null;
  url.hash = "";
  return url;
}

type Hop =
  | { kind: "redirect"; location: string }
  | { kind: "page"; url: URL; html: string }
  | { kind: "error"; error: Exclude<FetchPublicResult, { ok: true }>["error"] };

function readBody(response: IncomingMessage, maxBytes: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    response.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        response.destroy();
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    response.on("end", () => resolve(Buffer.concat(chunks)));
    response.on("error", reject);
  });
}

function charsetOf(contentType: string): string {
  const label = /charset=([^;]+)/i.exec(contentType)?.[1]?.trim().replace(/^"|"$/g, "");
  if (!label) return "utf-8";
  try {
    new TextDecoder(label);
    return label;
  } catch {
    return "utf-8";
  }
}

function hop(url: URL, maxBytes: number, signal: AbortSignal): Promise<Hop> {
  const literal = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(literal) && !isPublic(literal)) {
    return Promise.resolve({ kind: "error", error: "blocked_address" });
  }
  return new Promise((resolve) => {
    const req = request(
      url,
      {
        method: "GET",
        lookup: checkedLookup,
        signal,
        headers: {
          accept: "text/html,application/xhtml+xml",
          "user-agent": "Mozilla/5.0 (compatible; OparaxReader/1.0)",
        },
      },
      async (response) => {
        const status = response.statusCode ?? 0;
        if (status >= 300 && status < 400 && response.headers.location) {
          response.resume();
          resolve({ kind: "redirect", location: response.headers.location });
          return;
        }
        if (status < 200 || status >= 300) {
          response.resume();
          resolve({ kind: "error", error: "unavailable" });
          return;
        }
        const contentType = String(response.headers["content-type"] ?? "");
        if (!/^(text\/html|application\/xhtml\+xml)\b/i.test(contentType)) {
          response.resume();
          resolve({ kind: "error", error: "unsupported" });
          return;
        }
        try {
          const body = await readBody(response, maxBytes);
          if (!body) {
            resolve({ kind: "error", error: "too_large" });
            return;
          }
          resolve({
            kind: "page",
            url,
            html: new TextDecoder(charsetOf(contentType)).decode(body),
          });
        } catch {
          resolve({ kind: "error", error: "unavailable" });
        }
      },
    );
    req.on("error", (error) => {
      resolve({
        kind: "error",
        error: error instanceof BlockedAddress ? "blocked_address" : "unavailable",
      });
    });
    req.end();
  });
}

function words(text: string | null | undefined): string {
  return (text ?? "").replace(/\s+/g, " ").trim().slice(0, LINK_LABEL_CHARS);
}

/** The words of the menu item a nested link sits under, such as "Brands" above "Oaktrak". */
function headingOf(anchor: Element): string {
  const list = anchor.closest("li")?.parentElement;
  const parent = list?.parentElement?.closest("li");
  if (!list || !parent) return "";
  for (const child of Array.from(parent.children)) {
    if (child.contains(list)) break;
    const heading = words(child.textContent);
    if (heading) return heading;
  }
  return "";
}

/**
 * The address the page's links start from, as a browser takes it: the first `<base href>`
 * resolved against the page, or the page itself when there is none, it does not parse, or it is
 * not http or https.
 */
function linkBase(document: Document, pageUrl: string): string {
  const declared = document.querySelector("base[href]")?.getAttribute("href");
  if (declared == null) return pageUrl;
  try {
    const base = new URL(declared, pageUrl);
    return base.protocol === "https:" || base.protocol === "http:" ? base.toString() : pageUrl;
  } catch {
    return pageUrl;
  }
}

/**
 * The page's links to other pages a fetch could read, in page order, each address once. A link
 * back to the page itself, one with no words, and one fetchPublic would refuse are left out.
 */
function pageLinks(document: Document, pageUrl: string): PageLink[] {
  const seen = new Set<string>();
  const self = parseTarget(pageUrl);
  if (self) seen.add(self.toString());
  const base = linkBase(document, pageUrl);
  const links: PageLink[] = [];
  for (const anchor of Array.from(document.querySelectorAll("a[href]"))) {
    if (links.length >= MAX_LINKS) break;
    // The parser keeps the attribute as written, so the address is resolved against the base here.
    let absolute: string;
    try {
      absolute = new URL(anchor.getAttribute("href") ?? "", base).toString();
    } catch {
      continue;
    }
    const target = parseTarget(absolute);
    const label = words(anchor.textContent);
    if (!target || !label || seen.has(target.toString())) continue;
    seen.add(target.toString());
    const under = headingOf(anchor);
    links.push({ url: target.toString(), label, under: under === label ? "" : under });
  }
  return links;
}

/**
 * The page's readable text and links. linkedom only parses: it runs no scripts and loads nothing.
 * It replaced jsdom, which had to stay outside Eve's bundle and whose dependencies the hosted
 * runtime then refused to load (ERR_REQUIRE_ESM on Vercel, November 30, 2026), which stopped the
 * whole bot service from starting there. linkedom is bundled, so nothing is loaded at run time.
 */
export function readable(
  html: string,
  url: string,
): { title: string; text: string; links: PageLink[] } {
  // linkedom does not apply HTML's parsing rules: a page without html, head or body tags read as
  // blank, an empty page threw, and a capital HREF was missed. parse5 tidies the page the way a
  // browser does (every tag in place, attribute names lower case) before linkedom reads it.
  const document = parseHTML(serialize(parse(html))).document as unknown as Document;
  // Read before Readability, which rewrites the document it parses.
  const links = pageLinks(document, url);
  const article = new Readability(document).parse();
  const raw = article?.textContent || document.body?.textContent || "";
  return {
    title: (article?.title || document.title || "").replace(/\s+/g, " ").trim(),
    text: raw
      .replace(/[ \t\f\v ]+/g, " ")
      .replace(/\s*\n\s*/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
    links,
  };
}

/** Fetches one public https page and returns its readable text and links (shared.md S15). */
export async function fetchPublic(
  rawUrl: string,
  { maxBytes = MAX_BYTES }: { maxBytes?: number } = {},
): Promise<FetchPublicResult> {
  let url = parseTarget(rawUrl);
  if (!url) return { ok: false, error: "invalid_url" };
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  for (let redirects = 0; ; redirects++) {
    const result = await hop(url, Math.min(maxBytes, MAX_BYTES), signal);
    if (result.kind === "error") return { ok: false, error: result.error };
    if (result.kind === "page") {
      const { title, text, links } = readable(result.html, result.url.toString());
      return { ok: true, finalUrl: result.url.toString(), title, text, links };
    }
    if (redirects >= MAX_REDIRECTS) return { ok: false, error: "unavailable" };
    // Each hop is checked again, as the first one was.
    const next = parseTarget(new URL(result.location, url).toString());
    if (!next) return { ok: false, error: "invalid_url" };
    url = next;
  }
}
