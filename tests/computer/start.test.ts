import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb } from "../fakes/db";

let db: FakeDb;
const recordUsage = vi.fn();
const stop = vi.fn();
const getOrCreate = vi.fn();
const overCap = vi.fn();

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/analytics/events", () => ({ track: () => {} }));
vi.mock("@/lib/observability/posthog-server", () => ({ reportServerLog: () => {} }));
vi.mock("@/lib/usage/ledger", () => ({
  overCap: (...a: unknown[]) => overCap(...a),
  recordUsage: (...a: unknown[]) => recordUsage(...a),
}));
vi.mock("@vercel/sandbox", () => ({
  Sandbox: { getOrCreate: (...a: unknown[]) => getOrCreate(...a) },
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
