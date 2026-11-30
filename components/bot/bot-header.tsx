"use client";

import { SlidersHorizontal } from "lucide-react";
import { newBot, panel, setupSteps } from "@/components/chat/copy";
import { Button } from "@/components/ui/button";
import { setupStepOf } from "@/lib/bots/setup";

/** The chat's top bar: the bot's name, or "New bot" with its setup step while it is set up. */
export function BotHeader({
  name,
  setupState,
  onInstructions,
}: {
  readonly name: string;
  readonly setupState: "who" | "where" | "send" | "done";
  readonly onInstructions: () => void;
}) {
  const current = setupStepOf(setupState, name);
  const index = setupSteps.findIndex((step) => step.id === current);
  const inSetup = index >= 0;
  return (
    <header className="flex h-16 shrink-0 items-center gap-3 border-b border-line px-4 pl-16 desk:px-6">
      <h1 className="truncate text-[18px] font-semibold tracking-[-0.01em] text-t1">
        {inSetup ? newBot.title : name}
      </h1>
      {inSetup ? (
        <p className="truncate text-[13px] text-t3">
          {newBot.stepOf(index + 1, setupSteps.length, setupSteps[index].label)}
        </p>
      ) : null}
      <Button
        variant="outline"
        size="sm"
        onClick={onInstructions}
        className="ml-auto border-line-strong text-t1"
      >
        <SlidersHorizontal data-icon="inline-start" />
        {panel.instructions}
      </Button>
    </header>
  );
}
