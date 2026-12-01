import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/observability/posthog-server", () => ({ reportServerLog: () => {} }));

const { isRunning, previewToken, writeState } = await import("@/lib/computer/sandbox");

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

describe("writing the computer's state files", () => {
  test("two writes of one file at once both succeed and leave no temporary file", async () => {
    vi.useRealTimers();
    const home = mkdtempSync(join(tmpdir(), "oparax-state-"));
    // The computer's shell, run here with a temporary home.
    const vm = {
      runCommand: (cmd: string, args: string[]) =>
        new Promise((resolve) => {
          spawn(cmd, args, { env: { ...process.env, HOME: home } }).on("close", (exitCode) =>
            resolve({ exitCode }),
          );
        }),
    };
    const writes = Array.from({ length: 8 }, (_, i) =>
      writeState(vm as never, "config.json", `{"n":${i}}`),
    );
    await expect(Promise.all(writes)).resolves.toBeDefined();
    expect(readFileSync(join(home, ".oparax", "config.json"), "utf8")).toMatch(/^\{"n":\d\}$/);
    expect(readdirSync(join(home, ".oparax"))).toEqual(["config.json"]);
  });
});
