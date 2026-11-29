import { NextResponse } from "next/server";
import { z } from "zod";
import { routeBot } from "@/lib/owner";
import { createAdminClient } from "@/lib/supabase/admin";

type Params = { params: Promise<{ botId: string; ref: string }> };

const refSchema = z.uuid();

/** A reply card on screen: the reply is marked seen once. */
export async function POST(_request: Request, { params }: Params) {
  const { botId, ref } = await params;
  const owned = await routeBot(botId);
  if (owned instanceof NextResponse) return owned;
  if (owned.bot.deleting_at || !refSchema.safeParse(ref).success) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }
  // Replies are server-only rows: the admin write is held to the proven user and bot.
  const { error } = await createAdminClient()
    .from("inbound_messages")
    .update({ seen_at: new Date().toISOString() })
    .eq("ref", ref)
    .eq("bot_id", owned.bot.id)
    .eq("user_id", owned.user.id)
    .is("seen_at", null);
  if (error) throw new Error(`mail: seen write failed: ${error.message}`);
  return NextResponse.json({ ok: true });
}
