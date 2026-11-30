import "server-only";

import { GMAIL_SENT_SETTLE_MINUTES } from "@/lib/limits";
import {
  getMessage,
  listMessages,
  type Mail,
  type Message,
  replyToMessage,
  type Sent,
  sendMessage,
  updateDisplayName,
} from "@/lib/mail/agentmail";
import {
  buildRaw,
  getGmailMessage,
  headerOf,
  searchMessages,
  sendRaw,
  toMessage,
} from "@/lib/mail/gmail";
import { openGmail } from "@/lib/mail/gmail-accounts";
import { addressOf } from "@/lib/mail/ingest";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Tables } from "@/lib/supabase/database.types";

// The one place that knows where a bot's mail goes: its own AgentMail inbox, or the owner's Gmail
// account it was given. Both answer with AgentMail's shapes, so sending, replies and follow-ups
// stay one code path in lib/mail/send.ts and lib/mail/ingest.ts.

type Bot = Tables<"bots">;
type Email = Tables<"emails">;

/** The header that finds a send again in the sent mail; invisible to the reader. */
export const ATTEMPT_HEADER = "X-Oparax-Attempt";
/**
 * AgentMail keeps an idempotency key 24 hours after the send completes (docs.agentmail.to,
 * idempotency). Counting from the claim, which comes first, keeps a repeat inside that window.
 */
const AGENTMAIL_WINDOW_MS = 24 * 3600_000;

export type FoundSend = { sent: Sent; sentAt: string } | "absent" | "unknown";

export type Mailbox = {
  kind: "agentmail" | "gmail";
  /** How long after its claim a send in doubt may be repeated with the same key and payload. */
  repeatWindowMs: number;
  /** How long after its claim a send in doubt that the sent mail does not show is waited for. */
  absentWaitMs: number;
  /** One send: in the thread when the email answers a message, else a new email. */
  deliver(email: Email): Promise<Mail<Sent>>;
  /** One of this mailbox's messages, read in full. */
  read(messageId: string): Promise<Mail<Message>>;
  /** This attempt of `email` in the sent mail since its claim. */
  findSent(email: Email): Promise<FoundSend>;
};

/** Whether the bot has somewhere to send from: a ready inbox of its own, or a Gmail account. */
export function hasMailbox(bot: Pick<Bot, "inbox_state" | "inbox_id" | "mail_account_id">) {
  return !!bot.mail_account_id || (bot.inbox_state === "ready" && !!bot.inbox_id);
}

/** The message the provider is given for `email`: the approved subject and body, nothing added. */
export function outgoingMessage(email: Email): {
  to: string;
  subject: string;
  text: string;
  headers: Record<string, string>;
} {
  return {
    to: email.to_address,
    subject: email.subject,
    text: email.body,
    headers: { [ATTEMPT_HEADER]: email.attempt ?? "" },
  };
}

function agentMailbox(inboxId: string): Mailbox {
  return {
    kind: "agentmail",
    repeatWindowMs: AGENTMAIL_WINDOW_MS,
    absentWaitMs: AGENTMAIL_WINDOW_MS,
    deliver(email) {
      const attempt = email.attempt ?? "";
      const { subject, ...reply } = outgoingMessage(email);
      return email.in_reply_to
        ? replyToMessage(inboxId, email.in_reply_to, reply, attempt)
        : sendMessage(inboxId, { ...reply, subject }, attempt);
    },
    read: (messageId) => getMessage(inboxId, messageId),
    // Lists the inbox's sent mail back to the claim and looks for this attempt's header.
    async findSent(email) {
      let pageToken: string | undefined;
      do {
        const page = await listMessages(inboxId, {
          labels: ["sent"],
          after: email.claimed_at ?? undefined,
          pageToken,
        });
        if (!page.ok) return "unknown";
        for (const message of page.value.messages) {
          let headers = Object.entries(message.headers ?? {});
          // A listed send to this recipient without its headers may be this attempt: it is read in
          // full, and one whose headers cannot be read leaves the send unconfirmed.
          if (headers.length === 0) {
            const to = email.to_address.toLowerCase();
            if (!(message.to ?? []).some((address) => addressOf(address) === to)) continue;
            const full = await getMessage(inboxId, message.message_id);
            headers = full.ok ? Object.entries(full.value.headers ?? {}) : [];
            if (headers.length === 0) return "unknown";
          }
          const found = headers.some(
            ([name, value]) =>
              name.toLowerCase() === ATTEMPT_HEADER.toLowerCase() && value === email.attempt,
          );
          if (found) {
            return {
              sent: { message_id: message.message_id, thread_id: message.thread_id },
              sentAt: message.timestamp,
            };
          }
        }
        pageToken = page.value.next_page_token ?? undefined;
      } while (pageToken);
      return "absent";
    },
  };
}

/** The Message-ID a Gmail send carries, made from the claim's own attempt key. */
export function gmailMessageId(attempt: string): string {
  return `<${attempt}@oparax.ai>`;
}

function gmailMailbox(bot: Bot, session: { token: string; address: string; accountId: string }) {
  const { token, address, accountId } = session;
  const box: Mailbox = {
    kind: "gmail",
    // Gmail takes no idempotency key: a send in doubt is never repeated, only looked up.
    repeatWindowMs: 0,
    absentWaitMs: GMAIL_SENT_SETTLE_MINUTES * 60_000,
    async deliver(email) {
      const attempt = email.attempt ?? "";
      // A reply or follow-up answers the stored message it continues: its Message-ID and the
      // thread's References come from that message, read from the bot's own thread.
      let inReplyTo: string | null = null;
      let references: string | null = null;
      if (email.in_reply_to) {
        const parent = await getGmailMessage(token, email.in_reply_to, "metadata");
        if (!parent.ok) return parent;
        inReplyTo = headerOf(parent.value, "Message-ID");
        references = [headerOf(parent.value, "References"), inReplyTo].filter(Boolean).join(" ");
      }
      const { to, subject, text } = outgoingMessage(email);
      const raw = buildRaw({
        fromName: bot.sender_name ?? bot.name,
        fromAddress: address,
        to,
        subject,
        text,
        messageId: gmailMessageId(attempt),
        attempt,
        inReplyTo,
        references: references || null,
      });
      return sendRaw(token, raw, email.in_reply_to ? email.thread_id : null);
    },
    async read(messageId) {
      const message = await getGmailMessage(token, messageId, "full");
      return message.ok ? { ok: true, value: toMessage(accountId, message.value) } : message;
    },
    /**
     * Gmail may replace a supplied Message-ID, which Google's documentation does not settle, so
     * the search by it is followed by one by recipient since the claim, matched on this attempt's
     * header, or on the subject and a time at or after the claim.
     */
    async findSent(email) {
      const attempt = email.attempt ?? "";
      const claimedAt = email.claimed_at ? Date.parse(email.claimed_at) : 0;
      const byId = await searchMessages(
        token,
        `in:sent rfc822msgid:${gmailMessageId(attempt).slice(1, -1)}`,
      );
      if (!byId.ok) return "unknown";
      const candidates = [...byId.value.messages];
      const after = Math.max(0, Math.floor(claimedAt / 1000) - 60);
      const byRecipient = await searchMessages(
        token,
        `in:sent to:${email.to_address.toLowerCase()} after:${after}`,
      );
      if (!byRecipient.ok) return "unknown";
      candidates.push(...byRecipient.value.messages);
      const fromId = new Set(byId.value.messages.map((message) => message.id));
      for (const candidate of candidates) {
        const message = await getGmailMessage(token, candidate.id, "metadata");
        if (!message.ok) return "unknown";
        const sentAt = Number(message.value.internalDate);
        const matches =
          fromId.has(candidate.id) ||
          headerOf(message.value, ATTEMPT_HEADER) === attempt ||
          (headerOf(message.value, "Subject") === email.subject && sentAt >= claimedAt);
        if (matches) {
          return {
            sent: { message_id: message.value.id, thread_id: message.value.threadId },
            sentAt: new Date(sentAt).toISOString(),
          };
        }
      }
      return "absent";
    },
  };
  return box;
}

/**
 * The bot's mailbox for this request. AgentMail needs nothing first; a Gmail account needs its
 * access token, so a revoked grant answers "gmailReconnect" and Google not answering "notSent".
 */
export async function openMailbox(
  bot: Bot,
): Promise<{ ok: true; box: Mailbox } | { ok: false; error: "gmailReconnect" | "notSent" }> {
  if (bot.mail_account_id) {
    const session = await openGmail(bot);
    return session.ok ? { ok: true, box: gmailMailbox(bot, session) } : session;
  }
  if (!bot.inbox_id) return { ok: false, error: "notSent" };
  return { ok: true, box: agentMailbox(bot.inbox_id) };
}

/**
 * Before a send: a changed sender name reaches AgentMail before the email that should carry it.
 * A Gmail send carries the name in its own From line. False when AgentMail did not take it.
 */
export async function prepareSend(bot: Bot): Promise<boolean> {
  if (bot.mail_account_id || !bot.inbox_id) return true;
  if (!bot.sender_name || bot.sender_name === bot.inbox_display_name) return true;
  const renamed = await updateDisplayName(bot.inbox_id, bot.sender_name);
  if (!renamed.ok) return false;
  const { error } = await createAdminClient()
    .from("bots")
    .update({ inbox_display_name: bot.sender_name })
    .eq("id", bot.id);
  if (error) throw new Error(`send: display name write failed: ${error.message}`);
  return true;
}
