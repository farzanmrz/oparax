"use client";

import { useState } from "react";
import { chat } from "@/components/chat/copy";
import { EmailCard } from "@/components/chat/email-card";
import { useChatCards } from "@/components/chat/hooks";
import { ReplyCard } from "@/components/chat/small-cards";

/**
 * What happened outside a turn, above the composer: timed follow-ups that wait for the owner,
 * a follow-up that could not be written, and replies not yet seen.
 */
/** Spam, unverified and stranger mail is stored as `other` and is never shown as a reply. */
const SHOWN_KINDS = new Set(["reply", "bounce"]);

export function Tray() {
  const { state } = useChatCards();
  const real = state.replies.filter((reply) => SHOWN_KINDS.has(reply.kind));
  // A reply stays in the tray for this visit after it is marked seen, so it does not vanish.
  const [shown, setShown] = useState<ReadonlySet<string>>(() => new Set());
  const fresh = real.filter((reply) => reply.seenAt === null && !shown.has(reply.ref));
  if (fresh.length > 0) setShown(new Set([...shown, ...fresh.map((reply) => reply.ref)]));

  const timed = state.emails.filter(
    (email) =>
      email.origin === "timer" && ["draft", "failed", "unconfirmed"].includes(email.status),
  );
  const failed = state.followUps.filter(
    (followUp) => followUp.status === "cancelled" && followUp.cancelReason === "failed",
  );
  const replies = real.filter((reply) => reply.seenAt === null || shown.has(reply.ref));
  if (timed.length + failed.length + replies.length === 0) return null;

  return (
    <section aria-label={chat.tray} className="flex max-h-[45dvh] flex-col gap-2 overflow-y-auto">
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
