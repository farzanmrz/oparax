import { NextResponse } from "next/server";
import { allowAlways, readBody, routeEmail, versionSchema } from "@/lib/mail/actions";
import { sendEmail } from "@/lib/mail/send";

type Params = { params: Promise<{ botId: string; emailId: string }> };

/** Always allow on a draft's card: the bot sends on its own from now on, starting with this one. */
export async function POST(request: Request, context: Params) {
  const owned = await routeEmail(context);
  if (owned instanceof NextResponse) return owned;
  const body = await readBody(request, versionSchema);
  if (!body) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });

  if (!(await allowAlways(owned, body.version))) {
    return NextResponse.json({ ok: false, error: "stale" }, { status: 409 });
  }
  const result = await sendEmail({
    emailId: owned.email.id,
    botId: owned.bot.id,
    userId: owned.user.id,
    version: body.version,
    by: "owner",
  });
  return NextResponse.json(result, { status: result.ok ? 200 : 409 });
}
