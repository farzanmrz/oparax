import "server-only";

import { NextResponse } from "next/server";
import { z } from "zod";
import { tellBot } from "@/lib/agent/session";
import { track } from "@/lib/analytics/events";
import type { Evidence } from "@/lib/bots/state";
import { type OwnedBot, routeBot } from "@/lib/owner";
import { identityOf } from "@/lib/research/evidence";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json, Tables } from "@/lib/supabase/database.types";

type Bot = Pick<Tables<"bots">, "id" | "user_id">;

export type Shown = {
  name: string;
  role: string;
  company: string;
  profileUrl: string | null;
  evidence: Evidence;
  email: string | null;
};

function fail(what: string, error: { message: string } | null): never {
  throw new Error(`people: ${what} failed: ${error?.message ?? "no row"}`);
}

/**
 * Stores a person the evidence check confirmed. A person the owner already saved or skipped keeps
 * that answer and is not shown again; a person still shown gets the newer evidence.
 */
export async function showPerson(
  bot: Bot,
  person: Shown,
): Promise<{ ok: true; id: string } | { ok: false; status: "saved" | "skipped" }> {
  const admin = createAdminClient();
  const identity = identityOf(person.name, person.company);
  const fields = {
    name: person.name,
    role: person.role,
    company: person.company,
    profile_url: person.profileUrl,
    evidence: [person.evidence] as unknown as Json,
    ...(person.email ? { email: person.email, email_source: "page", email_state: "found" } : {}),
  };
  const { data, error } = await admin
    .from("people")
    .insert({ bot_id: bot.id, user_id: bot.user_id, identity, status: "shown", ...fields })
    .select("id")
    .maybeSingle();
  if (data) return { ok: true, id: data.id };
  // 23505: this bot already has the person, so only a row still shown is refreshed.
  if (error?.code !== "23505") fail("insert", error);
  const { data: updated, error: updateError } = await admin
    .from("people")
    .update(fields)
    .eq("bot_id", bot.id)
    .eq("identity", identity)
    .eq("status", "shown")
    .select("id");
  if (updateError) fail("update", updateError);
  if (updated[0]) return { ok: true, id: updated[0].id };
  const { data: kept, error: keptError } = await admin
    .from("people")
    .select("status")
    .eq("bot_id", bot.id)
    .eq("identity", identity)
    .single();
  if (keptError) fail("read", keptError);
  return { ok: false, status: kept.status === "saved" ? "saved" : "skipped" };
}

const idSchema = z.uuid();
type Params = { params: Promise<{ botId: string; personId: string }> };
type OwnedPerson = OwnedBot & { person: { id: string } };

/** The caller's live bot and one of its people, or the answer to return as it is (S1). */
export async function routePerson({ params }: Params): Promise<OwnedPerson | NextResponse> {
  const { botId, personId } = await params;
  const owned = await routeBot(botId);
  if (owned instanceof NextResponse) return owned;
  const missing = NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  if (owned.bot.deleting_at || !idSchema.safeParse(personId).success) return missing;
  const { data, error } = await owned.supabase
    .from("people")
    .select("id")
    .eq("id", personId)
    .eq("bot_id", owned.bot.id)
    .maybeSingle();
  if (error) fail("route read", error);
  return data ? { ...owned, person: data } : missing;
}

/** Save or Skip: only a person still shown moves, so a second press or the other one is stale. */
export async function decidePerson(
  owned: OwnedPerson,
  to: "saved" | "skipped",
): Promise<{ ok: true; told: boolean } | { ok: false }> {
  const { data, error } = await createAdminClient()
    .from("people")
    .update({ status: to })
    .eq("id", owned.person.id)
    .eq("bot_id", owned.bot.id)
    .eq("status", "shown")
    .select("id");
  if (error) fail("decide", error);
  if (data.length !== 1) return { ok: false };
  track(to === "saved" ? "person_saved" : "person_skipped", {}, owned.user.id);
  if (to === "skipped") return { ok: true, told: false };
  // A new message would withdraw a pending approval, so the card's button carries on instead (S16).
  if (Array.isArray(owned.bot.open_interactions) && owned.bot.open_interactions.length > 0) {
    return { ok: true, told: false };
  }
  try {
    await tellBot(
      owned.bot,
      `I saved the person with id ${owned.person.id}.`,
      `saved:${owned.person.id}`,
    );
    return { ok: true, told: true };
  } catch (error) {
    // The save stands either way; the card then offers "Write the first email".
    console.error("people: telling the bot failed", error);
    return { ok: true, told: false };
  }
}
