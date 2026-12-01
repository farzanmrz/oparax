// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { useBotState } from "@/components/chat/hooks";
import type { BotState } from "@/lib/bots/state";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const state = (name: string) =>
  ({
    bot: { id: "b-1", name, state: "idle", openInteractions: [], inboxState: "ready" },
    emails: [],
  }) as unknown as BotState;

// Each state read waits until the test answers it, in order.
let reads: { answer: (body: BotState | null) => void }[];
let hook: { state: BotState; refresh: () => Promise<boolean> };

function Probe() {
  hook = useBotState(state("v1"));
  return null;
}

let container: HTMLDivElement;
beforeEach(async () => {
  reads = [];
  vi.stubGlobal(
    "fetch",
    () =>
      new Promise((resolve) => {
        reads.push({
          answer: (body) =>
            resolve(body ? Response.json(body) : new Response("down", { status: 500 })),
        });
      }),
  );
  container = document.createElement("div");
  document.body.append(container);
  await act(async () => createRoot(container).render(<Probe />));
});
afterEach(() => {
  container.remove();
  vi.unstubAllGlobals();
});

describe("reading the state again while a poll is in flight", () => {
  test("waits for a read made after the call, and reports fresh state", async () => {
    const poll = hook.refresh();
    const mine = hook.refresh();
    let done = false;
    void mine.then(() => {
      done = true;
    });
    expect(reads).toHaveLength(1);
    await act(async () => reads[0].answer(state("v2")));
    expect(await poll).toBe(true);
    // The poll's answer may predate the call, so the call is still waiting on a second read.
    expect(done).toBe(false);
    expect(reads).toHaveLength(2);
    await act(async () => reads[1].answer(state("v3")));
    expect(await mine).toBe(true);
    expect(hook.state.bot.name).toBe("v3");
  });

  test("a failed read answers false and keeps the state it had", async () => {
    const mine = hook.refresh();
    await act(async () => reads[0].answer(null));
    expect(await mine).toBe(false);
    expect(hook.state.bot.name).toBe("v1");
  });

  test("several calls during one poll share one later read", async () => {
    const poll = hook.refresh();
    const a = hook.refresh();
    const b = hook.refresh();
    await act(async () => reads[0].answer(state("v2")));
    await poll;
    expect(reads).toHaveLength(2);
    await act(async () => reads[1].answer(state("v3")));
    expect([await a, await b]).toEqual([true, true]);
    expect(reads).toHaveLength(2);
  });
});
