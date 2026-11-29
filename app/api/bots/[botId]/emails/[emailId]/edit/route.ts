import { NextResponse } from "next/server";
import { editEmail, editSchema, readBody, routeEmail } from "@/lib/mail/actions";

type Params = { params: Promise<{ botId: string; emailId: string }> };

/** Edit on a draft's card: the new subject and body at the version the card showed. */
export async function POST(request: Request, context: Params) {
  const owned = await routeEmail(context);
  if (owned instanceof NextResponse) return owned;
  const body = await readBody(request, editSchema);
  if (!body) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });

  if (!(await editEmail(owned, body))) {
    return NextResponse.json({ ok: false, error: "stale" }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}
