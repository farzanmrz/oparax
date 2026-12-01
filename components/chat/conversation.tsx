"use client";

import { APPROVE_OPTION_ID, DENY_OPTION_ID, openInteractions } from "eve/events";
import { type EveMessagePart, useEveAgent } from "eve/react";
import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import { Message, MessageContent, MessageResponse } from "@/components/ai-elements/message";
import { ApprovalDialog } from "@/components/chat/approval-dialog";
import { Composer, type ComposerHandle } from "@/components/chat/composer";
import { chat, codes } from "@/components/chat/copy";
import { EmailCard } from "@/components/chat/email-card";
import { PersonCard } from "@/components/chat/person-card";
import { ComputerLine, EmailNameCard, NoteCard } from "@/components/chat/small-cards";
import { ToolLine } from "@/components/chat/tool-line";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

type Ticket = { sessionId: string; bearer: string; expiresAt: number };

const ticketSchema = z.object({
  sessionId: z.string().min(1),
  bearer: z.string().min(1),
  expiresAt: z.number(),
});

/** Renew the bearer this long before it expires, so a reconnect never carries a dead one. */
const RENEW_BEFORE_MS = 60_000;

async function fetchTicket(url: string): Promise<Ticket | null> {
  try {
    const response = await fetch(url, { method: "POST", cache: "no-store" });
    const parsed = ticketSchema.safeParse(await response.json().catch(() => null));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The card payloads a tool returns (S9). */
const cardSchema = z.discriminatedUnion("card", [
  z.object({ card: z.literal("person"), personId: z.string() }),
  z.object({ card: z.literal("email"), emailId: z.string() }),
  z.object({ card: z.literal("email_name"), suggested: z.string() }),
  z.object({ card: z.literal("computer"), line: z.string() }),
  z.object({ card: z.literal("note"), code: z.string() }),
]);

function renderCard(output: unknown, cards: boolean): ReactNode | null {
  const parsed = cardSchema.safeParse(output);
  if (!parsed.success) return null;
  const card = parsed.data;
  if (card.card === "note") return <NoteCard code={card.code} />;
  if (card.card === "computer") return <ComputerLine line={card.line} />;
  // The record cards read live bot state, which only a bot chat has.
  if (!cards) return null;
  if (card.card === "person") return <PersonCard personId={card.personId} />;
  if (card.card === "email") return <EmailCard emailId={card.emailId} />;
  return <EmailNameCard suggested={card.suggested} />;
}

/**
 * Gets this runtime's Eve session for the chat from the server and keeps its bearer fresh. The
 * conversation mounts once the session is known, keyed on it, so a replaced session remounts.
 */
export function ChatSession({
  sessionUrl,
  children,
}: {
  readonly sessionUrl: string;
  readonly children: (session: {
    sessionId: string;
    bearer: () => Promise<string>;
    /** Replaces the chat's session with a new one; the stored conversation comes back with it. */
    reconnect: () => Promise<void>;
  }) => ReactNode;
}) {
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [failed, setFailed] = useState(false);
  const current = useRef<Ticket | null>(null);

  useEffect(() => {
    let live = true;
    void fetchTicket(sessionUrl).then((next) => {
      if (!live) return;
      current.current = next;
      setTicket(next);
      setFailed(next === null);
    });
    return () => {
      live = false;
    };
  }, [sessionUrl]);

  const bearer = useCallback(async () => {
    const held = current.current;
    if (held && held.expiresAt - Date.now() > RENEW_BEFORE_MS) return held.bearer;
    const next = await fetchTicket(sessionUrl);
    if (!next) return held?.bearer ?? "";
    current.current = next;
    // A replaced session gets a fresh conversation; the same one keeps streaming.
    if (next.sessionId !== held?.sessionId) setTicket(next);
    return next.bearer;
  }, [sessionUrl]);

  const reconnect = useCallback(async () => {
    const next = await fetchTicket(`${sessionUrl}?fresh=1`);
    if (!next) return;
    current.current = next;
    setTicket(next);
  }, [sessionUrl]);

  if (failed) {
    return (
      <p role="alert" className="p-6 text-[14px] text-[var(--error)]">
        {chat.sessionFailed}
      </p>
    );
  }
  if (!ticket) {
    return (
      <p className="flex items-center gap-2 p-6 text-[14px] text-t3">
        <Spinner /> {chat.connecting}
      </p>
    );
  }
  return <>{children({ sessionId: ticket.sessionId, bearer, reconnect })}</>;
}

function isCapError(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && "code" in error && error.code === "capReached"
  );
}

/** The middle column: earlier conversation, the live one, cards, and the composer. */
export function ChatConversation({
  sessionId,
  bearer,
  placeholder,
  history = [],
  intro,
  tray,
  cards = false,
  capReached = false,
  holdMessages = false,
  composerRef,
  sayRef,
  onTurnEnd,
  onAccepted,
  onToolDone,
  onRequest,
  onReconnect,
  autoLabel,
}: {
  readonly sessionId: string;
  readonly bearer: () => Promise<string>;
  readonly placeholder: string;
  readonly history?: readonly { role: "owner" | "bot"; text: string }[];
  readonly intro?: ReactNode;
  /** Given the ids of the emails this conversation shows a card for. */
  readonly tray?: (inChat: ReadonlySet<string>) => ReactNode;
  readonly cards?: boolean;
  readonly capReached?: boolean;
  readonly holdMessages?: boolean;
  readonly composerRef?: RefObject<ComposerHandle | null>;
  readonly sayRef?: RefObject<(text: string) => Promise<boolean>>;
  readonly onTurnEnd?: () => void;
  /** Once Eve accepted a sent message, so the page can show the bot working. */
  readonly onAccepted?: () => void;
  readonly onToolDone?: (name: string) => void;
  /** Once per newly opened request, so its popup reads the state it names (a sign-in's login). */
  readonly onRequest?: () => Promise<boolean>;
  /** The owner's way out of a chat that stopped answering: a new session with the same history. */
  readonly onReconnect?: () => Promise<void>;
  /** Plain words for a message the page sent for the owner (a button press), or null for theirs. */
  readonly autoLabel?: (text: string) => string | null;
}) {
  const [failure, setFailure] = useState<"cap" | "failed" | null>(null);
  const [stopFailed, setStopFailed] = useState(false);
  const lastText = useRef<string | null>(null);
  const doneCalls = useRef(new Set<string>());

  const agent = useEveAgent({
    initialSession: { sessionId, streamIndex: 0 },
    resume: true,
    auth: { bearer },
    onFinish: () => onTurnEnd?.(),
    onError: () => {
      setFailure("failed");
      onTurnEnd?.();
    },
  });

  const open = openInteractions(agent.view);
  const inChat = new Set<string>();
  for (const message of agent.messages) {
    for (const item of message.parts) {
      if (item.type !== "tool" || item.state !== "completed" || item.hidden) continue;
      const card = cardSchema.safeParse(item.output);
      if (card.success && card.data.card === "email") inChat.add(card.data.emailId);
    }
  }
  const held = holdMessages || open.length > 0;
  const resuming = agent.status === "resuming";

  const send = useCallback(
    async (text: string): Promise<boolean> => {
      setFailure(null);
      lastText.current = text;
      try {
        await agent.send(text);
        onAccepted?.();
        return true;
      } catch (error) {
        setFailure(isCapError(error) ? "cap" : "failed");
        onTurnEnd?.();
        return false;
      }
    },
    [agent, onTurnEnd, onAccepted],
  );

  // The page's automatic messages wait while an open request would be withdrawn by them (S16).
  useEffect(() => {
    if (!sayRef) return;
    sayRef.current = async (text: string) => (held || resuming ? false : send(text));
  }, [sayRef, held, resuming, send]);

  // Tell the page once per finished call, so it can reread what that call wrote.
  useEffect(() => {
    if (!onToolDone) return;
    for (const message of agent.messages) {
      for (const part of message.parts) {
        if (part.type !== "tool" || part.state !== "completed") continue;
        if (doneCalls.current.has(part.callId)) continue;
        doneCalls.current.add(part.callId);
        onToolDone(part.name);
      }
    }
  }, [agent.messages, onToolDone]);

  async function decide(interactionId: string, approve: boolean) {
    await agent.respond([
      { interactionId, optionId: approve ? APPROVE_OPTION_ID : DENY_OPTION_ID },
    ]);
  }

  function part(role: "user" | "assistant", item: EveMessagePart, key: string): ReactNode {
    if (item.type === "text") {
      return role === "assistant" ? (
        <MessageResponse key={key}>{item.text}</MessageResponse>
      ) : (
        <p key={key} className="whitespace-pre-wrap">
          {autoLabel?.(item.text) ?? item.text}
        </p>
      );
    }
    if (item.type !== "tool" || item.hidden || item.kind === "control") return null;
    const card = item.state === "completed" ? renderCard(item.output, cards) : null;
    return card ? (
      <div key={key} className="w-full">
        {card}
      </div>
    ) : (
      <ToolLine key={key} part={item} />
    );
  }

  const empty = history.length === 0 && agent.messages.length === 0;
  const showCap = failure === "cap" || (failure === "failed" && capReached);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Conversation className="min-h-0 flex-1">
        <ConversationContent className="mx-auto w-full max-w-[720px] gap-6 px-4 py-6 desk:px-6">
          {empty && intro ? intro : null}
          {history.map((item, index) => (
            <Message
              // biome-ignore lint/suspicious/noArrayIndexKey: the stored conversation never reorders.
              key={`history-${index}`}
              from={item.role === "owner" ? "user" : "assistant"}
            >
              <MessageContent className="text-[15px] leading-7 text-t1">
                {item.role === "bot" ? (
                  <MessageResponse>{item.text}</MessageResponse>
                ) : (
                  (autoLabel?.(item.text) ?? item.text)
                )}
              </MessageContent>
            </Message>
          ))}
          {agent.messages.map((message) => (
            <Message key={message.id} from={message.role}>
              <MessageContent className="w-full text-[15px] leading-7 text-t1">
                {message.parts.map((item, index) =>
                  part(message.role, item, `${message.id}-${index}`),
                )}
              </MessageContent>
            </Message>
          ))}
          {agent.status === "busy" && !failure ? (
            <p className="flex items-center gap-2 text-[13px] text-t3" aria-live="polite">
              <Spinner /> {chat.thinking}
            </p>
          ) : null}
          {failure ? (
            <div role="alert" className="flex flex-wrap items-center gap-3 text-[14px]">
              <span className={showCap ? "text-[var(--caution)]" : "text-[var(--error)]"}>
                {showCap ? codes.capReached : chat.turnFailed}
              </span>
              {!showCap && lastText.current ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void send(lastText.current ?? "")}
                >
                  {chat.retry}
                </Button>
              ) : null}
              {!showCap && onReconnect ? (
                <Button size="sm" variant="outline" onClick={() => void onReconnect()}>
                  {chat.reconnect}
                </Button>
              ) : null}
            </div>
          ) : null}
        </ConversationContent>
        <ConversationScrollButton />
      </Conversation>
      <div className="mx-auto flex w-full max-w-[720px] flex-col gap-3 px-4 pb-4 desk:px-6">
        {tray?.(inChat)}
        <Composer
          ref={composerRef}
          placeholder={placeholder}
          busy={agent.status === "busy"}
          disabled={resuming || held}
          disabledReason={held ? chat.waitForAnswer : undefined}
          onSend={send}
          onStop={() => {
            setStopFailed(false);
            agent.cancel().catch(() => setStopFailed(true));
          }}
        />
        {stopFailed ? (
          <p role="alert" className="text-[13px] text-[var(--error)]">
            {chat.stopFailed}
          </p>
        ) : null}
      </div>
      {cards ? <ApprovalDialog interactions={open} decide={decide} reread={onRequest} /> : null}
    </div>
  );
}
