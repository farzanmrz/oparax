import "server-only";

import { z } from "zod";
import { track } from "@/lib/analytics/events";
import { accessToken } from "@/lib/mail/gmail";
import { revokeToken } from "@/lib/mail/gmail-oauth";
import type { OwnedBot, Owner } from "@/lib/owner";
import { createAdminClient } from "@/lib/supabase/admin";

// The owner's connected Gmail accounts. A refresh token lives only in Supabase Vault: written here
// through sb_save_mail_account, read here for one request at a time, and never returned, logged,
// shown or put in front of a model. Its access token lives only in memory for that request.

export const accountIdSchema = z.uuid();

function fail(what: string, error: { message: string } | null): never {
  throw new Error(`gmail: ${what} failed: ${error?.message ?? "no row"}`);
}

/** The account id is the caller's, proved through the RLS-scoped client before any admin write. */
export async function ownedMailAccount(owner: Owner, id: string): Promise<boolean> {
  if (!accountIdSchema.safeParse(id).success) return false;
  const { data, error } = await owner.supabase
    .from("mail_accounts")
    .select("id")
    .eq("id", id)
    .maybeSingle();
  if (error) fail("ownership read", error);
  return !!data;
}

/** Stores a newly granted refresh token: a new account, or the same address connected again. */
export async function saveMailAccount(userId: string, address: string, refreshToken: string) {
  const { error } = await createAdminClient().rpc("sb_save_mail_account", {
    p_user: userId,
    p_address: address,
    p_token: refreshToken,
  });
  if (error) fail("save", error);
  track("gmail_changed", { state: "connected" }, userId);
}

async function storedToken(userId: string, accountId: string) {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("mail_accounts")
    .select("address, secret_id, state")
    .eq("id", accountId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) fail("account read", error);
  if (!data?.secret_id) return data ? { ...data, token: null } : null;
  const { data: token, error: tokenError } = await admin.rpc("sb_secret_read", {
    p_id: data.secret_id,
  });
  if (tokenError) fail("token read", tokenError);
  return { ...data, token: token || null };
}

/**
 * Disconnect: Google is asked to end the grant unless another Oparax account connected the same
 * address (revoking ends every token of one grant), then the token is deleted. The row stays,
 * waiting for reconnection, while a bot still sends from it.
 */
export async function disconnectMailAccount(userId: string, accountId: string): Promise<void> {
  const stored = await storedToken(userId, accountId);
  if (!stored) return;
  if (stored.token) {
    const { count, error } = await createAdminClient()
      .from("mail_accounts")
      .select("id", { count: "exact", head: true })
      .eq("address", stored.address)
      .neq("id", accountId);
    if (error) fail("shared address read", error);
    if ((count ?? 0) === 0) await revokeToken(stored.token);
  }
  const { error } = await createAdminClient().rpc("sb_disconnect_mail_account", {
    p_user: userId,
    p_id: accountId,
  });
  if (error) fail("disconnect", error);
  track("gmail_changed", { state: "disconnected" }, userId);
}

/**
 * Google answered `invalid_grant` for `usedToken`: the account waits for the owner to connect it
 * again. A late answer for a token the owner has since replaced changes nothing.
 */
async function markReconnect(userId: string, accountId: string, usedToken: string) {
  const stored = await storedToken(userId, accountId);
  if (!stored || stored.token !== usedToken) return;
  const { error } = await createAdminClient()
    .from("mail_accounts")
    .update({ state: "reconnect" })
    .eq("id", accountId)
    .eq("user_id", userId)
    .eq("state", "connected");
  if (error) fail("reconnect mark", error);
  track("gmail_changed", { state: "reconnect" }, userId);
}

export type GmailSession =
  | { ok: true; token: string; address: string; accountId: string }
  | { ok: false; error: "gmailReconnect" | "notSent" };

/**
 * An access token for the bot's account, for this request only. "gmailReconnect" when the owner
 * must connect it again (the grant is gone); "notSent" when Google did not answer.
 */
export async function openGmail(bot: {
  user_id: string;
  mail_account_id?: string | null;
}): Promise<GmailSession> {
  if (!bot.mail_account_id) return { ok: false, error: "notSent" };
  const stored = await storedToken(bot.user_id, bot.mail_account_id);
  if (!stored) return { ok: false, error: "notSent" };
  if (stored.state !== "connected" || !stored.token) return { ok: false, error: "gmailReconnect" };
  const exchanged = await accessToken(stored.token);
  if (exchanged.ok) {
    return {
      ok: true,
      token: exchanged.token,
      address: stored.address,
      accountId: bot.mail_account_id,
    };
  }
  if (exchanged.error === "revoked") {
    await markReconnect(bot.user_id, bot.mail_account_id, stored.token);
    return { ok: false, error: "gmailReconnect" };
  }
  return { ok: false, error: "notSent" };
}

/**
 * The last setup step's Gmail choice: the bot sends from this account and its setup is done. The
 * route proved the bot; the account is proved here through the caller's RLS client.
 */
export async function attachMailAccount(
  owned: OwnedBot,
  accountId: string,
): Promise<{ ok: true; address: string } | { ok: false; error: "invalid" | "gmailReconnect" }> {
  if (!(await ownedMailAccount(owned, accountId))) return { ok: false, error: "invalid" };
  const { data: attached, error } = await createAdminClient().rpc("sb_attach_mail_account", {
    p_bot: owned.bot.id,
    p_user: owned.user.id,
    p_account: accountId,
  });
  if (error) fail("attach", error);
  if (!attached) {
    const { data: account, error: readError } = await owned.supabase
      .from("mail_accounts")
      .select("state")
      .eq("id", accountId)
      .maybeSingle();
    if (readError) fail("account state read", readError);
    return { ok: false, error: account?.state === "reconnect" ? "gmailReconnect" : "invalid" };
  }
  track("bot_created", {}, owned.user.id);
  const { data, error: addressError } = await owned.supabase
    .from("mail_accounts")
    .select("address")
    .eq("id", accountId)
    .single();
  if (addressError) fail("address read", addressError);
  return { ok: true, address: data.address };
}
