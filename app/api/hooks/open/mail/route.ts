import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { runMail } from "@/lib/mail/jobs";
import { routeUser } from "@/lib/owner";
import { createAdminClient } from "@/lib/supabase/admin";

/** How long one person's open-hook run holds its claim. */
const CLAIM_SECONDS = 60;

/** Posted once when a chat opens: the signed-in person's due mail work, even with no tick (S11). */
export async function POST() {
  const owner = await routeUser();
  if (owner instanceof NextResponse) return owner;
  const job = `mail:${owner.user.id}`;
  const runId = randomUUID();
  const admin = createAdminClient();
  const { data: claimed, error } = await admin.rpc("sb_claim_run", {
    p_job: job,
    p_run_id: runId,
    p_ttl_seconds: CLAIM_SECONDS,
  });
  if (error) throw new Error(`mail hook: claim failed: ${error.message}`);
  if (!claimed) return new NextResponse(null, { status: 204 });
  try {
    await runMail(owner.user.id);
  } finally {
    await admin.rpc("sb_release_run", { p_job: job, p_run_id: runId });
  }
  return new NextResponse(null, { status: 204 });
}
