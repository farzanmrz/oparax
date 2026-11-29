import "server-only";

import type { SessionAuth } from "eve/context";
import { runtimeKey, type SessionMode } from "@/lib/agent/ticket";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Tables } from "@/lib/supabase/database.types";

type WithSession = { readonly session: { readonly id: string; readonly auth: SessionAuth } };
export type Principal = { userId: string; botId: string | null; mode: SessionMode };

const MODES = new Set<SessionMode>(["bot", "memory", "timer"]);

/** The Oparax caller a ticket put on this session, or null for any other caller. */
export function principalOf(auth: SessionAuth, which: "current" | "initiator" = "current") {
  const caller = auth[which];
  if (caller?.authenticator !== "oparax" || caller.principalType !== "user") return null;
  const mode = caller.attributes.mode;
  const botId = caller.attributes.botId;
  if (typeof mode !== "string" || !MODES.has(mode as SessionMode)) return null;
  return {
    userId: caller.principalId,
    botId: typeof botId === "string" ? botId : null,
    mode: mode as SessionMode,
  } satisfies Principal;
}

/** The session mode for a dynamic definition: tools and instructions return null outside theirs. */
export function modeOf(ctx: WithSession): SessionMode | null {
  return principalOf(ctx.session.auth)?.mode ?? null;
}

async function sessionRow(sessionId: string): Promise<Tables<"agent_sessions"> | null> {
  const { data, error } = await createAdminClient()
    .from("agent_sessions")
    .select("*")
    .eq("session_id", sessionId)
    .eq("runtime", runtimeKey())
    .maybeSingle();
  if (error) throw new Error(`ctx: session read failed: ${error.message}`);
  return data;
}

/**
 * Every bot tool starts here: the ticket's caller, a stored session tying this Eve session to that
 * bot in this runtime, and a live bot that belongs to the caller.
 */
export async function botOf(ctx: WithSession): Promise<{
  userId: string;
  bot: Tables<"bots">;
  mode: "bot" | "timer";
}> {
  const principal = principalOf(ctx.session.auth);
  if (!principal?.botId || (principal.mode !== "bot" && principal.mode !== "timer")) {
    throw new Error("ctx: this session is not a bot session");
  }
  const row = await sessionRow(ctx.session.id);
  if (!row || row.bot_id !== principal.botId || row.user_id !== principal.userId) {
    throw new Error("ctx: this session is not stored for that bot");
  }
  const { data: bot, error } = await createAdminClient()
    .from("bots")
    .select("*")
    .eq("id", principal.botId)
    .maybeSingle();
  if (error) throw new Error(`ctx: bot read failed: ${error.message}`);
  if (!bot || bot.user_id !== principal.userId || bot.deleting_at) {
    throw new Error("ctx: the bot is gone");
  }
  return { userId: principal.userId, bot, mode: principal.mode };
}

/** The business memory conversation's tools start here. */
export async function memoryOf(ctx: WithSession): Promise<{ userId: string }> {
  const principal = principalOf(ctx.session.auth);
  if (principal?.mode !== "memory") {
    throw new Error("ctx: this session is not the memory conversation");
  }
  const row = await sessionRow(ctx.session.id);
  if (row?.mode !== "memory" || row.user_id !== principal.userId || row.bot_id) {
    throw new Error("ctx: this session is not stored for that account");
  }
  return { userId: principal.userId };
}
