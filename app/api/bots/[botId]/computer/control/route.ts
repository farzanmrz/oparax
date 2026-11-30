import { NextResponse } from "next/server";
import { z } from "zod";
import { track } from "@/lib/analytics/events";
import { makeGrant, markEpoch } from "@/lib/computer/grant";
import {
  liveSandbox,
  reachComputer,
  removeState,
  runningComputer,
  writeState,
} from "@/lib/computer/sandbox";
import { routeBot } from "@/lib/owner";
import { createAdminClient } from "@/lib/supabase/admin";

type Params = { params: Promise<{ botId: string }> };

const bodySchema = z.object({ take: z.boolean(), epoch: z.number().int().min(0) });
const noStore = { headers: { "cache-control": "no-store" } };

/**
 * Take control or Hand back. The epoch the page holds must still be current, so an older tab can
 * never take control from a newer one. Handing back never starts or extends the computer.
 */
export async function POST(request: Request, { params }: Params) {
  const owned = await routeBot((await params).botId);
  if (owned instanceof NextResponse) return owned;
  if (owned.bot.deleting_at) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });
  const { take, epoch } = body.data;
  const { bot, user } = owned;

  // A stale tab is refused before anything can start or extend the computer; sb_move_control
  // below still makes the final check against a newer move.
  const { data: row, error: rowError } = await owned.supabase
    .from("computers")
    .select("epoch")
    .eq("bot_id", bot.id)
    .maybeSingle();
  if (rowError) throw new Error(`computer control: row read failed: ${rowError.message}`);
  // A bot with no computer row yet starts at the column's default epoch, 0.
  if ((row?.epoch ?? 0) !== epoch) {
    return NextResponse.json({ ok: false, error: "stale" }, { status: 409 });
  }

  // Taking control of a computer that already runs is not new spending; only a start is capped.
  const reached = take ? await reachComputer(bot, { capOnlySpend: true }) : null;
  if (reached && !reached.ok) return NextResponse.json({ ok: false, error: reached.error });

  const { data: moved, error } = await createAdminClient().rpc("sb_move_control", {
    p_bot: bot.id,
    p_user: user.id,
    p_to: take ? "owner" : "bot",
    p_epoch: epoch,
  });
  if (error) throw new Error(`computer control: move failed: ${error.message}`);
  if (moved === null) return NextResponse.json({ ok: false, error: "stale" }, { status: 409 });
  track("control_changed", { driver: take ? "owner" : "bot" }, user.id);

  if (reached?.ok) {
    await markEpoch(reached.computer.vm, moved);
    // The bot's driver answers busy from the moment this file exists.
    await writeState(reached.computer.vm, "owner-control", String(Date.now()));
    const { grant, expiresAt } = await makeGrant(reached.computer.vm, "control", moved);
    return NextResponse.json(
      { ok: true, endpoint: reached.computer.endpoint, grant, expiresAt, epoch: moved },
      noStore,
    );
  }
  // Any machine that runs learns of the hand back, so a control grant still unredeemed is refused,
  // and loses the owner's file, which closes every control socket so the bot can act again. That
  // holds even when the machine is not counted as running, so the bot is never left locked out.
  const live = await liveSandbox(bot.id);
  if (live) {
    await markEpoch(live, moved);
    await removeState(live, "owner-control");
  }
  // Running decides only whether the answer carries a view to watch.
  const running = live ? await runningComputer(bot) : null;
  if (!running) return NextResponse.json({ ok: true, epoch: moved }, noStore);
  const { grant, expiresAt } = await makeGrant(running.vm, "observe");
  return NextResponse.json(
    { ok: true, endpoint: running.endpoint, grant, expiresAt, epoch: moved },
    noStore,
  );
}
