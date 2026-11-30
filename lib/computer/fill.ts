import "server-only";

import { z } from "zod";
import { makeGrant } from "@/lib/computer/grant";
import { reachComputer } from "@/lib/computer/sandbox";
import { FILL_SECONDS } from "@/lib/limits";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Tables } from "@/lib/supabase/database.types";

export type FillResult = "signed_in" | "needs_owner" | "wrong_site" | "failed" | "capReached";

const answerSchema = z.object({
  result: z.enum(["signed_in", "needs_owner", "wrong_site", "failed"]),
});

async function setFilling(botId: string, filling: boolean): Promise<void> {
  const { error } = await createAdminClient()
    .from("computers")
    .update({ filling, updated_at: new Date().toISOString() })
    .eq("bot_id", botId);
  if (error) throw new Error(`computer: filling flag write failed: ${error.message}`);
}

/**
 * S14: types a saved login into the page on the bot's computer. The caller passes the login it
 * read; this code never reads a secret itself and keeps the login out of every log and result.
 * The preview stops asking for pictures while `filling` is set.
 */
export async function fillOnComputer(
  bot: Pick<Tables<"bots">, "id" | "user_id">,
  login: { site: string; username: string; password: string },
): Promise<FillResult> {
  // The sign-in already started the computer; only a new start is refused at the cap.
  const reached = await reachComputer(bot, { capOnlySpend: true });
  if (!reached.ok) return reached.error === "capReached" ? "capReached" : "failed";
  const { vm, endpoint } = reached.computer;
  const { grant } = await makeGrant(vm, "fill");
  await setFilling(bot.id, true);
  try {
    const response = await fetch(`${endpoint}/fill`, {
      method: "POST",
      headers: { authorization: `Bearer ${grant}`, "content-type": "application/json" },
      body: JSON.stringify(login),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout((FILL_SECONDS + 10) * 1000),
    });
    if (!response.ok) return "failed";
    const parsed = answerSchema.safeParse(await response.json());
    return parsed.success ? parsed.data.result : "failed";
  } catch {
    return "failed";
  } finally {
    await setFilling(bot.id, false);
  }
}
