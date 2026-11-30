import { describe, expect, test, vi } from "vitest";

const files: Record<string, string> = {};
vi.mock("@/lib/computer/sandbox", () => ({
  digest: (value: string) => `d-${value.length}`,
  writeState: async (_vm: unknown, file: string, content: string) => {
    files[file] = content;
  },
}));

const { makeGrant, markEpoch } = await import("@/lib/computer/grant");

describe("grants inside the computer", () => {
  test("a control grant carries its move's epoch; observe and fill grants do not", async () => {
    await makeGrant({} as never, "control", 7);
    expect(JSON.parse(files["grants/d-43"])).toMatchObject({ kind: "control", epoch: 7 });
    await makeGrant({} as never, "observe");
    expect(JSON.parse(files["grants/d-43"])).not.toHaveProperty("epoch");
  });

  test("a control move writes an empty file named by its epoch", async () => {
    await markEpoch({} as never, 8);
    expect(files["epochs/8"]).toBe("");
  });
});
