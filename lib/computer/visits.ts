import "server-only";

import { track } from "@/lib/analytics/events";
import { type Command, type DriveResult, drive } from "@/lib/computer/drive";
import { LINKEDIN_PROFILES_PER_DAY } from "@/lib/limits";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Tables } from "@/lib/supabase/database.types";

const LINKEDIN = "linkedin.com";

/**
 * The LinkedIn count is kept per saved login: its username, or empty when there is none. A login
 * saved under a subdomain (uk.linkedin.com) counts; the exact site wins, then the first by site
 * and username, so the same logins always give the same identity.
 */
async function linkedinIdentity(userId: string): Promise<string> {
  const { data, error } = await createAdminClient()
    .from("vault_logins")
    .select("site, username")
    .eq("user_id", userId)
    .like("site", `%${LINKEDIN}`);
  if (error) throw new Error(`visits: login read failed: ${error.message}`);
  const [login] = data
    .filter((row) => row.site === LINKEDIN || row.site.endsWith(`.${LINKEDIN}`))
    .sort(
      (a, b) =>
        Number(b.site === LINKEDIN) - Number(a.site === LINKEDIN) ||
        a.site.localeCompare(b.site) ||
        a.username.localeCompare(b.username),
    );
  return login?.username.toLowerCase() ?? "";
}

/**
 * Runs a command; when it stops at a LinkedIn profile, counts the visit against today's limit and
 * repeats the command once with the approval for that profile. A refused count never opens it.
 */
export async function driveCounted(
  bot: Pick<Tables<"bots">, "id" | "user_id">,
  command: Command,
): Promise<DriveResult | { ok: false; error: "linkedinCapReached" }> {
  const first = await drive(bot, command);
  if (first.ok || first.error !== "profile_needed" || !first.profile) return first;
  const { data: counted, error } = await createAdminClient().rpc("sb_bump_site_visit", {
    p_user: bot.user_id,
    p_site: LINKEDIN,
    p_identity: await linkedinIdentity(bot.user_id),
    p_max: LINKEDIN_PROFILES_PER_DAY,
  });
  if (error) throw new Error(`visits: count failed: ${error.message}`);
  if (!counted) {
    track("cap_reached", { limit: "linkedin" }, bot.user_id);
    return { ok: false, error: "linkedinCapReached" };
  }
  // The repeat finishes a command already begun, so a cap crossed meanwhile does not waste the visit.
  return drive(bot, command, { approve: [first.profile], capOnlySpend: true });
}

/** What a computer tool returns when its command did not complete (S9 note cards, section 5). */
export function computerFailure(
  error: Exclude<DriveResult, { ok: true }>["error"] | "linkedinCapReached",
): { card?: "note"; code?: string; text: string } {
  switch (error) {
    case "capReached":
      return {
        card: "note",
        code: "capReached",
        text: "Today's spending limit is reached. Stop and tell the owner.",
      };
    case "computerFailed":
      return {
        card: "note",
        code: "computerFailed",
        text: "The computer could not start. Carry on with the public web and tell the owner.",
      };
    case "busy":
      return {
        card: "note",
        code: "needsOwner",
        text: "The owner has control of the computer. Wait until it is handed back; do not retry now.",
      };
    case "linkedinCapReached":
      return {
        card: "note",
        code: "linkedinCapReached",
        text: "Today's LinkedIn profile limit for this login is reached. Continue tomorrow or use the public web.",
      };
    case "profile_needed":
      return { text: "That LinkedIn profile could not be opened." };
    case "failed":
      return { text: "That did not work on the computer. Try another step or another page." };
  }
}
