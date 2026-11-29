import { NextResponse } from "next/server";
import { readBody, routeEmail, versionSchema } from "@/lib/mail/actions";
import { sendEmail } from "@/lib/mail/send";

type Params = { params: Promise<{ botId: string; emailId: string }> };

/** Send on the email card, and Retry on a failed one: a new attempt at the same version (S13). */
export async function POST(request: Request, context: Params) {
  const owned = await routeEmail(context);
  if (owned instanceof NextResponse) return owned;
  const body = await readBody(request, versionSchema);
  if (!body) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });

  const result = await sendEmail({
    emailId: owned.email.id,
    botId: owned.bot.id,
    userId: owned.user.id,
    version: body.version,
    by: "owner",
  });
  return NextResponse.json(result, { status: result.ok ? 200 : 409 });
}
