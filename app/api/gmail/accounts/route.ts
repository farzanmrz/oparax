import { NextResponse } from "next/server";
import { z } from "zod";
import {
  accountIdSchema,
  disconnectMailAccount,
  ownedMailAccount,
} from "@/lib/mail/gmail-accounts";
import { routeUser } from "@/lib/owner";

const bodySchema = z.object({ id: accountIdSchema }).strict();

/** Connect apps: disconnect one Gmail account and delete its stored token. */
export async function DELETE(request: Request) {
  const owner = await routeUser();
  if (owner instanceof NextResponse) return owner;
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });
  if (!(await ownedMailAccount(owner, body.data.id))) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }
  await disconnectMailAccount(owner.user.id, body.data.id);
  return NextResponse.json({ ok: true });
}
