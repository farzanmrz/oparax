import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb, type Row } from "../fakes/db";

let db: FakeDb;
const getInbox = vi.fn();
const deleteInbox = vi.fn();
const findInboxByClientId = vi.fn();
const track = vi.fn();
const eve = vi.fn();

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/analytics/events", () => ({ track: (...a: unknown[]) => track(...a) }));
vi.mock("@/lib/observability/posthog-server", () => ({ reportServerException: () => {} }));
vi.mock("@/lib/mail/agentmail", () => ({
  getInbox: (...a: unknown[]) => getInbox(...a),
  deleteInbox: (...a: unknown[]) => deleteInbox(...a),
  findInboxByClientId: (...a: unknown[]) => findInboxByClientId(...a),
}));

const { allowAlways, discardEmail, editEmail, trustAlways } = await import("@/lib/mail/actions");
const { deleteBot, finishDeletion } = await import("@/lib/mail/delete-bot");

const USER = "11111111-1111-4111-8111-111111111111";
const BOT = "33333333-3333-4333-8333-333333333333";
const PERSON = "44444444-4444-4444-8444-444444444444";
const EMAIL = "55555555-5555-4555-8555-555555555555";

const botRow = (patch: Row = {}): Row => ({
  id: BOT,
  user_id: USER,
  name: "Scout",
  trust: "ask",
  inbox_id: "inbox-1",
  inbox_state: "ready",
  inbox_claimed_at: null,
  deleting_at: null,
  ...patch,
});

function setup(email: Row = {}) {
  db = fakeDb({
    tables: {
      bots: [botRow()],
      emails: [
        {
          id: EMAIL,
          bot_id: BOT,
          person_id: PERSON,
          kind: "first",
          status: "draft",
          version: 3,
          subject: "Old",
          body: "Old body",
          ...email,
        },
      ],
      agent_sessions: [
        { session_id: "s-chat", bot_id: BOT, mode: "bot", runtime: "local" },
        { session_id: "s-timer", bot_id: BOT, mode: "timer", runtime: "local" },
      ],
    },
  });
}

function owned(kind = "first", inReplyTo: string | null = null) {
  return {
    user: { id: USER },
    supabase: {},
    bot: db.find("bots", BOT),
    email: { id: EMAIL, kind, person_id: PERSON, in_reply_to: inReplyTo },
  } as never;
}

const stored = () => db.find("emails", EMAIL) ?? {};

beforeEach(() => {
  for (const fn of [getInbox, deleteInbox, findInboxByClientId, track, eve]) fn.mockReset();
  // AgentMail accepts a delete with 202 and no body.
  deleteInbox.mockResolvedValue({ ok: true, value: null });
  vi.stubEnv("BOT_SESSION_SECRET", "s".repeat(32));
  eve.mockResolvedValue(new Response("{}"));
  vi.stubGlobal("fetch", (...a: unknown[]) => eve(...a));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("edit", () => {
  test("a draft at the shown version takes the new text and moves its version on", async () => {
    setup();
    expect(await editEmail(owned(), { version: 3, subject: "New", body: "New body" })).toBe(true);
    expect(stored()).toMatchObject({ subject: "New", body: "New body", version: 4 });
  });

  test("a stale version is refused and changes nothing", async () => {
    setup();
    expect(await editEmail(owned(), { version: 2, subject: "New", body: "x" })).toBe(false);
    expect(stored()).toMatchObject({ subject: "Old", version: 3 });
  });

  test("a reply keeps its thread's subject; only the body changes", async () => {
    setup({ kind: "reply", subject: "Re: Pricing" });
    const edit = { version: 3, subject: "Something else", body: "New body" };
    expect(await editEmail(owned("reply", "<their@acme.com>"), edit)).toBe(true);
    expect(stored()).toMatchObject({ subject: "Re: Pricing", body: "New body", version: 4 });
  });

  test("a sent email cannot be edited", async () => {
    setup({ status: "sent" });
    expect(await editEmail(owned(), { version: 3, subject: "New", body: "x" })).toBe(false);
    expect(stored().subject).toBe("Old");
  });
});

describe("discard", () => {
  test("a first email's discard also ends its follow-up", async () => {
    setup();
    expect(await discardEmail(owned(), 3)).toBe(true);
    expect(stored().status).toBe("discarded");
    expect(db.rpc).toHaveBeenCalledWith("sb_cancel_follow_up", {
      p_user: USER,
      p_person: PERSON,
      p_reason: "discarded",
    });
  });

  test("a failed email can be discarded, so it stops waiting", async () => {
    setup({ status: "failed" });
    expect(await discardEmail(owned(), 3)).toBe(true);
    expect(stored().status).toBe("discarded");
  });

  test("a reply's discard leaves the follow-up alone", async () => {
    setup({ kind: "reply" });
    expect(await discardEmail(owned("reply"), 3)).toBe(true);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  test("a stale version or a sent email is refused", async () => {
    setup();
    expect(await discardEmail(owned(), 2)).toBe(false);
    setup({ status: "sent" });
    expect(await discardEmail(owned(), 3)).toBe(false);
    expect(stored().status).toBe("sent");
    expect(db.rpc).not.toHaveBeenCalled();
  });
});

describe("always allow", () => {
  // The plan changed this: the check no longer turns trust on; the send does once its claim held.
  test("on the current draft it is allowed, and trust waits for the send's claim", async () => {
    setup();
    expect(await allowAlways(owned(), 3)).toBe(true);
    expect(db.find("bots", BOT)?.trust).toBe("ask");
    await trustAlways(owned());
    expect(db.find("bots", BOT)?.trust).toBe("auto");
    expect(track).toHaveBeenCalledWith("trust_changed", { trust: "auto" }, USER);
  });

  test("a stale version is refused and the trust stays", async () => {
    setup();
    expect(await allowAlways(owned(), 2)).toBe(false);
    expect(db.find("bots", BOT)?.trust).toBe("ask");
  });
});

describe("deleting a bot", () => {
  test("a wrong name deletes nothing", async () => {
    setup();
    expect(await deleteBot(botRow() as never, "scout")).toBe(false);
    expect(db.find("bots", BOT)?.deleting_at).toBeNull();
    expect(deleteInbox).not.toHaveBeenCalled();
  });

  test("ends its sessions, asks for the inbox to go, and keeps the row until it is gone", async () => {
    setup();
    getInbox.mockResolvedValue({
      ok: false,
      kind: "unclear",
      status: 409,
      code: "resource_deleting",
    });
    expect(await deleteBot(botRow() as never, "Scout")).toBe(true);
    const ended = eve.mock.calls.map(([url]) => String(url));
    expect(ended.some((url) => url.endsWith("/session/s-chat/end"))).toBe(true);
    expect(ended.some((url) => url.endsWith("/session/s-timer/end"))).toBe(true);
    expect(deleteInbox).toHaveBeenCalledWith("inbox-1");
    expect(db.find("bots", BOT)).toMatchObject({ inbox_state: "deleting" });
    expect(db.find("bots", BOT)?.deleting_at).not.toBeNull();
    expect(track).not.toHaveBeenCalledWith("bot_deleted", {}, USER);
  });

  test("the row goes only once the provider says the inbox is gone", async () => {
    setup();
    const marked = { ...botRow(), deleting_at: "2026-11-29T10:00:00Z", inbox_state: "deleting" };
    Object.assign(db.find("bots", BOT) ?? {}, marked);
    getInbox.mockResolvedValue({ ok: false, kind: "definite", status: 404, code: "not_found" });
    expect(await finishDeletion(marked as never)).toBe("deleted");
    expect(db.find("bots", BOT)).toBeUndefined();
    expect(track).toHaveBeenCalledWith("bot_deleted", {}, USER);
  });

  test("an inbox still there is asked to go again, and the row stays", async () => {
    setup();
    const marked = { ...botRow(), deleting_at: "2026-11-29T10:00:00Z", inbox_state: "deleting" };
    Object.assign(db.find("bots", BOT) ?? {}, marked);
    getInbox.mockResolvedValue({ ok: true, value: { inbox_id: "inbox-1", email: "s@a.to" } });
    expect(await finishDeletion(marked as never)).toBe("waiting");
    expect(deleteInbox).toHaveBeenCalledWith("inbox-1");
    expect(db.find("bots", BOT)).toBeDefined();
  });

  test("an unclear answer keeps the row and reads as failed, not waiting", async () => {
    setup();
    const marked = { ...botRow(), deleting_at: "2026-11-29T10:00:00Z", inbox_state: "deleting" };
    Object.assign(db.find("bots", BOT) ?? {}, marked);
    getInbox.mockResolvedValue({ ok: false, kind: "unclear", status: 500, code: null });
    expect(await finishDeletion(marked as never)).toBe("failed");
    expect(db.find("bots", BOT)).toBeDefined();
  });

  test("an inbox already being deleted is waiting, not failed", async () => {
    setup();
    const marked = { ...botRow(), deleting_at: "2026-11-29T10:00:00Z", inbox_state: "deleting" };
    Object.assign(db.find("bots", BOT) ?? {}, marked);
    getInbox.mockResolvedValue({
      ok: false,
      kind: "unclear",
      status: 409,
      code: "resource_deleting",
    });
    expect(await finishDeletion(marked as never)).toBe("waiting");
    expect(deleteInbox).not.toHaveBeenCalled();
  });
});
