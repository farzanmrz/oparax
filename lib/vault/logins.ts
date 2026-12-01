import "server-only";

import { z } from "zod";
import { track } from "@/lib/analytics/events";
import type { Owner } from "@/lib/owner";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Tables } from "@/lib/supabase/database.types";

// A saved login's password lives only in Supabase Vault. It is written here through
// sb_save_login, read only by lib/vault/fill.ts, and never returned, logged or shown to a model.

const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/**
 * A site is a host name, lowercase, without a leading "www." so one site has one spelling (the
 * LinkedIn count looks the login up by "linkedin.com").
 */
export const siteSchema = z
  .string()
  .trim()
  .toLowerCase()
  .transform((host) => host.replace(/^www\./, ""))
  .pipe(z.string().regex(HOST));

const passwordSchema = z.string().min(1).max(200);

export const addLoginSchema = z
  .object({
    site: siteSchema,
    label: z.string().trim().min(1).max(60),
    username: z.string().trim().min(1).max(200),
    password: passwordSchema,
  })
  .strict();

export const replaceLoginSchema = z.object({ id: z.uuid(), password: passwordSchema }).strict();
export const deleteLoginSchema = z.object({ id: z.uuid() }).strict();

export type LoginInput = z.infer<typeof addLoginSchema>;
export type StoredLogin = Pick<
  Tables<"vault_logins">,
  "id" | "site" | "label" | "username" | "version" | "secret_id"
>;

/** True for linkedin.com and its subdomains, which get the warning on the approval. */
export function isLinkedInSite(site: string): boolean {
  return site === "linkedin.com" || site.endsWith(".linkedin.com");
}

function fail(what: string, error: { message: string } | null): never {
  throw new Error(`vault: ${what} failed: ${error?.message ?? "no row"}`);
}

/** The login id is the caller's, proved through the RLS-scoped client before any admin write. */
export async function ownedLoginId(owner: Owner, id: string): Promise<boolean> {
  const { data, error } = await owner.supabase
    .from("vault_logins")
    .select("id")
    .eq("id", id)
    .maybeSingle();
  if (error) fail("ownership read", error);
  return !!data;
}

/** Creates the Vault secret and the row together; a second login for the same site is invalid. */
export async function addLogin(
  userId: string,
  input: LoginInput,
): Promise<{ ok: true; id: string } | { ok: false; error: "invalid" }> {
  const { data, error } = await createAdminClient().rpc("sb_save_login", {
    p_user: userId,
    // The generated types list every argument as text; the function reads null as "create".
    p_id: null as unknown as string,
    p_site: input.site,
    p_label: input.label,
    p_username: input.username,
    p_password: input.password,
  });
  // 23505: the account already has a login for this site (or its secret's name).
  if (error?.code === "23505") return { ok: false, error: "invalid" };
  if (error || !data) fail("save", error);
  track("login_saved", { change: "added" }, userId);
  return { ok: true, id: data };
}

/**
 * Replaces the secret, raises the version and deletes the login's grants in one transaction, so
 * every bot asks again and an approval given for the old password cannot be used.
 */
export async function replacePassword(userId: string, id: string, password: string) {
  const { error } = await createAdminClient().rpc("sb_save_login", {
    p_user: userId,
    p_id: id,
    p_site: "",
    p_label: "",
    p_username: "",
    p_password: password,
  });
  if (error) fail("replace", error);
  track("login_saved", { change: "replaced" }, userId);
}

/** Removes the row, its grants and its secret together. */
export async function deleteLogin(userId: string, id: string) {
  const { error } = await createAdminClient().rpc("sb_delete_login", { p_user: userId, p_id: id });
  if (error) fail("delete", error);
  track("login_saved", { change: "deleted" }, userId);
}

/** The login as stored now, read through its owner: null when it was deleted. */
export async function readLogin(userId: string, id: string): Promise<StoredLogin | null> {
  const { data, error } = await createAdminClient()
    .from("vault_logins")
    .select("id, site, label, username, version, secret_id")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) fail("login read", error);
  return data;
}
