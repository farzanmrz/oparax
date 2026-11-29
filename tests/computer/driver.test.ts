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
    // Enter is pressed in one place, which rechecks the field first; both sign-in steps reach it
    // only after checking for a timeout.
    expect(lines.filter((line) => line.includes(".press('Enter')"))).toHaveLength(1);
    const enters = lines.filter((line) => line.includes("await pressEnter(page, "));
    expect(enters).toHaveLength(2);
    for (const line of enters) expect(line).toContain("cancelled() || !(await pressEnter(page, ");
    expect(DRIVER_CJS).toContain("await work;");
  });
});
