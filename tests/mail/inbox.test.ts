import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb, type Row } from "../fakes/db";

let db: FakeDb;
const createInbox = vi.fn();
const findInboxByClientId = vi.fn();
const track = vi.fn();

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/analytics/events", () => ({ track: (...a: unknown[]) => track(...a) }));
vi.mock("@/lib/mail/agentmail", () => ({
  createInbox: (...a: unknown[]) => createInbox(...a),
  findInboxByClientId: (...a: unknown[]) => findInboxByClientId(...a),
}));

const { createBotInbox, settleCreating } = await import("@/lib/mail/inbox");

const USER = "11111111-1111-4111-8111-111111111111";
const BOT = "33333333-3333-4333-8333-333333333333";
const NOW = new Date("2026-11-29T12:00:00Z");
const CLIENT = `oparax-${BOT}`;
const inbox = (patch: Row = {}) => ({
  ok: true,
  value: {
    inbox_id: "inbox-1",
    email: "sam@agentmail.to",
    display_name: "Scout",
    client_id: CLIENT,
    ...patch,
  },
});
const refused = (kind: string, status: number, code: string | null = null) => ({
  ok: false,
  kind,
  status,
  code,
});

function bot(patch: Row = {}): Row {
  return {
    id: BOT,
    user_id: USER,
    name: "Scout",
    email_address: null,
    inbox_id: null,
    inbox_state: "none",
    inbox_claimed_at: null,
    setup_state: "send",
    ...patch,
  };
}

let slotsLeft: number;
const stored = () => db.find("bots", BOT) ?? {};

function setup(row: Row = bot()) {
  db = fakeDb({ tables: { bots: [row] } });
  // sb_claim_inbox_slot's effect when a place is free (shared.md section 1).
  db.on("sb_claim_inbox_slot", (args) => {
    const target = db.find("bots", args.p_bot);
    if (slotsLeft <= 0 || !target || !["none", "failed"].includes(String(target.inbox_state))) {
      return false;
    }
    Object.assign(target, { inbox_state: "creating", inbox_claimed_at: NOW.toISOString() });
    slotsLeft--;
    return true;
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  slotsLeft = 1;
  for (const fn of [createInbox, findInboxByClientId, track]) fn.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("creating the bot's inbox", () => {
  test("a free place and a free name give the bot its permanent address", async () => {
    setup();
    createInbox.mockResolvedValue(inbox());
    expect(await createBotInbox(bot() as never, "Sam")).toEqual({
      ok: true,
      address: "sam@agentmail.to",
    });
    expect(createInbox).toHaveBeenCalledWith({
      username: "sam",
      displayName: "Scout",
      clientId: CLIENT,
    });
    expect(stored()).toMatchObject({
      inbox_state: "ready",
      setup_state: "done",
      email_address: "sam@agentmail.to",
      inbox_id: "inbox-1",
      sender_name: "Scout",
    });
  });

  test("an invalid name is refused before any place is taken", async () => {
    setup();
    expect(await createBotInbox(bot() as never, "1x")).toEqual({
      ok: false,
      error: "emailNameInvalid",
    });
    expect(db.rpc).not.toHaveBeenCalled();
  });

  test("a bot that already has its address answers invalid: the address is permanent", async () => {
    const ready = bot({ email_address: "sam@agentmail.to", inbox_state: "ready" });
    setup(ready);
    expect(await createBotInbox(ready as never, "other")).toEqual({ ok: false, error: "invalid" });
    expect(createInbox).not.toHaveBeenCalled();
  });

  test("no free place answers botLimit", async () => {
    setup();
    slotsLeft = 0;
    expect(await createBotInbox(bot() as never, "sam")).toEqual({ ok: false, error: "botLimit" });
    expect(createInbox).not.toHaveBeenCalled();
    expect(track).toHaveBeenCalledWith("cap_reached", { limit: "bots" }, USER);
  });

  test("a taken name releases the place", async () => {
    setup();
    createInbox.mockResolvedValue(refused("definite", 409, "resource_taken"));
    expect(await createBotInbox(bot() as never, "sam")).toEqual({
      ok: false,
      error: "emailNameTaken",
    });
    expect(stored().inbox_state).toBe("none");
  });

  test("another definite refusal releases the place as failed", async () => {
    setup();
    createInbox.mockResolvedValue(refused("definite", 403, "forbidden"));
    expect(await createBotInbox(bot() as never, "sam")).toEqual({
      ok: false,
      error: "inboxFailed",
    });
    expect(stored().inbox_state).toBe("failed");
  });

  test("an inbox answered under another client id frees the place at once", async () => {
    setup();
    createInbox.mockResolvedValue(inbox({ client_id: "oparax-someone-else" }));
    expect(await createBotInbox(bot() as never, "sam")).toEqual({
      ok: false,
      error: "inboxFailed",
    });
    expect(stored()).toMatchObject({ inbox_state: "failed", inbox_id: null });
  });

  test("an unclear answer keeps the place held while it is creating", async () => {
    setup();
    createInbox.mockResolvedValue(refused("unclear", 0));
    expect(await createBotInbox(bot() as never, "sam")).toEqual({
      ok: false,
      error: "inboxFailed",
    });
    expect(stored().inbox_state).toBe("creating");
  });
});

describe("a bot left creating", () => {
  const creating = (secondsAgo: number) =>
    bot({
      inbox_state: "creating",
      inbox_claimed_at: new Date(NOW.getTime() - secondsAgo * 1000).toISOString(),
    });

  test("is adopted by its client id", async () => {
    const row = creating(30);
    setup(row);
    findInboxByClientId.mockResolvedValue(inbox());
    expect(await settleCreating(row as never)).toBe("adopted");
    expect(findInboxByClientId).toHaveBeenCalledWith(CLIENT);
    expect(stored()).toMatchObject({ inbox_state: "ready", inbox_id: "inbox-1" });
    expect(track).toHaveBeenCalledWith("bot_created", {}, USER);
  });

  test("is never adopted by address: a lookup that finds nothing frees the place once stale", async () => {
    const row = creating(121);
    setup(row);
    findInboxByClientId.mockResolvedValue({ ok: true, value: null });
    expect(await settleCreating(row as never)).toBe("released");
    expect(stored().inbox_state).toBe("none");
    expect(stored().inbox_id).toBeNull();
  });

  test("a recent create that is not found yet stays pending", async () => {
    const row = creating(30);
    setup(row);
    findInboxByClientId.mockResolvedValue({ ok: true, value: null });
    expect(await settleCreating(row as never)).toBe("pending");
    expect(stored().inbox_state).toBe("creating");
  });

  test("an unclear lookup stays creating and reads as failed, not waiting", async () => {
    const row = creating(500);
    setup(row);
    findInboxByClientId.mockResolvedValue(refused("unclear", 500));
    expect(await settleCreating(row as never)).toBe("failed");
    expect(stored().inbox_state).toBe("creating");
  });

  test("a late release of an older attempt does not free a newer claim", async () => {
    const old = creating(121);
    setup({ ...old, inbox_claimed_at: NOW.toISOString() });
    findInboxByClientId.mockResolvedValue({ ok: true, value: null });
    await settleCreating(old as never);
    expect(stored()).toMatchObject({
      inbox_state: "creating",
      inbox_claimed_at: NOW.toISOString(),
    });
  });

  test("a late adoption of an older attempt does not overwrite a newer claim", async () => {
    const old = creating(30);
    setup({ ...old, inbox_claimed_at: NOW.toISOString() });
    findInboxByClientId.mockResolvedValue(inbox());
    await settleCreating(old as never);
    expect(stored().inbox_state).toBe("creating");
  });
});
