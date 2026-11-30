import "server-only";

import { z } from "zod";
import { track } from "@/lib/analytics/events";
import { INBOX_STALE_SECONDS, MAX_BOTS_TOTAL } from "@/lib/limits";
import { createInbox, findInboxByClientId, type Inbox } from "@/lib/mail/agentmail";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Tables } from "@/lib/supabase/database.types";

type Bot = Tables<"bots">;

/** The email name's length, as the `emailNameInvalid` copy states it (shared.md section 5). */
export const EMAIL_LOCAL_MIN = 3;
export const EMAIL_LOCAL_MAX = 40;

const LOCAL_PATTERN = new RegExp(
  `^[a-z][a-z0-9.-]{${EMAIL_LOCAL_MIN - 1},${EMAIL_LOCAL_MAX - 1}}$`,
);

/** An email name as typed: trimmed and lowercased, then held to the address rule. */
export const emailLocalSchema = z
  .string()
  .max(200)
  .transform((value) => value.trim().toLowerCase())
  .pipe(z.string().regex(LOCAL_PATTERN));

export type InboxError =
  | "emailNameInvalid"
  | "invalid"
  | "botLimit"
  | "emailNameTaken"
  | "inboxFailed";

export const clientIdOf = (botId: string) => `oparax-${botId}`;

function fail(what: string, error: { message: string } | null): never {
  throw new Error(`inbox: ${what} failed: ${error?.message ?? "no row"}`);
}

/**
 * Moves a bot out of `creating`, only while the claim being settled (`claimedAt`, as read) is still
 * the bot's, so a late answer to an older attempt never frees a newer claim.
 */
async function leaveCreating(bot: Bot, to: "none" | "failed", claimedAt: string | null) {
  const query = createAdminClient()
    .from("bots")
    .update({ inbox_state: to })
    .eq("id", bot.id)
    .eq("user_id", bot.user_id)
    .eq("inbox_state", "creating");
  const { error } = await (claimedAt
    ? query.eq("inbox_claimed_at", claimedAt)
    : query.is("inbox_claimed_at", null));
  if (error) fail("release", error);
}

/**
 * The inbox exists at AgentMail and carries this bot's client id: store it and finish setup, only
 * while the claim being settled is still the bot's.
 */
async function adopt(bot: Bot, inbox: Inbox, claimedAt: string | null): Promise<string> {
  const query = createAdminClient()
    .from("bots")
    .update({
      email_local: inbox.email.split("@")[0] ?? inbox.email,
      email_address: inbox.email.toLowerCase(),
      inbox_id: inbox.inbox_id,
      inbox_state: "ready",
      setup_state: "done",
      sender_name: bot.name,
      inbox_display_name: inbox.display_name ?? bot.name,
    })
    .eq("id", bot.id)
    .eq("user_id", bot.user_id)
    .eq("inbox_state", "creating");
  const { data, error } = await (claimedAt
    ? query.eq("inbox_claimed_at", claimedAt)
    : query.is("inbox_claimed_at", null)
  )
    .select("email_address")
    .maybeSingle();
  if (error) fail("adopt", error);
  if (data) track("bot_created", {}, bot.user_id);
  return data?.email_address ?? inbox.email;
}

/**
 * A `creating` bot whose answer never came back: AgentMail is asked by client id, never by
 * address. Found: adopted. Not found once `INBOX_STALE_SECONDS` have passed: the place is freed.
 */
export async function settleCreating(
  bot: Bot,
): Promise<"adopted" | "released" | "pending" | "failed"> {
  const found = await findInboxByClientId(clientIdOf(bot.id));
  // A lookup AgentMail did not answer leaves the bot creating, and is told apart from waiting so
  // the mail job shows a failed run.
  if (!found.ok) return "failed";
  if (found.value) {
    await adopt(bot, found.value, bot.inbox_claimed_at);
    return "adopted";
  }
  const claimedAt = bot.inbox_claimed_at ? Date.parse(bot.inbox_claimed_at) : 0;
  if (Date.now() - claimedAt < INBOX_STALE_SECONDS * 1000) return "pending";
  await leaveCreating(bot, "none", bot.inbox_claimed_at);
  return "released";
}

/** The email name card's Create inbox press (S10). The route has proved the bot is the caller's. */
export async function createBotInbox(
  bot: Bot,
  rawLocal: unknown,
): Promise<{ ok: true; address: string } | { ok: false; error: InboxError }> {
  const local = emailLocalSchema.safeParse(rawLocal);
  if (!local.success) return { ok: false, error: "emailNameInvalid" };
  if (
    bot.email_address ||
    bot.mail_account_id ||
    bot.inbox_state === "ready" ||
    bot.inbox_state === "deleting"
  ) {
    return { ok: false, error: "invalid" };
  }
  if (bot.inbox_state === "creating") {
    const settled = await settleCreating(bot);
    if (settled === "pending" || settled === "failed") return { ok: false, error: "inboxFailed" };
    if (settled === "adopted") {
      const { data, error } = await createAdminClient()
        .from("bots")
        .select("email_address")
        .eq("id", bot.id)
        .single();
      if (error) fail("read", error);
      return data.email_address
        ? { ok: true, address: data.email_address }
        : { ok: false, error: "inboxFailed" };
    }
  }

  const { data: claimed, error: claimError } = await createAdminClient().rpc(
    "sb_claim_inbox_slot",
    { p_bot: bot.id, p_user: bot.user_id, p_max: MAX_BOTS_TOTAL },
  );
  if (claimError) fail("claim", claimError);
  if (!claimed) {
    track("cap_reached", { limit: "bots" }, bot.user_id);
    return { ok: false, error: "botLimit" };
  }
  // This attempt's claim, which its own release or adoption must still find.
  const { data: claim, error: claimReadError } = await createAdminClient()
    .from("bots")
    .select("inbox_claimed_at")
    .eq("id", bot.id)
    .single();
  if (claimReadError) fail("claim read", claimReadError);
  const claimedAt = claim.inbox_claimed_at;

  const clientId = clientIdOf(bot.id);
  const created = await createInbox({
    username: local.data,
    displayName: bot.name,
    clientId,
  });
  if (created.ok) {
    // A repeat create answers the inbox that already carries this client id; any other is refused.
    if (created.value.client_id && created.value.client_id !== clientId) {
      await leaveCreating(bot, "failed", claimedAt);
      return { ok: false, error: "inboxFailed" };
    }
    return { ok: true, address: await adopt(bot, created.value, claimedAt) };
  }
  if (created.code === "resource_taken") {
    await leaveCreating(bot, "none", claimedAt);
    return { ok: false, error: "emailNameTaken" };
  }
  // A definite refusal frees the place; an unclear answer keeps it until the lookup settles it.
  if (created.kind !== "unclear") await leaveCreating(bot, "failed", claimedAt);
  return { ok: false, error: "inboxFailed" };
}
