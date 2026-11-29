// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { chat, codes } from "@/components/chat/copy";
import { EmailCard } from "@/components/chat/email-card";
import { ChatCardsContext } from "@/components/chat/hooks";
import type { BotState } from "@/lib/bots/state";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type Email = BotState["emails"][number];
const draft = (patch: Partial<Email> = {}): Email => ({
  id: "e-1",
  personId: "p-1",
  kind: "first",
  origin: "turn",
  to: "jane@acme.com",
  subject: "Hello",
  body: "Old body",
  version: 2,
  status: "draft",
  held: null,
  error: null,
  sentAt: null,
  ...patch,
});
const state = (email: Email) =>
  ({ bot: { id: "b-1", name: "Scout", emailAddress: null }, people: [], emails: [email] }) as never;

let container: HTMLDivElement;
let posted: { path: string; body: Record<string, unknown> }[];
let answers: unknown[];
let afterRefresh: Email;
let readWorks: boolean;

function Harness({ initial }: { readonly initial: Email }) {
  const [email, setEmail] = useState(initial);
  const refresh = async () => {
    if (!readWorks) return false;
    setEmail(afterRefresh);
    return true;
  };
  return (
    <ChatCardsContext.Provider
      value={{ state: state(email), refresh, say: async () => true, held: false }}
    >
      <EmailCard emailId="e-1" />
    </ChatCardsContext.Provider>
  );
}

const button = (label: string) =>
  [...container.querySelectorAll("button")].find((b) => b.textContent === label) as HTMLElement;
const click = (label: string) => act(async () => button(label).click());

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  posted = [];
  answers = [];
  readWorks = true;
  vi.stubGlobal("fetch", async (path: string, init: { body: string }) => {
    posted.push({ path, body: JSON.parse(init.body) });
    return Response.json(answers.shift() ?? { ok: true });
  });
});

afterEach(() => {
  container.remove();
  vi.unstubAllGlobals();
});

describe("saving an email edited in another tab meanwhile", () => {
  test("the newer version is shown beside the typed text, and a second Save works", async () => {
    afterRefresh = draft({ body: "Newer body", version: 3 });
    const root = createRoot(container);
    await act(async () => root.render(<Harness initial={draft()} />));
    await click(chat.edit);
    answers.push({ ok: false, error: "stale" });
    await click(chat.saveChanges);
    expect(posted[0].body.version).toBe(2);
    expect(container.textContent).toContain(codes.stale);
    expect(container.textContent).toContain("Newer body");
    expect(container.querySelector("textarea")?.value).toBe("Old body");

    await click(chat.saveChanges);
    expect(posted[1].body).toEqual({ version: 3, subject: "Hello", body: "Old body" });
    expect(container.querySelector("textarea")).toBeNull();
    root.unmount();
  });

  test("an email that stopped being a draft closes the editor", async () => {
    afterRefresh = draft({ status: "sent", version: 3 });
    const root = createRoot(container);
    await act(async () => root.render(<Harness initial={draft()} />));
    await click(chat.edit);
    answers.push({ ok: false, error: "stale" });
    await click(chat.saveChanges);
    expect(container.querySelector("textarea")).toBeNull();
    root.unmount();
  });

  test("an email that failed meanwhile closes the editor and shows Retry and Discard", async () => {
    afterRefresh = draft({ status: "failed", error: "notSent", version: 3 });
    const root = createRoot(container);
    await act(async () => root.render(<Harness initial={draft()} />));
    await click(chat.edit);
    answers.push({ ok: false, error: "stale" });
    await click(chat.saveChanges);
    expect(container.querySelector("textarea")).toBeNull();
    expect(button(chat.retry)).toBeTruthy();
    expect(button(chat.discard)).toBeTruthy();
    expect(button(chat.saveChanges)).toBeUndefined();
    root.unmount();
  });

  test("when the newer version cannot be read, the editor keeps its version and says so", async () => {
    afterRefresh = draft({ body: "Newer body", version: 3 });
    const root = createRoot(container);
    await act(async () => root.render(<Harness initial={draft()} />));
    await click(chat.edit);
    readWorks = false;
    answers.push({ ok: false, error: "stale" });
    await click(chat.saveChanges);
    expect(container.textContent).toContain(chat.readFailed);
    expect(container.textContent).not.toContain("Newer body");
    // The next Save still sends the version it had, so it is refused rather than overwriting.
    answers.push({ ok: false, error: "stale" });
    await click(chat.saveChanges);
    expect(posted[1].body.version).toBe(2);
    root.unmount();
  });
});
