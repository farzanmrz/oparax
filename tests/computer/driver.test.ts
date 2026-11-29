import { Script } from "node:vm";
import { describe, expect, test } from "vitest";
import { DRIVER_CJS } from "@/lib/computer/runtime/driver";

describe("the computer's browser driver", () => {
  test("is a script Node can compile", () => {
    expect(() => new Script(DRIVER_CJS, { filename: "driver.cjs" })).not.toThrow();
  });

  test("a new tab the page asks for is opened by the driver under the guard", () => {
    expect(DRIVER_CJS).toContain("popups = await catchPopups(page);");
    expect(DRIVER_CJS).toContain("const watch = await guard(tab, approved);");
    expect(DRIVER_CJS.indexOf("await guard(tab, approved)")).toBeLessThan(
      DRIVER_CJS.indexOf("await tab.goto(url"),
    );
  });
});
