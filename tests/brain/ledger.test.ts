import { beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb } from "../fakes/db";

let db: FakeDb;
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));

const { overCap, recordUsage } = await import("@/lib/usage/ledger");

const USER = "11111111-1111-4111-8111-111111111111";
const row = {
  userId: USER,
  botId: null,
  kind: "model" as const,
  usd: 0.0123456789,
  basis: "estimate" as const,
  externalId: "gen-1",
};

beforeEach(() => {
  db = fakeDb({
    unique: {
      usage_ledger: [
        (a, b) => a.external_id != null && a.kind === b.kind && a.external_id === b.external_id,
      ],
    },
  });
});

describe("recording", () => {
  test("stores one row, rounded to the cent's ten-thousandth", async () => {
    await recordUsage(row);
    expect(db.rows("usage_ledger")).toEqual([
      expect.objectContaining({ user_id: USER, kind: "model", usd: 0.012346, basis: "estimate" }),
    ]);
  });

  test("a repeat of the same call is ignored", async () => {
    await recordUsage(row);
    await recordUsage(row);
    expect(db.rows("usage_ledger")).toHaveLength(1);
  });

  test("any other failure throws instead of losing the spend", async () => {
    db.fail("usage_ledger", "insert", { code: "08006", message: "connection lost" });
    await expect(recordUsage(row)).rejects.toThrow();
  });
});

describe("the daily cap", () => {
  test.each([
    [0, false],
    [2.999999, false],
    [3, true],
    [3.2, true],
  ])("spent %s is over: %s", async (spent, over) => {
    db.on("sb_spent_today", () => spent);
    expect(await overCap(USER)).toBe(over);
  });

  test("a failed read throws rather than answering not over", async () => {
    db.on("sb_spent_today", () => ({ data: null, error: { message: "timeout" } }));
    await expect(overCap(USER)).rejects.toThrow();
  });
});
