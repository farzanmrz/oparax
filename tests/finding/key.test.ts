import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb } from "../fakes/db";

let db: FakeDb;
const rocketreach = vi.fn();
const track = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    ...db.client,
    auth: { getUser: async () => ({ data: { user: { id: USER } } }) },
  }),
}));
vi.mock("@/lib/analytics/events", () => ({ track: (...a: unknown[]) => track(...a) }));

const route = await import("@/app/api/account/rocketreach/route");

const USER = "11111111-1111-4111-8111-111111111111";
const NEW_KEY = "rr_new_key_0123456789";
const logged: unknown[] = [];

function put(key: string) {
  return route.PUT(
    new Request("http://x/api/account/rocketreach", {
      method: "PUT",
      body: JSON.stringify({ key }),
    }),
  );
}

beforeEach(() => {
  logged.length = 0;
  track.mockReset();
  for (const level of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...a) => {
      logged.push(a);
    });
  }
  rocketreach.mockReset();
  vi.stubGlobal("fetch", (...a: unknown[]) => rocketreach(...a));
  db = fakeDb({
    tables: {
      accounts: [
        { user_id: USER, rocketreach_secret_id: "sec-old", rocketreach_state: "connected" },
      ],
    },
  });
  // sb_set_rocketreach replaces the stored key by id together with the state.
  db.on("sb_set_rocketreach", () => {
    Object.assign(db.rows("accounts")[0], {
      rocketreach_secret_id: "sec-new",
      rocketreach_state: "connected",
    });
    return null;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("replacing the RocketReach key", () => {
  test("a key RocketReach rejects leaves the working one in place", async () => {
    rocketreach.mockResolvedValue(new Response("{}", { status: 401 }));
    const answer = await put(NEW_KEY);
    expect(answer.status).toBe(400);
    expect(await answer.json()).toEqual({ ok: false, error: "invalid" });
    expect(db.rpc).not.toHaveBeenCalledWith("sb_set_rocketreach", expect.anything());
    expect(db.rows("accounts")[0]).toMatchObject({
      rocketreach_secret_id: "sec-old",
      rocketreach_state: "connected",
    });
  });

  test("RocketReach being unreachable leaves the working one in place too", async () => {
    rocketreach.mockRejectedValue(new Error("network down"));
    const answer = await put(NEW_KEY);
    expect(answer.status).toBe(502);
    expect(db.rows("accounts")[0].rocketreach_secret_id).toBe("sec-old");
  });

  test("a key RocketReach accepts replaces it, and the answer never carries it", async () => {
    rocketreach.mockResolvedValue(new Response(JSON.stringify({ id: 1 })));
    const answer = await put(NEW_KEY);
    const text = await answer.text();
    expect(text).toBe(JSON.stringify({ ok: true }));
    expect(db.rows("accounts")[0].rocketreach_secret_id).toBe("sec-new");
    expect(JSON.stringify([text, logged, track.mock.calls])).not.toContain(NEW_KEY);
  });

  test("the key is checked with the account call, which reveals no contact", async () => {
    rocketreach.mockResolvedValue(new Response(JSON.stringify({ id: 1 })));
    await put(NEW_KEY);
    expect(new URL(String(rocketreach.mock.calls[0][0])).pathname).toBe("/api/v2/account/");
  });
});
