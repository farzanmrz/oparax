// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { chat } from "@/components/chat/copy";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/components/shell/roster", () => ({ NewBotButton: () => null }));
// The live chat stream is replaced by a fake whose error callback the test fires.
let failTurn: () => void = () => {};
vi.mock("eve/react", () => ({
  useEveAgent: (options: { onError: () => void }) => {
    failTurn = options.onError;
    return {
      messages: [],
      view: {},
      status: "idle",
      send: async () => {},
      respond: async () => {},
    };
  },
}));
vi.mock("eve/events", () => ({
  APPROVE_OPTION_ID: "approve",
  DENY_OPTION_ID: "deny",
  openInteractions: () => [],
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const { WelcomeChat } = await import("@/components/chat/welcome-chat");

const memory = { sells: "", buyers: "", proof: "", voice: "" } as never;
let container: HTMLDivElement;
let root: Root;
let urls: string[];

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  urls = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("fetch", async (url: string) => {
    urls.push(url);
    return Response.json({
      sessionId: `s-${urls.length}`,
      bearer: "b",
      expiresAt: Date.now() + 3_600_000,
    });
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("the business memory chat when a turn fails", () => {
  test("shows Reconnect, and pressing it asks for a fresh welcome session", async () => {
    await act(async () => root.render(<WelcomeChat memory={memory} done={false} />));
    expect(urls).toEqual(["/api/welcome/session"]);
    await act(async () => failTurn());
    const reconnect = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === chat.reconnect,
    );
    expect(reconnect).toBeDefined();
    await act(async () => reconnect?.click());
    expect(urls).toContain("/api/welcome/session?fresh=1");
  });
});
