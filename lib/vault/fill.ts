import "server-only";

import { drive } from "@/lib/computer/drive";
import { type FillResult, fillOnComputer } from "@/lib/computer/fill";
import { ensureComputer } from "@/lib/computer/sandbox";
import { computerFailure } from "@/lib/computer/visits";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Tables } from "@/lib/supabase/database.types";
import { readLogin, type StoredLogin } from "@/lib/vault/logins";

// The only reader of a saved login's password. It lives in this call's memory and in the body of
// the one HTTPS request fillOnComputer makes; never in a file, a command argument, a log line, a
// tool input or a tool result.

type BotRef = Pick<Tables<"bots">, "id" | "user_id">;

/** True when the page is https on the login's site or one of its subdomains. */
export function onSite(url: string | undefined, site: string): boolean {
  if (!url) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  return parsed.protocol === "https:" && (host === site || host.endsWith(`.${site}`));
}

async function setFilling(botId: string, filling: boolean): Promise<void> {
  const { error } = await createAdminClient()
    .from("computers")
    .update({ filling, updated_at: new Date().toISOString() })
    .eq("bot_id", botId);
  if (error) throw new Error(`vault: filling flag write failed: ${error.message}`);
}

async function readPassword(secretId: string): Promise<string> {
  const { data, error } = await createAdminClient().rpc("sb_secret_read", { p_id: secretId });
  if (error || !data) throw new Error("vault: the saved password could not be read");
  return data;
}

/**
 * Signs the bot's computer in with one saved login. The preview shows no picture while it runs,
 * from the first page change to the last keystroke. Nothing is retried here.
 */
export async function fillLogin(
  bot: BotRef,
  login: Pick<StoredLogin, "id" | "site" | "username" | "version" | "secret_id">,
): Promise<FillResult | "login_changed"> {
  await setFilling(bot.id, true);
  try {
    // signIn started the computer within the cap; these drives only use what it paid for.
    const here = await drive(bot, { cmd: "read" }, { capOnlySpend: true });
    if (!here.ok && here.error === "busy") return "needs_owner";
    if (!here.ok && here.error === "capReached") return "capReached";
    if (!here.ok || !onSite(here.url, login.site)) {
      const opened = await drive(
        bot,
        { cmd: "open", url: `https://${login.site}/` },
        { capOnlySpend: true },
      );
      if (!opened.ok) {
        if (opened.error === "busy") return "needs_owner";
        return opened.error === "capReached" ? "capReached" : "failed";
      }
    }
    const password = await readPassword(login.secret_id);
    // A replacement rewrites the same secret in place, so the password just read may be newer than
    // the approved version; the login is read again after it and nothing is typed if it moved.
    const current = await readLogin(bot.user_id, login.id);
    if (!current || current.version !== login.version) return "login_changed";
    return await fillOnComputer(bot, { site: login.site, username: login.username, password });
  } finally {
    await setFilling(bot.id, false);
  }
}

/** What sign_in returns for each answer of the fill (S9 note cards, section 5 codes). */
export function fillAnswer(
  result: FillResult,
  site: string,
): { card?: "note"; code?: string; text: string } {
  switch (result) {
    case "signed_in":
      return {
        text: `Signed in to ${site} on the computer. Carry on with computer_read or computer_open.`,
      };
    case "needs_owner":
      return {
        card: "note",
        code: "needsOwner",
        text: `Signing in to ${site} needs the owner: the site asks for something only they can give, such as a code, or they hold control. Ask the owner to take control and finish it, then wait.`,
      };
    case "wrong_site":
      return {
        text: `The page open on the computer is not ${site}, so nothing was typed. Tell the owner the sign-in did not happen.`,
      };
    case "capReached":
      return computerFailure("capReached");
    case "failed":
      return {
        text: `The sign-in to ${site} did not complete. Do not try again on your own; tell the owner and keep to the public web.`,
      };
  }
}

/**
 * sign_in after its approval: the login is read again through its owner, so a deleted login or a
 * replaced password (a new version) types nothing; then the computer is started and filled.
 */
export async function signIn(
  userId: string,
  bot: BotRef,
  input: { loginId: string; version: number },
): Promise<{ card?: "note"; code?: string; text: string }> {
  const login = await readLogin(userId, input.loginId);
  if (!login || login.version !== input.version) return LOGIN_CHANGED;
  const started = await ensureComputer(bot);
  if (!started.ok) return computerFailure(started.error);
  const result = await fillLogin(bot, login);
  return result === "login_changed" ? LOGIN_CHANGED : fillAnswer(result, login.site);
}

const LOGIN_CHANGED = {
  card: "note",
  code: "loginChanged",
  text: "That login changed or was removed since you asked, so nothing was typed. Ask again with the current login from the account data.",
} as const;
