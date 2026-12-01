"use client";

import { Lock, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useRef } from "react";
import type { ComposerHandle } from "@/components/chat/composer";
import { ChatConversation, ChatSession } from "@/components/chat/conversation";
import { welcome } from "@/components/chat/copy";
import { NewBotButton } from "@/components/shell/roster";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import type { Memory } from "@/lib/memory/memory";
import { cn } from "@/lib/utils";

const FIELDS = ["sells", "buyers", "proof", "voice"] as const;

/** The accepted business memory render: the conversation, and the memory being written beside it. */
export function WelcomeChat({ memory, done }: { readonly memory: Memory; readonly done: boolean }) {
  const router = useRouter();
  const composer = useRef<ComposerHandle | null>(null);
  // Each save the model makes is reread from the server, so the right side fills as it writes.
  const onToolDone = useCallback(
    (name: string) => {
      if (name === "save_business_memory") router.refresh();
    },
    [router],
  );
  const filled = FIELDS.filter((field) => memory[field].length > 0).length;
  const missing = FIELDS.find((field) => memory[field].length === 0);

  return (
    <div className="grid min-h-dvh min-[1100px]:grid-cols-[minmax(0,1fr)_380px]">
      <div className="flex h-dvh min-w-0 flex-col">
        <header className="flex h-16 shrink-0 items-center gap-3 border-b border-line px-4 pl-16 desk:px-6">
          <h1 className="text-[18px] font-semibold tracking-[-0.01em] text-t1">{welcome.title}</h1>
          <p className="truncate text-[13px] text-t3">{welcome.subtitle}</p>
          {done ? (
            <div className="ml-auto">
              <NewBotButton labeled label={welcome.ready} />
            </div>
          ) : null}
        </header>
        <ChatSession sessionUrl="/api/welcome/session">
          {({ sessionId, bearer, reconnect }) => (
            <ChatConversation
              key={sessionId}
              sessionId={sessionId}
              onReconnect={reconnect}
              bearer={bearer}
              placeholder={welcome.placeholders[missing ?? "done"]}
              tray={done ? () => <Ready /> : undefined}
              intro={<Intro filled={filled} onPick={(text) => composer.current?.fill(text)} />}
              composerRef={composer}
              onToolDone={onToolDone}
            />
          )}
        </ChatSession>
      </div>
      <aside
        aria-labelledby="memory-title"
        className="relative hidden h-dvh overflow-y-auto overscroll-contain border-l border-line p-4 min-[1100px]:block"
      >
        <section className="flex flex-col gap-4 rounded-xl border border-line bg-[var(--window)] p-5 shadow-[var(--window-shadow),var(--top-light)]">
          <div className="flex items-center gap-2">
            <h2 id="memory-title" className="text-[15px] font-semibold text-t1">
              {welcome.title}
            </h2>
            {done ? null : (
              <Badge className="ml-auto bg-[var(--brand-soft)] text-[var(--brand)]">
                {welcome.writing}
              </Badge>
            )}
          </div>
          {FIELDS.map((field) => (
            <div key={field} className="flex flex-col gap-1.5">
              <h3 className="text-[13px] font-semibold text-t1">{welcome.fields[field]}</h3>
              {memory[field] ? (
                <p className="text-[13.5px] leading-6 whitespace-pre-wrap text-t2">
                  {memory[field]}
                </p>
              ) : (
                <>
                  <Skeleton className="h-2 w-11/12 bg-raised" />
                  <Skeleton className="h-2 w-2/3 bg-raised" />
                </>
              )}
            </div>
          ))}
          <p className="flex items-center gap-1.5 border-t border-line pt-3 text-[12.5px] text-t3">
            <Lock aria-hidden="true" className="size-3.5" />
            {welcome.shared}
          </p>
        </section>
      </aside>
    </div>
  );
}

/** Above the message box once the memory can start a bot: the next step, where the eyes are. */
function Ready() {
  return (
    <section
      aria-label={welcome.readyTitle}
      className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-[var(--window)] p-4 shadow-[var(--card-shadow),var(--top-light)]"
    >
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-semibold text-t1">{welcome.readyTitle}</p>
        <p className="text-[13px] text-t2">{welcome.readyDetail}</p>
      </div>
      <NewBotButton labeled label={welcome.ready} />
    </section>
  );
}

function Intro({
  filled,
  onPick,
}: {
  readonly filled: number;
  readonly onPick: (text: string) => void;
}) {
  return (
    <div className="flex flex-col gap-5">
      <p className="flex items-center gap-2 text-[14px] font-semibold text-t1">
        <span
          aria-hidden="true"
          className="grid size-7 place-items-center rounded-md bg-[var(--brand-soft)] text-[var(--brand)]"
        >
          <Sparkles className="size-3.5" />
        </span>
        {welcome.speaker}
      </p>
      <h2 className="text-[22px] font-semibold tracking-[-0.015em] text-t1">{welcome.question}</h2>
      <p className="text-[15px] leading-7 text-t2">{welcome.lead}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {welcome.suggestions.map((item) => (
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
        aria-label={welcome.note}
        className="flex flex-col gap-3 rounded-xl border border-line bg-[var(--window)] p-4 shadow-[var(--card-shadow)]"
      >
        <li
          className="font-mono text-[11px] tracking-[0.06em] text-t3 uppercase"
          aria-hidden="true"
        >
          {welcome.note}
        </li>
        {welcome.steps.map((label, index) => (
          <li key={label} className="flex items-center gap-3 text-[14px]">
            <span
              className={cn(
                "grid size-6 place-items-center rounded-full text-[12px] font-semibold",
                index === filled
                  ? "bg-[var(--brand-soft)] text-[var(--brand)]"
                  : "bg-raised text-t2",
              )}
            >
              {index + 1}
            </span>
            <span className="text-t1">{label}</span>
            {index === filled ? (
              <span className="ml-auto text-[12.5px] text-[var(--brand)]">{welcome.now}</span>
            ) : index === filled + 1 ? (
              <span className="ml-auto text-[12.5px] text-t3">{welcome.next}</span>
            ) : null}
          </li>
        ))}
      </ol>
    </div>
  );
}
