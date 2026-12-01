import { NextResponse } from "next/server";
import { z } from "zod";
import { routeUser } from "@/lib/owner";
import { clearKey, keySchema, saveKey } from "@/lib/rocketreach/key";

const bodySchema = z.object({ key: keySchema }).strict();

/** Connect apps: connect or replace the RocketReach key. The key is never sent back. */
export async function PUT(request: Request) {
  const owner = await routeUser();
  if (owner instanceof NextResponse) return owner;
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });

  const result = await saveKey(owner.user.id, body.data.key);
  if (result.ok) return NextResponse.json({ ok: true });
  return NextResponse.json(result, { status: result.error === "invalid" ? 400 : 502 });
}

/** Connect apps: disconnect RocketReach and delete the stored key. */
export async function DELETE() {
  const owner = await routeUser();
  if (owner instanceof NextResponse) return owner;
  await clearKey(owner.user.id);
  return NextResponse.json({ ok: true });
}
