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

  test("the sign-in checks for a timeout before every Enter and waits for the fill to stop", () => {
    const lines = DRIVER_CJS.split("\n");
    const enters = lines.flatMap((line, i) => (line.includes(".press('Enter')") ? [i] : []));
    expect(enters.length).toBe(2);
    for (const i of enters) expect(lines[i - 1].trim()).toBe("if (cancelled()) return 'failed';");
    expect(DRIVER_CJS).toContain("await work;");
  });
});
