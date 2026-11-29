import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

// A vault_grants row is "Always allow" for one bot and one login, nothing wider. Callers prove the
// bot and the login belong to the user before calling.

function fail(what: string, error: { message: string } | null): never {
  throw new Error(`vault: ${what} failed: ${error?.message ?? "no row"}`);
}

export async function setGrant(
  userId: string,
  botId: string,
  loginId: string,
  allowed: boolean,
): Promise<void> {
  const admin = createAdminClient();
  if (allowed) {
    const { error } = await admin
      .from("vault_grants")
      .upsert(
        { login_id: loginId, bot_id: botId, user_id: userId },
        { onConflict: "login_id,bot_id", ignoreDuplicates: true },
      );
    if (error) fail("grant write", error);
    return;
  }
  const { error } = await admin
    .from("vault_grants")
    .delete()
    .eq("login_id", loginId)
    .eq("bot_id", botId)
    .eq("user_id", userId);
  if (error) fail("grant delete", error);
}

/** Whether this bot may use this login without asking, read fresh on every call. */
export async function hasGrant(userId: string, botId: string, loginId: string): Promise<boolean> {
  const { data, error } = await createAdminClient()
    .from("vault_grants")
    .select("login_id")
    .eq("login_id", loginId)
    .eq("bot_id", botId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) fail("grant read", error);
  return !!data;
}
