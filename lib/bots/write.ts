import "server-only";

import { z } from "zod";
import { track } from "@/lib/analytics/events";
import { NEW_BOT_NAME } from "@/lib/bots/setup";
import { INSTRUCTIONS_MAX, MAX_BOTS_TOTAL } from "@/lib/limits";
import { readMemory } from "@/lib/memory/memory";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Tables } from "@/lib/supabase/database.types";

const line = (max: number) =>
  z
    .string()
    .transform((value) => value.replace(/\s+/g, " ").trim())
    .pipe(z.string().min(1).max(max));
const instructions = z
  .string()
  .transform((value) => value.replace(/\r\n?/g, "\n").trim())
  .pipe(z.string().max(INSTRUCTIONS_MAX));

export const botNameSchema = line(60);
export const botInstructionsSchema = instructions;

export const botPatchSchema = z
  .object({
    name: botNameSchema.optional(),
    instructions: instructions.optional(),
    trust: z.enum(["ask", "auto"]).optional(),
    senderName: line(60).optional(),
  })
  .strict();

export type BotPatch = z.infer<typeof botPatchSchema>;

async function botInSetup(userId: string): Promise<string | null> {
  const { data, error } = await createAdminClient()
    .from("bots")
    .select("id")
    .eq("user_id", userId)
    .neq("setup_state", "done")
    .is("deleting_at", null)
    .maybeSingle();
  if (error) throw new Error(`bots: setup read failed: ${error.message}`);
  return data?.id ?? null;
}

/** The + button: the bot already in setup, or a new one while a bot place is free. */
export async function createBot(
  userId: string,
): Promise<{ ok: true; id: string } | { ok: false; error: "invalid" | "botLimit" }> {
  const memory = await readMemory(userId);
  if (!memory.doneAt) return { ok: false, error: "invalid" };
  const existing = await botInSetup(userId);
  if (existing) return { ok: true, id: existing };

  const admin = createAdminClient();
  const { data: slots, error: slotError } = await admin.rpc("sb_slots_left", {
    p_max: MAX_BOTS_TOTAL,
  });
  if (slotError) throw new Error(`bots: slot read failed: ${slotError.message}`);
  if (slots <= 0) {
    track("cap_reached", { limit: "bots" }, userId);
    return { ok: false, error: "botLimit" };
  }

  const { count, error: countError } = await admin
    .from("bots")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId);
  if (countError) throw new Error(`bots: count failed: ${countError.message}`);
  const { data, error } = await admin
    .from("bots")
    .insert({
      user_id: userId,
      name: NEW_BOT_NAME,
      tone: (count ?? 0) % 2 === 0 ? "teal" : "blue",
      setup_state: "who",
    })
    .select("id")
    .single();
  // bot_created is counted once its inbox exists (lib/mail/inbox.ts, mail.md), not here.
  if (data) return { ok: true, id: data.id };
  // The unique index allows one bot in setup per account: a second press lands on the first.
  if (error?.code === "23505") {
    const winner = await botInSetup(userId);
    if (winner) return { ok: true, id: winner };
  }
  throw new Error(`bots: insert failed: ${error?.message}`);
}

/** The instructions panel's save. The route has proved the bot is the caller's and not deleting. */
export async function updateBot(bot: Tables<"bots">, patch: BotPatch): Promise<Tables<"bots">> {
  const { data, error } = await createAdminClient()
    .from("bots")
    .update({
      ...(patch.name !== undefined && { name: patch.name }),
      ...(patch.instructions !== undefined && { instructions: patch.instructions }),
      ...(patch.trust !== undefined && { trust: patch.trust }),
      ...(patch.senderName !== undefined && { sender_name: patch.senderName }),
    })
    .eq("id", bot.id)
    .eq("user_id", bot.user_id)
    .is("deleting_at", null)
    .select("*")
    .single();
  if (error) throw new Error(`bots: update failed: ${error.message}`);
  if (patch.instructions !== undefined && patch.instructions !== bot.instructions) {
    track("instructions_changed", {}, bot.user_id);
  }
  if (patch.trust !== undefined && patch.trust !== bot.trust) {
    track("trust_changed", { trust: patch.trust }, bot.user_id);
  }
  return data;
}

/**
 * The guided setup's writes: the bot's name and instructions as the conversation settles them,
 * and the next step. It only moves forward; mail sets `done` when the inbox is ready.
 */
export async function setupBot(
  bot: Tables<"bots">,
  input: { name?: string; instructions?: string; step: "where" | "send" },
): Promise<{ setupState: string }> {
  const from = input.step === "where" ? ["who"] : ["who", "where"];
  const { data, error } = await createAdminClient()
    .from("bots")
    .update({
      ...(input.name !== undefined && { name: input.name }),
      ...(input.instructions !== undefined && { instructions: input.instructions }),
      ...(from.includes(bot.setup_state) && { setup_state: input.step }),
    })
    .eq("id", bot.id)
    .eq("user_id", bot.user_id)
    .is("deleting_at", null)
    .select("setup_state")
    .single();
  if (error) throw new Error(`bots: setup write failed: ${error.message}`);
  if (input.instructions !== undefined && input.instructions !== bot.instructions) {
    track("instructions_changed", {}, bot.user_id);
  }
  return { setupState: data.setup_state };
}
