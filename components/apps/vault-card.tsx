import { KeyRound } from "lucide-react";
import { allowedLine, apps } from "@/components/apps/copy";
import {
  AddLoginDialog,
  DeleteLoginDialog,
  ReplacePasswordDialog,
} from "@/components/apps/login-dialog";
import { lift } from "@/components/one/stage";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { cn } from "@/lib/utils";

const copy = apps.vault;

export type LoginRow = {
  id: string;
  site: string;
  label: string;
  username: string;
  /** Names of the bots allowed to use it without asking; empty means it asks each time. */
  allowed: string[];
};

/** Saved logins, who may use each without asking, and Add, Replace password and Delete. */
export function VaultCard({ logins }: { readonly logins: LoginRow[] }) {
  return (
    <Card id="vault" className={cn(lift, "scroll-mt-6 gap-4 py-5 text-t1 ring-0")}>
      <CardHeader className="px-5">
        <CardTitle className="text-[16px] font-semibold text-t1">
          <h2>{copy.title}</h2>
        </CardTitle>
        <CardDescription className="text-[13px] text-t3">{copy.sub}</CardDescription>
        <CardAction>
          <AddLoginDialog />
        </CardAction>
      </CardHeader>
      <CardContent className="px-5">
        {logins.length === 0 ? (
          <Empty className="rounded-lg border border-dashed border-line py-8">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <KeyRound className="text-t2" />
              </EmptyMedia>
              <EmptyTitle className="text-[14px] text-t1">{copy.emptyTitle}</EmptyTitle>
              <EmptyDescription className="text-[13px] text-t2">
                {copy.emptyDescription}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ul className="ph-no-capture flex flex-col gap-2">
            {logins.map((login) => (
              <li
                key={login.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-line bg-[var(--well)]/40 px-3.5 py-3"
              >
                <span
                  aria-hidden="true"
                  className="grid size-9 shrink-0 place-items-center rounded-md bg-raised text-t2 ring-1 ring-line"
                >
                  <KeyRound className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-semibold text-t1">{login.label}</p>
                  <p className="truncate text-[12.5px] text-t3">
                    {login.site} · {login.username}
                  </p>
                </div>
                {login.allowed.length === 0 ? (
                  <Badge className="h-6 bg-[var(--caution-soft)] px-2.5 text-[12px] text-[var(--caution)]">
                    {copy.asksEachTime}
                  </Badge>
                ) : (
                  <Badge className="h-auto max-w-full bg-[var(--ok-soft)] px-2.5 py-1 text-[12px] whitespace-normal text-[var(--ok)]">
                    {allowedLine(login.allowed)}
                  </Badge>
                )}
                <div className="flex shrink-0 items-center gap-1">
                  <ReplacePasswordDialog login={dialogProps(login)} />
                  <DeleteLoginDialog login={dialogProps(login)} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** The dialogs get only the id and the two names they show, never the username. */
function dialogProps({ id, label, site }: LoginRow) {
  return { id, label, site };
}
