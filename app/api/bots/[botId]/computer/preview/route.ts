import { NextResponse } from "next/server";
import { isRunning, previewToken } from "@/lib/computer/sandbox";
import { FILL_SECONDS } from "@/lib/limits";
import { routeBot } from "@/lib/owner";

type Params = { params: Promise<{ botId: string }> };

/** A larger answer is not a screen picture. */
const MAX_BYTES = 3_000_000;

function empty() {
  return new NextResponse(null, { status: 204, headers: { "cache-control": "no-store" } });
}

/**
 * The right panel's picture of the computer. It asks the running computer's own proxy over https
 * and never uses the sandbox SDK, so it can neither start, resume nor extend a computer: a stopped
 * one simply does not answer, and an asleep one is never asked.
 */
export async function GET(_request: Request, { params }: Params) {
  const owned = await routeBot((await params).botId);
  if (owned instanceof NextResponse) return owned;
  if (owned.bot.deleting_at) return empty();
  const { data: row, error } = await owned.supabase
    .from("computers")
    .select("status, granted_until, endpoint, filling, updated_at")
    .eq("bot_id", owned.bot.id)
    .maybeSingle();
  if (error) throw new Error(`computer preview: row read failed: ${error.message}`);
  if (!row || !isRunning(row) || !row.granted_until || !row.endpoint?.startsWith("https://")) {
    return empty();
  }
  // No picture while a sign-in is typed; a flag left by a crash expires after the fill's limit.
  if (row.filling && Date.parse(row.updated_at) > Date.now() - FILL_SECONDS * 1000) return empty();
  try {
    const response = await fetch(`${row.endpoint}/shot`, {
      headers: {
        authorization: `Bearer ${previewToken(owned.bot.id, Date.parse(row.granted_until))}`,
      },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(2_000),
    });
    if (!response.ok || response.headers.get("content-type") !== "image/jpeg") return empty();
    const jpeg = await response.arrayBuffer();
    if (jpeg.byteLength === 0 || jpeg.byteLength > MAX_BYTES) return empty();
    return new NextResponse(jpeg, {
      headers: { "content-type": "image/jpeg", "cache-control": "no-store" },
    });
  } catch {
    return empty();
  }
}
