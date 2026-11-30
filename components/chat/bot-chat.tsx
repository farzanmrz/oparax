"use client";

import { Lock, Sparkles } from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import { BotHeader } from "@/components/bot/bot-header";
import { InstructionsPanel } from "@/components/bot/instructions-panel";
import type { ComposerHandle } from "@/components/chat/composer";
import { ComputerPanel } from "@/components/chat/computer-panel";
import { ChatConversation, ChatSession } from "@/components/chat/conversation";
import { chat, newBot, panel, setupSteps } from "@/components/chat/copy";
import { ChatCardsContext, useBotState, useChatCards, useOpenHooks } from "@/components/chat/hooks";
import { PeoplePanel } from "@/components/chat/people-panel";
import { Tray } from "@/components/chat/tray";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { setupStepOf } from "@/lib/bots/setup";
import type { BotState } from "@/lib/bots/state";
import { cn } from "@/lib/utils";

/**
 * The page's own message for a button press names an id only; the chat shows it in plain words,
 * live and restored alike. Null for a message the owner typed.
 */
export function autoLabelOf(
  state: Pick<BotState, "people" | "replies">,
  text: string,
): string | null {
  const saved = /^I saved the person with id ([0-9a-f-]{36})\.$/.exec(text);
  if (saved) {
    const person = state.people.find((row) => row.id === saved[1]);
    return person ? chat.writeFirstEmailTo(person.name) : chat.writeFirstEmail;
  }
  // Sent by the Draft a reply button on a reply card (components/chat/small-cards.tsx).
  const answer = /^Draft a reply to the message with id ([0-9a-f-]{36})\.$/.exec(text);
  if (answer) {
    const reply = state.replies.find((row) => row.ref === answer[1]);
    if (!reply) return chat.draftReply;
    const person = state.people.find((row) => row.id === reply.personId);
    return chat.draftReplyTo(person?.name ?? reply.from);
  }
  return null;
}

/** The middle and right columns of the accepted Roster render for one bot. */
export function BotChat({
  initial,
  sells,
}: {
  readonly initial: BotState;
  /** What the business memory says the owner sells, shown on a new bot's first screen. */
  readonly sells: string;
}) {
  useOpenHooks();
  const { state, refresh } = useBotState(initial);
  const [editing, setEditing] = useState(false);
  const sayRef = useRef<(text: string) => Promise<boolean>>(async () => false);
  const composer = useRef<ComposerHandle | null>(null);
  const held = state.bot.openInteractions.length > 0;

  const cards = useMemo(
    () => ({ state, refresh, held, say: (text: string) => sayRef.current(text) }),
    [state, refresh, held],
  );
  // The state is read again when a turn ends, when a message is accepted and after each tool call,
  // so new cards and the computer panel appear as the bot works rather than at the next poll.
  const reread = useCallback(() => refresh(), [refresh]);

  const autoLabel = useCallback(
    (text: string) => autoLabelOf({ people: state.people, replies: state.replies }, text),
    [state.people, state.replies],
  );

  const current = setupStepOf(state.bot.setupState, state.bot.name);
  const step = setupSteps.findIndex((item) => item.id === current);
  const intro =
    step >= 0 ? (
      <SetupIntro step={step} sells={sells} onPick={(text) => composer.current?.fill(text)} />
    ) : null;

  return (
    <ChatCardsContext.Provider value={cards}>
      <div className="grid min-h-dvh min-[1100px]:grid-cols-[minmax(0,1fr)_400px]">
        <div className="flex h-dvh min-w-0 flex-col">
          <BotHeader
            name={state.bot.name}
            setupState={state.bot.setupState}
            onInstructions={() => setEditing(true)}
          />
          <ChatSession sessionUrl={`/api/bots/${state.bot.id}/session`}>
            {({ sessionId, bearer, reconnect }) => (
              <ChatConversation
                key={sessionId}
                sessionId={sessionId}
                onReconnect={reconnect}
                autoLabel={autoLabel}
                bearer={bearer}
                placeholder={chat.placeholder(state.bot.name)}
                history={state.history}
                intro={intro}
                tray={(inChat) => <Tray inChat={inChat} />}
                cards
                capReached={state.limits.capReached}
                holdMessages={held}
                composerRef={composer}
                sayRef={sayRef}
                onTurnEnd={reread}
                onAccepted={reread}
                onToolDone={reread}
                onRequest={reread}
              />
            )}
          </ChatSession>
        </div>
        <aside
          aria-label={panel.computer}
          className="relative hidden h-dvh flex-col gap-4 overflow-y-auto overscroll-contain border-l border-line p-4 *:shrink-0 min-[1100px]:flex"
        >
          <ComputerPanel />
          <InstructionsSummary onEdit={() => setEditing(true)} />
          <PeoplePanel />
        </aside>
      </div>
      <InstructionsPanel open={editing} onOpenChange={setEditing} />
    </ChatCardsContext.Provider>
  );
}

function InstructionsSummary({ onEdit }: { readonly onEdit: () => void }) {
  const { state } = useChatCards();
  const enabled = state.skills.filter((skill) => skill.enabled);
  return (
    <section
      aria-labelledby="summary-title"
      className="flex flex-col gap-3 rounded-xl border border-line bg-[var(--window)] p-4 shadow-[var(--card-shadow),var(--top-light)]"
    >
      <div className="flex items-center">
        <h2 id="summary-title" className="text-[14px] font-semibold text-t1">
          {panel.instructions}
        </h2>
        <Button
          variant="link"
          size="sm"
          onClick={onEdit}
          className="ml-auto h-auto p-0 text-[var(--brand)]"
        >
          {panel.edit}
        </Button>
      </div>
      <p className="line-clamp-6 text-[14px] leading-6 whitespace-pre-wrap text-t1">
        {state.bot.instructions || panel.noInstructions}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {enabled.map((skill) => (
          <Badge key={skill.id} className="bg-[var(--brand-soft)] text-[var(--brand)]">
            <Sparkles data-icon="inline-start" />
            {skill.name}
          </Badge>
        ))}
        <Badge
          className={cn(
            state.bot.trust === "ask"
              ? "bg-[var(--caution-soft)] text-[var(--caution)]"
              : "bg-[var(--ok-soft)] text-[var(--ok)]",
          )}
        >
          {state.bot.trust === "ask" ? panel.asks : panel.sendsAlone}
        </Badge>
      </div>
      <p className="flex items-center gap-1.5 border-t border-line pt-3 text-[12.5px] text-t3">
        <Lock aria-hidden="true" className="size-3.5" />
        {panel.sharedPrompt}
      </p>
    </section>
  );
}

/** The new bot's first screen: what a bot does, what it asks first, and the four steps. */
function SetupIntro({
  step,
  sells,
  onPick,
}: {
  readonly step: number;
  readonly sells: string;
  readonly onPick: (text: string) => void;
}) {
  return (
    <div className="flex flex-col gap-5">
      <p className="flex items-center gap-2 text-[14px] font-semibold text-t1">
        <span
          aria-hidden="true"
          className="grid size-7 place-items-center rounded-md border border-dashed border-line-strong text-[var(--brand)]"
        >
          <Sparkles className="size-3.5" />
        </span>
        {newBot.title}
      </p>
      <h2 className="text-[22px] font-semibold tracking-[-0.015em] text-t1">{newBot.question}</h2>
      <p className="text-[15px] leading-7 text-t2">{newBot.lead}</p>
      {sells ? (
        <p className="line-clamp-2 text-[14px] leading-6 text-t2">
          <span className="font-semibold text-t1">{newBot.sells}:</span> {sells}
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        {newBot.suggestions.map((item) => (
          <button
            key={item.title}
            type="button"
            onClick={() => onPick(item.text)}
            className="rounded-xl border border-line bg-[var(--window)] p-4 text-left shadow-[var(--card-shadow),var(--top-light)] transition-colors hover:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <span className="block text-[14px] font-semibold text-t1">{item.title}</span>
            <span className="block text-[13px] text-t2">{item.detail}</span>
          </button>
        ))}
      </div>
      <ol
        aria-label={newBot.nextSteps}
        className="flex flex-col gap-3 rounded-xl border border-line bg-[var(--window)] p-4 shadow-[var(--card-shadow)]"
      >
        <li
          className="font-mono text-[11px] tracking-[0.06em] text-t3 uppercase"
          aria-hidden="true"
        >
          {newBot.nextSteps}
        </li>
        {setupSteps.map((item, index) => (
          <li key={item.id} className="flex items-center gap-3 text-[14px]">
            <span
              className={cn(
                "grid size-6 place-items-center rounded-full text-[12px] font-semibold",
                index === step ? "bg-[var(--brand-soft)] text-[var(--brand)]" : "bg-raised text-t2",
              )}
            >
              {index + 1}
            </span>
            <span className="text-t1">{item.label}</span>
            <span
              className={cn(
                "ml-auto text-[12.5px]",
                index === step ? "text-[var(--brand)]" : "text-t3",
              )}
            >
              {index === step ? newBot.now : index < step ? newBot.done : item.hint}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
