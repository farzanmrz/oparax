import "server-only";

import { cache } from "react";
import type { createClient } from "@/lib/supabase/server";

type ServerClient = Awaited<ReturnType<typeof createClient>>;

export type RosterBot = {
  id: string;
  name: string;
  tone: "teal" | "blue";
  stateLine: string;
  waiting: boolean;
};

/** The rail's rows, through the caller's RLS-scoped client, oldest first. Cached per request, so
 * the layout's rail and the /bots page share one read. */
export const listBots = cache(async (supabase: ServerClient): Promise<RosterBot[]> => {
  const [bots, emails] = await Promise.all([
    supabase
      .from("bots")
      .select("id, name, tone, state_line, open_interactions")
      .is("deleting_at", null)
      .order("created_at", { ascending: true }),
    // A draft waits for the owner's OK; a timed follow-up that failed or is unconfirmed waits
    // for him to look, because nobody was watching when it ran.
    supabase
      .from("emails")
      .select("bot_id")
      .or("status.eq.draft,and(origin.eq.timer,status.in.(failed,unconfirmed))"),
  ]);
  if (bots.error) throw new Error(`bots: roster read failed: ${bots.error.message}`);
  if (emails.error) throw new Error(`bots: waiting emails read failed: ${emails.error.message}`);

  const waitingOnEmail = new Set(emails.data.map((row) => row.bot_id));
  return bots.data.map((bot) => ({
    id: bot.id,
    name: bot.name,
    tone: bot.tone === "blue" ? "blue" : "teal",
    stateLine: bot.state_line,
    waiting:
      (Array.isArray(bot.open_interactions) && bot.open_interactions.length > 0) ||
      waitingOnEmail.has(bot.id),
  }));
});
