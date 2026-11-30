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

/**
 * What one answer of the preview route does to the picture: a JPEG replaces it, 204 (asleep, or a
 * sign-in being typed) blanks it, and anything else keeps the last frame.
 */
export function previewAnswer(
  status: number,
  contentType: string | null,
): "show" | "blank" | "keep" {
  if (status === 204) return "blank";
  return status === 200 && contentType === "image/jpeg" ? "show" : "keep";
}

/** The bot's computer at the top of the right column: asleep, its live screen, or failed. */
export function ComputerPanel() {
  const { state, refresh } = useChatCards();
  const computer = state.computer;
  const running = computer !== null && !computer.asleep;
  const failed = computer?.status === "failed";
  const botId = state.bot.id;
  // An object URL of the last frame, or null for a plain blank frame.
  const [picture, setPicture] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  // While it runs and the tab is visible, the preview is fetched every PREVIEW_SECONDS. An <img>
  // pointed at the route would show a broken image for its 204 answers.
  useEffect(() => {
    if (!running || !ROUTES_READY.computer) {
      setPicture(null);
      return;
    }
    let current: string | null = null;
    let stopped = false;
    const swap = (next: string | null) => {
      if (current) URL.revokeObjectURL(current);
      current = next;
      setPicture(next);
    };
    async function load() {
      if (document.visibilityState !== "visible") return;
      try {
        const response = await fetch(`/api/bots/${botId}/computer/preview`, { cache: "no-store" });
        const next = previewAnswer(response.status, response.headers.get("content-type"));
        if (stopped || next === "keep") return;
        if (next === "blank") {
          swap(null);
          return;
        }
        const url = URL.createObjectURL(await response.blob());
        if (stopped) URL.revokeObjectURL(url);
        else swap(url);
      } catch {
        // A failed fetch keeps the last frame; the next one tries again.
      }
    }
    void load();
    const timer = setInterval(() => void load(), PREVIEW_SECONDS * 1000);
    return () => {
      stopped = true;
      clearInterval(timer);
      if (current) URL.revokeObjectURL(current);
    };
  }, [running, botId]);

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
          picture ? (
            // biome-ignore lint/performance/noImgElement: a live frame of the computer, new every few seconds.
            <img src={picture} alt={panel.preview} className="size-full object-cover object-top" />
          ) : (
            <div role="img" aria-label={panel.preview} className="size-full" />
          )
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
