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
      bots: [{ id: BOT, user_id: USER, open_interactions: waiting }],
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
  test("clears the requests that waited in the old session", async () => {
    const row = await ensureSession({ userId: USER, botId: BOT, mode: "bot" });
    expect(row.session_id).toBe("s-new");
    expect(db.find("bots", BOT)?.open_interactions).toEqual([]);
  });

  test("a live session keeps its requests", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ status: "active" }));
    const row = await ensureSession({ userId: USER, botId: BOT, mode: "bot" });
    expect(row.session_id).toBe("s-old");
    expect(db.find("bots", BOT)?.open_interactions).toEqual(waiting);
  });
});
