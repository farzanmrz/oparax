import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb } from "../fakes/db";

let db: FakeDb;
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/agent/ticket", () => ({
  appOrigin: () => "https://app.example",
  eveHeaders: () => ({}),
  mintTicket: () => ({ bearer: "b", expiresAt: 0 }),
  runtimeKey: () => "local",
}));

const { ensureSession } = await import("@/lib/agent/session");

const USER = "11111111-1111-4111-8111-111111111111";
const BOT = "33333333-3333-4333-8333-333333333333";
const waiting = [{ id: "i-1", kind: "approval", label: "Sign in to linkedin.com" }];

beforeEach(() => {
  db = fakeDb({
    tables: {
      bots: [
        {
          id: BOT,
          user_id: USER,
          open_interactions: waiting,
          state: "working",
          state_line: "Reading a profile",
        },
      ],
      agent_sessions: [
        {
          id: "a1",
          session_id: "s-old",
          user_id: USER,
          bot_id: BOT,
          mode: "bot",
          runtime: "local",
        },
      ],
    },
  });
  // Eve says the stored session is gone, then creates its replacement.
  vi.stubGlobal("fetch", async (url: string) =>
    url.endsWith("/session")
      ? Response.json({ sessionId: "s-new" })
      : Response.json({ code: "session_expired" }, { status: 409 }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("replacing a bot chat's dead session", () => {
  test("clears the requests that waited in the old session, and shows the bot idle", async () => {
    const row = await ensureSession({ userId: USER, botId: BOT, mode: "bot" });
    expect(row.session_id).toBe("s-new");
    expect(db.find("bots", BOT)).toMatchObject({
      open_interactions: [],
      state: "idle",
      state_line: "",
    });
  });

  test("a second replacer that removes nothing leaves the new session's requests", async () => {
    const fresh = [{ id: "i-2", kind: "approval", label: "Send the email" }];
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.endsWith("/session")) return Response.json({ sessionId: "s-new" });
      // While this request asks Eve about the old session, another request replaces it, and the
      // new session asks for an approval and starts working.
      const old = db.rows("agent_sessions").splice(0, 1)[0];
      db.rows("agent_sessions").push({ ...old, id: "a2", session_id: "s-new" });
      Object.assign(db.find("bots", BOT) ?? {}, { open_interactions: fresh });
      return Response.json({ code: "session_expired" }, { status: 409 });
    });
    await ensureSession({ userId: USER, botId: BOT, mode: "bot" });
    expect(db.find("bots", BOT)).toMatchObject({ open_interactions: fresh, state: "working" });
  });

  test("a failing delete of the dead session stops the replacement", async () => {
    db.fail("agent_sessions", "delete");
    await expect(ensureSession({ userId: USER, botId: BOT, mode: "bot" })).rejects.toThrow(
      "dead session delete failed",
    );
    expect(db.find("bots", BOT)?.open_interactions).toEqual(waiting);
  });

  test("a live session keeps its requests", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ status: "active" }));
    const row = await ensureSession({ userId: USER, botId: BOT, mode: "bot" });
    expect(row.session_id).toBe("s-old");
    expect(db.find("bots", BOT)?.open_interactions).toEqual(waiting);
  });
});

describe("a chat session on a local machine", () => {
  test("Eve's unsupported answer keeps the session, so a working bot is not cut off", async () => {
    vi.stubGlobal("fetch", async (url: string) =>
      url.endsWith("/session")
        ? Response.json({ sessionId: "s-new" })
        : Response.json({ ok: true, status: "unsupported" }),
    );
    const row = await ensureSession({ userId: USER, botId: BOT, mode: "bot" });
    expect(row.session_id).toBe("s-old");
    expect(db.find("bots", BOT)).toMatchObject({ open_interactions: waiting, state: "working" });
  });

  test("a session Eve no longer has is still replaced", async () => {
    vi.stubGlobal("fetch", async (url: string) =>
      url.endsWith("/session")
        ? Response.json({ sessionId: "s-new" })
        : Response.json({ ok: true, status: "no_active_session" }),
    );
    const row = await ensureSession({ userId: USER, botId: BOT, mode: "bot" });
    expect(row.session_id).toBe("s-new");
  });

  test("the owner's Reconnect replaces it without asking Eve", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(url);
      return url.endsWith("/session")
        ? Response.json({ sessionId: "s-new" })
        : Response.json({ ok: true, status: "unsupported" });
    });
    const row = await ensureSession({ userId: USER, botId: BOT, mode: "bot" }, { fresh: true });
    expect(row.session_id).toBe("s-new");
    expect(asked.every((url) => url.endsWith("/session"))).toBe(true);
  });
});
