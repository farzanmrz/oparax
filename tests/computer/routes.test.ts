import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb, type Row } from "../fakes/db";

let db: FakeDb;
let bot: Row;
const reachComputer = vi.fn();
const runningComputer = vi.fn();
const liveSandbox = vi.fn();
const proxy = vi.fn();
// Every write into the computer and every grant, in order.
const writes: string[] = [];

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/analytics/events", () => ({ track: () => {} }));
vi.mock("@/lib/owner", () => ({
  routeBot: async () => ({ user: { id: USER }, bot, supabase: db.client }),
}));
vi.mock("@/lib/computer/grant", () => ({
  makeGrant: async (_vm: unknown, kind: string, epoch?: number) => {
    writes.push(`grant ${kind} ${epoch ?? "-"}`);
    return { grant: "g", expiresAt: 0 };
  },
  markEpoch: async (_vm: unknown, epoch: number) => void writes.push(`epochs/${epoch}`),
}));
vi.mock("@/lib/computer/sandbox", async (actual) => ({
  ...(await actual<typeof import("@/lib/computer/sandbox")>()),
  reachComputer: (...a: unknown[]) => reachComputer(...a),
  runningComputer: (...a: unknown[]) => runningComputer(...a),
  liveSandbox: (...a: unknown[]) => liveSandbox(...a),
  writeState: async (_vm: unknown, file: string) => void writes.push(file),
  removeState: async (_vm: unknown, file: string) => void writes.push(`rm ${file}`),
}));

const USER = "11111111-1111-4111-8111-111111111111";
const BOT = "33333333-3333-4333-8333-333333333333";
const NOW = new Date("2026-11-29T12:00:00Z");

const routes = {
  open: await import("@/app/api/bots/[botId]/computer/open/route"),
  control: await import("@/app/api/bots/[botId]/computer/control/route"),
  extend: await import("@/app/api/bots/[botId]/computer/extend/route"),
  preview: await import("@/app/api/bots/[botId]/computer/preview/route"),
};

const params = { params: Promise.resolve({ botId: BOT }) };
const post = (body: unknown) =>
  new Request("http://x/", { method: "POST", body: JSON.stringify(body) });

function computer(patch: Row = {}): Row {
  return {
    bot_id: BOT,
    user_id: USER,
    status: "ready",
    driver: "owner",
    epoch: 4,
    granted_until: new Date(NOW.getTime() + 5 * 60_000).toISOString(),
    endpoint: "https://vm.example",
    filling: false,
    updated_at: NOW.toISOString(),
    ...patch,
  };
}

function setup(row: Row | null = computer()) {
  bot = { id: BOT, user_id: USER, deleting_at: null };
  db = fakeDb({ tables: { computers: row ? [row] : [] } });
  db.on("sb_move_control", (args) => {
    const stored = db.rows("computers")[0];
    if (!stored || stored.epoch !== args.p_epoch) return null;
    stored.epoch = Number(stored.epoch) + 1;
    stored.driver = args.p_to;
    return stored.epoch;
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("BOT_SESSION_SECRET", "s".repeat(32));
  reachComputer.mockReset().mockResolvedValue({
    ok: true,
    computer: { vm: {}, endpoint: "https://vm.example" },
    extended: true,
    capped: false,
  });
  runningComputer.mockReset().mockResolvedValue(null);
  liveSandbox.mockReset().mockResolvedValue(null);
  writes.length = 0;
  proxy.mockReset();
  vi.stubGlobal("fetch", (...a: unknown[]) => proxy(...a));
  setup();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("a bot being deleted", () => {
  beforeEach(() => {
    bot.deleting_at = NOW.toISOString();
  });

  test("open, control and extend answer not found and start nothing", async () => {
    expect((await routes.open.POST(post({}), params)).status).toBe(404);
    expect((await routes.control.POST(post({ take: true, epoch: 4 }), params)).status).toBe(404);
    expect((await routes.extend.POST(post({ epoch: 4 }), params)).status).toBe(404);
    expect(reachComputer).not.toHaveBeenCalled();
  });

  test("the preview shows no picture and asks no computer", async () => {
    expect((await routes.preview.GET(new Request("http://x/"), params)).status).toBe(204);
    expect(proxy).not.toHaveBeenCalled();
  });
});

describe("take control", () => {
  test("a stale epoch is refused and starts nothing", async () => {
    const answer = await routes.control.POST(post({ take: true, epoch: 3 }), params);
    expect(answer.status).toBe(409);
    expect(await answer.json()).toEqual({ ok: false, error: "stale" });
    expect(reachComputer).not.toHaveBeenCalled();
    expect(db.rows("computers")[0].epoch).toBe(4);
  });

  test("the current epoch starts the computer and moves control", async () => {
    const answer = await routes.control.POST(post({ take: true, epoch: 4 }), params);
    expect(await answer.json()).toMatchObject({ ok: true, epoch: 5 });
    expect(reachComputer).toHaveBeenCalledTimes(1);
    // The move's epoch reaches the computer first, and the control grant carries it.
    expect(writes).toEqual(["epochs/5", "owner-control", "grant control 5"]);
  });

  test("hand back marks its epoch on a running machine before anything else", async () => {
    liveSandbox.mockResolvedValue({});
    runningComputer.mockResolvedValue({ vm: {}, endpoint: "https://vm.example" });
    const answer = await routes.control.POST(post({ take: false, epoch: 4 }), params);
    expect(await answer.json()).toMatchObject({ ok: true, epoch: 5 });
    expect(writes).toEqual(["epochs/5", "rm owner-control", "grant observe -"]);
  });

  test("hand back frees a live machine that is not counted as running, and answers no view", async () => {
    liveSandbox.mockResolvedValue({});
    runningComputer.mockResolvedValue(null);
    const answer = await routes.control.POST(post({ take: false, epoch: 4 }), params);
    expect(await answer.json()).toEqual({ ok: true, epoch: 5 });
    expect(writes).toEqual(["epochs/5", "rm owner-control"]);
  });

  test("hand back on a sleeping machine writes nothing into it", async () => {
    const answer = await routes.control.POST(post({ take: false, epoch: 4 }), params);
    expect(await answer.json()).toEqual({ ok: true, epoch: 5 });
    expect(writes).toEqual([]);
    expect(runningComputer).not.toHaveBeenCalled();
  });
});

describe("the small preview", () => {
  test.each([
    [
      "asleep",
      computer({ status: "ready", granted_until: new Date(NOW.getTime() - 1).toISOString() }),
    ],
    ["filling in a sign-in", computer({ filling: true })],
    ["never started", null],
  ])("%s answers 204 and asks no computer", async (_name, row) => {
    setup(row);
    expect((await routes.preview.GET(new Request("http://x/"), params)).status).toBe(204);
    expect(proxy).not.toHaveBeenCalled();
    expect(reachComputer).not.toHaveBeenCalled();
  });
});

describe("keeping the computer awake", () => {
  test("a stale epoch is refused and nothing is extended", async () => {
    const answer = await routes.extend.POST(post({ epoch: 3 }), params);
    expect(answer.status).toBe(409);
    expect(reachComputer).not.toHaveBeenCalled();
  });

  test("when the proxy's last input is too old the computer is not extended", async () => {
    proxy.mockResolvedValue(Response.json({ lastInput: NOW.getTime() - 60 * 60_000 }));
    expect(await (await routes.extend.POST(post({ epoch: 4 }), params)).json()).toEqual({
      ok: true,
      extended: false,
    });
    expect(reachComputer).not.toHaveBeenCalled();
  });

  test("recent input extends it", async () => {
    proxy.mockResolvedValue(Response.json({ lastInput: NOW.getTime() - 1_000 }));
    expect(await (await routes.extend.POST(post({ epoch: 4 }), params)).json()).toEqual({
      ok: true,
      extended: true,
    });
    expect(reachComputer).toHaveBeenCalledTimes(1);
  });

  test("an extension refused at the cap answers capReached, not extended", async () => {
    proxy.mockResolvedValue(Response.json({ lastInput: NOW.getTime() - 1_000 }));
    reachComputer.mockResolvedValue({
      ok: true,
      computer: { vm: {}, endpoint: "https://vm.example" },
      extended: false,
      capped: true,
    });
    expect(await (await routes.extend.POST(post({ epoch: 4 }), params)).json()).toEqual({
      ok: false,
      error: "capReached",
    });
  });
});
