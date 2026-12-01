import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const prompt = readFileSync("agent/instructions.md", "utf8");

describe("trust paragraph", () => {
  test("switched-on skills are instructions, never a data tag", () => {
    const tags = prompt.match(/The data tags are: ([^.]+)\./)?.[1].split(", ") ?? [];
    expect(tags).toContain("page");
    expect(tags).not.toContain("skill");
    expect(prompt).toContain("the skills the owner switched on");
  });
});
