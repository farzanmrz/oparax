import "server-only";

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { appOrigin } from "@/lib/agent/ticket";
import { GMAIL_CONNECT_MINUTES } from "@/lib/limits";
import { GMAIL_SCOPES } from "@/lib/mail/gmail";

// Connecting a Gmail account with Google sign-in (OAuth 2.0 for web servers, with PKCE). The
// `state` is signed and names the signed-in user; the PKCE verifier and the same nonce wait in a
// signed, httpOnly cookie that the callback clears, so each start can finish once, in the browser
// that began it, for the user who began it.

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
/** Google's two spellings of its issuer (developers.google.com/identity/openid-connect). */
const ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);
const TIMEOUT_MS = 16_000;

export const CALLBACK_PATH = "/api/gmail/callback";
export const CONNECT_COOKIE = "oparax_gmail_connect";
/** Where every connect ends, fixed: never taken from a query parameter. */
export const DONE_PATH = "/apps";

export type ConnectOutcome = "connected" | "denied" | "scopes" | "failed";

function clientConfig(): { id: string; secret: string } {
  const id = process.env.GOOGLE_GMAIL_CLIENT_ID;
  const secret = process.env.GOOGLE_GMAIL_CLIENT_SECRET;
  if (!id || !secret) throw new Error("gmail: GOOGLE_GMAIL_CLIENT_ID is not set");
  return { id, secret };
}

function mac(purpose: string, data: string): string {
  const secret = process.env.BOT_SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("gmail: BOT_SESSION_SECRET is not set");
  // The purpose keeps a state from ever verifying as a cookie, a ticket or any other signed value.
  return createHmac("sha256", secret).update(`${purpose}:${data}`).digest("base64url");
}

function sign(purpose: string, value: unknown): string {
  const data = Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${data}.${mac(purpose, data)}`;
}

function verify<T>(
  purpose: string,
  signed: string | null | undefined,
  schema: z.ZodType<T>,
): T | null {
  if (!signed || signed.length > 2000) return null;
  const [data, signature, extra] = signed.split(".");
  if (!data || !signature || extra !== undefined) return null;
  const expected = Buffer.from(mac(purpose, data));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(Buffer.from(data, "base64url").toString()));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const stateSchema = z
  .object({ uid: z.uuid(), nonce: z.string().min(32).max(100), exp: z.number().int() })
  .strict();
const cookieSchema = stateSchema
  .extend({ verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/) })
  .strict();

/** The PKCE S256 challenge of a verifier (RFC 7636). */
export function challengeOf(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

/** The Google address to send the owner to, and the cookie that must come back with them. */
export function startConnect(userId: string): { url: string; cookie: string } {
  const { id } = clientConfig();
  const nonce = randomBytes(32).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const exp = Date.now() + GMAIL_CONNECT_MINUTES * 60_000;
  const params = new URLSearchParams({
    client_id: id,
    redirect_uri: `${appOrigin()}${CALLBACK_PATH}`,
    response_type: "code",
    scope: GMAIL_SCOPES.join(" "),
    access_type: "offline",
    // Consent brings a refresh token every time; the account chooser lets a second Gmail connect.
    prompt: "consent select_account",
    state: sign("gmail-state", { uid: userId, nonce, exp }),
    code_challenge: challengeOf(verifier),
    code_challenge_method: "S256",
  });
  return {
    url: `${AUTH_URL}?${params}`,
    cookie: sign("gmail-cookie", { uid: userId, nonce, exp, verifier }),
  };
}

/**
 * The callback's checks: the state is ours and unexpired, the cookie is ours and carries the same
 * nonce, and both name the user signed in now. Answers the PKCE verifier, or null.
 */
export function checkCallback(input: {
  userId: string;
  state: string | null;
  cookie: string | null | undefined;
}): string | null {
  const state = verify("gmail-state", input.state, stateSchema);
  const cookie = verify("gmail-cookie", input.cookie, cookieSchema);
  if (!state || !cookie) return null;
  const now = Date.now();
  if (state.exp <= now || cookie.exp <= now) return null;
  const sameNonce =
    state.nonce.length === cookie.nonce.length &&
    timingSafeEqual(Buffer.from(state.nonce), Buffer.from(cookie.nonce));
  if (!sameNonce || state.uid !== input.userId || cookie.uid !== input.userId) return null;
  return cookie.verifier;
}

const tokenSchema = z
  .object({
    access_token: z.string().min(1).max(4000),
    refresh_token: z.string().min(1).max(4000).optional(),
    scope: z.string().max(2000),
    id_token: z.string().min(1).max(8000),
  })
  .loose();

const claimsSchema = z
  .object({
    iss: z.string(),
    aud: z.string(),
    exp: z.number(),
    email: z.string().email().max(320),
    email_verified: z.boolean(),
  })
  .loose();

/**
 * The verified address in the ID token. It came straight from Google's token endpoint over HTTPS,
 * which Google says needs no signature check; issuer, audience, expiry and verification still are.
 */
export function verifiedEmail(idToken: string, clientId: string): string | null {
  const payload = idToken.split(".")[1];
  if (!payload) return null;
  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString());
  } catch {
    return null;
  }
  const parsed = claimsSchema.safeParse(claims);
  if (!parsed.success) return null;
  const { iss, aud, exp, email, email_verified } = parsed.data;
  if (!ISSUERS.has(iss) || aud !== clientId || exp * 1000 <= Date.now() || !email_verified) {
    return null;
  }
  return email.toLowerCase();
}

/** Both Gmail scopes were granted: Google lets the owner untick either on the consent screen. */
export function hasGmailScopes(scope: string): boolean {
  const granted = new Set(scope.split(/\s+/));
  return GMAIL_SCOPES.filter((s) => s.startsWith("https://")).every((s) => granted.has(s));
}

/**
 * The code for tokens. Answers the refresh token and the verified address, or why not, with any
 * token Google gave so the caller can revoke the grant it will not keep. The refresh token is
 * handed straight to the vault write.
 */
export async function exchangeCode(
  code: string,
  verifier: string,
): Promise<
  | { ok: true; refreshToken: string; address: string }
  | { ok: false; error: "scopes" | "failed"; token?: string }
> {
  const { id, secret } = clientConfig();
  let response: Response;
  try {
    response = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: id,
        client_secret: secret,
        redirect_uri: `${appOrigin()}${CALLBACK_PATH}`,
        grant_type: "authorization_code",
        code_verifier: verifier,
      }),
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { ok: false, error: "failed" };
  }
  if (!response.ok) return { ok: false, error: "failed" };
  const parsed = tokenSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) return { ok: false, error: "failed" };
  const tokens = parsed.data;
  const granted = tokens.refresh_token ?? tokens.access_token;
  if (!hasGmailScopes(tokens.scope)) return { ok: false, error: "scopes", token: granted };
  const address = verifiedEmail(tokens.id_token, id);
  if (!tokens.refresh_token || !address) return { ok: false, error: "failed", token: granted };
  return { ok: true, refreshToken: tokens.refresh_token, address };
}

/** Ends the grant at Google. Best effort: a failure leaves only a token Oparax no longer keeps. */
export async function revokeToken(token: string): Promise<void> {
  await fetch("https://oauth2.googleapis.com/revoke", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }),
    cache: "no-store",
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => undefined);
}
