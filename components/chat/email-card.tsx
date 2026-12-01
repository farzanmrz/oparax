"use client";

import { Mail } from "lucide-react";
import { useState } from "react";
import { chat, codes, codeText } from "@/components/chat/copy";
import { postJson, ROUTES_READY, useChatCards } from "@/components/chat/hooks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { EMAIL_LIMITS } from "@/lib/limits";
import { cn } from "@/lib/utils";

type Action = "send" | "always-allow" | "discard" | "edit";

const TITLE = {
  first: chat.emailDraft,
  follow_up: chat.followUpDraft,
  reply: chat.replyDraft,
} as const;

function statusBadge(status: string) {
  switch (status) {
    case "draft":
      return (
        <Badge className="bg-[var(--caution-soft)] text-[var(--caution)]">{chat.needsOk}</Badge>
      );
    case "sending":
      return <Badge variant="secondary">{chat.sending}</Badge>;
    case "sent":
      return <Badge className="bg-[var(--ok-soft)] text-[var(--ok)]">{chat.sent}</Badge>;
    case "failed":
      return <Badge className="bg-[var(--error-soft)] text-[var(--error)]">{chat.failed}</Badge>;
    case "discarded":
      return <Badge variant="secondary">{chat.discarded}</Badge>;
    default:
      return null;
  }
}

/** An email the bot wrote: approve, edit or discard a draft, retry a failed one (S9, S13). */
export function EmailCard({ emailId }: { readonly emailId: string }) {
  const { state, refresh } = useChatCards();
  const [pending, setPending] = useState<Action | null>(null);
  // The version is the one shown when Edit opened, so a save over a newer edit from another tab is
  // refused as stale instead of silently replacing it. The typed text stays in the editor, the
  // newer version is shown beside it, and the editor moves to that version (null until the
  // refreshed state arrives), so a second, deliberate Save replaces what the owner has now seen.
  const [editing, setEditing] = useState<{
    subject: string;
    body: string;
    version: number | null;
    stale: boolean;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const email = state.emails.find((row) => row.id === emailId);
  if (!email) return null;
  // Only a draft can be edited: an email that failed meanwhile closes the editor and shows Retry.
  if (editing && email.status !== "draft") setEditing(null);
  else if (editing?.stale && editing.version === null) {
    setEditing({ ...editing, version: email.version });
  }

  const person = state.people.find((row) => row.id === email.personId);
  const base = `/api/bots/${state.bot.id}/emails/${emailId}`;
  const ready = ROUTES_READY.mail;

  async function act(action: Action, extra?: Record<string, unknown>) {
    if (!email) return;
    setPending(action);
    setNotice(null);
    const result = await postJson(`${base}/${action}`, { version: email.version, ...extra });
    if (result.ok) {
      if (action === "edit") setEditing(null);
    } else {
      setNotice(codeText(result.error) ?? codes.notSent);
    }
    const fresh = await refresh();
    // The editor moves to the newer version only once it has been read; a failed read keeps the
    // version it had, so the next Save is refused again rather than overwriting the newer one.
    if (action === "edit" && !result.ok && result.error === "stale") {
      if (fresh) setEditing((now) => (now ? { ...now, version: null, stale: true } : now));
      else setNotice(chat.readFailed);
    }
    setPending(null);
  }

  const draft = email.status === "draft";
  return (
    <Card
      className={cn(
        "gap-0 border-line bg-[var(--window)] py-0 shadow-[var(--card-shadow),var(--top-light)]",
        draft && "border-[var(--caution)]/40",
      )}
    >
      <CardHeader className="flex items-center gap-2 border-b border-line px-4 py-3">
        <Mail aria-hidden="true" className="size-4 text-t3" />
        <CardTitle className="text-[14px] text-t1">
          {TITLE[email.kind as keyof typeof TITLE] ?? chat.emailDraft}
        </CardTitle>
        <CardAction>{statusBadge(email.status)}</CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 px-4 py-3">
        <dl className="grid grid-cols-[72px_1fr] gap-x-3 gap-y-1 text-[13.5px]">
          <dt className="text-t3">{chat.from}</dt>
          <dd className="truncate text-t2">{state.bot.emailAddress ?? state.bot.name}</dd>
          <dt className="text-t3">{chat.to}</dt>
          <dd className="truncate text-t2">{person ? `${person.name} <${email.to}>` : email.to}</dd>
          {editing && !editing.stale ? null : (
            <>
              <dt className="text-t3">{chat.subject}</dt>
              <dd className="font-semibold text-t1">{email.subject}</dd>
            </>
          )}
        </dl>
        {editing?.stale ? (
          <p className="text-[14.5px] leading-6 whitespace-pre-wrap text-t2">{email.body}</p>
        ) : null}
        {editing ? (
          <FieldGroup className="gap-3">
            <Field>
              <FieldLabel htmlFor={`subject-${emailId}`}>{chat.subject}</FieldLabel>
              {/* A reply or follow-up goes out under its thread's subject, so it is not editable. */}
              <Input
                id={`subject-${emailId}`}
                value={editing.subject}
                maxLength={EMAIL_LIMITS.subject}
                readOnly={email.kind !== "first"}
                onChange={(event) => setEditing({ ...editing, subject: event.target.value })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`body-${emailId}`}>{chat.body}</FieldLabel>
              <Textarea
                id={`body-${emailId}`}
                value={editing.body}
                maxLength={EMAIL_LIMITS.body}
                rows={8}
                onChange={(event) => setEditing({ ...editing, body: event.target.value })}
              />
            </Field>
          </FieldGroup>
        ) : (
          <p className="text-[14.5px] leading-6 whitespace-pre-wrap text-t1">{email.body}</p>
        )}
        {email.status === "unconfirmed" ? (
          <p className="text-[13px] text-t2">{codes.unconfirmed}</p>
        ) : null}
        {email.held ? (
          <p className="text-[13px] text-[var(--caution)]">
            {email.held === "mail_cap" ? codes.mailCapReached : codes.emailsCapReached}
          </p>
        ) : null}
        {email.error && (email.status === "failed" || email.error === "gmailReconnect") ? (
          <p className="text-[13px] text-[var(--error)]">
            {codeText(email.error) ?? codes.notSent}
          </p>
        ) : null}
        {notice ? (
          <p role="alert" className="text-[13px] text-[var(--error)]">
            {notice}
          </p>
        ) : null}
      </CardContent>
      {draft || email.status === "failed" ? (
        <CardFooter className="flex flex-wrap gap-2 px-4 pb-4">
          {editing ? (
            <>
              <Button
                size="sm"
                onClick={() =>
                  editing.version !== null &&
                  act("edit", {
                    subject: editing.subject,
                    body: editing.body,
                    version: editing.version,
                  })
                }
                disabled={!ready || pending !== null || editing.version === null}
              >
                {pending === "edit" ? <Spinner data-icon="inline-start" /> : null}
                {chat.saveChanges}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                {chat.cancel}
              </Button>
            </>
          ) : draft ? (
            <>
              <Button
                size="sm"
                onClick={() => act("send")}
                disabled={!ready || pending !== null}
                title={ready ? undefined : chat.notReady}
                className="bg-[var(--brand)] text-white hover:bg-[var(--brand)]/90"
              >
                {pending === "send" ? <Spinner data-icon="inline-start" /> : null}
                {chat.send}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => act("always-allow")}
                disabled={!ready || pending !== null}
              >
                {chat.alwaysAllow}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  setEditing({
                    subject: email.subject,
                    body: email.body,
                    version: email.version,
                    stale: false,
                  })
                }
                disabled={!ready || pending !== null}
              >
                {chat.edit}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => act("discard")}
                disabled={!ready || pending !== null}
                className="ml-auto text-t3"
              >
                {chat.discard}
              </Button>
            </>
          ) : (
            <>
              <Button size="sm" onClick={() => act("send")} disabled={!ready || pending !== null}>
                {pending === "send" ? <Spinner data-icon="inline-start" /> : null}
                {chat.retry}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => act("discard")}
                disabled={!ready || pending !== null}
                className="ml-auto text-t3"
              >
                {chat.discard}
              </Button>
            </>
          )}
        </CardFooter>
      ) : null}
    </Card>
  );
}
