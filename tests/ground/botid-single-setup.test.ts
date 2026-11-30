import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

// BotID's two client setups each hold their own challenge and each wrap fetch. Mounted together,
// the challenge script answers only one of them, so every protected request waits forever on the
// other: the first setup chat stayed on "Connecting" and the + button never answered.
describe("the browser's bot protection", () => {
  test("is set up once, in instrumentation-client.ts", () => {
    expect(read("instrumentation-client.ts")).toContain("initBotId(");
  });

  test("is not mounted a second time in the root layout", () => {
    expect(read("app/layout.tsx")).not.toContain("botid/client");
  });
});
