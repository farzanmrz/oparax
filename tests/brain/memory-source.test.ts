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
const stored = { sells: "", buyers: "", proof: "", voice: "" };
const saveMemory = vi.fn();
vi.mock("@/lib/memory/memory", () => ({
  MEMORY_LIMITS: { sells: 300, buyers: 300, proof: 300, voice: 300 },
  readMemory: async () => ({ version: 1, doneAt: null, memory: { ...stored } }),
  saveMemory: (...a: unknown[]) => saveMemory(...a),
}));

const module = await import("@/agent/tools/save_business_memory");
type Tool = { execute: (input: unknown, ctx: unknown) => Promise<unknown> };
const resolve = (calls: Call[]) =>
  (module.default as unknown as Record<symbol, (ctx: unknown) => Tool>)[Symbol.for("eve.dynamic")]({
    view: { calls },
    turn: { id: "t-2" },
  });

beforeEach(() => {
  track.mockReset();
  saveMemory.mockReset().mockResolvedValue({ ok: true });
  Object.assign(stored, { sells: "", buyers: "", proof: "", voice: "" });
});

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

describe("what a website may write into the business memory", () => {
  const website = [{ name: "read_website", turnId: "t-2" }];

  test("it fills what they sell and who buys it while those are empty", async () => {
    await resolve(website).execute({ sells: "Leather goods", buyers: "Retailers" }, {});
    expect(saveMemory).toHaveBeenCalledWith(
      "u",
      { sells: "Leather goods", buyers: "Retailers" },
      1,
    );
  });

  test("it never replaces the owner's answer for either, and still saves the rest", async () => {
    Object.assign(stored, { sells: "Ladies footwear", buyers: "Any buyer" });
    const answer = await resolve(website).execute(
      { sells: "Leather, shoes and footwear", buyers: "Everyone", proof: "Own tanneries" },
      {},
    );
    expect(saveMemory).toHaveBeenCalledWith("u", { proof: "Own tanneries" }, 1);
    expect((answer as { text: string }).text).toContain("Not changed: sells and buyers");
  });

  test("a save that would only replace the owner's answer is refused and nothing is written", async () => {
    Object.assign(stored, { sells: "Ladies footwear" });
    const answer = await resolve(website).execute({ sells: "Leather, shoes and footwear" }, {});
    expect(saveMemory).not.toHaveBeenCalled();
    expect(answer).toMatch(/^REFUSED: sells already hold/);
  });

  test("the owner's own later answer does replace it", async () => {
    Object.assign(stored, { sells: "Ladies footwear" });
    await resolve([]).execute({ sells: "All leather footwear" }, {});
    expect(saveMemory).toHaveBeenCalledWith("u", { sells: "All leather footwear" }, 1);
  });
});
