import "server-only";

import { NextResponse } from "next/server";
import { z } from "zod";
import { track } from "@/lib/analytics/events";
import { bodySchema, subjectSchema } from "@/lib/mail/send";
import { type OwnedBot, routeBot } from "@/lib/owner";
import { createAdminClient } from "@/lib/supabase/admin";

// The email card's routes (S10): each proves the bot through the caller's RLS client, resolves
// the email under that bot the same way, and only then writes with the admin client.

export const versionSchema = z.object({ version: z.number().int().min(1) }).strict();

export const editSchema = z
  .object({ version: z.number().int().min(1), subject: subjectSchema, body: bodySchema })
  .strict();

const idSchema = z.uuid();
type Params = { params: Promise<{ botId: string; emailId: string }> };
type OwnedEmail = OwnedBot & {
  email: { id: string; kind: string; person_id: string; in_reply_to: string | null };
};

/** The caller's live bot and one of its emails, or the answer to return as it is. */
export async function routeEmail({ params }: Params): Promise<OwnedEmail | NextResponse> {
  const { botId, emailId } = await params;
  const owned = await routeBot(botId);
  if (owned instanceof NextResponse) return owned;
  const missing = NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  if (owned.bot.deleting_at || !idSchema.safeParse(emailId).success) return missing;
  const { data, error } = await owned.supabase
    .from("emails")
    .select("id, kind, person_id, in_reply_to")
    .eq("id", emailId)
    .eq("bot_id", owned.bot.id)
    .maybeSingle();
  if (error) throw new Error(`mail: email read failed: ${error.message}`);
  return data ? { ...owned, email: data } : missing;
}

export async function readBody<T>(request: Request, schema: z.ZodType<T>): Promise<T | null> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  return parsed.success ? parsed.data : null;
}

/**
 * Edit: a draft only, at the version the card showed; the version moves on. An email in a thread
 * keeps its stored subject, the one AgentMail's reply call delivers it under.
 */
export async function editEmail(
  owned: OwnedEmail,
  input: z.infer<typeof editSchema>,
): Promise<boolean> {
  const subject = owned.email.in_reply_to ? {} : { subject: input.subject };
  const { data, error } = await createAdminClient()
    .from("emails")
    .update({ ...subject, body: input.body, version: input.version + 1 })
    .eq("id", owned.email.id)
    .eq("bot_id", owned.bot.id)
    .eq("status", "draft")
    .eq("version", input.version)
    .select("id");
  if (error) throw new Error(`mail: edit failed: ${error.message}`);
  return data.length === 1;
}

/** Discard: a draft or a failed email; a first email or follow-up also ends its follow-up. */
export async function discardEmail(owned: OwnedEmail, version: number): Promise<boolean> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("emails")
    .update({ status: "discarded" })
    .eq("id", owned.email.id)
    .eq("bot_id", owned.bot.id)
    .in("status", ["draft", "failed"])
    .eq("version", version)
    .select("id");
  if (error) throw new Error(`mail: discard failed: ${error.message}`);
  if (data.length !== 1) return false;
  if (owned.email.kind !== "reply") {
    const { error: cancelError } = await admin.rpc("sb_cancel_follow_up", {
      p_user: owned.user.id,
      p_person: owned.email.person_id,
      p_reason: "discarded",
    });
    if (cancelError) throw new Error(`mail: follow-up cancel failed: ${cancelError.message}`);
    if (owned.email.kind === "follow_up") {
      track("follow_up_cancelled", { reason: "discarded" }, owned.user.id);
    }
  }
  return true;
}

/**
 * Always allow, first half: only for this bot's current draft at that version. The send that
 * follows claims the same version and only then turns trust on (`trustAlways`), so a draft
 * edited in between answers stale and changes nothing.
 */
export async function allowAlways(owned: OwnedEmail, version: number): Promise<boolean> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("emails")
    .select("id")
    .eq("id", owned.email.id)
    .eq("bot_id", owned.bot.id)
    .eq("status", "draft")
    .eq("version", version)
    .maybeSingle();
  if (error) throw new Error(`mail: draft read failed: ${error.message}`);
  return !!data;
}

/** Always allow, second half, run by the send once its claim held: the bot sends on its own. */
export async function trustAlways(owned: OwnedEmail): Promise<void> {
  const admin = createAdminClient();
  if (owned.bot.trust !== "auto") {
    const { error: trustError } = await admin
      .from("bots")
      .update({ trust: "auto" })
      .eq("id", owned.bot.id)
      .eq("user_id", owned.user.id)
      .is("deleting_at", null);
    if (trustError) throw new Error(`mail: trust write failed: ${trustError.message}`);
    track("trust_changed", { trust: "auto" }, owned.user.id);
  }
}
