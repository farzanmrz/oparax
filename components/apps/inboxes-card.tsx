import { Mail } from "lucide-react";
import { apps, type InboxState, inboxStatus, placesLine } from "@/components/apps/copy";
import { lift } from "@/components/one/stage";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

const copy = apps.agentmail;

export type InboxRow = {
  id: string;
  name: string;
  tone: "teal" | "blue";
  address: string | null;
  inboxState: InboxState;
};

const DOT: Record<InboxRow["tone"], string> = {
  teal: "bg-[var(--kind-article)]",
  blue: "bg-[var(--brand)]",
};

const STATE_BADGE: Record<InboxState, string> = {
  none: "bg-raised text-t2",
  creating: "bg-[var(--caution-soft)] text-[var(--caution)]",
  ready: "",
  failed: "bg-[var(--error-soft)] text-[var(--error)]",
  deleting: "bg-raised text-t2",
};

/** Every bot's AgentMail address, the inboxes not ready in words, and the free places. */
export function InboxesCard({
  bots,
  slotsLeft,
  max,
}: {
  readonly bots: InboxRow[];
  readonly slotsLeft: number;
  readonly max: number;
}) {
  return (
    <Card className={cn(lift, "gap-4 py-5 text-t1 ring-0")}>
      <CardHeader className="flex items-center gap-3 px-5">
        <span
          aria-hidden="true"
          className="grid size-10 shrink-0 place-items-center rounded-lg bg-[var(--kind-article-soft)] text-[var(--kind-article)] ring-1 ring-[var(--kind-article)]/30"
        >
          <Mail className="size-5" />
        </span>
        <div className="min-w-0">
          <CardTitle className="text-[15px] font-semibold text-t1">
            <h2>{copy.name}</h2>
          </CardTitle>
          <p className="text-[13px] text-t3">{copy.included}</p>
        </div>
      </CardHeader>
      <CardContent className="px-5">
        {bots.length === 0 ? (
          <p className="text-[13.5px] text-t2">{copy.noBots}</p>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {bots.map((bot) => {
              const status = inboxStatus(bot.inboxState);
              return (
                <li key={bot.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span
                    aria-hidden="true"
                    className={cn("size-2 shrink-0 rounded-[3px]", DOT[bot.tone])}
                  />
                  <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-t1">
                    {bot.address ?? copy.noAddress}
                  </span>
                  {status ? (
                    <Badge className={cn("h-5 text-[11.5px]", STATE_BADGE[bot.inboxState])}>
                      {status}
                    </Badge>
                  ) : null}
                  <span className="max-w-[45%] truncate text-[12.5px] text-t3">{bot.name}</span>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
      <Separator className="bg-line" />
      <CardFooter className="flex flex-wrap items-center justify-between gap-2 px-5 text-[12.5px]">
        <span className="text-t3">{copy.newInbox}</span>
        <span className="font-medium text-t2">{placesLine(slotsLeft, max)}</span>
      </CardFooter>
    </Card>
  );
}
