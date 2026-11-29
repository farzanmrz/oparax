import { NextResponse } from "next/server";
import { z } from "zod";
import { routeBot } from "@/lib/owner";
import { createAdminClient } from "@/lib/supabase/admin";

type Params = { params: Promise<{ botId: string }> };

const bodySchema = z.object({ skillIds: z.array(z.uuid()).max(100) }).strict();

/** Which of the account's skills this bot uses: the switches on the instructions panel. */
export async function PUT(request: Request, { params }: Params) {
  const owned = await routeBot((await params).botId);
  if (owned instanceof NextResponse) return owned;
  if (owned.bot.deleting_at) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });

  const ids = [...new Set(body.data.skillIds)];
  // Every id must be one of the caller's own skills, proved through the RLS-scoped client.
  const { data: mine, error } = await owned.supabase.from("skills").select("id").in("id", ids);
  if (error) throw new Error(`skills: ownership read failed: ${error.message}`);
  if (mine.length !== ids.length) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }

  // The new links go in first, so a failure part way leaves the bot's existing skills on.
  const admin = createAdminClient();
  if (ids.length > 0) {
    const { error: linkError } = await admin.from("bot_skills").upsert(
      ids.map((skillId) => ({ bot_id: owned.bot.id, skill_id: skillId, user_id: owned.user.id })),
      { onConflict: "bot_id,skill_id", ignoreDuplicates: true },
    );
    if (linkError) throw new Error(`skills: link failed: ${linkError.message}`);
  }
  let remove = admin.from("bot_skills").delete().eq("bot_id", owned.bot.id);
  if (ids.length > 0) remove = remove.not("skill_id", "in", `(${ids.join(",")})`);
  const { error: deleteError } = await remove;
  if (deleteError) throw new Error(`skills: unlink failed: ${deleteError.message}`);
  return NextResponse.json({ ok: true, skillIds: ids });
}
