import { describe, expect, test } from "vitest";
import { waitingKey } from "@/components/chat/hooks";
import type { BotState } from "@/lib/bots/state";

function state(
  openInteractions: { id: string }[],
  emails: { id: string; status: string; origin?: string }[],
): BotState {
  return {
    bot: { openInteractions },
    emails: emails.map((email) => ({ origin: "turn", ...email })),
  } as unknown as BotState;
}

describe("when the roster is out of date", () => {
  test("an open request or a new draft changes the key", () => {
    const idle = waitingKey(state([], [{ id: "e1", status: "sent" }]));
    expect(waitingKey(state([{ id: "i1" }], [{ id: "e1", status: "sent" }]))).not.toBe(idle);
    expect(waitingKey(state([], [{ id: "e1", status: "draft" }]))).not.toBe(idle);
  });

  test("a timed email that failed waits; one the owner sent from the chat does not", () => {
    const idle = waitingKey(state([], []));
    expect(waitingKey(state([], [{ id: "e1", status: "failed", origin: "timer" }]))).not.toBe(idle);
    expect(waitingKey(state([], [{ id: "e1", status: "failed", origin: "turn" }]))).toBe(idle);
  });

  test("an answered request returns the key to what it was", () => {
    const before = waitingKey(state([], []));
    waitingKey(state([{ id: "i1" }], []));
    expect(waitingKey(state([], []))).toBe(before);
  });
});
