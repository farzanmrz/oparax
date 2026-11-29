import { describe, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/site-origin", () => ({ getSiteOrigin: async () => "https://oparax.ai" }));

const { safeAuthDestination } = await import("@/lib/validation");
const { signedInDestination } = await import("@/lib/auth/oauth");

const BOT = "33333333-3333-4333-8333-333333333333";

describe("where sign-in may send someone", () => {
  test.each([
    "/bots",
    `/bots/${BOT}`,
    `/bots/${BOT}/computer`,
    "/apps",
    "/welcome",
    "/privacy",
    "/terms",
  ])("%s is allowed", (path) => {
    expect(safeAuthDestination(path)).toBe(path);
    expect(signedInDestination(path)).toBe(path);
  });

  test("a query or fragment is dropped from an allowed route", () => {
    expect(safeAuthDestination("/bots?x=1#y")).toBe("/bots");
  });

  test.each([
    "https://evil.com/bots",
    "//evil.com",
    "/%2F%2Fevil.com",
    "/\\evil.com",
    "/%5Cevil.com",
    "/bots/not-a-uuid",
    `/bots/${BOT}/settings`,
    "/onboarding",
    "/admin",
    "/login",
    "bots",
    "",
    null,
    42,
  ])("%s is refused and sign-in goes to the roster", (value) => {
    expect(safeAuthDestination(value)).toBeNull();
    expect(signedInDestination(value)).toBe("/bots");
  });
});
