import "server-only";

import { endEveSession } from "@/lib/agent/session";
import { runtimeKey } from "@/lib/agent/ticket";
import { track } from "@/lib/analytics/events";
import { INBOX_STALE_SECONDS } from "@/lib/limits";
import { deleteInbox, findInboxByClientId, getInbox } from "@/lib/mail/agentmail";
import { clientIdOf } from "@/lib/mail/inbox";
import { reportServerException } from "@/lib/observability/posthog-server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Tables } from "@/lib/supabase/database.types";

type Bot = Tables<"bots">;

function fail(what: string, error: { message: string } | null): never {
  throw new Error(`delete: ${what} failed: ${error?.message ?? "no row"}`);
}

/** Ends the bot's Eve sessions this server can reach; the rows go with the bot. */
async function endSessions(bot: Bot): Promise<void> {
  const { data, error } = await createAdminClient()
    .from("agent_sessions")
    .select("session_id, mode")
    .eq("bot_id", bot.id)
    .eq("runtime", runtimeKey());
  if (error) fail("session read", error);
  for (const row of data) {
    const mode = row.mode === "timer" ? "timer" : "bot";
    try {
      await endEveSession({ userId: bot.user_id, botId: bot.id, mode }, row.session_id);
    } catch (endError) {
      // A session that cannot be ended here refuses the bot's turns anyway (deleting_at is set).
      reportServerException(endError, { tags: { area: "mail", stage: "end_session" } });
    }
  }
}

async function removeRow(bot: Bot): Promise<void> {
  const { data, error } = await createAdminClient()
    .from("bots")
    .delete()
    .eq("id", bot.id)
    .eq("user_id", bot.user_id)
    .not("deleting_at", "is", null)
    .select("id");
  if (error) fail("row delete", error);
  if (data.length > 0) track("bot_deleted", {}, bot.user_id);
}

/**
 * Deletes the row (its children cascade) only once AgentMail answers that the inbox is gone, so
 * the bot keeps its place until the address is free. The mail job repeats this until then.
 * "failed" is an AgentMail call that did not answer, told apart from expected waiting.
 */
export async function finishDeletion(bot: Bot): Promise<"deleted" | "waiting" | "failed"> {
  // A bot that sends from the owner's Gmail never had an inbox here: there is nothing to free.
  if (bot.mail_account_id) {
    await removeRow(bot);
    return "deleted";
  }
  let inboxId = bot.inbox_id;
  if (!inboxId) {
    // A create that never answered may still have made an inbox under this bot's client id.
    const found = await findInboxByClientId(clientIdOf(bot.id));
    if (!found.ok) return "failed";
    const claimedAt = bot.inbox_claimed_at ? Date.parse(bot.inbox_claimed_at) : 0;
    if (!found.value) {
      if (Date.now() - claimedAt < INBOX_STALE_SECONDS * 1000) return "waiting";
      await removeRow(bot);
      return "deleted";
    }
    inboxId = found.value.inbox_id;
  }

  const current = await getInbox(inboxId);
  if (!current.ok && current.status === 404) {
    await removeRow(bot);
    return "deleted";
  }
  const deleting = (answer: { ok: boolean; status?: number; code?: string | null }) =>
    !answer.ok && answer.status === 409 && answer.code === "resource_deleting";
  if (!current.ok) return deleting(current) ? "waiting" : "failed";
  // Still there and not already being deleted: ask again (202 starts it in the background).
  const asked = await deleteInbox(inboxId);
  return asked.ok || deleting(asked) ? "waiting" : "failed";
}

/** The delete in the instructions panel, after the owner typed the bot's name. */
export async function deleteBot(bot: Bot, confirmName: string): Promise<boolean> {
  if (confirmName !== bot.name) return false;
  let marked = bot;
  if (!bot.deleting_at) {
    const { data, error } = await createAdminClient()
      .from("bots")
      .update({ deleting_at: new Date().toISOString(), inbox_state: "deleting" })
      .eq("id", bot.id)
      .eq("user_id", bot.user_id)
      .is("deleting_at", null)
      .select("*")
      .maybeSingle();
    if (error) fail("mark", error);
    if (data) marked = data;
  }
  await endSessions(marked);
  if (marked.inbox_id) await deleteInbox(marked.inbox_id);
  await finishDeletion(marked);
  return true;
}
