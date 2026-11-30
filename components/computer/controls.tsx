"use client";

import { ChevronLeft, Hand, Monitor } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChatConversation, ChatSession } from "@/components/chat/conversation";
import { chat, codes } from "@/components/chat/copy";
import { ChatCardsContext, type Posted, postJson, useBotState } from "@/components/chat/hooks";
import { Viewer, type ViewGrant } from "@/components/computer/viewer";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { BotState } from "@/lib/bots/state";
import { cn } from "@/lib/utils";

const copy = {
  title: (name: string) => `${name}'s computer`,
  back: "Back to the chat",
  takeControl: "Take control",
  handBack: "Hand back",
  opening: "Starting the computer",
  watching: "The bot is working. You are watching.",
  controlling: "You have control. The bot waits until you hand it back.",
  dropped: "The view closed. The bot has control.",
  openAgain: "Open again",
  screen: "The bot's computer screen",
  chat: "Chat",
} as const;

type Phase = "opening" | "live" | "asleep" | "failed" | "capReached";

/** How often, at most, a controlled computer asks for more time while the owner works on it. */
const EXTEND_MS = 60_000;

function grantOf(result: Posted): (ViewGrant & { epoch: number }) | null {
  if (!result.ok) return null;
  const { endpoint, grant, epoch } = result;
  if (typeof epoch !== "number" || typeof endpoint !== "string" || typeof grant !== "string") {
    return null;
  }
  return { endpoint, grant, epoch, kind: "observe" };
}

/** The accepted full-size computer render: the live view, its controls, and the chat beside it. */
export function ComputerScreen({ initial }: { readonly initial: BotState }) {
  const { state, refresh } = useBotState(initial);
  const botId = state.bot.id;
  const [phase, setPhase] = useState<Phase>("opening");
  const [view, setView] = useState<ViewGrant | null>(null);
  // The epoch the next press sends, kept apart from the one issued with the view on screen: only
  // the latter may release control automatically, so an old tab never frees a newer tab's control.
  const [epoch, setEpoch] = useState<number | null>(null);
  const [viewEpoch, setViewEpoch] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const typed = useRef(false);
  // This tab's own Hand back is in flight: the computer closes the control socket before the route
  // answers, and that close must not release a second time with the old epoch.
  const handingBack = useRef(false);
  const held = useRef<{ kind: ViewGrant["kind"] | null; epoch: number | null }>({
    kind: null,
    epoch: null,
  });
  held.current = { kind: view?.kind ?? null, epoch: viewEpoch };
  const sayRef = useRef<(text: string) => Promise<boolean>>(async () => false);
  const holdMessages = state.bot.openInteractions.length > 0;
  const cards = useMemo(
    () => ({ state, refresh, held: holdMessages, say: (text: string) => sayRef.current(text) }),
    [state, refresh, holdMessages],
  );
  // The state is read again when a turn ends, when a message is accepted and after each tool call,
  // so new cards and the computer panel appear as the bot works rather than at the next poll.
  const reread = useCallback(() => refresh(), [refresh]);

  const show = useCallback((result: Posted, kind: ViewGrant["kind"]) => {
    const next = grantOf(result);
    if (next) {
      setEpoch(next.epoch);
      setViewEpoch(next.epoch);
      setView({ endpoint: next.endpoint, grant: next.grant, kind });
      setPhase("live");
      return;
    }
    setView(null);
    setViewEpoch(null);
    if (result.ok && typeof result.epoch === "number") {
      setEpoch(result.epoch);
      setPhase("asleep");
      return;
    }
    setPhase(!result.ok && result.error === "capReached" ? "capReached" : "failed");
  }, []);

  // Another tab moved control since this one's epoch. Only the latest epoch is read, through the
  // read-only state route, so an old tab never starts or extends the computer; the warning stays
  // until the owner presses again.
  const stale = useCallback(async () => {
    const response = await fetch(`/api/bots/${botId}/state`, { cache: "no-store" }).catch(
      () => null,
    );
    const latest = response?.ok ? ((await response.json()) as BotState) : null;
    if (latest) setEpoch(latest.computer?.epoch ?? 0);
    setNote(codes.stale);
    void refresh();
  }, [botId, refresh]);

  const open = useCallback(async () => {
    setPhase("opening");
    setNote(null);
    show(await postJson(`/api/bots/${botId}/computer/open`, {}), "observe");
  }, [botId, show]);

  useEffect(() => {
    void open();
  }, [open]);

  async function control(take: boolean) {
    if (epoch === null) return;
    setPending(true);
    setNote(null);
    if (!take) handingBack.current = true;
    const result = await postJson(`/api/bots/${botId}/computer/control`, { take, epoch }).finally(
      () => {
        handingBack.current = false;
      },
    );
    setPending(false);
    if (!result.ok && result.error === "stale") {
      // A control view from the old epoch no longer holds anything: it is dropped.
      if (held.current.kind === "control") {
        setView(null);
        setViewEpoch(null);
        setPhase("asleep");
      }
      await stale();
      return;
    }
    show(result, take ? "control" : "observe");
    if (result.ok) setNote(null);
    void refresh();
  }

  // When the control socket drops, the time runs out or the page closes, control returns to the bot.
  const release = useCallback(
    (keepalive: boolean) => {
      const { kind, epoch: current } = held.current;
      if (kind !== "control" || current === null) return null;
      return fetch(`/api/bots/${botId}/computer/control`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ take: false, epoch: current }),
        keepalive,
      });
    },
    [botId],
  );

  async function onClosed() {
    if (handingBack.current) return;
    const wasControl = held.current.kind === "control";
    setView(null);
    if (!wasControl) {
      setPhase("asleep");
      return;
    }
    // A request that fails outright (offline) is treated like one that got no answer.
    const response = await release(false)?.catch(() => null);
    setViewEpoch(null);
    const result = (await response?.json().catch(() => null)) as Posted | null;
    if (result && !result.ok && result.error === "stale") {
      setPhase("asleep");
      await stale();
      return;
    }
    setNote(copy.dropped);
    if (result) show(result, "observe");
    else setPhase("asleep");
    void refresh();
  }

  useEffect(() => {
    const leave = () => void release(true);
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [release]);

  // Only the owner's own typing or pointer movement keeps a controlled computer awake.
  useEffect(() => {
    if (view?.kind !== "control" || epoch === null) return;
    const timer = setInterval(async () => {
      if (!typed.current) return;
      typed.current = false;
      const result = await postJson(`/api/bots/${botId}/computer/extend`, { epoch });
      if (!result.ok && result.error === "capReached") setNote(codes.capReached);
    }, EXTEND_MS);
    return () => clearInterval(timer);
  }, [view?.kind, epoch, botId]);

  const controlling = view?.kind === "control";
  const status =
    phase === "opening"
      ? copy.opening
      : phase === "failed"
        ? codes.computerFailed
        : phase === "capReached"
          ? codes.capReached
          : phase === "asleep"
            ? codes.computerAsleep
            : controlling
              ? copy.controlling
              : copy.watching;

  return (
    <ChatCardsContext.Provider value={cards}>
      <div className="grid min-h-dvh min-[1100px]:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex h-dvh min-w-0 flex-col">
          <header className="flex h-16 shrink-0 items-center gap-3 border-b border-line px-4 pl-16 desk:px-6">
            <Button asChild variant="outline" size="icon-lg" className="border-line-strong">
              <Link href={`/bots/${botId}`} aria-label={copy.back}>
                <ChevronLeft />
              </Link>
            </Button>
            <h1 className="truncate text-[18px] font-semibold tracking-[-0.01em] text-t1">
              {copy.title(state.bot.name)}
            </h1>
            <p
              aria-live="polite"
              className={cn(
                "flex min-w-0 items-center gap-2 text-[13px]",
                phase === "failed" || phase === "capReached"
                  ? "text-[var(--error)]"
                  : controlling || phase === "opening"
                    ? "text-[var(--caution)]"
                    : phase === "live"
                      ? "text-[var(--ok)]"
                      : "text-t3",
              )}
            >
              {phase === "opening" ? (
                <Spinner />
              ) : (
                <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-current" />
              )}
              <span className="truncate">{note ?? status}</span>
            </p>
            <div className="ml-auto flex items-center gap-2">
              {phase === "live" ? (
                <Button
                  variant={controlling ? "default" : "outline"}
                  size="lg"
                  disabled={pending}
                  onClick={() => void control(!controlling)}
                  className={cn(!controlling && "border-line-strong text-t1")}
                >
                  {pending ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <Hand data-icon="inline-start" />
                  )}
                  {controlling ? copy.handBack : copy.takeControl}
                </Button>
              ) : phase === "asleep" || phase === "failed" ? (
                <Button variant="outline" size="lg" onClick={() => void open()}>
                  {phase === "failed" ? chat.tryAgain : copy.openAgain}
                </Button>
              ) : null}
            </div>
          </header>
          <div className="flex min-h-0 flex-1 p-4 desk:p-6">
            <div
              className={cn(
                "flex min-h-0 flex-1 items-center justify-center rounded-2xl border border-line p-4 shadow-[var(--window-shadow),var(--top-light)] desk:p-8",
                // The stage takes the bot's own tone, as in the accepted full-size render.
                state.bot.tone === "blue"
                  ? "bg-[radial-gradient(ellipse_at_top,var(--kind-post-soft),transparent_70%),var(--stage-frame)]"
                  : "bg-[radial-gradient(ellipse_at_top,var(--kind-article-soft),transparent_70%),var(--stage-frame)]",
              )}
            >
              <div
                className={cn(
                  "relative aspect-[16/10] max-h-full w-full overflow-hidden rounded-xl border bg-[var(--well)] shadow-[var(--window-shadow),var(--top-light)]",
                  controlling ? "border-[var(--caution)]" : "border-line",
                )}
              >
                {view ? (
                  <Viewer
                    key={view.grant}
                    view={view}
                    label={copy.screen}
                    onClosed={() => void onClosed()}
                    onInput={() => {
                      typed.current = true;
                    }}
                  />
                ) : (
                  <div className="flex size-full flex-col items-center justify-center gap-3 p-6 text-center">
                    {phase === "opening" ? (
                      <Spinner className="size-6 text-t3" />
                    ) : (
                      <Monitor aria-hidden="true" className="size-6 text-t3" />
                    )}
                    <p className="max-w-[320px] text-[14px] text-t2">{status}</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
        <aside
          aria-label={copy.chat}
          className="hidden h-dvh flex-col border-l border-line min-[1100px]:flex"
        >
          <h2 className="px-5 pt-5 text-[13px] font-medium text-t3">{copy.chat}</h2>
          <ChatSession sessionUrl={`/api/bots/${botId}/session`}>
            {({ sessionId, bearer }) => (
              <ChatConversation
                key={sessionId}
                sessionId={sessionId}
                bearer={bearer}
                placeholder={chat.placeholder(state.bot.name)}
                history={state.history}
                cards
                capReached={state.limits.capReached}
                holdMessages={holdMessages}
                sayRef={sayRef}
                onTurnEnd={reread}
                onAccepted={reread}
                onToolDone={reread}
                onRequest={reread}
              />
            )}
          </ChatSession>
        </aside>
      </div>
    </ChatCardsContext.Provider>
  );
}
