import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/observability/posthog-server", () => ({ reportServerLog: () => {} }));

const { isRunning, previewToken } = await import("@/lib/computer/sandbox");

const NOW = new Date("2026-11-29T12:00:00Z");
const later = new Date(NOW.getTime() + 60_000).toISOString();
const earlier = new Date(NOW.getTime() - 1).toISOString();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("BOT_SESSION_SECRET", "s".repeat(32));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("asleep or running", () => {
  test("running only while ready with a grant in the future", () => {
    expect(isRunning({ status: "ready", granted_until: later })).toBe(true);
  });

  test.each([
    ["no computer", null],
    ["a grant that ended", { status: "ready", granted_until: earlier }],
    ["no grant", { status: "ready", granted_until: null }],
    ["starting", { status: "starting", granted_until: later }],
    ["failed", { status: "failed", granted_until: later }],
  ])("%s is asleep", (_name, row) => {
    expect(isRunning(row as never)).toBe(false);
  });
});

describe("the preview token", () => {
  test("differs per bot and per grant period, and is stable within one", () => {
    const at = NOW.getTime() + 60_000;
    const a = previewToken("bot-a", at);
    expect(previewToken("bot-a", at)).toBe(a);
    expect(previewToken("bot-b", at)).not.toBe(a);
    expect(previewToken("bot-a", at + 1)).not.toBe(a);
  });

  test("an unset secret throws", () => {
    vi.stubEnv("BOT_SESSION_SECRET", "");
    expect(() => previewToken("bot-a", 1)).toThrow();
  });
});
