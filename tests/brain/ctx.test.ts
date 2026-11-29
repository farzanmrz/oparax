import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb, type Row } from "../fakes/db";

let db: FakeDb;
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));

const { botOf, memoryOf, principalOf } = await import("@/lib/agent/ctx");

const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const BOT = "33333333-3333-4333-8333-333333333333";

function ctx(caller: Row | undefined, sessionId = "s-1") {
  return { session: { id: sessionId, auth: { current: caller, initiator: caller } } } as never;
}
const oparax = (mode: string, patch: Row = {}) => ({
  authenticator: "oparax",
  principalType: "user",
  principalId: USER,
  attributes: { mode, botId: BOT },
  ...patch,
});

beforeEach(() => {
  vi.stubEnv("VERCEL_ENV", "");
  db = fakeDb({
    tables: {
      bots: [{ id: BOT, user_id: USER, deleting_at: null }],
      agent_sessions: [
        { session_id: "s-1", bot_id: BOT, user_id: USER, mode: "bot", runtime: "local" },
        { session_id: "s-mem", bot_id: null, user_id: USER, mode: "memory", runtime: "local" },
        { session_id: "s-beta", bot_id: BOT, user_id: USER, mode: "bot", runtime: "preview:beta" },
      ],
    },
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the caller", () => {
  test("an Oparax ticket's caller is read back with its bot and mode", () => {
    expect(principalOf({ current: oparax("bot") } as never)).toEqual({
      userId: USER,
      botId: BOT,
      mode: "bot",
    });
  });

  test("another authenticator, a non-user principal or an unknown mode is nobody", () => {
    expect(principalOf({ current: oparax("bot", { authenticator: "other" }) } as never)).toBeNull();
    expect(
      principalOf({ current: oparax("bot", { principalType: "service" }) } as never),
    ).toBeNull();
    expect(principalOf({ current: oparax("admin") } as never)).toBeNull();
    expect(principalOf({ current: undefined } as never)).toBeNull();
  });
});

describe("a bot tool's context", () => {
  test("a stored session of the caller's live bot is admitted", async () => {
    const out = await botOf(ctx(oparax("bot")));
    expect(out).toMatchObject({ userId: USER, mode: "bot", bot: { id: BOT } });
  });

  test("another user's bot is refused", async () => {
    db.rows("bots")[0].user_id = OTHER;
    await expect(botOf(ctx(oparax("bot")))).rejects.toThrow();
  });

  test("a session stored for another user is refused", async () => {
    await expect(botOf(ctx(oparax("bot", { principalId: OTHER })))).rejects.toThrow();
  });

  test("a deleting bot is refused", async () => {
    db.rows("bots")[0].deleting_at = "2026-11-29T00:00:00Z";
    await expect(botOf(ctx(oparax("bot")))).rejects.toThrow();
  });

  test("a memory session, or a session of another runtime, is refused", async () => {
    await expect(botOf(ctx(oparax("memory")))).rejects.toThrow();
    await expect(botOf(ctx(oparax("bot"), "s-beta"))).rejects.toThrow();
  });

  test("a foreign authenticator is refused before anything is read", async () => {
    await expect(botOf(ctx(oparax("bot", { authenticator: "other" })))).rejects.toThrow();
  });
});

describe("the memory conversation's context", () => {
  test("is admitted only for the account's stored memory session", async () => {
    const memory = { ...oparax("memory"), attributes: { mode: "memory" } };
    expect(await memoryOf(ctx(memory, "s-mem"))).toEqual({ userId: USER });
    await expect(memoryOf(ctx(memory, "s-1"))).rejects.toThrow();
    await expect(memoryOf(ctx(oparax("bot"), "s-mem"))).rejects.toThrow();
  });
});
