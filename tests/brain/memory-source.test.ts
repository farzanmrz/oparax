import { beforeEach, describe, expect, test, vi } from "vitest";

const track = vi.fn();
type Call = { name: string; turnId: string };
vi.mock("eve/events", () => ({
  calls: (view: { calls: Call[] }, filter: { name: string; turnId?: string }) =>
    view.calls.filter((call) => call.name === filter.name && call.turnId === filter.turnId),
}));
vi.mock("@/lib/analytics/events", () => ({ track: (...a: unknown[]) => track(...a) }));
vi.mock("@/lib/agent/ctx", () => ({
  modeOf: () => "memory",
  memoryOf: async () => ({ userId: "u" }),
}));
vi.mock("@/lib/memory/memory", () => ({
  MEMORY_LIMITS: { sells: 300, buyers: 300, proof: 300, voice: 300 },
  readMemory: async () => ({ version: 1, doneAt: null }),
  saveMemory: async () => ({ ok: true }),
}));

const module = await import("@/agent/tools/save_business_memory");
type Tool = { execute: (input: unknown, ctx: unknown) => Promise<unknown> };
const resolve = (calls: Call[]) =>
  (module.default as unknown as Record<symbol, (ctx: unknown) => Tool>)[Symbol.for("eve.dynamic")]({
    view: { calls },
    turn: { id: "t-2" },
  });

beforeEach(() => track.mockReset());

describe("where a business memory save came from", () => {
  test("a turn that read the owner's website records website", async () => {
    await resolve([{ name: "read_website", turnId: "t-2" }]).execute({ sells: "CRM" }, {});
    expect(track).toHaveBeenCalledWith("memory_saved", { source: "website" }, "u");
  });

  test("a turn that read no website, even after an earlier one did, records typed", async () => {
    await resolve([{ name: "read_website", turnId: "t-1" }]).execute({ sells: "CRM" }, {});
    expect(track).toHaveBeenCalledWith("memory_saved", { source: "typed" }, "u");
  });
});
