"use client";

import { PanelLeft, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { useRosterRefresh } from "@/components/chat/hooks";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { landingContent } from "@/lib/landing/content";
import { cn } from "@/lib/utils";

const copy = landingContent.shell;

/** The + button: asks the server for a bot (a new one, or the one already in setup) and opens it. */
export function NewBotButton({
  labeled = false,
  label = copy.newBot,
}: {
  readonly labeled?: boolean;
  /** The labeled button's words, when a page asks for the same action by another name. */
  readonly label?: string;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/bots", { method: "POST" });
      const body: unknown = await response.json().catch(() => null);
      if (isCreated(body)) {
        router.push(`/bots/${body.id}`);
        router.refresh();
        return;
      }
      setError(isError(body) && body.error === "botLimit" ? copy.botLimit : copy.createFailed);
    } catch {
      setError(copy.createFailed);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className={cn("relative", labeled && "flex flex-col items-center gap-3")}>
      {labeled ? (
        <Button onClick={create} disabled={pending} className="h-10 px-4 text-[14px]">
          {pending ? <Spinner data-icon="inline-start" /> : <Plus data-icon="inline-start" />}
          {pending ? copy.creating : label}
        </Button>
      ) : (
        <Button
          variant="outline"
          size="icon-lg"
          onClick={create}
          disabled={pending}
          aria-label={pending ? copy.creating : copy.newBot}
          title={copy.newBot}
          className="border-line-strong text-t1"
        >
          {pending ? <Spinner /> : <Plus />}
        </Button>
      )}
      {error ? (
        <p
          role="alert"
          className={cn(
            "text-[12.5px] text-[var(--error)]",
            !labeled &&
              "absolute top-full right-0 z-10 mt-2 w-56 rounded-md border border-line bg-[var(--window)] p-2.5 shadow-[var(--card-shadow)]",
          )}
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** A rail row that knows whether its page is the one open. */
export function RailLink({
  href,
  className,
  children,
}: {
  readonly href: string;
  readonly className?: string;
  readonly children: React.ReactNode;
}) {
  const pathname = usePathname();
  const on = pathname === href || pathname.startsWith(`${href}/`);
  return (
    <Link
      href={href}
      aria-current={on ? "page" : undefined}
      className={cn(
        className,
        on
          ? "border-line-strong bg-[var(--window)] shadow-[var(--card-shadow),var(--top-light)]"
          : "border-transparent hover:bg-raised/60",
      )}
    >
      {children}
    </Link>
  );
}

/** Under 700px the rail is a sheet opened from a button at the top left. */
export function RailSheet({ children }: { readonly children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const [shownFor, setShownFor] = useState(pathname);
  // A navigation from inside the sheet closes it.
  if (shownFor !== pathname) {
    setShownFor(pathname);
    setOpen(false);
  }
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          variant="outline"
          size="icon-lg"
          aria-label={copy.openRail}
          className="fixed top-3 left-3 z-30 size-11 border-line-strong bg-[var(--window)] text-t1 desk:hidden"
        >
          <PanelLeft />
        </Button>
      </SheetTrigger>
      <SheetContent
        side="left"
        className="w-[300px] gap-0 border-line bg-[var(--rail)] p-0 text-t1 sm:max-w-[300px]"
      >
        <SheetTitle className="sr-only">{copy.rail}</SheetTitle>
        {children}
      </SheetContent>
    </Sheet>
  );
}

function isCreated(body: unknown): body is { ok: true; id: string } {
  return (
    typeof body === "object" &&
    body !== null &&
    "ok" in body &&
    body.ok === true &&
    "id" in body &&
    typeof body.id === "string" &&
    /^[0-9a-f-]{36}$/i.test(body.id)
  );
}

function isError(body: unknown): body is { ok: false; error: string } {
  return typeof body === "object" && body !== null && "error" in body;
}

/** Keeps the server-rendered roster current on every signed-in page. */
export function RosterRefresh() {
  useRosterRefresh();
  return null;
}
