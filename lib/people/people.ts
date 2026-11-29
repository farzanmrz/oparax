import "server-only";

import type { Evidence } from "@/lib/bots/state";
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

export function fail(what: string, error: { message: string } | null): never {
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
  // An address taken from an earlier page goes when the new evidence no longer prints it; one
  // RocketReach verified stays.
  const dropped = { email: null, email_source: null, email_state: "unknown" };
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
  if (updated[0]) {
    if (!person.email) {
      const { error: dropError } = await admin
        .from("people")
        .update(dropped)
        .eq("id", updated[0].id)
        .eq("status", "shown")
        .eq("email_source", "page");
      if (dropError) fail("address drop", dropError);
    }
    return { ok: true, id: updated[0].id };
  }
  const { data: kept, error: keptError } = await admin
    .from("people")
    .select("status")
    .eq("bot_id", bot.id)
    .eq("identity", identity)
    .single();
  if (keptError) fail("read", keptError);
  return { ok: false, status: kept.status === "saved" ? "saved" : "skipped" };
}
