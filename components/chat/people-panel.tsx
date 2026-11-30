"use client";

import { ExternalLink } from "lucide-react";
import { chat, panel } from "@/components/chat/copy";
import { ROUTES_READY, useChatCards } from "@/components/chat/hooks";
import { host, initials, usePersonActions } from "@/components/chat/person-card";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { BotState } from "@/lib/bots/state";

type Person = BotState["people"][number];

/** The people waiting for a decision and the people saved, newest first; skipped ones are left out. */
export function peopleGroups(people: readonly Person[]): { review: Person[]; saved: Person[] } {
  const newestFirst = [...people].reverse();
  return {
    review: newestFirst.filter((person) => person.status === "shown"),
    saved: newestFirst.filter((person) => person.status === "saved"),
  };
}

/**
 * Everyone the bot found, beside the chat: the cards in the conversation scroll away and a
 * restarted chat brings back only its text, so this is where found people always wait.
 */
export function PeoplePanel() {
  const { state } = useChatCards();
  const { review, saved } = peopleGroups(state.people);
  return (
    <section
      aria-labelledby="people-title"
      className="flex flex-col gap-3 rounded-xl border border-line bg-[var(--window)] p-4 shadow-[var(--card-shadow),var(--top-light)]"
    >
      <h2 id="people-title" className="text-[14px] font-semibold text-t1">
        {panel.people}
      </h2>
      {review.length === 0 && saved.length === 0 ? (
        <p className="text-[13.5px] leading-6 text-t2">{panel.noPeople}</p>
      ) : null}
      <Group label={panel.toReview} people={review} />
      <Group label={panel.savedPeople} people={saved} />
    </section>
  );
}

function Group({ label, people }: { readonly label: string; readonly people: Person[] }) {
  if (people.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <h3 className="flex items-center gap-2 font-mono text-[11px] tracking-[0.06em] text-t3 uppercase">
        {label}
        <span className="rounded-full bg-raised px-1.5 py-0.5 text-[11px] text-t2">
          {people.length}
        </span>
      </h3>
      <ul className="flex flex-col gap-2">
        {people.map((person) => (
          <Row key={person.id} personId={person.id} />
        ))}
      </ul>
    </div>
  );
}

function Row({ personId }: { readonly personId: string }) {
  const { person, firstEmail, pending, error, held, decide, writeFirst } =
    usePersonActions(personId);
  if (!person) return null;
  const source = person.evidence[0]?.url;
  const emailLine = firstEmail ? panel.emailStatus[firstEmail.status] : undefined;
  return (
    <li className="flex flex-col gap-2 rounded-lg bg-[var(--well)] p-3">
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden="true"
          className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--kind-article-soft)] text-[12px] font-semibold text-[var(--kind-article)]"
        >
          {initials(person.name)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13.5px] font-semibold text-t1">{person.name}</p>
          <p className="line-clamp-2 text-[12.5px] text-t2">
            {person.role} · {person.company}
          </p>
          {emailLine ? <p className="text-[12.5px] text-t3">{emailLine}</p> : null}
        </div>
        {source ? (
          <a
            href={source}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex shrink-0 items-center gap-1 text-[12px] text-[var(--brand)] hover:underline"
          >
            <ExternalLink aria-hidden="true" className="size-3.5" />
            <span className="sr-only">{`${chat.source}: `}</span>
            {host(source)}
          </a>
        ) : null}
      </div>
      {person.status === "shown" ? (
        <div className="flex gap-2">
          <Button
            size="sm"
            onClick={() => decide("save")}
            disabled={!ROUTES_READY.finding || pending !== null}
          >
            {pending === "save" ? <Spinner data-icon="inline-start" /> : null}
            {chat.save}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => decide("skip")}
            disabled={!ROUTES_READY.finding || pending !== null}
          >
            {chat.skip}
          </Button>
        </div>
      ) : firstEmail === null ? (
        <div>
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
        <p role="alert" className="text-[12.5px] text-[var(--error)]">
          {error}
        </p>
      ) : null}
    </li>
  );
}
