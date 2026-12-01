// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
// The live chat stream is replaced by a fake holding the messages the test gives it.
let live: { id: string; role: "user"; parts: { type: "text"; text: string }[] }[] = [];
vi.mock("eve/react", () => ({
  useEveAgent: () => ({
    messages: live,
    view: {},
    status: "idle",
    send: async () => {},
    respond: async () => {},
  }),
}));
vi.mock("eve/events", () => ({
  APPROVE_OPTION_ID: "approve",
  DENY_OPTION_ID: "deny",
  openInteractions: () => [],
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const { autoLabelOf } = await import("@/components/chat/bot-chat");
const { ChatConversation } = await import("@/components/chat/conversation");

const JANE = "44444444-4444-4444-8444-444444444444";
const REF = "88888888-8888-4888-8888-888888888888";
const OTHER = "99999999-9999-4999-8999-999999999999";
const STRANGER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const pressed = (ref: string) => `Draft a reply to the message with id ${ref}.`;
const reply = (ref: string, personId: string | null, from: string) =>
  ({ ref, personId, from }) as never;
const state = {
  people: [{ id: JANE, name: "Jane Doe" }] as never,
  replies: [reply(REF, JANE, "jane@acme.com"), reply(OTHER, null, "sam@shop.com")],
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  live = [];
});

describe("the chat text for a Draft a reply press", () => {
  test("names the person who replied, else the sender address, else no one", () => {
    expect(autoLabelOf(state, pressed(REF))).toBe("Draft a reply to Jane Doe.");
    expect(autoLabelOf(state, pressed(OTHER))).toBe("Draft a reply to sam@shop.com.");
    expect(autoLabelOf(state, pressed(STRANGER))).toBe("Draft a reply");
    expect(autoLabelOf(state, "Draft a reply to Jane please")).toBeNull();
  });

  test("neither the live nor the restored chat shows an id", async () => {
    live = [
      { id: "m-1", role: "user", parts: [{ type: "text", text: pressed(OTHER) }] },
      { id: "m-2", role: "user", parts: [{ type: "text", text: pressed(STRANGER) }] },
    ];
    await act(async () =>
      root.render(
        <ChatConversation
          sessionId="s-1"
          bearer={async () => "b"}
          placeholder="Message Scout"
          history={[{ role: "owner", text: pressed(REF) }]}
          autoLabel={(text) => autoLabelOf(state, text)}
        />,
      ),
    );
    const text = container.textContent ?? "";
    expect(text).toContain("Draft a reply to Jane Doe.");
    expect(text).toContain("Draft a reply to sam@shop.com.");
    for (const id of [REF, OTHER, STRANGER]) expect(text).not.toContain(id);
    expect(text).not.toContain("with id");
  });
});
