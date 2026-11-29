import "server-only";

import { NextResponse } from "next/server";
import { z } from "zod";
import { tellBot } from "@/lib/agent/session";
import { track } from "@/lib/analytics/events";
import { type OwnedBot, routeBot } from "@/lib/owner";
import { fail } from "@/lib/people/people";
import { createAdminClient } from "@/lib/supabase/admin";

// The Save and Skip routes' helpers live apart from showPerson: the show_person tool is loaded by
// Eve outside the Next.js bundle, where next/server cannot be imported.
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
