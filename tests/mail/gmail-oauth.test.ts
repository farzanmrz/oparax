import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fakeGoogle } from "../fakes/google";

const { challengeOf, checkCallback, exchangeCode, hasGmailScopes, startConnect, verifiedEmail } =
  await import("@/lib/mail/gmail-oauth");

const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const CLIENT = "client-1.apps.googleusercontent.com";
const SEND = "https://www.googleapis.com/auth/gmail.send";
const READ = "https://www.googleapis.com/auth/gmail.readonly";

function idToken(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "RS256" })}.${part({
    iss: "https://accounts.google.com",
    aud: CLIENT,
    exp: Math.floor(Date.now() / 1000) + 3600,
    email: "Sam@Gmail.com",
    email_verified: true,
    ...claims,
  })}.signature`;
}

/** The pieces one start hands out: the state in Google's URL and the cookie for the browser. */
function start(userId = USER) {
  const { url, cookie } = startConnect(userId);
  const params = new URL(url).searchParams;
  return { params, cookie, state: params.get("state") };
}

let google: ReturnType<typeof fakeGoogle>;

beforeEach(() => {
  vi.stubEnv("GOOGLE_GMAIL_CLIENT_ID", CLIENT);
  vi.stubEnv("GOOGLE_GMAIL_CLIENT_SECRET", "secret-1");
  vi.stubEnv("BOT_SESSION_SECRET", "s".repeat(40));
  vi.stubEnv("APP_ORIGIN", "https://beta.oparax.ai");
  google = fakeGoogle();
  vi.stubGlobal("fetch", google.fetch);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("starting a connect", () => {
  test("asks Google for exactly the four scopes, offline, with consent and PKCE", () => {
    const { params, cookie } = start();
    expect(params.get("scope")?.split(" ")).toEqual(["openid", "email", SEND, READ]);
    expect(params.get("access_type")).toBe("offline");
    expect(params.get("prompt")).toContain("consent");
    expect(params.get("redirect_uri")).toBe("https://beta.oparax.ai/api/gmail/callback");
    expect(params.get("code_challenge_method")).toBe("S256");
    // The challenge is the S256 of the verifier the cookie carries back.
    const verifier = checkCallback({ userId: USER, state: params.get("state"), cookie });
    expect(verifier).toBeTruthy();
    expect(params.get("code_challenge")).toBe(challengeOf(verifier ?? ""));
  });
});

describe("the callback's checks", () => {
  test("the same user, state and cookie of one start pass", () => {
    const { state, cookie } = start();
    expect(checkCallback({ userId: USER, state, cookie })).toMatch(/^[A-Za-z0-9_-]{43,}$/);
  });

  test("another signed-in user is refused", () => {
    const { state, cookie } = start();
    expect(checkCallback({ userId: OTHER, state, cookie })).toBeNull();
  });

  test("a state from another start, or with no cookie, is refused", () => {
    const first = start();
    const second = start();
    expect(checkCallback({ userId: USER, state: first.state, cookie: second.cookie })).toBeNull();
    expect(checkCallback({ userId: USER, state: first.state, cookie: undefined })).toBeNull();
  });

  test("a changed state or cookie is refused", () => {
    const { state, cookie } = start();
    const [data, signature] = (state ?? "").split(".");
    const forged = `${Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(data, "base64url").toString()), uid: OTHER }),
    ).toString("base64url")}.${signature}`;
    expect(checkCallback({ userId: OTHER, state: forged, cookie })).toBeNull();
    // A cookie never verifies as a state, though both are signed with the same secret.
    expect(checkCallback({ userId: USER, state: cookie, cookie })).toBeNull();
  });

  test("an expired start is refused", () => {
    vi.useFakeTimers();
    const { state, cookie } = start();
    vi.advanceTimersByTime(11 * 60_000);
    expect(checkCallback({ userId: USER, state, cookie })).toBeNull();
  });
});

describe("the ID token's address", () => {
  test("the verified address is stored, lowercased", () => {
    expect(verifiedEmail(idToken({}), CLIENT)).toBe("sam@gmail.com");
  });

  test("an unverified address, another audience, issuer or an expired token gives none", () => {
    expect(verifiedEmail(idToken({ email_verified: false }), CLIENT)).toBeNull();
    expect(verifiedEmail(idToken({ aud: "someone-else" }), CLIENT)).toBeNull();
    expect(verifiedEmail(idToken({ iss: "https://evil.example" }), CLIENT)).toBeNull();
    expect(verifiedEmail(idToken({ exp: 1 }), CLIENT)).toBeNull();
  });
});

describe("exchanging the code", () => {
  test("sends the PKCE verifier and answers the refresh token and the address", async () => {
    google.answerToken(200, {
      access_token: "a",
      refresh_token: "r-1",
      scope: `openid email ${SEND} ${READ}`,
      id_token: idToken({}),
    });
    expect(await exchangeCode("code-1", "v".repeat(43))).toEqual({
      ok: true,
      refreshToken: "r-1",
      address: "sam@gmail.com",
    });
    const body = new URLSearchParams(String(google.fetch.mock.calls[0][1]?.body));
    expect(body.get("code_verifier")).toBe("v".repeat(43));
    expect(body.get("redirect_uri")).toBe("https://beta.oparax.ai/api/gmail/callback");
  });

  test("a Gmail permission the owner unticked is refused, with the token to revoke", async () => {
    google.answerToken(200, {
      access_token: "a",
      refresh_token: "r-1",
      scope: `openid email ${SEND}`,
      id_token: idToken({}),
    });
    expect(await exchangeCode("code-1", "v".repeat(43))).toEqual({
      ok: false,
      error: "scopes",
      token: "r-1",
    });
    expect(hasGmailScopes(`${READ} ${SEND}`)).toBe(true);
  });

  test("Google refusing the code fails", async () => {
    google.answerToken(400, { error: "invalid_grant" });
    expect(await exchangeCode("code-1", "v".repeat(43))).toEqual({ ok: false, error: "failed" });
  });
});
