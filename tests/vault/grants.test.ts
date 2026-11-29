import type { NextResponse } from "next/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

const writes: { op: string; args: unknown[] }[] = [];
let ownedLogin = true;

function table() {
  const chain = {
    upsert: (...args: unknown[]) => {
      writes.push({ op: "upsert", args });
      return Promise.resolve({ error: null });
    },
    delete: () => {
      const filters: unknown[] = [];
      const step = {
        eq: (...args: unknown[]) => {
          filters.push(args);
          if (filters.length === 3) {
            writes.push({ op: "delete", args: filters });
            return Promise.resolve({ error: null });
          }
          return step;
        },
      };
      return step;
    },
  };
  return chain;
}

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: () => table() }) }));

const USER = "11111111-1111-4111-8111-111111111111";
const BOT = "33333333-3333-4333-8333-333333333333";
const LOGIN = "22222222-2222-4222-8222-222222222222";

vi.mock("@/lib/owner", () => ({
  routeBot: async () => ({
    user: { id: USER },
    bot: { id: BOT, user_id: USER, deleting_at: null },
    supabase: {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: ownedLogin ? { id: LOGIN } : null, error: null }),
          }),
        }),
      }),
    },
  }),
}));

const { PUT } = await import("@/app/api/bots/[botId]/vault/grants/route");

function call(body: unknown) {
  return PUT(new Request("http://x/", { method: "PUT", body: JSON.stringify(body) }), {
    params: Promise.resolve({ botId: BOT }),
  });
}

beforeEach(() => {
  writes.length = 0;
  ownedLogin = true;
});

describe("Always allow", () => {
  test("switching on writes one row for this bot and this login only", async () => {
    const response = await call({ loginId: LOGIN, allowed: true });
    expect(response.status).toBe(200);
    expect(writes).toEqual([
      {
        op: "upsert",
        args: [
          { login_id: LOGIN, bot_id: BOT, user_id: USER },
          { onConflict: "login_id,bot_id", ignoreDuplicates: true },
        ],
      },
    ]);
  });

  test("switching off deletes that bot's row for that login", async () => {
    await call({ loginId: LOGIN, allowed: false });
    expect(writes).toEqual([
      {
        op: "delete",
        args: [
          ["login_id", LOGIN],
          ["bot_id", BOT],
          ["user_id", USER],
        ],
      },
    ]);
  });

  test("a login that is not the caller's answers not_found and writes nothing", async () => {
    ownedLogin = false;
    const response = (await call({ loginId: LOGIN, allowed: true })) as NextResponse;
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ ok: false, error: "not_found" });
    expect(writes).toEqual([]);
  });

  test("a body that is not a login id and a yes or no is invalid", async () => {
    const response = await call({ loginId: "linkedin.com", allowed: "yes" });
    expect(response.status).toBe(400);
    expect(writes).toEqual([]);
  });
});
