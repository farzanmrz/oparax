// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { codes } from "@/components/chat/copy";

// The live screen stands in as a button that closes its socket, so a test can drop the view.
let closeView: (() => void) | null = null;
vi.mock("@/components/computer/viewer", () => ({
  Viewer: ({ view, onClosed }: { view: { kind: string }; onClosed: () => void }) => {
    closeView = onClosed;
    return <div data-view={view.kind} />;
  },
}));
vi.mock("@/components/chat/conversation", () => ({
  ChatSession: () => null,
  ChatConversation: () => null,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("next/link", () => ({ default: ({ children }: { children: unknown }) => children }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const { ComputerScreen } = await import("@/components/computer/controls");

const BOT = "b-1";
const initial = {
  bot: { id: BOT, name: "Scout", tone: "teal", openInteractions: [], state: "idle" },
  emails: [],
  people: [],
  replies: [],
  followUps: [],
  history: [],
  computer: { epoch: 1 },
  limits: { capReached: false },
} as never;

let container: HTMLDivElement;
let root: Root;
let posts: { path: string; body: Record<string, unknown> }[];
let answers: Record<string, unknown[]>;
let latestEpoch: number;

const grant = (epoch: number) => ({
  ok: true,
  endpoint: "https://vm.example",
  grant: `g-${epoch}`,
  epoch,
});
const viewKind = () => container.querySelector("[data-view]")?.getAttribute("data-view") ?? null;
const press = (label: string) =>
  act(async () =>
    (
      [...container.querySelectorAll("button")].find((b) =>
        b.textContent?.includes(label),
      ) as HTMLElement
    ).click(),
  );

beforeEach(async () => {
  container = document.createElement("div");
  document.body.append(container);
  posts = [];
  answers = { open: [grant(1)], control: [] };
  latestEpoch = 1;
  vi.stubGlobal("fetch", async (path: string, init?: { body?: string }) => {
    if (path.endsWith("/state"))
      return Response.json({ ...(initial as object), computer: { epoch: latestEpoch } });
    const route = path.split("/").at(-1) ?? "";
    posts.push({ path: route, body: JSON.parse(init?.body ?? "{}") });
    // An answer may be a step to run while the request is in flight.
    const answer = answers[route]?.shift();
    if (typeof answer === "function") return Response.json(await answer());
    return Response.json(answer ?? { ok: false, error: "unavailable" });
  });
  root = createRoot(container);
  await act(async () => root.render(<ComputerScreen initial={initial} />));
  // Take control at epoch 1; the computer answers a control view at epoch 2.
  answers.control.push({ ...grant(2) });
  await press("Take control");
  expect(viewKind()).toBe("control");
  posts.length = 0;
  // Meanwhile a newer tab takes control: the computer is at epoch 5.
  latestEpoch = 5;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  closeView = null;
});

describe("an old tab after a newer tab took control", () => {
  test("a stale hand back drops the old control view, and leaving the page frees nothing", async () => {
    answers.control.push({ ok: false, error: "stale" });
    await press("Hand back");
    expect(posts).toEqual([{ path: "control", body: { take: false, epoch: 2 } }]);
    expect(viewKind()).toBeNull();
    expect(container.textContent).toContain(codes.stale);
    posts.length = 0;
    await act(async () => window.dispatchEvent(new Event("pagehide")));
    expect(posts).toEqual([]);
  });

  test("its view closing releases only its own epoch, and a stale answer reads asleep, not failed", async () => {
    answers.control.push({ ok: false, error: "stale" });
    await act(async () => closeView?.());
    expect(posts).toEqual([{ path: "control", body: { take: false, epoch: 2 } }]);
    expect(container.textContent).toContain(codes.stale);
    expect(container.textContent).not.toContain(codes.computerFailed);
    expect(container.textContent).toContain("Open again");
    posts.length = 0;
    await act(async () => window.dispatchEvent(new Event("pagehide")));
    expect(posts).toEqual([]);
  });

  test("the next press after a stale answer carries the latest epoch", async () => {
    answers.control.push({ ok: false, error: "stale" });
    await act(async () => closeView?.());
    answers.open.push(grant(5));
    await press("Open again");
    answers.control.push(grant(6));
    posts.length = 0;
    await press("Take control");
    expect(posts).toEqual([{ path: "control", body: { take: true, epoch: 5 } }]);
  });
});

describe("this tab's own hand back", () => {
  test("the control socket closing before the answer releases nothing twice and warns of nothing", async () => {
    latestEpoch = 3;
    answers.control.push(
      async () => {
        await closeView?.();
        return grant(3);
      },
      { ok: false, error: "stale" },
    );
    await press("Hand back");
    expect(posts).toEqual([{ path: "control", body: { take: false, epoch: 2 } }]);
    expect(container.textContent).not.toContain(codes.stale);
    expect(viewKind()).toBe("observe");
    expect(container.textContent).toContain("Take control");
  });
});

describe("the view closing while offline", () => {
  test("a release that cannot reach the app shows the closed view with Open again", async () => {
    answers.control.push(() => {
      throw new TypeError("Failed to fetch");
    });
    await act(async () => closeView?.());
    expect(viewKind()).toBeNull();
    expect(container.textContent).toContain("The view closed. The bot has control.");
    expect(container.textContent).toContain("Open again");
    posts.length = 0;
    await act(async () => window.dispatchEvent(new Event("pagehide")));
    expect(posts).toEqual([]);
  });
});
