"use client";

import { UserSearch } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { apps, keyErrorText, type RocketReachState } from "@/components/apps/copy";
import { postJson } from "@/components/chat/hooks";
import { lift } from "@/components/one/stage";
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
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

const copy = apps.rocketreach;

const STATE_BADGE: Record<RocketReachState, string> = {
  none: "bg-raised text-t2",
  connected: "bg-[var(--ok-soft)] text-[var(--ok)]",
  invalid: "bg-[var(--error-soft)] text-[var(--error)]",
};

type Notice = { tone: "status" | "alert"; text: string } | null;

/** The customer's own RocketReach key: connect, replace or disconnect. The key is never shown. */
export function RocketReachCard({ state }: { readonly state: RocketReachState }) {
  const router = useRouter();
  const [key, setKey] = useState("");
  const [pending, setPending] = useState<"save" | "remove" | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending("save");
    setNotice(null);
    const result = await postJson("/api/account/rocketreach", { key: key.trim() }, "PUT");
    setPending(null);
    if (result.ok) {
      setKey("");
      setNotice({ tone: "status", text: copy.connected });
      router.refresh();
    } else {
      setNotice({ tone: "alert", text: keyErrorText(result.error, state) });
    }
  }

  async function disconnect() {
    setPending("remove");
    setNotice(null);
    const result = await postJson("/api/account/rocketreach", undefined, "DELETE");
    setPending(null);
    if (result.ok) {
      setNotice({ tone: "status", text: copy.disconnected });
      router.refresh();
    } else {
      setNotice({ tone: "alert", text: keyErrorText(result.error, state) });
    }
  }

  return (
    <Card className={cn(lift, "gap-4 py-5 text-t1 ring-0")}>
      <CardHeader className="flex items-center gap-3 px-5">
        <span
          aria-hidden="true"
          className="grid size-10 shrink-0 place-items-center rounded-lg bg-[var(--brand-soft)] text-[var(--brand)] ring-1 ring-[var(--brand-line)]"
        >
          <UserSearch className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <CardTitle className="text-[15px] font-semibold text-t1">
            <h2>{copy.name}</h2>
          </CardTitle>
          <CardDescription className="text-[13px] text-t3">{copy.sub}</CardDescription>
        </div>
        <CardAction className="self-center">
          <Badge className={cn("h-6 px-2.5 text-[12px]", STATE_BADGE[state])}>
            {copy.state[state]}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 px-5">
        <p className="text-[13.5px] text-t2">
          {state === "invalid" ? copy.invalidSaved : copy.about}
        </p>
        {state === "connected" ? null : (
          <div className="flex flex-col gap-1.5 rounded-lg border border-line p-3">
            <p className="text-[13px] font-semibold text-t1">{copy.howTitle}</p>
            <ol className="flex list-decimal flex-col gap-1 pl-5 text-[13px] text-t2">
              {copy.how.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ol>
            <a
              href={copy.link}
              target="_blank"
              rel="noreferrer"
              className="self-start text-[13px] text-[var(--brand)] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {copy.linkLabel}
            </a>
          </div>
        )}
        <form onSubmit={save} aria-busy={pending !== null}>
          <FieldGroup className="gap-3">
            <Field>
              <FieldLabel htmlFor="rocketreach-key" className="text-[13px]">
                {copy.keyLabel}
              </FieldLabel>
              <div className="flex flex-wrap gap-2">
                <Input
                  id="rocketreach-key"
                  name="rocketreach-key"
                  type="password"
                  autoComplete="new-password"
                  spellCheck={false}
                  required
                  minLength={8}
                  maxLength={600}
                  value={key}
                  onChange={(event) => setKey(event.target.value)}
                  className="ph-no-capture h-9 min-w-0 flex-1 text-[13.5px]"
                />
                <Button
                  type="submit"
                  disabled={pending !== null || key.trim().length === 0}
                  className="h-9 px-4 text-[13px]"
                >
                  {pending === "save" ? <Spinner data-icon="inline-start" /> : null}
                  {pending === "save"
                    ? copy.connecting
                    : state === "none"
                      ? copy.connect
                      : copy.replace}
                </Button>
                {state !== "none" ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pending !== null}
                    onClick={disconnect}
                    className="h-9 px-3 text-[13px]"
                  >
                    {pending === "remove" ? <Spinner data-icon="inline-start" /> : null}
                    {copy.disconnect}
                  </Button>
                ) : null}
              </div>
            </Field>
          </FieldGroup>
        </form>
        {notice ? (
          <p
            role={notice.tone}
            className={cn(
              "text-[13px]",
              notice.tone === "alert" ? "text-[var(--error)]" : "text-t2",
            )}
          >
            {notice.text}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
