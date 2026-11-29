import { describe, expect, test } from "vitest";
import { previewAnswer } from "@/components/chat/computer-panel";

describe("the small computer preview", () => {
  test("a JPEG replaces the picture", () => {
    expect(previewAnswer(200, "image/jpeg")).toBe("show");
  });

  test("204, asleep or a sign-in being typed, shows a plain blank frame", () => {
    expect(previewAnswer(204, null)).toBe("blank");
  });

  test("a failure or anything that is not a JPEG keeps the last frame", () => {
    expect(previewAnswer(500, "text/html")).toBe("keep");
    expect(previewAnswer(200, "text/html")).toBe("keep");
    expect(previewAnswer(401, "application/json")).toBe("keep");
  });
});
