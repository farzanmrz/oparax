import { Blocks, Lock, Sparkles } from "lucide-react";
import Link from "next/link";
import { Stage } from "@/components/one/stage";
import { NewBotButton, RailLink, RailSheet, RosterRefresh } from "@/components/shell/roster";
import { SettingsDialog } from "@/components/shell/settings-dialog";
import type { RosterBot } from "@/lib/bots/read";
import { landingContent } from "@/lib/landing/content";
import type { Memory } from "@/lib/memory/memory";
import { cn } from "@/lib/utils";

const copy = landingContent.shell;

// The rail is a size container: at its narrow width (700 to 1100px windows) every label becomes
// screen-reader text and only the pictures show; the small-screen sheet always has the full width.
const label = "@max-[160px]/rail:sr-only";
const footRow =
  "flex h-10 w-full items-center gap-3 rounded-lg px-3 text-[14px] text-t2 transition-colors hover:bg-raised/60 hover:text-t1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring @max-[160px]/rail:justify-center @max-[160px]/rail:px-0";

const TONE: Record<RosterBot["tone"], string> = {
  teal: "bg-[var(--kind-article-soft)] text-[var(--kind-article)] ring-[var(--kind-article)]/30",
  blue: "bg-[var(--brand-soft)] text-[var(--brand)] ring-[var(--brand-line)]",
};

export type ShellAccount = {
  email: string;
  memory: Memory;
  version: number;
  limits: Readonly<Record<keyof Memory, number>>;
};

/** Every signed-in page: the bot roster on the left (accepted Roster render) and the page beside it. */
export function AppShell({
  account,
  bots,
  children,
}: {
  readonly account: ShellAccount;
  readonly bots: RosterBot[];
  readonly children: React.ReactNode;
}) {
  const rail = <Rail account={account} bots={bots} />;
  return (
    <Stage light={0}>
      <RosterRefresh />
      <aside
        aria-label={copy.rail}
        className="fixed inset-y-0 left-0 z-20 hidden w-[72px] flex-col border-r border-line bg-[var(--rail)] desk:flex min-[1100px]:w-[300px]"
      >
        {rail}
      </aside>
      <RailSheet>{rail}</RailSheet>
      <main className="relative min-h-dvh desk:pl-[72px] min-[1100px]:pl-[300px]">{children}</main>
    </Stage>
  );
}

function Rail({ account, bots }: { readonly account: ShellAccount; readonly bots: RosterBot[] }) {
  return (
    <div className="@container/rail flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-3 px-4 pt-4 pb-3 @max-[160px]/rail:flex-col @max-[160px]/rail:px-0">
        <span
          aria-hidden="true"
          className="grid size-8 shrink-0 place-items-center rounded-md bg-raised text-[12px] font-semibold text-t2 ring-1 ring-line"
        >
          {initials(account.email.split("@")[0] ?? "")}
        </span>
        <span className={cn("min-w-0 flex-1 truncate text-[14px] font-semibold text-t1", label)}>
          {account.email}
        </span>
        <NewBotButton />
      </div>
      <nav aria-label={copy.bots} className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        <p
          className={cn(
            "px-2 pt-2 pb-2 font-mono text-[11px] tracking-[0.06em] text-t3 uppercase",
            label,
          )}
        >
          {copy.bots}
        </p>
        <ul className="flex flex-col gap-1">
          {bots.map((bot) => (
            <li key={bot.id}>
              <RailLink
                href={`/bots/${bot.id}`}
                className="flex items-center gap-3 rounded-lg border px-2.5 py-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring @max-[160px]/rail:justify-center @max-[160px]/rail:px-0"
              >
                <span className="relative shrink-0">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "grid size-10 place-items-center rounded-lg text-[13px] font-bold ring-1",
                      TONE[bot.tone],
                    )}
                  >
                    {initials(bot.name)}
                  </span>
                  {bot.waiting ? (
                    <span
                      aria-hidden="true"
                      className="absolute -right-0.5 -bottom-0.5 size-3 rounded-full bg-[var(--caution)] ring-2 ring-[var(--rail)]"
                    />
                  ) : null}
                </span>
                <span className={cn("min-w-0 flex-1", label)}>
                  <span className="block truncate text-[14px] font-semibold text-t1">
                    {bot.name}
                  </span>
                  <span
                    className={cn(
                      "block truncate text-[12.5px]",
                      bot.waiting ? "text-[var(--caution)]" : "text-t3",
                    )}
                  >
                    {bot.waiting ? copy.waiting : bot.stateLine}
                  </span>
                </span>
              </RailLink>
            </li>
          ))}
        </ul>
      </nav>
      <div className="flex shrink-0 flex-col gap-0.5 border-t border-line px-3 py-3">
        <Link href="/apps" className={footRow}>
          <Blocks aria-hidden="true" className="size-4 shrink-0 text-t3" />
          <span className={label}>{copy.connectApps}</span>
        </Link>
        <Link href="/apps#skills" className={footRow}>
          <Sparkles aria-hidden="true" className="size-4 shrink-0 text-[var(--brand)]" />
          <span className={label}>{copy.skills}</span>
        </Link>
        <Link href="/apps#vault" className={footRow}>
          <Lock aria-hidden="true" className="size-4 shrink-0 text-t3" />
          <span className={label}>{copy.vault}</span>
        </Link>
        <SettingsDialog
          memory={account.memory}
          version={account.version}
          limits={account.limits}
          rowClassName={footRow}
        />
      </div>
    </div>
  );
}

/** Up to two letters: the first of each of the first two words, or the first two characters. */
function initials(text: string): string {
  const words = text.split(/[\s._-]+/).filter(Boolean);
  const letters = words.length > 1 ? `${words[0][0]}${words[1][0]}` : (words[0] ?? "").slice(0, 2);
  return letters.toUpperCase();
}
