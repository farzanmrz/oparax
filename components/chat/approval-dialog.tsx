"use client";

import type { Interaction } from "eve/events";
import { KeyRound, Search } from "lucide-react";
import { useState } from "react";
import { chat, codes } from "@/components/chat/copy";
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

function loginIdOf(interaction: Interaction): string | null {
  const input = interaction.call?.input;
  if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
  const id = (input as Record<string, unknown>).loginId;
  return typeof id === "string" ? id : null;
}

/**
 * Every request Eve is waiting on: the vault sign-in, the RocketReach lookup, and any other
 * approval. Answering it resumes the bot's turn.
 */
export function ApprovalDialog({
  interactions,
  decide,
}: {
  readonly interactions: readonly Interaction[];
  readonly decide: Decide;
}) {
  const { state } = useChatCards();
  const [pending, setPending] = useState<"once" | "always" | "deny" | null>(null);
  const current = interactions.find((item) => item.request.kind === "approval" && !item.answer);
  if (!current) return null;

  const tool = current.call?.name;
  const login =
    tool === "sign_in" ? state.logins.find((row) => row.id === loginIdOf(current)) : undefined;

  async function answer(choice: "once" | "always" | "deny") {
    if (!current) return;
    setPending(choice);
    // Always allow remembers the login for this bot before approving this call, so the approval
    // is counted as always rather than once (agent/channels/eve.ts).
    if (choice === "always" && login) {
      await postJson(
        `/api/bots/${state.bot.id}/vault/grants`,
        { loginId: login.id, allowed: true },
        "PUT",
      );
    }
    await decide(current.interactionId, choice !== "deny");
    setPending(null);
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
  const linkedin = login?.site.endsWith("linkedin.com") ?? false;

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
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={() => answer("deny")} disabled={pending !== null}>
            {pending === "deny" ? <Spinner data-icon="inline-start" /> : null}
            {chat.deny}
          </Button>
          {tool === "sign_in" ? (
            <Button
              variant="outline"
              onClick={() => answer("always")}
              disabled={pending !== null || !ROUTES_READY.vault}
              title={ROUTES_READY.vault ? undefined : chat.notReady}
            >
              {pending === "always" ? <Spinner data-icon="inline-start" /> : null}
              {chat.alwaysAllow}
            </Button>
          ) : null}
          <Button onClick={() => answer("once")} disabled={pending !== null} autoFocus>
            {pending === "once" ? <Spinner data-icon="inline-start" /> : null}
            {tool === "sign_in" ? chat.allowOnce : chat.allow}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
