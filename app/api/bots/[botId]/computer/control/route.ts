import { NextResponse } from "next/server";
import { z } from "zod";
import { track } from "@/lib/analytics/events";
import { makeGrant } from "@/lib/computer/grant";
import { reachComputer, removeState, runningComputer, writeState } from "@/lib/computer/sandbox";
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
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });
  const { take, epoch } = body.data;
  const { bot, user } = owned;

  const reached = take ? await reachComputer(bot) : null;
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
    // The bot's driver answers busy from the moment this file exists.
    await writeState(reached.computer.vm, "owner-control", String(Date.now()));
    const { grant, expiresAt } = await makeGrant(reached.computer.vm, "control");
    return NextResponse.json(
      { ok: true, endpoint: reached.computer.endpoint, grant, expiresAt, epoch: moved },
      noStore,
    );
  }
  const running = await runningComputer(bot);
  if (!running) return NextResponse.json({ ok: true, epoch: moved }, noStore);
  // Removing the file closes every control socket, and the bot can act again.
  await removeState(running.vm, "owner-control");
  const { grant, expiresAt } = await makeGrant(running.vm, "observe");
  return NextResponse.json(
    { ok: true, endpoint: running.endpoint, grant, expiresAt, epoch: moved },
    noStore,
  );
}
