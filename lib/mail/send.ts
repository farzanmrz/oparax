import "server-only";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { track } from "@/lib/analytics/events";
import {
  EMAIL_LIMITS,
  FIRST_EMAILS_PER_BOT_PER_DAY,
  FOLLOW_UP_DAYS,
  SENDING_STALE_SECONDS,
} from "@/lib/limits";
import type { Mail, Sent } from "@/lib/mail/agentmail";
import { discardUnlinkedFollowUps, genuineMessage, providerId } from "@/lib/mail/ingest";
import { hasMailbox, type Mailbox, openMailbox, prepareSend } from "@/lib/mail/provider";
import { reportServerLog } from "@/lib/observability/posthog-server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Tables } from "@/lib/supabase/database.types";

type Email = Tables<"emails">;
type Bot = Tables<"bots">;

export type SendError =
  | "not_found"
  | "stale"
  | "notSent"
  | "emailsCapReached"
  | "mailCapReached"
  | "unconfirmed"
  // The Gmail account it sends from must be connected again; the email stays a draft.
  | "gmailReconnect"
  // The bot tried to send on its own but its trust is ask now; the draft waits for the owner.
  | "ownerSends";
export type SendResult = { ok: true } | { ok: false; error: SendError };

// Kept here, outside the routes' Next.js module, because write_email loads them inside the
// agent bundle, which cannot load Next.js.
/** A subject is one line; a body keeps its line breaks. Both as limited in shared.md section 3. */
export const subjectSchema = z
  .string()
  .transform((value) => value.replace(/[\r\n]+/g, " ").trim())
  .pipe(z.string().min(1).max(EMAIL_LIMITS.subject));
export const bodySchema = z
  .string()
  .transform((value) => value.replace(/\r\n?/g, "\n").trim())
  .pipe(z.string().min(1).max(EMAIL_LIMITS.body));

/**
 * The subject a reply or follow-up is delivered under. AgentMail's reply call takes no subject and
 * uses the thread's, so the stored one is that subject with one "Re: ", held to the limit. Null
 * when the parent has no subject, and the written one is kept.
 */
export function threadSubject(parent: string | null | undefined): string | null {
  const base = (parent ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/^(\s*re\s*:\s*)+/i, "")
    .trim();
  return base ? `Re: ${base}`.slice(0, EMAIL_LIMITS.subject).trim() : null;
}

function fail(what: string, error: { message: string } | null): never {
  throw new Error(`send: ${what} failed: ${error?.message ?? "no row"}`);
}

async function readEmail(emailId: string, botId: string, userId: string) {
  const admin = createAdminClient();
  const [email, bot] = await Promise.all([
    admin
      .from("emails")
      .select("*")
      .eq("id", emailId)
      .eq("bot_id", botId)
      .eq("user_id", userId)
      .maybeSingle(),
    admin
      .from("bots")
      .select("*")
      .eq("id", botId)
      .eq("user_id", userId)
      .is("deleting_at", null)
      .maybeSingle(),
  ]);
  if (email.error) fail("email read", email.error);
  if (bot.error) fail("bot read", bot.error);
  return { email: email.data, bot: bot.data };
}

/** Writes an outcome only onto the attempt that is still open, so a late answer changes nothing. */
async function settle(email: Email, patch: Partial<Email>, from: string[]): Promise<void> {
  const { error } = await createAdminClient()
    .from("emails")
    .update(patch)
    .eq("id", email.id)
    .eq("attempt", email.attempt ?? "")
    .in("status", from);
  if (error) fail("settle", error);
}

/** `sentAt` is when the email left: now for a direct answer, earlier when settled later. */
async function finish(
  bot: Bot,
  email: Email,
  sent: Sent,
  sentAt = new Date().toISOString(),
): Promise<void> {
  const { error } = await createAdminClient().rpc("sb_finish_send", {
    p_email: email.id,
    p_attempt: email.attempt ?? "",
    p_message_id: sent.message_id,
    p_thread_id: sent.thread_id,
    p_sent_at: sentAt,
    p_follow_up_days: FOLLOW_UP_DAYS,
  });
  if (error) fail("finish", error);
  // The email has gone out: a failure here is reported and never turns it into an error or stops
  // the bot's other held and unconfirmed emails.
  await adoptEarlyReplies(bot, email, sent.thread_id).catch((failure) =>
    reportServerLog(
      "send: early replies step failed",
      { error: failure, scope: "mail" },
      { distinctId: bot.user_id },
    ),
  );
}

/**
 * A reply from another address that arrived before this send's thread id was stored could not be
 * matched and was kept as `other`. Once the thread is known, such a message received since the
 * claim is that person's reply and stops the follow-up. Stored rows keep no labels, so each is
 * read again and judged by the same rules as a new message. It runs when the send finishes and
 * again before any follow-up goes, because a message can be stored just after the first look.
 * Answers false while a matching message cannot be read (other than gone): the check is unfinished.
 */
export async function adoptEarlyReplies(
  bot: Bot,
  first: Pick<Email, "person_id" | "claimed_at">,
  threadId: string | null,
): Promise<boolean> {
  if (!first.claimed_at || !hasMailbox(bot) || !threadId) return true;
  const admin = createAdminClient();
  const { data: rows, error } = await admin
    .from("inbound_messages")
    .select("id")
    .eq("bot_id", bot.id)
    .eq("kind", "other")
    .eq("thread_id", threadId)
    .gte("received_at", first.claimed_at);
  if (error) fail("early replies read", error);
  if (rows.length === 0) return true;
  const opened = await openMailbox(bot);
  if (!opened.ok) return false;
  let adopted = false;
  let finished = true;
  for (const row of rows) {
    const message = await opened.box.read(providerId(bot.id, row.id));
    if (!message.ok) {
      if (message.status !== 404) finished = false;
      continue;
    }
    if (!genuineMessage(bot, message.value)) continue;
    const { data: marked, error: markError } = await admin
      .from("inbound_messages")
      .update({ kind: "reply", person_id: first.person_id })
      .eq("id", row.id)
      .eq("bot_id", bot.id)
      .eq("kind", "other")
      .select("id");
    if (markError) fail("early reply write", markError);
    if (marked.length > 0) {
      adopted = true;
      track("reply_received", {}, bot.user_id);
    }
  }
  if (!adopted) return finished;
  const { error: cancelError } = await admin.rpc("sb_cancel_follow_up", {
    p_user: bot.user_id,
    p_person: first.person_id,
    p_reason: "reply",
  });
  if (cancelError) fail("follow-up cancel", cancelError);
  await discardUnlinkedFollowUps(bot.user_id, first.person_id);
  return finished;
}

/** Whether the recipient is still a saved person with this address, and not suppressed. */
async function recipientStillOk(email: Email): Promise<boolean> {
  const admin = createAdminClient();
  const [person, suppressed] = await Promise.all([
    admin
      .from("people")
      .select("status, email, email_state")
      .eq("id", email.person_id)
      .eq("bot_id", email.bot_id)
      .maybeSingle(),
    admin
      .from("suppressed_addresses")
      .select("address")
      .eq("user_id", email.user_id)
      .eq("address", email.to_address.toLowerCase())
      .maybeSingle(),
  ]);
  if (person.error) fail("person read", person.error);
  if (suppressed.error) fail("suppression read", suppressed.error);
  return (
    !suppressed.data &&
    person.data?.status === "saved" &&
    person.data.email_state === "found" &&
    person.data.email?.toLowerCase() === email.to_address.toLowerCase()
  );
}

/**
 * A follow-up still due: its row is not cancelled and the person has not replied since. Null while
 * an early reply in the first email's thread cannot be read, so nothing is decided yet.
 */
async function followUpStillDue(bot: Bot, email: Email): Promise<boolean | null> {
  const admin = createAdminClient();
  const { data: row, error } = await admin
    .from("follow_ups")
    .select("status, email_id")
    .eq("follow_up_email_id", email.id)
    .maybeSingle();
  if (error) fail("follow-up read", error);
  if (!row || row.status === "cancelled") return false;
  const { data: first, error: firstError } = await admin
    .from("emails")
    .select("person_id, claimed_at, sent_at, thread_id")
    .eq("id", row.email_id)
    .single();
  if (firstError) fail("first email read", firstError);
  if (!(await adoptEarlyReplies(bot, first, first.thread_id))) return null;
  // From the claim, at or after it as the follow-up job counts (lib/followups/due.ts): a reply can
  // arrive while the first email is still unconfirmed.
  const { count, error: replyError } = await admin
    .from("inbound_messages")
    .select("id", { count: "exact", head: true })
    .eq("person_id", email.person_id)
    .eq("bot_id", email.bot_id)
    .eq("kind", "reply")
    .gte("received_at", first.claimed_at ?? first.sent_at ?? email.created_at);
  if (replyError) fail("reply read", replyError);
  return (count ?? 0) === 0;
}

async function stillWanted(bot: Bot, email: Email): Promise<boolean> {
  return (
    (await recipientStillOk(email)) &&
    (email.kind !== "follow_up" || (await followUpStillDue(bot, email)) === true)
  );
}

/** What the provider's answer to a send makes of the email. */
export type SendOutcome =
  | { next: "sent"; sent: Sent }
  // The provider's daily send limit: the draft waits for tomorrow instead of failing.
  | { next: "held" }
  // Google refused the token: the email goes back to a draft, never a failed send.
  | { next: "reconnect" }
  | { next: "failed" }
  | { next: "unconfirmed" };

export function sendOutcome(answer: Mail<Sent>): SendOutcome {
  if (answer.ok) return { next: "sent", sent: answer.value };
  if (answer.code === "gmailReconnect") return { next: "reconnect" };
  if (answer.kind === "rate_limited" || answer.code === "limit_exceeded") return { next: "held" };
  if (answer.kind === "definite") return { next: "failed" };
  return { next: "unconfirmed" };
}

/** Stores AgentMail's answer to a send of `email` (status `sending` or `unconfirmed`). */
async function record(
  bot: Bot,
  email: Email,
  answer: Mail<Sent>,
  by: "owner" | "bot",
  sentAt?: string,
): Promise<SendResult> {
  const outcome = sendOutcome(answer);
  if (outcome.next === "sent") {
    await finish(bot, email, outcome.sent, sentAt);
    track("email_sent", { kind: kindOf(email), by }, email.user_id);
    return { ok: true };
  }
  if (outcome.next === "held") {
    // Only a send that was never in doubt goes back to a draft: a draft is sent again under a new
    // key, which could deliver an uncertain send twice. An unconfirmed one stays unconfirmed.
    await settle(email, { status: "draft", held: "mail_cap" }, ["sending"]);
    return { ok: false, error: "mailCapReached" };
  }
  if (outcome.next === "reconnect") {
    // Google refused before sending, so a draft sent again later cannot deliver it twice.
    await settle(email, { status: "draft", error: "gmailReconnect" }, ["sending"]);
    return { ok: false, error: "gmailReconnect" };
  }
  if (outcome.next === "failed") {
    await settle(email, { status: "failed", error: "notSent" }, ["sending", "unconfirmed"]);
    track("email_failed", {}, email.user_id);
    return { ok: false, error: "notSent" };
  }
  await settle(email, { status: "unconfirmed" }, ["sending"]);
  return { ok: false, error: "unconfirmed" };
}

function kindOf(email: Email): "first" | "follow_up" | "reply" {
  return email.kind === "reply" ? "reply" : email.kind === "follow_up" ? "follow_up" : "first";
}

/**
 * S13: the only code path that sends. The email goes out exactly as it was approved at `version`
 * (owner, November 29, 2026: "it is me sending the email"). `onClaimed` runs once the claim holds
 * this version (or met the daily cap), so a choice tied to this draft follows the draft as it is
 * at the moment of sending; its failure is reported and never stops the send.
 */
export async function sendEmail(input: {
  emailId: string;
  botId: string;
  userId: string;
  version: number;
  by: "owner" | "bot";
  onClaimed?: () => Promise<void>;
}): Promise<SendResult> {
  const { email, bot } = await readEmail(input.emailId, input.botId, input.userId);
  if (!email || !bot) return { ok: false, error: "not_found" };
  // The caller read the trust earlier; the owner may have switched it back to ask since.
  if (input.by === "bot" && bot.trust !== "auto") return { ok: false, error: "ownerSends" };
  if (!hasMailbox(bot)) return { ok: false, error: "notSent" };
  // The mailbox opens before the claim, so a Gmail grant that is gone leaves the draft untouched.
  const opened = await openMailbox(bot);
  if (!opened.ok) {
    if (opened.error === "gmailReconnect") await markReconnect(email, input.version);
    return { ok: false, error: opened.error };
  }
  if (!(await prepareSend(bot))) return { ok: false, error: "notSent" };

  const attempt = randomUUID();
  // At or just before the claim's own time, so a reply that came after the claim is never missed.
  const claimedAt = new Date().toISOString();
  const { data: claim, error: claimError } = await createAdminClient().rpc("sb_claim_email", {
    p_email: email.id,
    p_bot: bot.id,
    p_user: bot.user_id,
    p_version: input.version,
    p_attempt: attempt,
    p_daily_max: FIRST_EMAILS_PER_BOT_PER_DAY,
  });
  if (claimError) fail("claim", claimError);
  if (claim === "gone") return { ok: false, error: "not_found" };
  if (claim === "stale") return { ok: false, error: "stale" };
  if (input.onClaimed) {
    await input.onClaimed().catch((error) =>
      reportServerLog(
        "send: after-claim step failed",
        { error, scope: "mail" },
        {
          distinctId: bot.user_id,
        },
      ),
    );
  }
  if (claim === "cap") {
    // The claim marked the email held for the cap. A failed first email retried at the cap waits
    // as a held draft like any other, instead of staying failed.
    const { error: holdError } = await createAdminClient()
      .from("emails")
      .update({ status: "draft", error: null })
      .eq("id", email.id)
      .eq("bot_id", bot.id)
      .eq("version", input.version)
      .eq("status", "failed");
    if (holdError) fail("cap hold", holdError);
    track("cap_reached", { limit: "emails" }, bot.user_id);
    return { ok: false, error: "emailsCapReached" };
  }
  const claimed: Email = { ...email, attempt, status: "sending", claimed_at: claimedAt };
  // The claim locked the bot row, so the trust read now is the trust at the moment of sending.
  if (input.by === "bot" && !(await stillTrusted(bot.id))) {
    await settle(claimed, { status: "draft", held: email.held, error: email.error }, ["sending"]);
    return { ok: false, error: "ownerSends" };
  }

  if (!(await recipientStillOk(claimed))) {
    await settle(claimed, { status: "failed", error: "notSent" }, ["sending"]);
    return { ok: false, error: "notSent" };
  }
  if (claimed.kind === "follow_up") {
    const due = await followUpStillDue(bot, claimed);
    // An early reply that cannot be read yet: the draft waits and nothing is sent. The mark is
    // written on every pass (the claim clears it), so a trusted bot's mail job sends it later.
    if (due === null) {
      await settle(claimed, { status: "draft", held: email.held, error: "replyCheck" }, [
        "sending",
      ]);
      return { ok: false, error: "notSent" };
    }
    if (!due) {
      await settle(claimed, { status: "discarded" }, ["sending"]);
      return { ok: false, error: "stale" };
    }
  }
  return record(bot, claimed, await opened.box.deliver(claimed), input.by);
}

/** The draft says why it waits, so the card shows it and a trusted bot sends it once reconnected. */
async function markReconnect(email: Email, version: number): Promise<void> {
  const { error } = await createAdminClient()
    .from("emails")
    .update({ error: "gmailReconnect" })
    .eq("id", email.id)
    .eq("version", version)
    .eq("status", "draft");
  if (error) fail("reconnect mark", error);
}

async function stillTrusted(botId: string): Promise<boolean> {
  const { data, error } = await createAdminClient()
    .from("bots")
    .select("trust")
    .eq("id", botId)
    .maybeSingle();
  if (error) fail("trust read", error);
  return data?.trust === "auto";
}

/** A send that never answered within `SENDING_STALE_SECONDS` becomes unconfirmed. */
async function expireSending(botId: string): Promise<void> {
  const { error } = await createAdminClient()
    .from("emails")
    .update({ status: "unconfirmed" })
    .eq("bot_id", botId)
    .eq("status", "sending")
    .lt("claimed_at", new Date(Date.now() - SENDING_STALE_SECONDS * 1000).toISOString());
  if (error) fail("expire", error);
}

/**
 * When a successful repeat's message left. The repeat may itself be the first delivery, hours after
 * the claim, so the provider's own timestamp is used; the claim time only when it cannot be read.
 */
async function repeatSentAt(box: Mailbox, email: Email, sent: Sent): Promise<string | undefined> {
  const message = await box.read(sent.message_id);
  return (message?.ok && message.value.timestamp) || (email.claimed_at ?? undefined);
}

/**
 * Settles one unconfirmed email. Inside AgentMail's idempotency window the same call is repeated
 * with the same key and payload, and AgentMail answers the original message rather than sending
 * again. Gmail has no such window, so its sends are only looked up. After the wait, only a
 * complete look through the sent mail with no match marks it failed.
 */
export async function settleUnconfirmed(bot: Bot, email: Email, canDeliver = true): Promise<void> {
  if (email.status !== "unconfirmed" || !email.attempt || !hasMailbox(bot)) return;
  const opened = await openMailbox(bot);
  if (!opened.ok) return;
  const box = opened.box;
  const age = Date.now() - (email.claimed_at ? Date.parse(email.claimed_at) : 0);
  // A repeat delivers the email if the first call never reached AgentMail, so it is made only while
  // the email is still wanted: the address not suppressed since, no reply to a follow-up since.
  if (canDeliver && age < box.repeatWindowMs && (await stillWanted(bot, email))) {
    const answer = await box.deliver(email);
    // Only a success is recorded. A rejected repeat (a 401, say) says nothing about the first
    // call, which may have gone out; 409 is a request still in flight or a changed payload. All
    // stay unconfirmed, and the sent-mail check decides after the window.
    if (answer.ok)
      await record(bot, email, answer, "bot", await repeatSentAt(box, email, answer.value));
    return;
  }
  const found = await box.findSent(email);
  if (found === "unknown") return;
  if (found === "absent") {
    // Before the wait is over a send still in flight may not be listed yet.
    if (age < box.absentWaitMs) return;
    await settle(email, { status: "failed", error: "notSent" }, ["unconfirmed"]);
    track("email_failed", {}, email.user_id);
    return;
  }
  await finish(bot, email, found.sent, found.sentAt);
}

function startOfUtcDay(): string {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  ).toISOString();
}

/**
 * The mail job for one ready bot: its unconfirmed emails, and its held drafts and paused follow-ups
 * when trusted.
 * `canDeliver` is false when this run could not check the inbox: a reply may be waiting unseen,
 * so nothing is delivered; stale sends still become unconfirmed and sends found in the sent mail
 * are still finished.
 */
export async function settleBot(bot: Bot, canDeliver = true): Promise<void> {
  if (!hasMailbox(bot) || bot.deleting_at) return;
  await expireSending(bot.id);
  const admin = createAdminClient();
  const { data: unconfirmed, error } = await admin
    .from("emails")
    .select("*")
    .eq("bot_id", bot.id)
    .eq("status", "unconfirmed");
  if (error) fail("unconfirmed read", error);
  for (const email of unconfirmed) await settleUnconfirmed(bot, email, canDeliver);
  // A bot on ask keeps its held drafts and paused follow-ups; the card says why they wait.
  if (bot.trust !== "auto" || !canDeliver) return;
  const { data: held, error: heldError } = await admin
    .from("emails")
    .select("id, version")
    .eq("bot_id", bot.id)
    .eq("status", "draft")
    .not("held", "is", null)
    .neq("kind", "reply")
    // Held today means the limit is still today's; the day has to turn first.
    .lt("updated_at", startOfUtcDay());
  if (heldError) fail("held read", heldError);
  // A follow-up paused because an early reply could not be read waits for no day to turn, unless
  // the mail limit also holds it: then the held read above takes it once the day has turned. A
  // draft that waited for its Gmail account to be connected again goes once it is.
  const { data: paused, error: pausedError } = await admin
    .from("emails")
    .select("id, version")
    .eq("bot_id", bot.id)
    .eq("status", "draft")
    .neq("kind", "reply")
    .or("and(kind.eq.follow_up,error.eq.replyCheck),error.eq.gmailReconnect")
    .is("held", null);
  if (pausedError) fail("paused read", pausedError);
  const waiting = new Map([...held, ...paused].map((email) => [email.id, email]));
  for (const email of waiting.values()) {
    await sendEmail({
      emailId: email.id,
      botId: bot.id,
      userId: bot.user_id,
      version: email.version,
      by: "bot",
    });
  }
}
