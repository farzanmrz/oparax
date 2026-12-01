"use client";

import { AtSign } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { apps, errorText } from "@/components/apps/copy";
import { postJson } from "@/components/chat/hooks";
import { lift } from "@/components/one/stage";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

const copy = apps.gmail;
/** Starts Google sign-in; the same press connects another account or one that needs it again. */
const CONNECT = "/api/gmail/connect";

export type GmailRow = { id: string; address: string; state: string; botNames: string[] };

const STATE_BADGE: Record<string, string> = {
  connected: "bg-[var(--ok-soft)] text-[var(--ok)]",
  reconnect: "bg-[var(--caution-soft)] text-[var(--caution)]",
};

type Notice = { tone: "status" | "alert"; text: string } | null;

/** The owner's connected Gmail accounts: connect another, reconnect one, or disconnect one. */
export function GmailCard({
  accounts,
  outcome,
}: {
  readonly accounts: GmailRow[];
  readonly outcome: string | null;
}) {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(
    outcome && copy.outcome[outcome]
      ? { tone: outcome === "connected" ? "status" : "alert", text: copy.outcome[outcome] }
      : null,
  );

  async function disconnect(id: string) {
    setPending(id);
    setNotice(null);
    const result = await postJson("/api/gmail/accounts", { id }, "DELETE");
    setPending(null);
    if (result.ok) {
      setNotice({ tone: "status", text: copy.disconnected });
      router.refresh();
    } else {
      setNotice({ tone: "alert", text: errorText(result.error, apps.errors.unavailable) });
    }
  }

  return (
    <Card className={cn(lift, "gap-4 py-5 text-t1 ring-0")}>
      <CardHeader className="flex items-center gap-3 px-5">
        <span
          aria-hidden="true"
          className="grid size-10 shrink-0 place-items-center rounded-lg bg-[var(--brand-soft)] text-[var(--brand)] ring-1 ring-[var(--brand-line)]"
        >
          <AtSign className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <CardTitle className="text-[15px] font-semibold text-t1">
            <h2>{copy.name}</h2>
          </CardTitle>
          <CardDescription className="text-[13px] text-t3">{copy.sub}</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 px-5">
        <p className="text-[13.5px] text-t2">{copy.about}</p>
        {accounts.length === 0 ? (
          <p className="text-[13.5px] text-t3">{copy.none}</p>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {accounts.map((account) => (
              <li key={account.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[13.5px] font-medium text-t1">
                    {account.address}
                  </span>
                  <span className="truncate text-[12.5px] text-t3">
                    {copy.usedBy(account.botNames)}
                  </span>
                </div>
                <Badge className={cn("h-5 text-[11.5px]", STATE_BADGE[account.state])}>
                  {copy.state[account.state] ?? copy.state.reconnect}
                </Badge>
                {account.state === "connected" ? null : (
                  <Button variant="outline" asChild className="h-8 px-3 text-[13px]">
                    <a href={CONNECT}>{copy.reconnect}</a>
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending !== null}
                  onClick={() => void disconnect(account.id)}
                  aria-label={copy.disconnectLabel(account.address)}
                  className="h-8 px-3 text-[13px]"
                >
                  {pending === account.id ? <Spinner data-icon="inline-start" /> : null}
                  {copy.disconnect}
                </Button>
              </li>
            ))}
          </ul>
        )}
        <Button asChild className="h-9 self-start px-4 text-[13px]">
          <a href={CONNECT}>{copy.connect}</a>
        </Button>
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
