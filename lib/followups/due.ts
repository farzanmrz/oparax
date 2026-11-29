import "server-only";

import { startTimerSession } from "@/lib/agent/session";
import { track } from "@/lib/analytics/events";
import { JOB_MINUTES, MAX_TIMER_TRIES, TIMER_RETRY_HOURS } from "@/lib/limits";
import { discardUnlinkedFollowUps, syncBotInbox } from "@/lib/mail/ingest";
import { adoptEarlyReplies } from "@/lib/mail/send";
import { reportServerException } from "@/lib/observability/posthog-server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Tables } from "@/lib/supabase/database.types";
import { overCap } from "@/lib/usage/ledger";

type Due = Pick<Tables<"follow_ups">, "id" | "user_id" | "bot_id" | "person_id" | "email_id">;

function fail(what: string, error: { message: string }): never {
  throw new Error(`follow-ups: ${what} failed: ${error.message}`);
}

/** No claim, or a claim that ran out (a run that crashed, or a timer session that wrote nothing). */
function unclaimed(now: number): string {
  return `claimed_until.is.null,claimed_until.lt."${new Date(now).toISOString()}"`;
}

/**
 * Takes the row for this run before anything else, so the tick and an open hook never both work
 * one follow-up. Returns the claim's end, which later writes match to prove the row is still ours.
 */
async function claim(id: string, now: number): Promise<string | null> {
  const until = new Date(now + JOB_MINUTES * 60_000).toISOString();
  const { data, error } = await createAdminClient()
    .from("follow_ups")
    .update({ claimed_until: until })
    .eq("id", id)
    .eq("status", "scheduled")
    .or(unclaimed(now))
    .select("id");
  if (error) fail("claim", error);
  return data.length > 0 ? until : null;
}

async function release(id: string, until: string): Promise<void> {
  const { error } = await createAdminClient()
    .from("follow_ups")
    .update({ claimed_until: null })
    .eq("id", id)
    .eq("claimed_until", until);
  if (error) fail("release", error);
}

async function cancel(row: Due, reason: "reply" | "bounce" | "failed"): Promise<void> {
  const { error } = await createAdminClient().rpc("sb_cancel_follow_up", {
    p_user: row.user_id,
    p_person: row.person_id,
    p_reason: reason,
  });
  if (error) fail("cancel", error);
  track("follow_up_cancelled", { reason }, row.user_id);
  await discardUnlinkedFollowUps(row.user_id, row.person_id);
}

/** Whether the person's address bounced or is suppressed, so nothing may be written to it. */
async function unreachable(row: Due): Promise<boolean> {
  const admin = createAdminClient();
  const { data: person, error } = await admin
    .from("people")
    .select("email, email_state")
    .eq("id", row.person_id)
    .eq("user_id", row.user_id)
    .maybeSingle();
  if (error) fail("person read", error);
  if (!person || person.email_state === "bad") return true;
  if (!person.email) return false;
  const { data: suppressed, error: suppressedError } = await admin
    .from("suppressed_addresses")
    .select("address")
    .eq("user_id", row.user_id)
    .eq("address", person.email.toLowerCase())
    .maybeSingle();
  if (suppressedError) fail("suppression read", suppressedError);
  return suppressed !== null;
}

/**
 * Whether the person replied since the first email was claimed. A reply stored while that email
 * was still unconfirmed found no follow-up to cancel, because the follow-up starts at its finish.
 */
async function repliedSinceFirst(row: Due): Promise<boolean> {
  const admin = createAdminClient();
  const { data: first, error } = await admin
    .from("emails")
    .select("claimed_at")
    .eq("id", row.email_id)
    .maybeSingle();
  if (error) fail("first email read", error);
  if (!first?.claimed_at) return false;
  const { count, error: replyError } = await admin
    .from("inbound_messages")
    .select("id", { count: "exact", head: true })
    .eq("person_id", row.person_id)
    .eq("bot_id", row.bot_id)
    .eq("kind", "reply")
    .gte("received_at", first.claimed_at);
  if (replyError) fail("reply read", replyError);
  return (count ?? 0) > 0;
}

async function earlyRepliesChecked(bot: Tables<"bots">, row: Due): Promise<boolean> {
  const { data: first, error } = await createAdminClient()
    .from("emails")
    .select("person_id, claimed_at, thread_id")
    .eq("id", row.email_id)
    .maybeSingle();
  if (error) fail("first email read", error);
  return !first || (await adoptEarlyReplies(bot, first, first.thread_id));
}

/** "failed" when the inbox sync could not finish, so the job shows a failed run. */
async function processOne(row: Due, now: number): Promise<"failed" | undefined> {
  const until = await claim(row.id, now);
  if (!until) return;
  const admin = createAdminClient();

  const { data: bot, error: botError } = await admin
    .from("bots")
    .select("*")
    .eq("id", row.bot_id)
    .eq("user_id", row.user_id)
    .maybeSingle();
  if (botError) fail("bot read", botError);
  // A bot being deleted takes its follow-ups with it; the short claim just runs out.
  if (!bot || bot.deleting_at) return;

  // A reply or bounce that arrived but was not recorded yet cancels the follow-up here. So does an
  // early reply kept as `other` before the first email's thread was stored; while one cannot be
  // read, the inbox check is unfinished and no follow-up goes.
  if (!(await syncBotInbox(bot)) || !(await earlyRepliesChecked(bot, row))) {
    await release(row.id, until);
    return "failed";
  }

  const { data: fresh, error: freshError } = await admin
    .from("follow_ups")
    .select("status, attempts")
    .eq("id", row.id)
    .maybeSingle();
  if (freshError) fail("follow-up read", freshError);
  if (fresh?.status !== "scheduled") return;
  if (await unreachable(row)) {
    await cancel(row, "bounce");
    return;
  }
  if (await repliedSinceFirst(row)) {
    await cancel(row, "reply");
    return;
  }
  if (await overCap(row.user_id)) {
    await release(row.id, until);
    return;
  }
  if (fresh.attempts >= MAX_TIMER_TRIES) {
    await cancel(row, "failed");
    return;
  }

  // The try is counted and the long claim taken before the session starts, so a start that
  // crashes or a session that writes nothing still waits TIMER_RETRY_HOURS before the next try.
  const { data: taken, error: takeError } = await admin
    .from("follow_ups")
    .update({
      attempts: fresh.attempts + 1,
      claimed_until: new Date(now + TIMER_RETRY_HOURS * 3_600_000).toISOString(),
    })
    .eq("id", row.id)
    .eq("status", "scheduled")
    .eq("claimed_until", until)
    .select("id");
  if (takeError) fail("try count", takeError);
  if (taken.length === 0) return;
  await startTimerSession({
    userId: row.user_id,
    botId: row.bot_id,
    followUpId: row.id,
    firstEmailId: row.email_id,
  });
}

/**
 * The follow-ups that are due (one account's for the open hook, every account's for the job):
 * each one is checked again against the inbox, the address, the spending cap and its tries, then
 * handed to the bot's own timer session, which writes it. This makes no model call itself.
 * Answers how many follow-ups failed, so the job can show a failed run (shared.md S11).
 */
export async function processDue(scope: { userId?: string }): Promise<number> {
  const now = Date.now();
  let query = createAdminClient()
    .from("follow_ups")
    .select("id, user_id, bot_id, person_id, email_id")
    .eq("status", "scheduled")
    .lte("due_at", new Date(now).toISOString())
    .or(unclaimed(now))
    .order("due_at");
  if (scope.userId) query = query.eq("user_id", scope.userId);
  const { data: due, error } = await query;
  if (error) fail("due read", error);

  let failed = 0;
  for (const row of due) {
    try {
      if ((await processOne(row, now)) === "failed") failed += 1;
    } catch (error) {
      // One follow-up's failure is reported and the others still run; its claim runs out.
      failed += 1;
      reportServerException(error, {
        tags: { area: "follow-ups", stage: "due" },
        distinctId: row.user_id,
      });
    }
  }
  return failed;
}
