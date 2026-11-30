"use client";

import { useState } from "react";
import { chat } from "@/components/chat/copy";
import { EmailCard } from "@/components/chat/email-card";
import { useChatCards } from "@/components/chat/hooks";
import { ReplyCard } from "@/components/chat/small-cards";
import type { BotState } from "@/lib/bots/state";

/** Spam, unverified and stranger mail is stored as `other` and is never shown as a reply. */
const SHOWN_KINDS = new Set(["reply", "bounce"]);
const WAITING = new Set(["draft", "failed", "unconfirmed"]);

/** The waiting emails the tray shows: those the conversation on screen has no card for. */
export function trayEmails(
  emails: BotState["emails"],
  inChat: ReadonlySet<string>,
): BotState["emails"] {
  return emails.filter((email) => WAITING.has(email.status) && !inChat.has(email.id));
}

/**
 * What waits for the owner above the composer: timed follow-ups, a follow-up that could not be
 * written, replies not yet seen, and any waiting email whose card is not in the conversation on
 * screen (a replaced chat session brings back only the text). `inChat` holds the email ids the
 * conversation shows a card for, so no card appears twice.
 */
export function Tray({ inChat }: { readonly inChat: ReadonlySet<string> }) {
  const { state } = useChatCards();
  const real = state.replies.filter((reply) => SHOWN_KINDS.has(reply.kind));
  // A reply stays in the tray for this visit after it is marked seen, so it does not vanish.
  const [shown, setShown] = useState<ReadonlySet<string>>(() => new Set());
  const fresh = real.filter((reply) => reply.seenAt === null && !shown.has(reply.ref));
  if (fresh.length > 0) setShown(new Set([...shown, ...fresh.map((reply) => reply.ref)]));

  const timed = trayEmails(state.emails, inChat);
  const failed = state.followUps.filter(
    (followUp) => followUp.status === "cancelled" && followUp.cancelReason === "failed",
  );
  const replies = real.filter((reply) => reply.seenAt === null || shown.has(reply.ref));
  if (timed.length + failed.length + replies.length === 0) return null;

  return (
    <section
      aria-label={chat.tray}
      className="relative flex max-h-[45dvh] flex-col gap-2 overflow-y-auto"
    >
      <h2 className="font-mono text-[11px] tracking-[0.06em] text-t3 uppercase">{chat.tray}</h2>
      {failed.map((followUp) => (
        <p
          key={followUp.id}
          className="rounded-lg bg-[var(--error-soft)] px-3 py-2 text-[13.5px] text-[var(--error)]"
        >
          {chat.followUpFailed}
        </p>
      ))}
      {timed.map((email) => (
        <EmailCard key={email.id} emailId={email.id} />
      ))}
      {replies.map((reply) => (
        <ReplyCard key={reply.ref} replyRef={reply.ref} />
      ))}
    </section>
  );
}
