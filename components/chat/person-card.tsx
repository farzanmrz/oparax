"use client";

import { ExternalLink } from "lucide-react";
import { useState } from "react";
import { chat, codeText } from "@/components/chat/copy";
import { postJson, ROUTES_READY, useChatCards } from "@/components/chat/hooks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";

export function host(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function initials(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? "") + (words[1]?.[0] ?? "")).toUpperCase();
}

/** Save, Skip and Write the first email for one person, shared by the card and the People panel. */
export function usePersonActions(personId: string) {
  const { state, refresh, say, held } = useChatCards();
  const [pending, setPending] = useState<"save" | "skip" | "write" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const person = state.people.find((row) => row.id === personId) ?? null;
  const firstEmail =
    state.emails.find((email) => email.personId === personId && email.kind === "first") ?? null;
  const base = `/api/bots/${state.bot.id}/people/${personId}`;

  async function decide(action: "save" | "skip") {
    setPending(action);
    setError(null);
    const result = await postJson(`${base}/${action}`, {});
    if (!result.ok) setError(codeText(result.error) ?? chat.turnFailed);
    await refresh();
    setPending(null);
  }

  async function writeFirst() {
    setPending("write");
    await say(`I saved the person with id ${personId}.`);
    setPending(null);
  }

  return { person, firstEmail, pending, error, held, decide, writeFirst };
}

/** A person the bot found, with the quote from the page that supports it (S9, S16). */
export function PersonCard({ personId }: { readonly personId: string }) {
  const { person, firstEmail, pending, error, held, decide, writeFirst } =
    usePersonActions(personId);
  if (!person) return null;
  const hasEmail = firstEmail !== null;

  return (
    <Card className="gap-3 border-line bg-[var(--window)] py-4 shadow-[var(--card-shadow),var(--top-light)]">
      <CardHeader className="flex items-center gap-3 px-4">
        <span
          aria-hidden="true"
          className="grid size-10 shrink-0 place-items-center rounded-full bg-[var(--kind-article-soft)] text-[13px] font-semibold text-[var(--kind-article)]"
        >
          {initials(person.name)}
        </span>
        <div className="min-w-0 flex-1">
          <CardTitle className="text-[15px] text-t1">{person.name}</CardTitle>
          <CardDescription className="truncate text-[13px] text-t2">
            {person.role} · {person.company}
          </CardDescription>
        </div>
        <CardAction>
          {person.status === "saved" ? (
            <Badge className="bg-[var(--ok-soft)] text-[var(--ok)]">{chat.saved}</Badge>
          ) : person.status === "skipped" ? (
            <Badge variant="secondary">{chat.skipped}</Badge>
          ) : null}
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 px-4">
        {person.evidence.map((item) => (
          <figure
            key={`${item.url}-${item.quote.slice(0, 24)}`}
            className="flex flex-wrap items-baseline gap-2 rounded-lg bg-[var(--well)] px-3 py-2"
          >
            <Badge className="bg-[var(--kind-article-soft)] text-[var(--kind-article)]">
              {item.label || chat.source}
            </Badge>
            <blockquote className="min-w-0 flex-1 text-[13.5px] text-t2 italic">
              “{item.quote}”
            </blockquote>
            <a
              href={item.url}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1 text-[12.5px] text-[var(--brand)] hover:underline"
            >
              <ExternalLink aria-hidden="true" className="size-3.5" />
              <span className="sr-only">{`${chat.source}: `}</span>
              {host(item.url)}
            </a>
          </figure>
        ))}
        {person.status === "shown" ? (
          <div className="flex gap-2 pt-1">
            <Button
              size="sm"
              onClick={() => decide("save")}
              disabled={!ROUTES_READY.finding || pending !== null}
              title={ROUTES_READY.finding ? undefined : chat.notReady}
            >
              {pending === "save" ? <Spinner data-icon="inline-start" /> : null}
              {chat.save}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => decide("skip")}
              disabled={!ROUTES_READY.finding || pending !== null}
              title={ROUTES_READY.finding ? undefined : chat.notReady}
            >
              {chat.skip}
            </Button>
          </div>
        ) : person.status === "saved" && !hasEmail ? (
          <div className="pt-1">
            <Button
              size="sm"
              variant="outline"
              onClick={writeFirst}
              disabled={held || pending !== null}
            >
              {pending === "write" ? <Spinner data-icon="inline-start" /> : null}
              {chat.writeFirstEmail}
            </Button>
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="text-[13px] text-[var(--error)]">
            {error}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
