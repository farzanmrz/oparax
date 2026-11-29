"use client";

import type { Interaction } from "eve/events";
import { KeyRound, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { chat, codes, codeText } from "@/components/chat/copy";
import { postJson, ROUTES_READY, useChatCards } from "@/components/chat/hooks";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";

type Decide = (interactionId: string, approve: boolean) => Promise<void>;

function inputOf(interaction: Interaction): Record<string, unknown> {
  const input = interaction.call?.input;
  if (typeof input !== "object" || input === null || Array.isArray(input)) return {};
  return input as Record<string, unknown>;
}

function loginIdOf(interaction: Interaction): string | null {
  const id = inputOf(interaction).loginId;
  return typeof id === "string" ? id : null;
}

function versionOf(interaction: Interaction): number | undefined {
  const version = inputOf(interaction).version;
  return typeof version === "number" ? version : undefined;
}

/** True for linkedin.com and its subdomains (the rule isLinkedInSite in lib/vault/logins.ts). */
function isLinkedIn(site: string): boolean {
  return site === "linkedin.com" || site.endsWith(".linkedin.com");
}

/**
 * Every request Eve is waiting on: the vault sign-in, the RocketReach lookup, and any other
 * approval. Answering it resumes the bot's turn.
 */
export function ApprovalDialog({
  interactions,
  decide,
  reread,
}: {
  readonly interactions: readonly Interaction[];
  readonly decide: Decide;
  /** Reads the state again, true once fresh state arrived; run once for each request as it opens. */
  readonly reread?: () => Promise<boolean>;
}) {
  const { state, refresh } = useChatCards();
  const [pending, setPending] = useState<"once" | "always" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The request whose state has been read again since it opened, and whether that read succeeded.
  const [checked, setChecked] = useState<{ id: string; fresh: boolean } | null>(null);
  const [tries, setTries] = useState(0);
  const current = interactions.find((item) => item.request.kind === "approval" && !item.answer);
  const currentId = current?.interactionId ?? null;

  useEffect(() => {
    if (!currentId) return;
    let live = true;
    const done = (fresh: boolean) => {
      if (live) setChecked({ id: currentId, fresh });
    };
    if (reread) reread().then(done, () => done(false));
    else done(true);
    return () => {
      live = false;
    };
  }, [currentId, reread, tries]);

  if (!current) return null;

  const tool = current.call?.name;
  const login =
    tool === "sign_in" ? state.logins.find((row) => row.id === loginIdOf(current)) : undefined;
  // A sign-in is answered only once its login is known: its name, its LinkedIn warning and the
  // grant behind Always allow all come from it.
  const waitingForLogin = tool === "sign_in" && !login;
  // The login is called gone only after a read that succeeded; a failed read can be tried again.
  const read = checked?.id === current.interactionId ? checked : null;
  const loginGone = waitingForLogin && read?.fresh === true;
  const readFailed = waitingForLogin && read?.fresh === false;

  async function answer(choice: "once" | "always" | "deny") {
    if (!current) return;
    setPending(choice);
    setError(null);
    const path = `/api/bots/${state.bot.id}/vault/grants`;
    let granted = false;
    // Always allow is never approved without its grant.
    if (choice === "always" && !login) {
      setError(chat.loginGone);
      setPending(null);
      return;
    }
    try {
      // Always allow remembers the login for this bot before approving this call, so the approval
      // is counted as always rather than once (agent/channels/eve.ts). The version is the one
      // this request named, so a password replaced since is not allowed by it.
      if (choice === "always" && login) {
        const result = await postJson(
          path,
          { loginId: login.id, allowed: true, version: versionOf(current) },
          "PUT",
        );
        void refresh();
        if (!result.ok) {
          setError(codeText(result.error) ?? chat.approvalFailed);
          return;
        }
        granted = true;
      }
      try {
        await decide(current.interactionId, choice !== "deny");
      } catch {
        if (granted && login) {
          await postJson(path, { loginId: login.id, allowed: false }, "PUT");
          void refresh();
        }
        setError(chat.approvalFailed);
      }
    } finally {
      setPending(null);
    }
  }

  const title =
    tool === "sign_in"
      ? chat.signInTitle(login?.label ?? login?.site ?? "")
      : tool === "find_email"
        ? chat.lookupTitle
        : chat.approvalTitle;
  const body =
    tool === "sign_in"
      ? chat.signInBody
      : tool === "find_email"
        ? codes.lookupAsk
        : chat.approvalBody(current.call?.name ?? current.request.prompt);
  const linkedin = login ? isLinkedIn(login.site) : false;

  return (
    <Dialog open>
      <DialogContent showCloseButton={false} className="border-line bg-[var(--window)] sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-t1">
            {tool === "find_email" ? (
              <Search aria-hidden="true" className="size-4 text-[var(--brand)]" />
            ) : (
              <KeyRound aria-hidden="true" className="size-4 text-[var(--caution)]" />
            )}
            {title}
          </DialogTitle>
          <DialogDescription className="text-t2">{body}</DialogDescription>
        </DialogHeader>
        {linkedin ? (
          <p className="text-[13px] text-[var(--caution)]">{codes.linkedinWarning}</p>
        ) : null}
        {error || loginGone || readFailed ? (
          <p role="alert" className="text-[13px] text-[var(--error)]">
            {error ?? (loginGone ? chat.loginGone : chat.readFailed)}
          </p>
        ) : null}
        <DialogFooter className="gap-2">
          {readFailed ? (
            <Button
              variant="outline"
              onClick={() => {
                setChecked(null);
                setTries((count) => count + 1);
              }}
            >
              {chat.tryAgain}
            </Button>
          ) : null}
          <Button variant="ghost" onClick={() => answer("deny")} disabled={pending !== null}>
            {pending === "deny" ? <Spinner data-icon="inline-start" /> : null}
            {chat.deny}
          </Button>
          {tool === "sign_in" ? (
            <Button
              variant="outline"
              onClick={() => answer("always")}
              disabled={pending !== null || !ROUTES_READY.vault || waitingForLogin}
              title={ROUTES_READY.vault ? undefined : chat.notReady}
            >
              {pending === "always" ? <Spinner data-icon="inline-start" /> : null}
              {chat.alwaysAllow}
            </Button>
          ) : null}
          <Button
            onClick={() => answer("once")}
            disabled={pending !== null || waitingForLogin}
            autoFocus
          >
            {pending === "once" ? <Spinner data-icon="inline-start" /> : null}
            {tool === "sign_in" ? chat.allowOnce : chat.allow}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
