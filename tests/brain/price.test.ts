import { beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb } from "../fakes/db";

let db: FakeDb;
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));

const { estimateModelUsd } = await import("@/lib/usage/price");
const usage = (await import("@/agent/instrumentation/usage")).default as unknown as {
  events: { "model.call.settled": (event: unknown) => Promise<void> };
};

const USER = "11111111-1111-4111-8111-111111111111";
const BOT = "33333333-3333-4333-8333-333333333333";

describe("the estimate at cogs.md section 1 prices", () => {
  test("up to 200,000 tokens of context: $2 in, $0.50 cached, $6 out per million", () => {
    expect(
      estimateModelUsd({ inputTokens: 100_000, cacheRead: 50_000, outputTokens: 10_000 }),
    ).toBeCloseTo(0.185, 9);
    expect(estimateModelUsd({ inputTokens: 200_000, outputTokens: 0 })).toBeCloseTo(0.4, 9);
  });

  test("above 200,000 tokens: $4 in, $1 cached, $12 out per million", () => {
    expect(
      estimateModelUsd({ inputTokens: 300_000, cacheRead: 100_000, outputTokens: 10_000 }),
    ).toBeCloseTo(1.02, 9);
  });

  test("cached reads never count for more than the input", () => {
    expect(estimateModelUsd({ inputTokens: 1_000, cacheRead: 5_000 })).toBeCloseTo(0.0005, 9);
  });

  test("a call with no usage costs nothing", () => {
    expect(estimateModelUsd({})).toBe(0);
  });
});

describe("recording a model call", () => {
  beforeEach(() => {
    db = fakeDb({
      tables: { agent_sessions: [{ session_id: "s-cost", user_id: USER, bot_id: BOT }] },
    });
  });

  const settled = (cost: unknown) => ({
    outcome: "completed",
    scope: { sessionId: "s-cost" },
    usage: {
      inputTokens: 100_000,
      outputTokens: 10_000,
      inputTokenDetails: { cacheReadTokens: 50_000 },
    },
    providerMetadata: { gateway: { cost, generationId: `gen-${String(cost)}` } },
    responseModelId: "spacexai/grok-4.7",
    idempotencyKey: "k",
  });

  test("a reported cost of 0 with tokens records the estimate", async () => {
    await usage.events["model.call.settled"](settled("0"));
    expect(db.rows("usage_ledger")).toEqual([
      expect.objectContaining({
        user_id: USER,
        bot_id: BOT,
        kind: "model",
        basis: "estimate",
        usd: 0.185,
      }),
    ]);
  });

  test("a reported cost above 0 is recorded as the Gateway's", async () => {
    await usage.events["model.call.settled"](settled("0.21"));
    expect(db.rows("usage_ledger")).toEqual([
      expect.objectContaining({ kind: "model", basis: "gateway", usd: 0.21 }),
    ]);
  });

  test("a failed call records nothing", async () => {
    await usage.events["model.call.settled"]({ ...settled("0.21"), outcome: "failed" });
    expect(db.rows("usage_ledger")).toEqual([]);
  });
});
