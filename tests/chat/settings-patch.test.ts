import { describe, expect, test } from "vitest";
import { canSave, settingsPatch } from "@/components/bot/instructions-panel";

const opened = {
  name: "Scout",
  senderName: "Sam",
  instructions: "Find CTOs.",
  trust: "auto" as const,
  skills: ["a"],
};

describe("saving the bot's settings", () => {
  test("an untouched toggle changed elsewhere since opening is not written back", () => {
    // Opened on auto; the owner switched to ask in another tab; this panel only edits instructions.
    const live = { ...opened, trust: "ask" as const };
    const edited = { ...opened, instructions: "Find CFOs." };
    expect(settingsPatch(opened, edited, live)).toEqual({
      fields: { instructions: "Find CFOs." },
      skills: null,
    });
  });

  test("only the owner's own skill switches change the live list", () => {
    const live = { ...opened, skills: ["a", "b"] };
    const edited = { ...opened, skills: ["a", "c"] };
    expect(settingsPatch(opened, edited, live).skills).toEqual(["a", "b", "c"]);
    expect(settingsPatch(opened, { ...opened, skills: [] }, live).skills).toEqual(["b"]);
  });

  test("nothing changed saves nothing", () => {
    expect(settingsPatch(opened, opened, { ...opened, name: "Other" })).toEqual({
      fields: null,
      skills: null,
    });
  });
});

describe("when Save is offered", () => {
  test("not while an existing sender name is cleared", () => {
    expect(canSave("Scout", "", "Sam")).toBe(false);
    expect(canSave("Scout", "   ", "Sam")).toBe(false);
  });

  test("with a sender name, or with none when the bot never had one", () => {
    expect(canSave("Scout", "Sam Lee", "Sam")).toBe(true);
    expect(canSave("Scout", "", null)).toBe(true);
  });

  test("not without the bot's name", () => {
    expect(canSave(" ", "Sam", "Sam")).toBe(false);
  });
});
