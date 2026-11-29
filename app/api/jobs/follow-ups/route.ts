import { randomUUID, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { processDue } from "@/lib/followups/due";
import { JOB_MINUTES } from "@/lib/limits";
import { createAdminClient } from "@/lib/supabase/admin";

const JOB = "follow-ups";

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** The tick's follow-up job (S11): every account's due follow-ups, one run at a time. */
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
  if (error) throw new Error(`follow-ups job: claim failed: ${error.message}`);
  if (!claimed) return NextResponse.json({ ok: true, skipped: true });
  let failed: number;
  try {
    failed = await processDue({});
  } finally {
    await admin.rpc("sb_release_run", { p_job: JOB, p_run_id: runId });
  }
  // Every piece of work ran; any that failed makes the run show as failed in the schedule history.
  if (failed > 0) return NextResponse.json({ ok: false, failed }, { status: 500 });
  return NextResponse.json({ ok: true });
}
