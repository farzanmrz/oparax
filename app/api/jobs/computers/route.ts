import { randomUUID, timingSafeEqual } from "node:crypto";
import { Sandbox } from "@vercel/sandbox";
import { NextResponse } from "next/server";
import { z } from "zod";
import { COMPUTER_PREFIX, computerName, isRunning } from "@/lib/computer/sandbox";
import { JOB_MINUTES } from "@/lib/limits";
import { reportServerException } from "@/lib/observability/posthog-server";
import { createAdminClient } from "@/lib/supabase/admin";

const JOB = "computers";
const botId = z.uuid();

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * The tick's computer job (S11): deletes the computers of bots that no longer exist, and gives
 * control back to the bot on every computer that went to sleep while the owner held it. Listing
 * and deleting never start a computer, and a repeat finds nothing left to do.
 */
export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const runId = randomUUID();
  const admin = createAdminClient();
  const { data: claimed, error } = await admin.rpc("sb_claim_run", {
    p_job: JOB,
    p_run_id: runId,
    p_ttl_seconds: JOB_MINUTES * 60,
  });
  if (error) throw new Error(`computers job: claim failed: ${error.message}`);
  if (!claimed) return NextResponse.json({ ok: true, skipped: true });
  // One computer's failure is reported and the others are still handled; any failure makes the
  // run answer 500, after the claim is released.
  let failed = 0;
  const each = async (stage: string, work: () => Promise<void>) => {
    try {
      await work();
    } catch (failure) {
      failed += 1;
      reportServerException(failure, { tags: { area: "computers", stage } });
    }
  };
  try {
    // Only this app's bot computers carry the prefix; main's desktops are never listed.
    const sandboxes = await (await Sandbox.list({ namePrefix: COMPUTER_PREFIX })).toArray();
    const ids = sandboxes
      .map((sandbox) => sandbox.name.slice(COMPUTER_PREFIX.length))
      .filter((id) => botId.safeParse(id).success);
    if (ids.length > 0) {
      const { data: bots, error: botsError } = await admin.from("bots").select("id").in("id", ids);
      if (botsError) throw new Error(`computers job: bot read failed: ${botsError.message}`);
      const live = new Set(bots.map((bot) => bot.id));
      for (const id of ids.filter((id) => !live.has(id))) {
        await each("orphan", async () => {
          const sandbox = await Sandbox.get({ name: computerName(id), resume: false });
          // Its saved browser state goes too, so a deleted bot leaves no stored computer behind.
          await sandbox.delete({ deleteOrphanSnapshots: true });
        });
      }
    }

    const { data: held, error: heldError } = await admin
      .from("computers")
      .select("bot_id, user_id, status, granted_until, epoch")
      .eq("driver", "owner");
    if (heldError) throw new Error(`computers job: row read failed: ${heldError.message}`);
    for (const row of held.filter((row) => !isRunning(row))) {
      await each("control", async () => {
        // Through the epoch, so a tab that took control a moment ago keeps it.
        const { error: moveError } = await admin.rpc("sb_move_control", {
          p_bot: row.bot_id,
          p_user: row.user_id,
          p_to: "bot",
          p_epoch: row.epoch,
        });
        if (moveError) throw new Error(`computers job: control move failed: ${moveError.message}`);
      });
    }
  } finally {
    await admin.rpc("sb_release_run", { p_job: JOB, p_run_id: runId });
  }
  if (failed > 0) return NextResponse.json({ ok: false, failed }, { status: 500 });
  return NextResponse.json({ ok: true });
}
