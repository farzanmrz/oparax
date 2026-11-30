import "server-only";

import { INBOX_STALE_SECONDS } from "@/lib/limits";
import { finishDeletion } from "@/lib/mail/delete-bot";
import { settleCreating } from "@/lib/mail/inbox";
import { syncBotInbox } from "@/lib/mail/ingest";
import { hasMailbox } from "@/lib/mail/provider";
import { settleBot } from "@/lib/mail/send";
import { reportServerException } from "@/lib/observability/posthog-server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Tables } from "@/lib/supabase/database.types";

type Bot = Tables<"bots">;

/** One bot's failure is reported and the others still run; the answer is how many failed. */
async function each(
  bots: Bot[],
  stage: string,
  work: (bot: Bot) => Promise<unknown>,
): Promise<number> {
  let failed = 0;
  for (const bot of bots) {
    try {
      await work(bot);
    } catch (error) {
      failed += 1;
      reportServerException(error, { tags: { area: "mail", stage }, distinctId: bot.user_id });
    }
  }
  return failed;
}

/**
 * The mail work of the job (every account) and of the open hook (one account): new replies,
 * unconfirmed sends, held drafts of trusted bots, inboxes whose creation never answered, and
 * deletions waiting for AgentMail to remove the inbox. Answers how many pieces of work failed, an
 * inbox sync that could not finish included, so the job can show a failed run (shared.md S11).
 */
export async function runMail(userId?: string): Promise<number> {
  let query = createAdminClient()
    .from("bots")
    .select("*")
    .or("inbox_state.in.(ready,creating,deleting),mail_account_id.not.is.null");
  if (userId) query = query.eq("user_id", userId);
  const { data: bots, error } = await query;
  if (error) throw new Error(`mail job: bot read failed: ${error.message}`);

  const ready = bots.filter((bot) => hasMailbox(bot) && !bot.deleting_at);
  const staleBefore = Date.now() - INBOX_STALE_SECONDS * 1000;
  const creating = bots.filter(
    (bot) =>
      bot.inbox_state === "creating" &&
      !bot.deleting_at &&
      (!bot.inbox_claimed_at || Date.parse(bot.inbox_claimed_at) < staleBefore),
  );
  // A bot whose inbox could not be checked delivers nothing this run: a held or unconfirmed
  // follow-up could otherwise go out after a reply that is still unread.
  const synced = new Set<string>();
  let unsynced = 0;
  let failed = await each(ready, "sync", async (bot) => {
    if (await syncBotInbox(bot)) synced.add(bot.id);
    else unsynced += 1;
  });
  failed += unsynced;
  failed += await each(ready, "settle", (bot) => settleBot(bot, synced.has(bot.id)));
  // An AgentMail call that failed is counted and reported, apart from expected waiting; every bot
  // is still processed.
  failed += await each(creating, "creating", async (bot) => {
    if ((await settleCreating(bot)) === "failed") {
      throw new Error("mail job: the inbox lookup did not answer");
    }
  });
  failed += await each(
    bots.filter((bot) => bot.deleting_at),
    "delete",
    async (bot) => {
      if ((await finishDeletion(bot)) === "failed") {
        throw new Error("mail job: the inbox deletion check did not answer");
      }
    },
  );
  return failed;
}
