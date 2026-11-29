import { describe, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/middleware", () => ({ updateSession: () => null }));

const { config } = await import("@/proxy");
const matcher = new RegExp(`^${config.matcher[0]}$`);

describe("the session refresh", () => {
  test.each([
    "/eve/v1/session",
    "/eve/v1/session/abc/stream",
    "/api/jobs/tick",
    "/api/jobs/mail",
    "/api/hooks/open/mail",
    "/api/mail/webhook",
  ])("skips %s", (path) => {
    expect(matcher.test(path)).toBe(false);
  });

  test.each([
    "/bots",
    "/bots/33333333-3333-4333-8333-333333333333",
    "/api/bots/x/state",
    "/apps",
    "/login",
  ])("runs on %s", (path) => {
    expect(matcher.test(path)).toBe(true);
  });
});
