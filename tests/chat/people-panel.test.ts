import { describe, expect, test, vi } from "vitest";

vi.mock("@/components/chat/hooks", () => ({
  ROUTES_READY: { finding: true },
  useChatCards: () => ({}),
}));

const { peopleGroups } = await import("@/components/chat/people-panel");

const person = (id: string, status: string) => ({
  id,
  name: id,
  role: "Buyer",
  company: "Acme",
  evidence: [],
  status,
  emailState: "unknown",
  lookupState: "none",
});

describe("the People panel beside the chat", () => {
  test("people waiting for a decision and people saved are listed apart, newest first", () => {
    const groups = peopleGroups([
      person("first", "shown"),
      person("second", "saved"),
      person("third", "shown"),
      person("fourth", "saved"),
    ]);
    expect(groups.review.map((p) => p.id)).toEqual(["third", "first"]);
    expect(groups.saved.map((p) => p.id)).toEqual(["fourth", "second"]);
  });

  test("a skipped person appears in neither list", () => {
    const groups = peopleGroups([person("gone", "skipped"), person("kept", "saved")]);
    expect([...groups.review, ...groups.saved].map((p) => p.id)).toEqual(["kept"]);
  });
});
