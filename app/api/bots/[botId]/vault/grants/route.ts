import { NextResponse } from "next/server";
import { z } from "zod";
import { routeBot } from "@/lib/owner";
import { setGrant } from "@/lib/vault/grants";
import { ownedLoginId, readLogin } from "@/lib/vault/logins";

type Params = { params: Promise<{ botId: string }> };

const bodySchema = z
  .object({ loginId: z.uuid(), allowed: z.boolean(), version: z.number().int().optional() })
  .strict();

const changed = () => NextResponse.json({ ok: false, error: "loginChanged" }, { status: 409 });

/**
 * Always allow, for this bot and this login only: the instructions panel's switch (no version),
 * and the approval dialog's Always allow before it approves, carrying the login version the
 * request named so a replaced password is never allowed by an older popup.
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
  const { loginId, allowed, version } = body.data;
  const current = async () => (await readLogin(owned.user.id, loginId))?.version === version;
  if (version !== undefined && !(await current())) return changed();
  await setGrant(owned.user.id, owned.bot.id, loginId, allowed);
  // A replacement between the check and the write would leave the grant on the new password.
  if (version !== undefined && allowed && !(await current())) {
    await setGrant(owned.user.id, owned.bot.id, loginId, false);
    return changed();
  }
  return NextResponse.json({ ok: true });
}
