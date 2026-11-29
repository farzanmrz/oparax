"use client";

import { ArrowUp, Square } from "lucide-react";
import { forwardRef, type KeyboardEvent, useImperativeHandle, useRef, useState } from "react";
import { chat } from "@/components/chat/copy";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// Adapted from React Bits Pro App UI prompt-input-3 (the composer half): the auto-growing textarea,
// Enter to send and Shift+Enter for a new line, and one send or stop button. Its neutral palette and
// attachments are replaced by the theme tokens; there is no @ button and no Share.

export type ComposerHandle = { fill: (text: string) => void };

export const Composer = forwardRef<
  ComposerHandle,
  {
    readonly placeholder: string;
    readonly busy: boolean;
    readonly disabled?: boolean;
    readonly disabledReason?: string;
    readonly onSend: (text: string) => Promise<boolean>;
    readonly onStop?: () => void;
  }
>(function Composer({ placeholder, busy, disabled, disabledReason, onSend, onStop }, ref) {
  const [value, setValue] = useState("");
  const [sending, setSending] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);

  useImperativeHandle(ref, () => ({
    fill(text: string) {
      setValue(text);
      requestAnimationFrame(() => {
        const element = area.current;
        if (!element) return;
        element.focus({ preventScroll: true });
        element.setSelectionRange(text.length, text.length);
      });
    },
  }));

  const canSend = value.trim().length > 0 && !disabled && !sending;

  async function submit() {
    if (!canSend) return;
    const text = value.trim();
    setSending(true);
    setValue("");
    const accepted = await onSend(text);
    // A refused send gives the text back, so nothing typed is lost.
    if (!accepted) setValue(text);
    setSending(false);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      className="relative flex w-full min-w-0 items-end gap-2 rounded-xl border border-line-strong bg-[var(--window)] p-2 shadow-[var(--card-shadow),var(--top-light)] transition-[border-color,box-shadow] focus-within:border-[var(--brand)] focus-within:ring-3 focus-within:ring-[var(--brand-soft)]"
    >
      <textarea
        ref={area}
        rows={1}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder={disabled && disabledReason ? disabledReason : placeholder}
        aria-label={chat.messageLabel}
        disabled={disabled}
        className="field-sizing-content block max-h-[200px] min-h-10 w-full min-w-0 flex-1 resize-none bg-transparent px-2.5 py-2 text-[15px] leading-6 text-t1 outline-none placeholder:text-t3 disabled:cursor-not-allowed"
      />
      {busy && onStop ? (
        <Button
          type="button"
          size="icon"
          onClick={onStop}
          aria-label={chat.stop}
          className="size-9 shrink-0 rounded-lg"
        >
          <Square />
        </Button>
      ) : (
        <Button
          type="submit"
          size="icon"
          disabled={!canSend}
          aria-label={chat.send}
          className={cn(
            "size-9 shrink-0 rounded-lg bg-[var(--brand)] text-white hover:bg-[var(--brand)]/90",
          )}
        >
          <ArrowUp />
        </Button>
      )}
    </form>
  );
});
