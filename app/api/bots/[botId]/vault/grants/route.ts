import { NextResponse } from "next/server";
import { z } from "zod";
import { routeBot } from "@/lib/owner";
import { setGrant } from "@/lib/vault/grants";
import { ownedLoginId } from "@/lib/vault/logins";

type Params = { params: Promise<{ botId: string }> };

const bodySchema = z.object({ loginId: z.uuid(), allowed: z.boolean() }).strict();

/**
 * Always allow, for this bot and this login only: the instructions panel's switch, and the
 * approval dialog's Always allow after the approval itself was accepted.
 */
export async function PUT(request: Request, { params }: Params) {
  const owned = await routeBot((await params).botId);
  if (owned instanceof NextResponse) return owned;
  if (owned.bot.deleting_at) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });
  if (!(await ownedLoginId(owned, body.data.loginId))) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }
  await setGrant(owned.user.id, owned.bot.id, body.data.loginId, body.data.allowed);
  return NextResponse.json({ ok: true });
}
