import "server-only";

import type { ApprovalContext, ApprovalStatus } from "eve/tools/approval";
import { z } from "zod";
import { principalOf } from "@/lib/agent/ctx";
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
export async function hasGrant(
  userId: string,
  botId: string,
  loginId: string,
  signal?: AbortSignal,
): Promise<boolean> {
  let query = createAdminClient()
    .from("vault_grants")
    .select("login_id")
    .eq("login_id", loginId)
    .eq("bot_id", botId)
    .eq("user_id", userId);
  if (signal) query = query.abortSignal(signal);
  const { data, error } = await query.maybeSingle();
  if (error) fail("grant read", error);
  return !!data;
}

/**
 * The `login_decided` value of a settled sign-in approval. Always allow writes the grant before it
 * approves the call, so an approved call with a grant behind it was Always allow.
 */
export function loginDecision(
  outcome: "accepted" | "declined",
  granted: boolean,
): "once" | "always" | "deny" {
  if (outcome === "declined") return "deny";
  return granted ? "always" : "once";
}

/** The two server-made values the model passes to sign_in, both from the account data. */
export const signInInputSchema = z.object({ loginId: z.uuid(), version: z.int().min(1) }).strict();

/**
 * sign_in's approval, evaluated on every call. Eve's remembered approval is kept by tool name, so
 * it would let one answer cover a different login; this reads the grant for this bot and this
 * login instead. No grant means the owner is asked, and the request waits until answered.
 */
export async function signInApproval({
  session,
  toolInput,
  abortSignal,
}: Pick<ApprovalContext, "session" | "toolInput" | "abortSignal">): Promise<ApprovalStatus> {
  const principal = principalOf(session.auth);
  if (principal?.mode !== "bot" || !principal.botId) {
    return { type: "denied", reason: "Signing in is only available in a bot's own chat." };
  }
  const input = signInInputSchema.safeParse(toolInput);
  if (!input.success) {
    return {
      type: "denied",
      reason: "Pass loginId and version of a saved login from the account data.",
    };
  }
  const granted = await hasGrant(
    principal.userId,
    principal.botId,
    input.data.loginId,
    abortSignal,
  );
  return granted ? "approved" : "user-approval";
}
