import { NextResponse } from "next/server";
import { discardEmail, readBody, routeEmail, versionSchema } from "@/lib/mail/actions";

type Params = { params: Promise<{ botId: string; emailId: string }> };

/** Discard on a draft's or a failed email's card. */
export async function POST(request: Request, context: Params) {
  const owned = await routeEmail(context);
  if (owned instanceof NextResponse) return owned;
  const body = await readBody(request, versionSchema);
  if (!body) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });

  if (!(await discardEmail(owned, body.version))) {
    return NextResponse.json({ ok: false, error: "stale" }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}
