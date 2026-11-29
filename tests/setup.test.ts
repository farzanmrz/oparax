import { expect, test } from "vitest";
import { cn } from "@/lib/utils";

test("the test runner resolves the project's @/ imports", () => {
  expect(cn("a", false && "b", "c")).toBe("a c");
});
