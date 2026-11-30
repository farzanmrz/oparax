import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

// A screen-reader-only label is absolutely positioned. Inside a scrolling panel that is not itself
// positioned, it is laid out against the page instead, far below the window, and the whole page
// becomes scrollable into a blank band (measured: a 1500px page in an 800px window). Every
// scrolling panel in the app's own screens is therefore positioned. A dialog's content is fixed.
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return /components\/(ui|ai-elements)$/.test(path) ? [] : sources(path);
    }
    return path.endsWith(".tsx") ? [path] : [];
  });
}

describe("scrolling panels", () => {
  test("each one is positioned, so a hidden label inside cannot stretch the page", () => {
    const unpositioned: string[] = [];
    for (const file of [...sources("app"), ...sources("components")]) {
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, index) => {
          if (!/overflow-(y-)?auto/.test(line) || line.includes("DialogContent")) return;
          if (!/\b(relative|fixed|absolute|sticky)\b/.test(line)) {
            unpositioned.push(`${file}:${index + 1}`);
          }
        });
    }
    expect(unpositioned).toEqual([]);
  });
});
