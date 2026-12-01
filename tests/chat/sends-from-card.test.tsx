// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { chat } from "@/components/chat/copy";
import { ChatCardsContext } from "@/components/chat/hooks";
import { EmailNameCard } from "@/components/chat/small-cards";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type Account = { id: string; address: string; state: string };

let container: HTMLDivElement;
let root: Root;
let posted: { path: string; body: Record<string, unknown> }[];
let refreshes: number;

function render(accounts: Account[], emailAddress: string | null = null) {
  const state = {
    bot: { id: "b-1", name: "Scout", inboxState: "none", emailAddress, mailAccountId: null },
    mailAccounts: accounts,
  } as never;
  const refresh = async () => {
    refreshes += 1;
    return true;
  };
  return act(async () =>
    root.render(
      <ChatCardsContext.Provider value={{ state, refresh, say: async () => true, held: false }}>
        <EmailNameCard suggested="scout" />
      </ChatCardsContext.Provider>,
    ),
  );
}

const text = () => container.textContent ?? "";
const button = (label: string) =>
  [...container.querySelectorAll("button")].find((b) => b.textContent === label) as HTMLElement;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  posted = [];
  refreshes = 0;
  vi.stubGlobal("fetch", async (path: string, init: { body: string }) => {
    posted.push({ path, body: JSON.parse(init.body) });
    return Response.json({ ok: true, address: "sam@gmail.com" });
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("the card for where a bot sends from", () => {
  test("offers both ways: a new address of its own, and the owner's Gmail", async () => {
    await render([]);
    expect(text()).toContain(chat.ownAddress);
    expect(text()).toContain(chat.createInbox);
    expect(text()).toContain(chat.yourGmail);
    const connect = [...container.querySelectorAll("a")].find(
      (a) => a.textContent === chat.connectGmail,
    );
    expect(connect?.getAttribute("href")).toBe("/api/gmail/connect");
    expect(connect?.getAttribute("target")).toBe("_blank");
  });

  test("a connected account is picked with one press, by id only", async () => {
    await render([{ id: "a-1", address: "sam@gmail.com", state: "connected" }]);
    await act(async () => button(chat.useGmail).click());
    expect(posted).toEqual([{ path: "/api/bots/b-1/sender", body: { accountId: "a-1" } }]);
    expect(refreshes).toBe(1);
  });

  test("an account that needs reconnecting says so and cannot be picked", async () => {
    await render([{ id: "a-1", address: "sam@gmail.com", state: "reconnect" }]);
    expect(text()).toContain(chat.gmailNeedsReconnect);
    expect(text()).toContain(chat.reconnectGmail);
    expect(button(chat.useGmail)).toBeUndefined();
  });

  test("once the bot has an address the card shows only that address", async () => {
    await render([{ id: "a-1", address: "sam@gmail.com", state: "connected" }], "sam@gmail.com");
    expect(text()).toBe("sam@gmail.com");
  });
});
