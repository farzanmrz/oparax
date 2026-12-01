import { describe, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

const { loginDecision } = await import("@/lib/vault/grants");

describe("what the owner decided on a sign-in approval", () => {
  test("Allow once, Always allow and Deny are each counted as themselves", () => {
    expect(loginDecision("accepted", false)).toBe("once");
    expect(loginDecision("accepted", true)).toBe("always");
    expect(loginDecision("declined", false)).toBe("deny");
    expect(loginDecision("declined", true)).toBe("deny");
  });
});
