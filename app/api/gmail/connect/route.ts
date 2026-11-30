import { NextResponse } from "next/server";
import { appOrigin } from "@/lib/agent/ticket";
import { GMAIL_CONNECT_MINUTES } from "@/lib/limits";
import { CALLBACK_PATH, CONNECT_COOKIE, startConnect } from "@/lib/mail/gmail-oauth";
import { routeUser } from "@/lib/owner";

/** Connect a Gmail account: sends the signed-in owner to Google's sign-in, once per press. */
export async function GET() {
  const owner = await routeUser();
  if (owner instanceof NextResponse) return NextResponse.redirect(new URL("/login", appOrigin()));
  const { url, cookie } = startConnect(owner.user.id);
  const response = NextResponse.redirect(url);
  response.cookies.set(CONNECT_COOKIE, cookie, {
    httpOnly: true,
    secure: appOrigin().startsWith("https:"),
    // Google's redirect back is a top-level GET, which a Lax cookie rides on.
    sameSite: "lax",
    path: CALLBACK_PATH,
    maxAge: GMAIL_CONNECT_MINUTES * 60,
  });
  return response;
}
