import { NextResponse } from "next/server";
import { makeGrant } from "@/lib/computer/grant";
import { reachComputer } from "@/lib/computer/sandbox";
import { routeBot } from "@/lib/owner";

type Params = { params: Promise<{ botId: string }> };

/**
 * The owner opens the full view, or presses Try again: starts the computer if it sleeps and
 * returns a single-use grant for a watch-only session.
 */
export async function POST(_request: Request, { params }: Params) {
  const owned = await routeBot((await params).botId);
  if (owned instanceof NextResponse) return owned;
  if (owned.bot.deleting_at) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }
  const reached = await reachComputer(owned.bot);
  if (!reached.ok) return NextResponse.json({ ok: false, error: reached.error });
  const { data: row, error } = await owned.supabase
    .from("computers")
    .select("epoch")
    .eq("bot_id", owned.bot.id)
    .single();
  if (error) throw new Error(`computer open: row read failed: ${error.message}`);
  const { grant, expiresAt } = await makeGrant(reached.computer.vm, "observe");
  return NextResponse.json(
    { ok: true, endpoint: reached.computer.endpoint, grant, expiresAt, epoch: row.epoch },
    { headers: { "cache-control": "no-store" } },
  );
}
