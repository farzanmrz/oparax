import "server-only";

import { z } from "zod";
import { track } from "@/lib/analytics/events";
import { checkKey } from "@/lib/rocketreach/client";
import { createAdminClient } from "@/lib/supabase/admin";

// The customer's RocketReach key lives only in Supabase Vault. It is read here, on the server, for
// one call at a time, and never returned, logged or put in front of a model.

export const keySchema = z.string().min(8).max(600).regex(/^\S+$/);

function fail(what: string, error: { message: string } | null): never {
  throw new Error(`rocketreach: ${what} failed: ${error?.message ?? "no row"}`);
}

/** Checks the key with RocketReach first, so a rejected key never replaces the one that works. */
export async function saveKey(
  userId: string,
  key: string,
): Promise<{ ok: true } | { ok: false; error: "invalid" | "unavailable" }> {
  const check = await checkKey(key);
  if (check !== "valid") return { ok: false, error: check };
  const { error } = await createAdminClient().rpc("sb_set_rocketreach", {
    p_user: userId,
    p_key: key,
  });
  if (error) fail("save", error);
  track("rocketreach_changed", { state: "connected" }, userId);
  return { ok: true };
}

export async function clearKey(userId: string): Promise<void> {
  const { error } = await createAdminClient().rpc("sb_clear_rocketreach", { p_user: userId });
  if (error) fail("clear", error);
  track("rocketreach_changed", { state: "none" }, userId);
}

/** The connected key, or null when there is none or RocketReach last rejected it. */
export async function readKey(userId: string): Promise<string | null> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("accounts")
    .select("rocketreach_secret_id, rocketreach_state")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) fail("account read", error);
  if (data?.rocketreach_state !== "connected" || !data.rocketreach_secret_id) return null;
  const { data: key, error: keyError } = await admin.rpc("sb_secret_read", {
    p_id: data.rocketreach_secret_id,
  });
  if (keyError) fail("key read", keyError);
  return key || null;
}

/**
 * RocketReach answered 401 to `usedKey`: the key stays stored but is no longer offered to the bot.
 * A late 401 for a key the owner has since replaced changes nothing, so the new key stays connected.
 */
export async function markInvalid(userId: string, usedKey: string): Promise<void> {
  if ((await readKey(userId)) !== usedKey) return;
  const { error } = await createAdminClient()
    .from("accounts")
    .update({ rocketreach_state: "invalid" })
    .eq("user_id", userId)
    .eq("rocketreach_state", "connected");
  if (error) fail("invalid mark", error);
  track("rocketreach_changed", { state: "invalid" }, userId);
}
