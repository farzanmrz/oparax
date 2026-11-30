"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { BotState } from "@/lib/bots/state";
import { IDLE_POLL_SECONDS } from "@/lib/limits";

/** Posted once when a chat opens, so a signed-in person's due work runs even with no tick (S11). */
export const OPEN_HOOKS = ["/api/hooks/open/mail", "/api/hooks/open/follow-ups"] as const;

/**
 * Which other components' card routes exist on this branch. A card whose routes are not built
 * shows its buttons disabled (S10); each component switches its family on when its routes land.
 */
export const ROUTES_READY = { mail: true, finding: true, computer: true, vault: true } as const;

/** How often state is asked for while a turn runs or a card is pending (S7). */
const BUSY_POLL_MS = 5_000;

export function useOpenHooks(): void {
  useEffect(() => {
    for (const path of OPEN_HOOKS) {
      // A missing route or a failure is ignored: the hooks are a convenience, the tick is the rule.
      fetch(path, { method: "POST", keepalive: true }).catch(() => {});
    }
  }, []);
}

/**
 * What makes the roster show a bot as waiting (lib/bots/read.ts): its open requests, its drafts,
 * and a timed email that failed or is unconfirmed. A change in it means the roster is out of date.
 */
export function waitingKey(state: BotState): string {
  const emails = state.emails.filter(
    (email) =>
      email.status === "draft" ||
      (email.origin === "timer" && (email.status === "failed" || email.status === "unconfirmed")),
  );
  return [
    ...state.bot.openInteractions.map((item) => item.id),
    ...emails.map((email) => email.id),
  ].join(",");
}

/**
 * The roster is rendered on the server with the signed-in layout, so it is refreshed while the page
 * is visible: every IDLE_POLL_SECONDS, which also brings other bots up to date.
 */
export function useRosterRefresh(): void {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, IDLE_POLL_SECONDS * 1000);
    return () => clearInterval(timer);
  }, [router]);
}

export type Posted = { ok: true; [key: string]: unknown } | { ok: false; error: string };

/** One JSON action against a route; a non-JSON or failed answer reads as an error code. */
export async function postJson(path: string, body?: unknown, method = "POST"): Promise<Posted> {
  try {
    const response = await fetch(path, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const parsed: unknown = await response.json().catch(() => null);
    if (typeof parsed === "object" && parsed !== null && "ok" in parsed) return parsed as Posted;
    return { ok: false, error: response.ok ? "invalid" : "unavailable" };
  } catch {
    return { ok: false, error: "unavailable" };
  }
}

/**
 * The bot's live state (S7): every 5 seconds while a turn runs or a card is pending, every
 * IDLE_POLL_SECONDS while the chat is open and visible, and when the window regains focus.
 */
export function useBotState(initial: BotState) {
  const [state, setState] = useState(initial);
  const running = useRef<Promise<boolean> | null>(null);
  const queued = useRef<Promise<boolean> | null>(null);
  const botId = initial.bot.id;

  /**
   * Reads the state again; true once fresh state arrived, false when the read failed (the next
   * poll tries again). A call made while a read is in flight waits for one read made after it,
   * because the read in flight may have left before what the caller wants to see.
   */
  const refresh = useCallback((): Promise<boolean> => {
    const start = () => {
      const read = (async () => {
        try {
          const response = await fetch(`/api/bots/${botId}/state`, { cache: "no-store" });
          if (!response.ok) return false;
          setState((await response.json()) as BotState);
          return true;
        } catch {
          return false;
        }
      })().finally(() => {
        if (running.current === read) running.current = null;
      });
      running.current = read;
      return read;
    };
    if (!running.current) return start();
    queued.current ??= running.current.then(() => {
      queued.current = null;
      return start();
    });
    return queued.current;
  }, [botId]);

  // The open bot's roster row is refreshed at once when what makes it wait changes.
  const router = useRouter();
  const waiting = waitingKey(state);
  const shownWaiting = useRef(waiting);
  useEffect(() => {
    if (shownWaiting.current === waiting) return;
    shownWaiting.current = waiting;
    router.refresh();
  }, [waiting, router]);

  const pending =
    state.bot.state === "working" ||
    state.bot.openInteractions.length > 0 ||
    state.emails.some((email) => email.status === "sending" || email.status === "unconfirmed") ||
    state.bot.inboxState === "creating";

  useEffect(() => {
    const every = pending ? BUSY_POLL_MS : IDLE_POLL_SECONDS * 1000;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, every);
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [pending, refresh]);

  return { state, refresh };
}

/** What every chat card needs: the live state, a refresh, and the page's automatic messages. */
export type ChatCards = {
  readonly state: BotState;
  /** True once fresh state arrived; false when the read failed. */
  readonly refresh: () => Promise<boolean>;
  /** Sends one automatic message (S16); false while an open request holds messages. */
  readonly say: (text: string) => Promise<boolean>;
  readonly held: boolean;
};

export const ChatCardsContext = createContext<ChatCards | null>(null);

export function useChatCards(): ChatCards {
  const value = useContext(ChatCardsContext);
  if (!value) throw new Error("useChatCards: a card rendered outside a bot chat");
  return value;
}
