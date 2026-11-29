import "server-only";

import { PAGE_READ_DAYS } from "@/lib/limits";
import { createAdminClient } from "@/lib/supabase/admin";

const DAY_MS = 86_400_000;

function isLinkedIn(host: string): boolean {
  return host === "linkedin.com" || host.endsWith(".linkedin.com");
}

/** One spelling per page on both sides: lowercase host without www., no fragment, no trailing slash. */
export function pageKey(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  url.hostname = host;
  // A LinkedIn profile is the same page whatever tracking query it carries.
  if (isLinkedIn(host)) url.search = "";
  // Built by hand because URL always writes the root path as "/", before a query too.
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}${url.search}`;
}

/** Keeps the text a bot actually read, for the evidence check (shared.md S17). */
export async function recordPageText(
  botId: string,
  url: string,
  text: string,
  source: "fetch" | "computer",
): Promise<void> {
  const key = pageKey(url);
  if (!key) return;
  const admin = createAdminClient();
  const { error } = await admin
    .from("page_reads")
    .upsert(
      { bot_id: botId, url: key, text, source, read_at: new Date().toISOString() },
      { onConflict: "bot_id,url" },
    );
  if (error) throw new Error(`pages: write failed: ${error.message}`);
  const cutoff = new Date(Date.now() - PAGE_READ_DAYS * DAY_MS).toISOString();
  const { error: pruneError } = await admin
    .from("page_reads")
    .delete()
    .eq("bot_id", botId)
    .lt("read_at", cutoff);
  if (pruneError) throw new Error(`pages: prune failed: ${pruneError.message}`);
}

/** The text this bot read at that address, if it is recent; LinkedIn only as read on the computer. */
export async function pageText(botId: string, url: string): Promise<string | null> {
  const key = pageKey(url);
  if (!key) return null;
  const { data, error } = await createAdminClient()
    .from("page_reads")
    .select("text, source, read_at")
    .eq("bot_id", botId)
    .eq("url", key)
    .maybeSingle();
  if (error) throw new Error(`pages: read failed: ${error.message}`);
  if (!data) return null;
  if (Date.parse(data.read_at) < Date.now() - PAGE_READ_DAYS * DAY_MS) return null;
  if (isLinkedIn(new URL(key).hostname) && data.source !== "computer") return null;
  return data.text;
}
