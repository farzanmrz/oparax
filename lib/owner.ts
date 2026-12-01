import "server-only";

import type { User } from "@supabase/supabase-js";
import { notFound, redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { cache } from "react";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Tables } from "@/lib/supabase/database.types";
import { createClient } from "@/lib/supabase/server";

type ServerClient = Awaited<ReturnType<typeof createClient>>;
export type Owner = { user: User; supabase: ServerClient };
export type OwnedBot = Owner & { bot: Tables<"bots"> };

const botIdSchema = z.uuid();

// React's cache keeps this to one auth check and one account insert per page render; a route
// handler runs it once per request because it calls it once.
const readOwner = cache(async (): Promise<Owner | null> => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { error } = await createAdminClient().rpc("sb_ensure_account", { p_user: user.id });
  if (error) throw new Error(`owner: account row could not be ensured: ${error.message}`);
  return { user, supabase };
});

async function readBot(owner: Owner, botId: string): Promise<Tables<"bots"> | null> {
  if (!botIdSchema.safeParse(botId).success) return null;
  const { data, error } = await owner.supabase
    .from("bots")
    .select("*")
    .eq("id", botId)
    .maybeSingle();
  if (error) throw new Error(`owner: bot read failed: ${error.message}`);
  return data;
}

/** Pages: the signed-in person, or a redirect to /login. */
export async function requireUser(): Promise<Owner> {
  const owner = await readOwner();
  if (!owner) redirect("/login");
  return owner;
}

/** Pages: the caller's bot, or the same 404 for a missing and a foreign bot. */
export async function requireBot(botId: string): Promise<OwnedBot> {
  const owner = await requireUser();
  const bot = await readBot(owner, botId);
  if (!bot) notFound();
  return { ...owner, bot };
}

/** Routes: the signed-in person, or a 401 answer to return as it is. */
export async function routeUser(): Promise<Owner | NextResponse> {
  const owner = await readOwner();
  if (!owner) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  return owner;
}

/** Routes: the caller's bot, or a 401 or 404 answer to return as it is. */
export async function routeBot(botId: string): Promise<OwnedBot | NextResponse> {
  const owner = await routeUser();
  if (owner instanceof NextResponse) return owner;
  const bot = await readBot(owner, botId);
  if (!bot) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  return { ...owner, bot };
}
