import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb } from "../fakes/db";

let db: FakeDb;
const recordUsage = vi.fn();
const stop = vi.fn();
const getOrCreate = vi.fn();
const get = vi.fn();
const extendTimeout = vi.fn();
const overCap = vi.fn();

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/analytics/events", () => ({ track: () => {} }));
vi.mock("@/lib/observability/posthog-server", () => ({ reportServerLog: () => {} }));
vi.mock("@/lib/usage/ledger", () => ({
  overCap: (...a: unknown[]) => overCap(...a),
  recordUsage: (...a: unknown[]) => recordUsage(...a),
}));
vi.mock("@vercel/sandbox", () => ({
  Sandbox: {
    getOrCreate: (...a: unknown[]) => getOrCreate(...a),
    get: (...a: unknown[]) => get(...a),
  },
}));

const { reachComputer } = await import("@/lib/computer/sandbox");

const USER = "11111111-1111-4111-8111-111111111111";
const BOT = "33333333-3333-4333-8333-333333333333";
const NOW = new Date("2026-11-29T12:00:00Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("BOT_SESSION_SECRET", "s".repeat(32));
  recordUsage.mockReset();
  overCap.mockReset().mockResolvedValue(false);
  stop.mockReset().mockResolvedValue({});
  // A machine whose address is not https, so the start fails right after it is created.
  getOrCreate.mockReset().mockResolvedValue({
    currentSession: () => ({ sessionId: "sess-1" }),
    expiresAt: new Date(NOW.getTime() + 15 * 60_000),
    domain: () => "http://vm.example",
    stop,
  });
  get.mockReset().mockRejectedValue(new Error("no sandbox"));
  extendTimeout.mockReset().mockResolvedValue(undefined);
  db = fakeDb({ tables: { computers: [] } });
  db.on("sb_claim_run", () => true);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("starting the computer", () => {
  test("a failed start still has a usage row, and the machine it started is stopped", async () => {
    expect(await reachComputer({ id: BOT, user_id: USER })).toEqual({
      ok: false,
      error: "computerFailed",
    });
    expect(recordUsage).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "computer", externalId: "computer:sess-1" }),
    );
    expect(stop).toHaveBeenCalledTimes(1);
    expect(db.rows("computers")[0]).toMatchObject({ status: "failed" });
  });

  test("a machine that was already running is never stopped", async () => {
    db.rows("computers").push({
      bot_id: BOT,
      user_id: USER,
      status: "ready",
      granted_until: new Date(NOW.getTime() + 5 * 60_000).toISOString(),
    });
    await reachComputer({ id: BOT, user_id: USER });
    expect(stop).not.toHaveBeenCalled();
    expect(db.rows("computers")[0]).toMatchObject({ status: "ready" });
  });

  test("a second caller's failure never stops or fails the first one's computer", async () => {
    // The first caller holds the start claim and makes the computer ready while this one waits.
    let calls = 0;
    db.on("sb_claim_run", () => {
      calls += 1;
      if (calls === 1) {
        db.rows("computers").push({
          bot_id: BOT,
          user_id: USER,
          status: "ready",
          granted_until: new Date(NOW.getTime() + 10 * 60_000).toISOString(),
        });
        return false;
      }
      return true;
    });
    const reached = reachComputer({ id: BOT, user_id: USER });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await reached).toEqual({ ok: false, error: "computerFailed" });
    expect(stop).not.toHaveBeenCalled();
    expect(db.rows("computers")[0]).toMatchObject({ status: "ready" });
    expect(db.rpc.mock.calls.map(([name]) => name)).toEqual([
      "sb_claim_run",
      "sb_claim_run",
      "sb_release_run",
    ]);
  });

  test("a caller that never gets the claim neither starts nor fails the computer", async () => {
    db.on("sb_claim_run", () => false);
    const reached = reachComputer({ id: BOT, user_id: USER });
    await vi.advanceTimersByTimeAsync(242_000);
    expect(await reached).toEqual({ ok: false, error: "computerFailed" });
    expect(getOrCreate).not.toHaveBeenCalled();
    expect(db.rows("computers")).toEqual([]);
  });

  test("at the daily cap the computer is neither started nor extended", async () => {
    overCap.mockResolvedValue(true);
    expect(await reachComputer({ id: BOT, user_id: USER })).toEqual({
      ok: false,
      error: "capReached",
    });
    expect(getOrCreate).not.toHaveBeenCalled();
    expect(recordUsage).not.toHaveBeenCalled();
  });
});

describe("a database error around the start claim", () => {
  const released = () => db.rpc.mock.calls.filter(([name]) => name === "sb_release_run").length;

  test("a failing claim call answers computerFailed and starts nothing", async () => {
    db.on("sb_claim_run", () => ({ error: { message: "db down" } }));
    expect(await reachComputer({ id: BOT, user_id: USER })).toEqual({
      ok: false,
      error: "computerFailed",
    });
    expect(getOrCreate).not.toHaveBeenCalled();
  });

  test("a failing reread after the claim releases it and marks nothing", async () => {
    db.on("sb_claim_run", () => {
      db.fail("computers", "select");
      return true;
    });
    expect(await reachComputer({ id: BOT, user_id: USER })).toEqual({
      ok: false,
      error: "computerFailed",
    });
    expect(released()).toBe(1);
    expect(getOrCreate).not.toHaveBeenCalled();
    expect(db.rows("computers")).toEqual([]);
  });

  test("a failing starting write still releases the claim", async () => {
    db.on("sb_claim_run", () => {
      db.fail("computers", "upsert");
      return true;
    });
    expect(await reachComputer({ id: BOT, user_id: USER })).toEqual({
      ok: false,
      error: "computerFailed",
    });
    expect(released()).toBe(1);
    expect(getOrCreate).not.toHaveBeenCalled();
  });

  test("a failed start whose cleanup reread fails neither stops nor marks the computer", async () => {
    // The start fails after the machine is created; the reread before cleaning up fails.
    getOrCreate.mockImplementation(async () => {
      db.fail("computers", "select");
      return {
        currentSession: () => ({ sessionId: "sess-1" }),
        expiresAt: new Date(NOW.getTime() + 15 * 60_000),
        domain: () => "http://vm.example",
        stop,
      };
    });
    expect(await reachComputer({ id: BOT, user_id: USER })).toEqual({
      ok: false,
      error: "computerFailed",
    });
    expect(stop).not.toHaveBeenCalled();
    expect(db.rows("computers")[0]).toMatchObject({ status: "starting" });
    expect(released()).toBe(1);
  });

  test("a failing cleanup write still answers computerFailed and releases the claim", async () => {
    getOrCreate.mockImplementation(async () => {
      // The starting write is done; the failed mark is the next upsert.
      db.fail("computers", "upsert");
      return {
        currentSession: () => ({ sessionId: "sess-1" }),
        expiresAt: new Date(NOW.getTime() + 15 * 60_000),
        domain: () => "http://vm.example",
        stop,
      };
    });
    expect(await reachComputer({ id: BOT, user_id: USER })).toEqual({
      ok: false,
      error: "computerFailed",
    });
    expect(stop).toHaveBeenCalledTimes(1);
    expect(released()).toBe(1);
  });
});

describe("a caller that waited for another caller's start", () => {
  const released = () => db.rpc.mock.calls.filter(([name]) => name === "sb_release_run").length;
  // Another caller holds the start claim for `seconds`, and its start fails, so this one claims.
  function heldFor(seconds: number) {
    const until = NOW.getTime() + seconds * 1000;
    db.on("sb_claim_run", () => Date.now() >= until);
  }

  test("the cap crossed during the wait: nothing is started and the claim is released", async () => {
    heldFor(4);
    overCap.mockResolvedValueOnce(false).mockResolvedValue(true);
    const reached = reachComputer({ id: BOT, user_id: USER });
    await vi.advanceTimersByTimeAsync(6_000);
    expect(await reached).toEqual({ ok: false, error: "capReached" });
    expect(getOrCreate).not.toHaveBeenCalled();
    expect(db.rows("computers")).toEqual([]);
    expect(released()).toBe(1);
  });

  test("a capOnlySpend caller whose live machine stopped during the wait must pass the cap", async () => {
    heldFor(4);
    const vm = {
      status: "running",
      expiresAt: new Date(NOW.getTime() + 30 * 60_000),
    };
    // Live on entry, stopped after the wait; the cap is reached throughout.
    get.mockResolvedValueOnce(vm).mockRejectedValue(new Error("stopped"));
    overCap.mockResolvedValue(true);
    const reached = reachComputer({ id: BOT, user_id: USER }, { capOnlySpend: true });
    await vi.advanceTimersByTimeAsync(6_000);
    expect(await reached).toEqual({ ok: false, error: "capReached" });
    expect(getOrCreate).not.toHaveBeenCalled();
  });

  test("with too little of the shared time left for a start, it answers computerFailed", async () => {
    heldFor(200);
    const reached = reachComputer({ id: BOT, user_id: USER });
    await vi.advanceTimersByTimeAsync(202_000);
    expect(await reached).toEqual({ ok: false, error: "computerFailed" });
    expect(getOrCreate).not.toHaveBeenCalled();
    expect(db.rows("computers")).toEqual([]);
    expect(released()).toBe(1);
  });
});

/** A machine that really runs, with `minutesLeft` before it stops, whose every command succeeds. */
function runningVm(minutesLeft: number) {
  const vm = {
    status: "running",
    currentSession: () => ({ sessionId: "sess-2" }),
    expiresAt: new Date(NOW.getTime() + minutesLeft * 60_000),
    domain: () => "https://vm.example",
    runCommand: async () => ({ exitCode: 0, stdout: async () => "ready" }),
    writeFiles: async () => {},
    extendTimeout,
    stop,
  };
  getOrCreate.mockResolvedValue(vm);
  get.mockResolvedValue(vm);
  db.rows("computers").push({
    bot_id: BOT,
    user_id: USER,
    status: "ready",
    granted_until: vm.expiresAt.toISOString(),
  });
  return vm;
}

describe("the daily cap on a computer already paid for", () => {
  test("over the cap, a running computer stays usable for take control and the fill", async () => {
    runningVm(10);
    overCap.mockResolvedValue(true);
    expect(await reachComputer({ id: BOT, user_id: USER }, { capOnlySpend: true })).toMatchObject({
      ok: true,
      extended: false,
      capped: false,
    });
  });

  test("over the cap, every other caller is still refused on entry", async () => {
    runningVm(10);
    overCap.mockResolvedValue(true);
    expect(await reachComputer({ id: BOT, user_id: USER })).toEqual({
      ok: false,
      error: "capReached",
    });
  });

  test("over the cap, a capOnlySpend caller whose ready machine just stopped cannot resume it", async () => {
    const vm = runningVm(10);
    overCap.mockResolvedValue(true);
    // Live on entry; stopped by the moment of the resume, though the row still reads ready.
    get.mockReset().mockResolvedValueOnce(vm).mockRejectedValue(new Error("stopped"));
    expect(await reachComputer({ id: BOT, user_id: USER }, { capOnlySpend: true })).toEqual({
      ok: false,
      error: "capReached",
    });
    expect(getOrCreate).not.toHaveBeenCalled();
    expect(db.rpc.mock.calls.map(([name]) => name)).not.toContain("sb_claim_run");
  });

  test("over the cap, capOnlySpend still refuses to start a sleeping computer", async () => {
    overCap.mockResolvedValue(true);
    expect(await reachComputer({ id: BOT, user_id: USER }, { capOnlySpend: true })).toEqual({
      ok: false,
      error: "capReached",
    });
    expect(getOrCreate).not.toHaveBeenCalled();
  });

  test("a start that crossed the cap buys no extension and says so", async () => {
    runningVm(2);
    // Under the cap on entry and at the recheck before the resume, over it by the time the
    // extension would be bought.
    overCap.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValue(true);
    expect(await reachComputer({ id: BOT, user_id: USER })).toMatchObject({
      ok: true,
      extended: false,
      capped: true,
    });
    expect(extendTimeout).not.toHaveBeenCalled();
  });

  test("under the cap, a computer close to stopping is extended", async () => {
    runningVm(2);
    expect(await reachComputer({ id: BOT, user_id: USER })).toMatchObject({
      ok: true,
      extended: true,
      capped: false,
    });
    expect(extendTimeout).toHaveBeenCalledTimes(1);
  });
});

describe("buying more computer time", () => {
  const extensions = () =>
    recordUsage.mock.calls.filter(([row]) => row.basis === "bound" && !row.externalId);

  test("two callers at once buy the time once, and it is counted once", async () => {
    runningVm(2);
    const held = new Map<string, string>();
    db.on("sb_claim_run", (args) => {
      const job = String(args.p_job);
      if (held.has(job) && held.get(job) !== args.p_run_id) return false;
      held.set(job, String(args.p_run_id));
      return true;
    });
    db.on("sb_release_run", (args) => {
      if (held.get(String(args.p_job)) === args.p_run_id) held.delete(String(args.p_job));
      return null;
    });
    let finish = () => {};
    extendTimeout.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const first = reachComputer({ id: BOT, user_id: USER });
    const second = reachComputer({ id: BOT, user_id: USER });
    await vi.advanceTimersByTimeAsync(100);
    finish();
    const results = await Promise.all([first, second]);
    expect(extendTimeout).toHaveBeenCalledTimes(1);
    expect(extensions()).toHaveLength(1);
    expect(results.map((result) => result.ok && result.extended).sort()).toEqual([false, true]);
  });

  test("a failing reread before buying buys nothing", async () => {
    runningVm(2);
    get.mockRejectedValueOnce(new Error("sdk down"));
    expect(await reachComputer({ id: BOT, user_id: USER })).toEqual({
      ok: false,
      error: "computerFailed",
    });
    expect(extendTimeout).not.toHaveBeenCalled();
    expect(extensions()).toHaveLength(0);
  });

  test("time bought is counted even when the stop time cannot be read again after", async () => {
    const vm = runningVm(2);
    get.mockResolvedValueOnce(vm).mockRejectedValueOnce(new Error("sdk down"));
    expect(await reachComputer({ id: BOT, user_id: USER })).toEqual({
      ok: false,
      error: "computerFailed",
    });
    expect(extendTimeout).toHaveBeenCalledTimes(1);
    expect(extensions()).toHaveLength(1);
    // The extension's claim is released either way.
    expect(db.rpc.mock.calls.filter(([name]) => name === "sb_release_run")).toHaveLength(1);
  });
});
