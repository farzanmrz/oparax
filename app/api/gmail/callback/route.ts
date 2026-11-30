import { type NextRequest, NextResponse } from "next/server";
import { appOrigin } from "@/lib/agent/ticket";
import { saveMailAccount } from "@/lib/mail/gmail-accounts";
import {
  CALLBACK_PATH,
  CONNECT_COOKIE,
  type ConnectOutcome,
  checkCallback,
  DONE_PATH,
  exchangeCode,
  revokeToken,
} from "@/lib/mail/gmail-oauth";
import { routeUser } from "@/lib/owner";

/** Every outcome lands on the same fixed page; the cookie is spent whatever happened. */
function done(outcome: ConnectOutcome): NextResponse {
  const response = NextResponse.redirect(new URL(`${DONE_PATH}?gmail=${outcome}`, appOrigin()));
  response.cookies.set(CONNECT_COOKIE, "", { path: CALLBACK_PATH, maxAge: 0 });
  return response;
}

/**
 * Google's redirect back after the owner signed in. The state and the cookie must both be ours,
 * carry the same nonce and name the user signed in now; only then is the code exchanged with
 * the PKCE verifier, and the verified address in the ID token is the one stored.
 */
export async function GET(request: NextRequest) {
  const owner = await routeUser();
  if (owner instanceof NextResponse) return done("failed");
  const params = request.nextUrl.searchParams;
  const verifier = checkCallback({
    userId: owner.user.id,
    state: params.get("state"),
    cookie: request.cookies.get(CONNECT_COOKIE)?.value,
  });
  if (!verifier) return done("failed");
  if (params.get("error")) return done("denied");
  const code = params.get("code");
  if (!code || code.length > 2000) return done("failed");

  const exchanged = await exchangeCode(code, verifier);
  if (!exchanged.ok) {
    if (exchanged.token) await revokeToken(exchanged.token);
    return done(exchanged.error);
  }
  await saveMailAccount(owner.user.id, exchanged.address, exchanged.refreshToken);
  return done("connected");
}
