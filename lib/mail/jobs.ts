import "server-only";

import { INBOX_STALE_SECONDS } from "@/lib/limits";
import { finishDeletion } from "@/lib/mail/delete-bot";
import { settleCreating } from "@/lib/mail/inbox";
import { syncBotInbox } from "@/lib/mail/ingest";
import { settleBot } from "@/lib/mail/send";
import { reportServerException } from "@/lib/observability/posthog-server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Tables } from "@/lib/supabase/database.types";

type Bot = Tables<"bots">;

/** One bot's failure is reported and the others still run. */
async function each(bots: Bot[], stage: string, work: (bot: Bot) => Promise<unknown>) {
  for (const bot of bots) {
    try {
      await work(bot);
    } catch (error) {
      reportServerException(error, { tags: { area: "mail", stage }, distinctId: bot.user_id });
    }
  }
}

/**
 * The mail work of the job (every account) and of the open hook (one account): new replies,
 * unconfirmed sends, held drafts of trusted bots, inboxes whose creation never answered, and
 * deletions waiting for AgentMail to remove the inbox.
 */
export async function runMail(userId?: string): Promise<void> {
  let query = createAdminClient()
    .from("bots")
    .select("*")
    .in("inbox_state", ["ready", "creating", "deleting"]);
  if (userId) query = query.eq("user_id", userId);
  const { data: bots, error } = await query;
  if (error) throw new Error(`mail job: bot read failed: ${error.message}`);

  const ready = bots.filter((bot) => bot.inbox_state === "ready" && !bot.deleting_at);
  const staleBefore = Date.now() - INBOX_STALE_SECONDS * 1000;
  const creating = bots.filter(
    (bot) =>
      bot.inbox_state === "creating" &&
      !bot.deleting_at &&
      (!bot.inbox_claimed_at || Date.parse(bot.inbox_claimed_at) < staleBefore),
  );
  await each(ready, "sync", syncBotInbox);
  await each(ready, "settle", settleBot);
  await each(creating, "creating", settleCreating);
  await each(
    bots.filter((bot) => bot.deleting_at),
    "delete",
    finishDeletion,
  );
}
