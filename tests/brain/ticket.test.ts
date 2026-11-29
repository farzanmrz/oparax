import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { mintTicket, runtimeKey, verifyTicket } = await import("@/lib/agent/ticket");
const { previewToken } = await import("@/lib/computer/sandbox");

const SECRET = "a".repeat(32);
const USER = "11111111-1111-4111-8111-111111111111";
const BOT = "33333333-3333-4333-8333-333333333333";
const claims = {
  uid: USER,
  botId: BOT,
  mode: "bot" as const,
  scope: "session" as const,
  sessionId: "s-1",
};

function signed(payload: unknown, purpose: string) {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${data}.${createHmac("sha256", SECRET).update(`${purpose}${data}`).digest("base64url")}`;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-29T12:00:00Z"));
  vi.stubEnv("BOT_SESSION_SECRET", SECRET);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("tickets", () => {
  test("a minted ticket verifies to the claims it was minted with", () => {
    const { bearer, expiresAt } = mintTicket(claims);
    expect(verifyTicket(bearer)).toEqual({ ...claims, exp: expiresAt });
    expect(expiresAt - Date.now()).toBe(15 * 60_000);
  });

  test("a ticket is good until 15 minutes and refused 1 ms after", () => {
    const { bearer } = mintTicket(claims);
    vi.advanceTimersByTime(15 * 60_000 - 1);
    expect(verifyTicket(bearer)).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(verifyTicket(bearer)).toBeNull();
  });

  test("one changed character anywhere is refused", () => {
    const { bearer } = mintTicket(claims);
    for (const at of [0, Math.floor(bearer.length / 2), bearer.length - 1]) {
      const swapped = bearer[at] === "A" ? "B" : "A";
      expect(verifyTicket(bearer.slice(0, at) + swapped + bearer.slice(at + 1))).toBeNull();
    }
  });

  test("an extra segment, an empty value or a missing signature is refused", () => {
    const { bearer } = mintTicket(claims);
    expect(verifyTicket(`${bearer}.x`)).toBeNull();
    expect(verifyTicket(bearer.split(".")[0])).toBeNull();
    expect(verifyTicket("")).toBeNull();
    expect(verifyTicket(null)).toBeNull();
  });

  test("a validly signed ticket with an unknown claim is refused", () => {
    const exp = Date.now() + 60_000;
    expect(verifyTicket(signed({ ...claims, exp }, "ticket:"))).not.toBeNull();
    expect(verifyTicket(signed({ ...claims, exp, admin: true }, "ticket:"))).toBeNull();
  });

  test("a value signed for another purpose never verifies as a ticket", () => {
    const exp = Date.now() + 60_000;
    expect(verifyTicket(signed({ ...claims, exp }, "shot:"))).toBeNull();
    expect(verifyTicket(signed({ ...claims, exp }, ""))).toBeNull();
    const preview = previewToken(BOT, exp);
    expect(verifyTicket(preview)).toBeNull();
    expect(
      verifyTicket(
        `${Buffer.from(JSON.stringify({ ...claims, exp })).toString("base64url")}.${preview}`,
      ),
    ).toBeNull();
  });

  test("a short or unset secret throws instead of signing", () => {
    vi.stubEnv("BOT_SESSION_SECRET", "short");
    expect(() => mintTicket(claims)).toThrow();
    vi.stubEnv("BOT_SESSION_SECRET", "");
    expect(() => verifyTicket("a.b")).toThrow();
  });
});

describe("runtime key", () => {
  test("is local on localhost and environment plus branch on a deployment", () => {
    vi.stubEnv("VERCEL_ENV", "");
    expect(runtimeKey()).toBe("local");
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("VERCEL_GIT_COMMIT_REF", "beta");
    expect(runtimeKey()).toBe("preview:beta");
  });
});
