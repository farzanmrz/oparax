"use client";

import { Monitor } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { chat, codes, panel } from "@/components/chat/copy";
import { postJson, ROUTES_READY, useChatCards } from "@/components/chat/hooks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { PREVIEW_SECONDS } from "@/lib/limits";
import { cn } from "@/lib/utils";

/** The bot's computer at the top of the right column: asleep, its live screen, or failed. */
export function ComputerPanel() {
  const { state, refresh } = useChatCards();
  const computer = state.computer;
  const running = computer !== null && !computer.asleep;
  const failed = computer?.status === "failed";
  const botId = state.bot.id;
  const [frame, setFrame] = useState(0);
  const [opening, setOpening] = useState(false);

  // While it runs, the preview is asked for again every PREVIEW_SECONDS.
  useEffect(() => {
    if (!running || !ROUTES_READY.computer) return;
    const timer = setInterval(() => setFrame((n) => n + 1), PREVIEW_SECONDS * 1000);
    return () => clearInterval(timer);
  }, [running]);

  async function retry() {
    setOpening(true);
    await postJson(`/api/bots/${botId}/computer/open`, {});
    await refresh();
    setOpening(false);
  }

  const label = running
    ? panel.computerRunning
    : failed
      ? codes.computerFailed
      : codes.computerAsleep;
  return (
    <section aria-labelledby="computer-title" className="flex flex-col gap-2">
      <div className="flex items-center gap-2 px-1">
        <span
          aria-hidden="true"
          className={cn(
            "size-2 shrink-0 rounded-full",
            running ? "bg-[var(--ok)]" : failed ? "bg-[var(--error)]" : "bg-t4",
          )}
        />
        <h2 id="computer-title" className="text-[14px] font-semibold text-t1">
          {panel.computer}
        </h2>
        <span className="min-w-0 truncate text-[13px] text-t3">{label}</span>
        <Button asChild size="sm" variant="outline" className="ml-auto h-7 border-line-strong">
          <Link href={`/bots/${botId}/computer`}>{panel.takeOver}</Link>
        </Button>
      </div>
      <div className="ph-no-capture relative aspect-[16/10] overflow-hidden rounded-xl border border-line bg-[radial-gradient(ellipse_at_top,var(--stage-light),transparent_70%),var(--well)] shadow-[var(--window-shadow),var(--top-light)]">
        {running && ROUTES_READY.computer ? (
          // biome-ignore lint/performance/noImgElement: a live frame of the computer, new every few seconds.
          <img
            src={`/api/bots/${botId}/computer/preview?f=${frame}`}
            alt={panel.preview}
            className="size-full object-cover object-top"
          />
        ) : (
          <div className="flex size-full flex-col items-center justify-center gap-3 p-6 text-center">
            <Monitor aria-hidden="true" className="size-6 text-t3" />
            <p className="max-w-[260px] text-[13px] text-t2">
              {failed ? codes.computerFailed : codes.computerAsleep}
            </p>
            {failed ? (
              <Button
                size="sm"
                variant="outline"
                onClick={retry}
                disabled={opening || !ROUTES_READY.computer}
              >
                {opening ? <Spinner data-icon="inline-start" /> : null}
                {chat.tryAgain}
              </Button>
            ) : null}
          </div>
        )}
        {running ? (
          <Badge className="absolute top-2 left-2 bg-[var(--ok-soft)] text-[var(--ok)]">
            {panel.computerRunning}
          </Badge>
        ) : null}
      </div>
    </section>
  );
}
