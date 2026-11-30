import { NextResponse } from "next/server";
import { routeUser } from "@/lib/owner";
import {
  addLogin,
  addLoginSchema,
  deleteLogin,
  deleteLoginSchema,
  ownedLoginId,
  replaceLoginSchema,
  replacePassword,
} from "@/lib/vault/logins";

// No answer from this route ever carries a password: only ok, an error code, or a new login's id.

function invalid() {
  return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });
}

function notFound() {
  return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
}

/** Connect apps: save a login. One login per site per account. */
export async function POST(request: Request) {
  const owner = await routeUser();
  if (owner instanceof NextResponse) return owner;
  const body = addLoginSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return invalid();
  const result = await addLogin(owner.user.id, body.data);
  return result.ok ? NextResponse.json(result) : invalid();
}

/** Connect apps: replace a login's password; every bot asks again afterwards. */
export async function PATCH(request: Request) {
  const owner = await routeUser();
  if (owner instanceof NextResponse) return owner;
  const body = replaceLoginSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return invalid();
  if (!(await ownedLoginId(owner, body.data.id))) return notFound();
  await replacePassword(owner.user.id, body.data.id, body.data.password);
  return NextResponse.json({ ok: true });
}

/** Connect apps: delete a login, its grants and its stored password. */
export async function DELETE(request: Request) {
  const owner = await routeUser();
  if (owner instanceof NextResponse) return owner;
  const body = deleteLoginSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return invalid();
  if (!(await ownedLoginId(owner, body.data.id))) return notFound();
  await deleteLogin(owner.user.id, body.data.id);
  return NextResponse.json({ ok: true });
}
