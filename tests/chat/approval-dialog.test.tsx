// @vitest-environment jsdom
import { act, useCallback, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ApprovalDialog } from "@/components/chat/approval-dialog";
import { chat, codes } from "@/components/chat/copy";
import { ChatCardsContext } from "@/components/chat/hooks";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const LOGIN = { id: "l-1", site: "linkedin.com", label: "My LinkedIn", version: 1, allowed: false };
const signIn = {
  interactionId: "i-1",
  request: { kind: "approval", prompt: "sign_in" },
  call: { name: "sign_in", input: { loginId: "l-1", version: 1 } },
};

let afterReread: (typeof LOGIN)[];
// Each read's outcome in turn; a read with none left succeeds.
let readResults: boolean[];

function Harness() {
  const [logins, setLogins] = useState<(typeof LOGIN)[]>([]);
  const reread = useCallback(async () => {
    const fresh = readResults.shift() ?? true;
    if (fresh) setLogins(afterReread);
    return fresh;
  }, []);
  const state = { bot: { id: "b-1" }, logins } as never;
  return (
    <ChatCardsContext.Provider
      value={{ state, refresh: reread, say: async () => true, held: false }}
    >
      <ApprovalDialog interactions={[signIn as never]} decide={async () => {}} reread={reread} />
    </ChatCardsContext.Provider>
  );
}

const buttons = () => [...document.querySelectorAll("button")];
const named = (label: string) => buttons().find((b) => b.textContent === label);

let container: HTMLDivElement;
beforeEach(() => {
  readResults = [];
  container = document.createElement("div");
  document.body.append(container);
});
afterEach(() => {
  container.remove();
});

describe("the sign-in popup", () => {
  test("waits for the login, then shows its name and the LinkedIn warning", async () => {
    afterReread = [LOGIN];
    const root = createRoot(container);
    await act(async () => root.render(<Harness />));
    expect(document.body.textContent).toContain(chat.signInTitle("My LinkedIn"));
    expect(document.body.textContent).toContain(codes.linkedinWarning);
    expect(named(chat.alwaysAllow)?.hasAttribute("disabled")).toBe(false);
    expect(named(chat.allowOnce)?.hasAttribute("disabled")).toBe(false);
    act(() => root.unmount());
  });

  test("a login that no longer exists keeps both allow buttons off and says so", async () => {
    afterReread = [];
    const root = createRoot(container);
    await act(async () => root.render(<Harness />));
    expect(document.body.textContent).toContain(chat.loginGone);
    expect(named(chat.alwaysAllow)?.hasAttribute("disabled")).toBe(true);
    expect(named(chat.allowOnce)?.hasAttribute("disabled")).toBe(true);
    expect(named(chat.deny)?.hasAttribute("disabled")).toBe(false);
    act(() => root.unmount());
  });

  test("a failed read never says the login is gone, and can be tried again", async () => {
    afterReread = [];
    readResults = [false];
    const root = createRoot(container);
    await act(async () => root.render(<Harness />));
    expect(document.body.textContent).not.toContain(chat.loginGone);
    expect(document.body.textContent).toContain(chat.readFailed);
    expect(named(chat.allowOnce)?.hasAttribute("disabled")).toBe(true);
    await act(async () => named(chat.tryAgain)?.click());
    expect(document.body.textContent).toContain(chat.loginGone);
    expect(named(chat.tryAgain)).toBeUndefined();
    act(() => root.unmount());
  });
});
