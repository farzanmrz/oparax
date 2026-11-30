import { NextResponse } from "next/server";
import { z } from "zod";
import { track } from "@/lib/analytics/events";
import { type Owner, routeUser } from "@/lib/owner";
import { skillInputSchema } from "@/lib/skills/skills";
import { createAdminClient } from "@/lib/supabase/admin";

const patchSchema = skillInputSchema.partial().extend({ id: z.uuid() }).strict();
const deleteSchema = z.object({ id: z.uuid() }).strict();

function invalid() {
  return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });
}

/** A new skill for the account. Names are unique per account, ignoring case. */
export async function POST(request: Request) {
  const owner = await routeUser();
  if (owner instanceof NextResponse) return owner;
  const body = skillInputSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return invalid();
  const { data, error } = await createAdminClient()
    .from("skills")
    .insert({ user_id: owner.user.id, ...body.data })
    .select("id")
    .single();
  if (error?.code === "23505") return invalid();
  if (error) throw new Error(`skills: insert failed: ${error.message}`);
  track("skill_saved", {}, owner.user.id);
  return NextResponse.json({ ok: true, id: data.id });
}

/** The skill id is the caller's, proved through the RLS-scoped client before any admin write. */
async function ownedSkill(owner: Owner, id: string): Promise<boolean> {
  const { data, error } = await owner.supabase
    .from("skills")
    .select("id")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`skills: ownership read failed: ${error.message}`);
  return !!data;
}

export async function PATCH(request: Request) {
  const owner = await routeUser();
  if (owner instanceof NextResponse) return owner;
  const body = patchSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return invalid();
  const { id, ...patch } = body.data;
  if (!(await ownedSkill(owner, id))) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }
  const { error } = await createAdminClient()
    .from("skills")
    .update(patch)
    .eq("id", id)
    .eq("user_id", owner.user.id);
  if (error?.code === "23505") return invalid();
  if (error) throw new Error(`skills: update failed: ${error.message}`);
  track("skill_saved", {}, owner.user.id);
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request) {
  const owner = await routeUser();
  if (owner instanceof NextResponse) return owner;
  const body = deleteSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return invalid();
  if (!(await ownedSkill(owner, body.data.id))) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }
  const { error } = await createAdminClient()
    .from("skills")
    .delete()
    .eq("id", body.data.id)
    .eq("user_id", owner.user.id);
  if (error) throw new Error(`skills: delete failed: ${error.message}`);
  track("skill_removed", {}, owner.user.id);
  return NextResponse.json({ ok: true });
}
