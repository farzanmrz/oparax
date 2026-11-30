"use client";

import { AtSign, MessageSquareReply, Monitor } from "lucide-react";
import { useEffect, useState } from "react";
import { chat, codes, codeText } from "@/components/chat/copy";
import { postJson, ROUTES_READY, useChatCards } from "@/components/chat/hooks";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";

/** Starts Google sign-in for one more Gmail account, or the same one again (app/api/gmail). */
const GMAIL_CONNECT = "/api/gmail/connect";

const cardSurface =
  "gap-3 border-line bg-[var(--window)] py-4 shadow-[var(--card-shadow),var(--top-light)]";

/**
 * The last setup step, where it sends from: a new address of its own (the suggested name, the
 * owner's choice and the inbox it creates), or one of the owner's connected Gmail accounts.
 */
export function EmailNameCard({ suggested }: { readonly suggested: string }) {
  const { state, refresh } = useChatCards();
  const [local, setLocal] = useState(suggested);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [gmailError, setGmailError] = useState<string | null>(null);
  const { inboxState, emailAddress } = state.bot;

  if (emailAddress) {
    return (
      <p className="flex items-center gap-2 text-[13.5px] text-t2">
        <AtSign aria-hidden="true" className="size-4 text-[var(--brand)]" />
        {emailAddress}
      </p>
    );
  }

  async function create() {
    setPending("inbox");
    setError(null);
    const result = await postJson(`/api/bots/${state.bot.id}/inbox`, { local: local.trim() });
    if (!result.ok) setError(codeText(result.error) ?? codes.inboxFailed);
    await refresh();
    setPending(null);
  }

  async function pickGmail(accountId: string) {
    setPending(accountId);
    setGmailError(null);
    const result = await postJson(`/api/bots/${state.bot.id}/sender`, { accountId });
    if (!result.ok) setGmailError(chat.gmailFailed);
    await refresh();
    setPending(null);
  }

  const creating = inboxState === "creating" || pending === "inbox";
  const busy = creating || pending !== null;
  return (
    <Card className={cardSurface}>
      <CardHeader className="px-4">
        <CardTitle className="text-[14px] text-t1">{chat.sendsFrom}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 px-4">
        <p className="text-[13px] font-semibold text-t1">{chat.ownAddress}</p>
        <Field data-invalid={error ? true : undefined}>
          <FieldLabel htmlFor="email-local" className="sr-only">
            {chat.emailName}
          </FieldLabel>
          <Input
            id="email-local"
            value={local}
            onChange={(event) => setLocal(event.target.value)}
            aria-invalid={error ? true : undefined}
            autoComplete="off"
            spellCheck={false}
          />
          <FieldDescription>{codes.emailNamePermanent}</FieldDescription>
          {error || inboxState === "failed" ? (
            <p role="alert" className="text-[13px] text-[var(--error)]">
              {error ?? codes.inboxFailed}
            </p>
          ) : null}
        </Field>
        <Button
          size="sm"
          className="self-start"
          onClick={create}
          disabled={!ROUTES_READY.mail || busy || local.trim().length === 0}
          title={ROUTES_READY.mail ? undefined : chat.notReady}
        >
          {creating ? <Spinner data-icon="inline-start" /> : null}
          {inboxState === "failed" ? chat.tryAgain : chat.createInbox}
        </Button>
        <Separator className="my-2 bg-line" />
        <p className="text-[13px] font-semibold text-t1">{chat.yourGmail}</p>
        <p className="text-[13px] text-t2">{chat.gmailAbout}</p>
        {state.mailAccounts.length > 0 ? (
          <ul className="flex flex-col gap-2">
            {state.mailAccounts.map((account) => (
              <li key={account.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-t1">
                  {account.address}
                </span>
                {account.state === "connected" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void pickGmail(account.id)}
                  >
                    {pending === account.id ? <Spinner data-icon="inline-start" /> : null}
                    {chat.useGmail}
                  </Button>
                ) : (
                  <>
                    <span className="text-[12.5px] text-[var(--caution)]">
                      {chat.gmailNeedsReconnect}
                    </span>
                    <Button size="sm" variant="outline" asChild>
                      <a href={GMAIL_CONNECT} target="_blank" rel="noopener">
                        {chat.reconnectGmail}
                      </a>
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        ) : null}
        {gmailError ? (
          <p role="alert" className="text-[13px] text-[var(--error)]">
            {gmailError}
          </p>
        ) : null}
      </CardContent>
      <CardFooter className="px-4">
        {/* Google's sign-in opens in its own tab; this chat reads the new account on return. */}
        <Button size="sm" variant="outline" asChild>
          <a href={GMAIL_CONNECT} target="_blank" rel="noopener">
            {chat.connectGmail}
          </a>
        </Button>
      </CardFooter>
    </Card>
  );
}

/** A reply someone sent: shown as plain text and marked seen once it is on screen. */
export function ReplyCard({ replyRef }: { readonly replyRef: string }) {
  const { state, say, held } = useChatCards();
  const reply = state.replies.find((row) => row.ref === replyRef);
  const unseen = reply !== undefined && reply.seenAt === null;
  const botId = state.bot.id;

  useEffect(() => {
    if (!unseen || !ROUTES_READY.mail) return;
    void postJson(`/api/bots/${botId}/replies/${replyRef}/seen`, {});
  }, [unseen, botId, replyRef]);

  if (!reply) return null;
  const person = state.people.find((row) => row.id === reply.personId);
  return (
    <Card className={cardSurface}>
      <CardHeader className="flex items-center gap-2 px-4">
        <MessageSquareReply aria-hidden="true" className="size-4 text-[var(--brand)]" />
        <CardTitle className="min-w-0 truncate text-[14px] text-t1">
          {chat.replyFrom} {person ? `${person.name} <${reply.from}>` : reply.from}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-1 px-4">
        {reply.subject ? (
          <p className="text-[13.5px] font-semibold text-t1">{reply.subject}</p>
        ) : null}
        {reply.kind === "bounce" ? (
          <p className="text-[13px] text-[var(--error)]">{codes.bounced}</p>
        ) : null}
        <p className="text-[14px] leading-6 whitespace-pre-wrap text-t2">{reply.text}</p>
      </CardContent>
      {reply.kind === "reply" ? (
        <CardFooter className="px-4">
          <Button
            size="sm"
            variant="outline"
            disabled={held}
            onClick={() => void say(`Draft a reply to the message with id ${reply.ref}.`)}
          >
            {chat.draftReply}
          </Button>
        </CardFooter>
      ) : null}
    </Card>
  );
}

/** One line about the bot's computer, such as the page it opened. */
export function ComputerLine({ line }: { readonly line: string }) {
  return (
    <p className="flex items-center gap-2 text-[13px] text-t2">
      <Monitor aria-hidden="true" className="size-4 shrink-0 text-t3" />
      {line}
    </p>
  );
}

/** A fixed note from a tool, by its code (section 5). */
export function NoteCard({ code }: { readonly code: string }) {
  const text = codeText(code);
  return text ? (
    <p className="rounded-lg bg-[var(--well)] px-3 py-2 text-[13.5px] text-t2">{text}</p>
  ) : null;
}
