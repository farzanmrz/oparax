import "server-only";

import { GMAIL_WATCH_DAYS } from "@/lib/limits";
import type { Message } from "@/lib/mail/agentmail";
import { type GmailMessage, getGmailMessage, getThread, toMessage } from "@/lib/mail/gmail";
import { openGmail } from "@/lib/mail/gmail-accounts";
import { reportServerLog } from "@/lib/observability/posthog-server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Tables } from "@/lib/supabase/database.types";

type Bot = Tables<"bots">;

function fail(what: string, error: { message: string } | null): never {
  throw new Error(`gmail sync: ${what} failed: ${error?.message ?? "no row"}`);
}

/**
 * The threads this bot started and still watches: one of its emails in it was sent within
 * `GMAIL_WATCH_DAYS`, or its follow-up still waits. Only these are ever read: never the rest of
 * the owner's mailbox.
 */
async function watchedThreads(bot: Bot): Promise<string[]> {
  const admin = createAdminClient();
  const since = new Date(Date.now() - GMAIL_WATCH_DAYS * 24 * 3600_000).toISOString();
  const { data: recent, error } = await admin
    .from("emails")
    .select("thread_id")
    .eq("bot_id", bot.id)
    .eq("status", "sent")
    .not("thread_id", "is", null)
    .gte("sent_at", since);
  if (error) fail("recent threads read", error);
  const { data: waiting, error: waitingError } = await admin
    .from("follow_ups")
    .select("email_id")
    .eq("bot_id", bot.id)
    .in("status", ["scheduled", "drafted"]);
  if (waitingError) fail("waiting follow-ups read", waitingError);
  const threads = new Set(recent.map((row) => row.thread_id));
  if (waiting.length > 0) {
    const { data: firsts, error: firstsError } = await admin
      .from("emails")
      .select("thread_id")
      .eq("bot_id", bot.id)
      .in(
        "id",
        waiting.map((row) => row.email_id),
      )
      .not("thread_id", "is", null);
    if (firstsError) fail("waiting threads read", firstsError);
    for (const row of firsts) threads.add(row.thread_id);
  }
  return [...threads].filter((id): id is string => !!id);
}

/**
 * The Gmail side of the inbox sync (S18): each watched thread is read without content, every new
 * message in it that the owner's account did not send is read in full, then given oldest first
 * to the same ingest as AgentMail's mail. False when a read could not finish.
 */
export async function syncGmailThreads(
  bot: Bot,
  ingest: (bot: Bot, message: Message) => Promise<void>,
): Promise<boolean> {
  const threads = await watchedThreads(bot);
  if (threads.length === 0) return true;
  const session = await openGmail(bot);
  // A grant that is gone sends nothing either, so nothing waits on this check: its drafts stay
  // drafts until the owner connects the account again, and the next sync reads the threads then.
  if (!session.ok) return session.error === "gmailReconnect";

  const { data: stored, error } = await createAdminClient()
    .from("inbound_messages")
    .select("id")
    .eq("bot_id", bot.id)
    .in("thread_id", threads);
  if (error) fail("known read", error);
  // A message this bot stored under its prefixed id is known too (lib/mail/ingest.ts).
  const known = new Set(stored.map((row) => row.id.replace(`${bot.id}:`, "")));

  const fresh: string[] = [];
  for (const threadId of threads) {
    const thread = await getThread(session.token, threadId);
    // A thread the owner deleted from Gmail has nothing more to read.
    if (!thread.ok && thread.status === 404) continue;
    if (!thread.ok) return false;
    for (const message of thread.value.messages) {
      const own = message.labelIds.includes("SENT") || message.labelIds.includes("DRAFT");
      if (own || known.has(message.id)) continue;
      fresh.push(message.id);
    }
  }
  // The thread read carries no time, so each message is read in full first and its own time
  // orders them.
  const full: GmailMessage[] = [];
  for (const id of fresh) {
    const read = await getGmailMessage(session.token, id, "full");
    if (!read.ok && read.status === 404) {
      reportServerLog(
        "gmail sync: a thread message was not found",
        { scope: "mail" },
        { distinctId: bot.user_id },
      );
      continue;
    }
    if (!read.ok) return false;
    full.push(read.value);
  }
  full.sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
  for (const message of full) {
    await ingest(bot, toMessage(session.accountId, message));
  }
  return true;
}
