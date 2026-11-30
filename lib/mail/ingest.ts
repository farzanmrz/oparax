import "server-only";

import { z } from "zod";
import { track } from "@/lib/analytics/events";
import { getMessage, listMessages, type Message, type MessageItem } from "@/lib/mail/agentmail";
import { syncGmailThreads } from "@/lib/mail/gmail-sync";
import { reportServerLog } from "@/lib/observability/posthog-server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Tables } from "@/lib/supabase/database.types";

type Bot = Tables<"bots">;
type Kind = "reply" | "bounce" | "other";

/** The most reply text kept; the model reads it only inside a data tag (S12). */
const REPLY_CHARS = 20_000;
/** Labels AgentMail puts on mail it did not accept as genuine (docs.agentmail.to, labels). */
const UNTRUSTED_LABELS = new Set(["spam", "unauthenticated", "blocked"]);
const DAEMON = /^(mailer-daemon|postmaster)@/;

export const bounceSchema = z
  .object({
    inbox_id: z.string().min(1).max(500),
    message_id: z.string().min(1).max(1000),
    thread_id: z.string().max(1000).nullish(),
    timestamp: z.string().min(1),
    recipients: z.array(z.object({ address: z.string().max(320) }).loose()).default([]),
  })
  .loose();
export type Bounce = z.infer<typeof bounceSchema>;

function fail(what: string, error: { message: string } | null): never {
  throw new Error(`ingest: ${what} failed: ${error?.message ?? "no row"}`);
}

/**
 * Whether a received message is genuine mail from someone else: not the bot's own or sent mail,
 * not refused as spam or unauthenticated, not a mailer-daemon. Every stored reply passes this.
 */
export function genuineMessage(bot: Bot, message: Message): boolean {
  const sender = addressOf(message.from);
  return (
    !message.labels.includes("sent") &&
    sender !== bot.email_address &&
    !message.labels.some((label) => UNTRUSTED_LABELS.has(label)) &&
    !DAEMON.test(sender)
  );
}

/** The bare address of `Name <user@host>` or `user@host`, lowercased. */
export function addressOf(from: string): string {
  const inBrackets = from.match(/<([^<>\s]+@[^<>\s]+)>/);
  return (inBrackets?.[1] ?? from).trim().toLowerCase().slice(0, 320);
}

async function botOfInbox(inboxId: string): Promise<Bot | null> {
  const { data, error } = await createAdminClient()
    .from("bots")
    .select("*")
    .eq("inbox_id", inboxId)
    .maybeSingle();
  if (error) fail("bot read", error);
  return data;
}

/** The person a message answers: first through our own thread or message ids, then the sender. */
async function personOf(bot: Bot, message: Message, sender: string): Promise<string | null> {
  const admin = createAdminClient();
  const ids = [message.in_reply_to, ...(message.references ?? [])].filter(
    (id): id is string => typeof id === "string" && id.length > 0,
  );
  const threadMatch = await admin
    .from("emails")
    .select("person_id")
    .eq("bot_id", bot.id)
    .eq("thread_id", message.thread_id)
    .limit(1);
  if (threadMatch.error) fail("thread match", threadMatch.error);
  if (threadMatch.data[0]) return threadMatch.data[0].person_id;
  if (ids.length > 0) {
    const idMatch = await admin
      .from("emails")
      .select("person_id")
      .eq("bot_id", bot.id)
      .in("provider_message_id", ids)
      .limit(1);
    if (idMatch.error) fail("message id match", idMatch.error);
    if (idMatch.data[0]) return idMatch.data[0].person_id;
  }
  const senderMatch = await admin
    .from("people")
    .select("id")
    .eq("bot_id", bot.id)
    .ilike("email", sender.replace(/[\\%_]/g, "\\$&"))
    .limit(1);
  if (senderMatch.error) fail("sender match", senderMatch.error);
  return senderMatch.data[0]?.id ?? null;
}

/** A mailer-daemon message names the failed recipient; it must be one of this bot's people. */
async function bouncedPerson(bot: Bot, message: Message, text: string): Promise<string | null> {
  const header = Object.entries(message.headers ?? {}).find(
    ([name]) => name.toLowerCase() === "x-failed-recipients",
  )?.[1];
  const candidates = new Set(
    `${header ?? ""} ${text}`.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? [],
  );
  if (candidates.size === 0) return null;
  const { data, error } = await createAdminClient()
    .from("people")
    .select("id, email")
    .eq("bot_id", bot.id)
    .not("email", "is", null);
  if (error) fail("people read", error);
  const lower = new Set([...candidates].map((address) => address.toLowerCase()));
  return data.find((person) => person.email && lower.has(person.email.toLowerCase()))?.id ?? null;
}

/**
 * Discards this person's follow-up drafts that no follow-up row links. Writing a follow-up and
 * linking it are two writes, so a try that stopped between them leaves a draft that the cancel of
 * its follow-up (a reply, a bounce, the try limit) never reaches.
 */
export async function discardUnlinkedFollowUps(userId: string, personId: string): Promise<void> {
  const admin = createAdminClient();
  const { data: drafts, error } = await admin
    .from("emails")
    .select("id")
    .eq("user_id", userId)
    .eq("person_id", personId)
    .eq("kind", "follow_up")
    .eq("status", "draft");
  if (error) fail("follow-up drafts read", error);
  if (drafts.length === 0) return;
  const ids = drafts.map((draft) => draft.id);
  const { data: linked, error: linkedError } = await admin
    .from("follow_ups")
    .select("follow_up_email_id")
    .in("follow_up_email_id", ids);
  if (linkedError) fail("follow-up links read", linkedError);
  const kept = new Set(linked.map((row) => row.follow_up_email_id));
  const loose = ids.filter((id) => !kept.has(id));
  if (loose.length === 0) return;
  const { error: discardError } = await admin
    .from("emails")
    .update({ status: "discarded" })
    .in("id", loose)
    .eq("status", "draft");
  if (discardError) fail("follow-up drafts discard", discardError);
}

/**
 * `inbound_messages.id` is one key across all bots, so a message sent to two of them is stored
 * under `<botId>:<id>` for the second. This gives back the provider's own id, removing only that
 * exact prefix.
 */
export function providerId(botId: string, storedId: string): string {
  return storedId.startsWith(`${botId}:`) ? storedId.slice(botId.length + 1) : storedId;
}

/**
 * The id this bot stores a provider message under: its own id unless another bot holds it. A row
 * this bot already keeps under its prefixed id comes first, so a redelivery after the other bot
 * was deleted (and its row with it) is a repeat, not a second copy.
 */
async function storedIdFor(bot: Bot, id: string): Promise<string> {
  const prefixed = `${bot.id}:${id}`;
  const { data, error } = await createAdminClient()
    .from("inbound_messages")
    .select("id, bot_id")
    .in("id", [id, prefixed]);
  if (error) fail("id owner read", error);
  if (data.some((row) => row.id === prefixed && row.bot_id === bot.id)) return prefixed;
  const raw = data.find((row) => row.id === id);
  return raw && raw.bot_id !== bot.id ? prefixed : id;
}

async function store(
  bot: Bot,
  row: {
    id: string;
    threadId: string | null;
    from: string;
    subject: string;
    text: string;
    kind: Kind;
    personId: string | null;
    receivedAt: string;
  },
): Promise<void> {
  // The generated types do not mark function arguments nullable; the SQL takes null for both.
  const nullable = (value: string | null) => value as string;
  const { data, error } = await createAdminClient().rpc("sb_ingest_message", {
    p_bot: bot.id,
    p_user: bot.user_id,
    p_id: await storedIdFor(bot, row.id),
    p_thread_id: nullable(row.threadId),
    p_from: row.from,
    p_subject: row.subject.slice(0, 1000),
    p_text: row.text.slice(0, REPLY_CHARS),
    p_kind: row.kind,
    p_person: nullable(row.personId),
    p_received_at: row.receivedAt,
  });
  if (error) fail("write", error);
  if (data !== "duplicate" && row.kind === "reply") track("reply_received", {}, bot.user_id);
  if (row.personId && row.kind !== "other")
    await discardUnlinkedFollowUps(bot.user_id, row.personId);
}

/** One received message, from the webhook or the inbox sync. The bot comes from the inbox id. */
export async function ingestMessage(message: Message): Promise<void> {
  const bot = await botOfInbox(message.inbox_id);
  if (bot) await ingestFor(bot, message);
}

/** One received message of `bot`, from its AgentMail inbox or from one of its Gmail threads. */
export async function ingestFor(bot: Bot, message: Message): Promise<void> {
  if (message.labels.includes("sent")) return;
  const sender = addressOf(message.from);
  if (sender === bot.email_address) return;

  // A large body arrives without text in the webhook; the full message is read instead. A read that
  // fails stores nothing: the webhook answers 500 and is delivered again, and a sync retries.
  let full = message;
  if (full.text == null && full.extracted_text == null) {
    const fetched = await getMessage(message.inbox_id, message.message_id);
    if (!fetched.ok) throw new Error("ingest: the full message could not be read");
    full = fetched.value;
  }
  const text = full.extracted_text ?? full.text ?? "";
  const untrusted = full.labels.some((label) => UNTRUSTED_LABELS.has(label));

  let kind: Kind = "other";
  let personId: string | null = null;
  if (!untrusted && DAEMON.test(sender)) {
    personId = await bouncedPerson(bot, full, full.text ?? text);
    kind = personId ? "bounce" : "other";
  } else if (!untrusted) {
    // A thread match from another address is still that person's reply; the card shows the sender.
    personId = await personOf(bot, full, sender);
    kind = personId ? "reply" : "other";
  }
  await store(bot, {
    id: full.message_id,
    threadId: full.thread_id,
    from: sender,
    subject: full.subject ?? "",
    text,
    kind,
    personId,
    receivedAt: full.timestamp,
  });
}

/** AgentMail's bounce event for one of our messages. */
export async function ingestBounce(bounce: Bounce): Promise<void> {
  const bot = await botOfInbox(bounce.inbox_id);
  if (!bot) return;
  const { data: email, error } = await createAdminClient()
    .from("emails")
    .select("person_id, to_address")
    .eq("bot_id", bot.id)
    .eq("provider_message_id", bounce.message_id)
    .maybeSingle();
  if (error) fail("bounced email read", error);
  if (!email) {
    // The send may not have stored its provider id yet: while this bot has a send in doubt to one
    // of the bounced addresses, the event fails so AgentMail delivers it again later.
    const { data: open, error: openError } = await createAdminClient()
      .from("emails")
      .select("to_address")
      .eq("bot_id", bot.id)
      .in("status", ["sending", "unconfirmed"]);
    if (openError) fail("open sends read", openError);
    const bounced = new Set(bounce.recipients.map((r) => r.address.toLowerCase()));
    if (open.some((row) => bounced.has(row.to_address.toLowerCase()))) {
      throw new Error("ingest: a bounce arrived before its send was confirmed");
    }
    return;
  }
  await store(bot, {
    id: `bounce:${bounce.message_id}`,
    threadId: bounce.thread_id ?? null,
    from: bounce.recipients[0]?.address.toLowerCase() ?? email.to_address,
    subject: "",
    text: "",
    kind: "bounce",
    personId: email.person_id,
    receivedAt: bounce.timestamp,
  });
}

/**
 * The claim of the oldest first email whose follow-up still waits. A reply to it that the webhook
 * missed may be older than the newest stored message, and must still be found before it goes.
 */
async function waitingSince(bot: Bot): Promise<string | null> {
  const admin = createAdminClient();
  const { data: waiting, error } = await admin
    .from("follow_ups")
    .select("email_id")
    .eq("bot_id", bot.id)
    .in("status", ["scheduled", "drafted"]);
  if (error) fail("waiting follow-ups read", error);
  if (waiting.length === 0) return null;
  const { data: first, error: firstError } = await admin
    .from("emails")
    .select("claimed_at")
    .eq("bot_id", bot.id)
    .in(
      "id",
      waiting.map((row) => row.email_id),
    )
    .not("claimed_at", "is", null)
    .order("claimed_at", { ascending: true })
    .limit(1);
  if (firstError) fail("waiting first email read", firstError);
  return first[0]?.claimed_at ?? null;
}

function earliest(a: string, b: string | null): string {
  return b !== null && Date.parse(b) < Date.parse(a) ? b : a;
}

/**
 * S18: lists the bot's received mail since the newest stored message (or since the oldest first
 * email whose follow-up still waits, when that is earlier), reads each new one in full
 * and feeds it to the same ingest as the webhook. False when the listing could not finish.
 */
export async function syncBotInbox(bot: Bot): Promise<boolean> {
  if (bot.mail_account_id) return syncGmailThreads(bot, ingestFor);
  if (bot.inbox_state !== "ready" || !bot.inbox_id) return true;
  const admin = createAdminClient();
  const { data: newest, error } = await admin
    .from("inbound_messages")
    .select("received_at")
    .eq("bot_id", bot.id)
    .not("id", "like", "bounce:%")
    .order("received_at", { ascending: false })
    .limit(1);
  if (error) fail("newest read", error);
  const after = earliest(newest[0]?.received_at ?? bot.created_at, await waitingSince(bot));

  // The listing comes newest first. It is read whole before anything is stored, and the new mail is
  // stored oldest first, so a sync that stops part way never stores a message newer than one it
  // skipped: the next sync starts after the newest stored message and would never see that one.
  const fresh: MessageItem[] = [];
  let pageToken: string | undefined;
  do {
    const page = await listMessages(bot.inbox_id, { labels: ["received"], after, pageToken });
    if (!page.ok) return false;
    const ids = page.value.messages.map((message) => message.message_id);
    const seen = new Set<string>();
    if (ids.length > 0) {
      // A message this bot stored under its prefixed id is known too.
      const { data: known, error: knownError } = await admin
        .from("inbound_messages")
        .select("id")
        .eq("bot_id", bot.id)
        .in("id", [...ids, ...ids.map((id) => `${bot.id}:${id}`)]);
      if (knownError) fail("known read", knownError);
      for (const row of known) seen.add(providerId(bot.id, row.id));
    }
    fresh.push(...page.value.messages.filter((item) => !seen.has(item.message_id)));
    pageToken = page.value.next_page_token ?? undefined;
  } while (pageToken);

  fresh.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  for (const item of fresh) {
    const full = await getMessage(bot.inbox_id, item.message_id);
    // One listed message the provider no longer finds would fail every sync, and an unfinished
    // sync blocks the bot's delivery; it is skipped and reported. Any other failure stops here.
    if (!full.ok && full.status === 404) {
      reportServerLog(
        "ingest: a listed message was not found",
        { scope: "mail" },
        {
          distinctId: bot.user_id,
        },
      );
      continue;
    }
    if (!full.ok) return false;
    await ingestMessage(full.value);
  }
  return true;
}
