import { Script } from "node:vm";
import { describe, expect, test } from "vitest";
import { PROXY_CJS } from "@/lib/computer/runtime/proxy";

describe("the computer's proxy", () => {
  test("is a script Node can compile", () => {
    expect(() => new Script(PROXY_CJS, { filename: "proxy.cjs" })).not.toThrow();
  });
});
