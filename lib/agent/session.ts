import "server-only";

import { z } from "zod";
import {
  appOrigin,
  eveHeaders,
  mintTicket,
  runtimeKey,
  type SessionMode,
} from "@/lib/agent/ticket";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Tables } from "@/lib/supabase/database.types";

type SessionRow = Tables<"agent_sessions">;
type Owner = { userId: string; botId: string | null; mode: SessionMode };

const createdSchema = z.object({ sessionId: z.string().min(1).max(200) });
const deliverySchema = z.object({ deliveryId: z.string().min(1) });
const replyBodySchema = z.object({ status: z.string().optional(), code: z.string().optional() });

/** Eve's answers that mean a stored session can no longer take messages here (channels/eve.mdx). */
const GONE_STATUS = new Set(["no_active_session", "unsupported"]);
const GONE_CODES = new Set(["session_not_active", "session_stranded", "session_expired"]);

function eveUrl(path: string): string {
  return new URL(`/eve/v1${path}`, appOrigin()).toString();
}

async function eveFetch(path: string, bearer: string, body: unknown): Promise<Response> {
  return fetch(eveUrl(path), {
    method: "POST",
    headers: eveHeaders(bearer),
    body: JSON.stringify(body),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
}

/** An operation id Eve accepts and that names the session's subject, runtime and generation. */
function operationId(subject: string, generation: string): string {
  const clean = (value: string) => value.replace(/[^A-Za-z0-9_-]/g, "_");
  return `oparax-${subject}-${clean(runtimeKey())}-${clean(generation)}`.slice(0, 200);
}

async function createEveSession(
  owner: Owner,
  subject: string,
  generation: string,
): Promise<string> {
  const op = operationId(subject, generation);
  const { bearer } = mintTicket({
    uid: owner.userId,
    botId: owner.botId,
    mode: owner.mode,
    scope: "create",
    operationId: op,
  });
  const response = await eveFetch("/session", bearer, { operationId: op });
  const body = createdSchema.safeParse(await response.json().catch(() => null));
  if (!response.ok || !body.success) {
    throw new Error(`session: Eve did not create a session (${response.status})`);
  }
  return body.data.sessionId;
}

export async function endEveSession(owner: Owner, sessionId: string): Promise<void> {
  const { bearer } = mintTicket({
    uid: owner.userId,
    botId: owner.botId,
    mode: owner.mode,
    scope: "end",
    sessionId,
  });
  const response = await eveFetch(`/session/${encodeURIComponent(sessionId)}/end`, bearer, {});
  await response.body?.cancel();
}

/** Whether Eve can still run this session here; prepares it on this deployment when it can. */
async function sessionAlive(owner: Owner, sessionId: string): Promise<boolean> {
  const { bearer } = mintTicket({
    uid: owner.userId,
    botId: owner.botId,
    mode: owner.mode,
    scope: "session",
    sessionId,
  });
  const response = await eveFetch(`/session/${encodeURIComponent(sessionId)}`, bearer, {});
  const body = replyBodySchema.safeParse(await response.json().catch(() => null));
  const status = body.success ? body.data.status : undefined;
  const code = body.success ? body.data.code : undefined;
  // On a local machine Eve answers "unsupported" for every session, live or finished, because its
  // local store never moves a session (measured November 30, 2026). Read as gone, that replaced
  // the chat's session on every page load and every bearer renewal, and cut the page off from a
  // bot that was still working. Locally only "no_active_session" means gone.
  if (response.ok) {
    if (status === "unsupported" && runtimeKey() === "local") return true;
    return !(status && GONE_STATUS.has(status));
  }
  if (code && GONE_CODES.has(code)) return false;
  if (response.status === 410) return false;
  throw new Error(`session: Eve could not prepare the session (${response.status})`);
}

async function findRow(owner: Owner): Promise<SessionRow | null> {
  const admin = createAdminClient();
  let query = admin
    .from("agent_sessions")
    .select("*")
    .eq("mode", owner.mode)
    .eq("runtime", runtimeKey());
  query = owner.botId
    ? query.eq("bot_id", owner.botId)
    : query.eq("user_id", owner.userId).is("bot_id", null);
  const { data, error } = await query.maybeSingle();
  if (error) throw new Error(`session: read failed: ${error.message}`);
  return data;
}

/**
 * This runtime's session for a bot's chat or the business memory conversation. A session Eve no
 * longer runs is replaced; the replacement starts unseeded, so the channel imports the stored
 * conversation with its first message.
 */
export async function ensureSession(
  owner: {
    userId: string;
    botId: string | null;
    mode: "bot" | "memory";
  },
  // `fresh` is the owner's own Reconnect: the stored session is replaced without asking Eve.
  { fresh = false }: { fresh?: boolean } = {},
): Promise<SessionRow> {
  const admin = createAdminClient();
  const existing = await findRow(owner);
  if (existing && !fresh && (await sessionAlive(owner, existing.session_id))) return existing;
  if (existing) {
    const { data: removed, error: deleteError } = await admin
      .from("agent_sessions")
      .delete()
      .eq("id", existing.id)
      .eq("session_id", existing.session_id)
      .select("id");
    if (deleteError) throw new Error(`session: dead session delete failed: ${deleteError.message}`);
    // The old session's open requests (an approval, a question) and its working line died with
    // it; left on the bot they would hold the new chat's message box for a popup that no longer
    // exists, or show the bot working forever. Only the call that removed the old session clears
    // them, so a second replacer never wipes what the new session has asked since.
    if (removed.length > 0 && owner.mode === "bot" && owner.botId) {
      const { error } = await admin
        .from("bots")
        .update({ open_interactions: [], state: "idle", state_line: "" })
        .eq("id", owner.botId)
        .eq("user_id", owner.userId);
      if (error) throw new Error(`session: open requests clear failed: ${error.message}`);
    }
  }

  // The generation names the session being replaced, so racing requests that replace the same
  // one ask Eve with the same operation id and get the same new session back.
  const sessionId = await createEveSession(
    owner,
    owner.botId ?? owner.userId,
    existing?.session_id ?? "0",
  );
  const { data, error } = await admin
    .from("agent_sessions")
    .insert({
      user_id: owner.userId,
      bot_id: owner.botId,
      mode: owner.mode,
      runtime: runtimeKey(),
      session_id: sessionId,
    })
    .select("*")
    .single();
  if (data) return data;
  if (error?.code !== "23505") throw new Error(`session: insert failed: ${error?.message}`);

  // Another request stored its session first; that one wins and ours is ended.
  const winner = await findRow(owner);
  if (!winner) throw new Error("session: the stored session disappeared");
  if (winner.session_id !== sessionId) await endEveSession(owner, sessionId);
  return winner;
}

/** A browser bearer for one stored session: its stream and its messages only. */
export function sessionTicket(row: SessionRow) {
  const mode = row.mode === "memory" ? "memory" : "bot";
  const { bearer, expiresAt } = mintTicket({
    uid: row.user_id,
    botId: row.bot_id,
    mode,
    scope: "session",
    sessionId: row.session_id,
  });
  return { sessionId: row.session_id, bearer, expiresAt };
}

async function sendMessage(
  owner: Owner,
  sessionId: string,
  message: string,
  idempotencyKey: string,
): Promise<string> {
  const { bearer } = mintTicket({
    uid: owner.userId,
    botId: owner.botId,
    mode: owner.mode,
    scope: "session",
    sessionId,
  });
  const deadline = Date.now() + 20_000;
  // A session just created can answer session_not_ready while it boots (origin/main's bridge).
  for (let wait = 200; ; wait = Math.min(wait * 2, 2000)) {
    const response = await eveFetch(`/session/${encodeURIComponent(sessionId)}`, bearer, {
      message,
      idempotencyKey,
    });
    const body: unknown = await response.json().catch(() => null);
    const delivery = deliverySchema.safeParse(body);
    if (response.ok && delivery.success) return delivery.data.deliveryId;
    const code = replyBodySchema.safeParse(body).data?.code;
    if (code !== "session_not_ready" || Date.now() + wait > deadline) {
      throw new Error(`session: Eve did not accept the message (${response.status} ${code ?? ""})`);
    }
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}

/**
 * The timed follow-up's own short session: never shown in the chat and never seeded with it. Its
 * result reaches the owner as the email it writes.
 */
export async function startTimerSession(input: {
  userId: string;
  botId: string;
  followUpId: string;
  firstEmailId: string;
}): Promise<void> {
  const admin = createAdminClient();
  const owner: Owner = { userId: input.userId, botId: input.botId, mode: "timer" };
  const { data: earlier, error: readError } = await admin
    .from("agent_sessions")
    .select("*")
    .eq("follow_up_id", input.followUpId)
    .maybeSingle();
  if (readError) throw new Error(`session: timer read failed: ${readError.message}`);
  if (earlier) {
    await endEveSession(owner, earlier.session_id);
    await admin.from("agent_sessions").delete().eq("id", earlier.id);
  }

  const sessionId = await createEveSession(owner, input.followUpId, earlier?.session_id ?? "0");
  const { error } = await admin.from("agent_sessions").insert({
    user_id: input.userId,
    bot_id: input.botId,
    mode: "timer",
    runtime: runtimeKey(),
    session_id: sessionId,
    follow_up_id: input.followUpId,
    seeded: true,
  });
  if (error) {
    await endEveSession(owner, sessionId);
    throw new Error(`session: timer insert failed: ${error.message}`);
  }
  await sendMessage(
    owner,
    sessionId,
    `Write the follow-up for the email with id ${input.firstEmailId}.`,
    input.followUpId,
  );
}

/** One owner-side message to the bot's chat session in this runtime, sent from the server. */
export async function tellBot(
  bot: { id: string; user_id: string },
  text: string,
  key: string,
): Promise<void> {
  const owner = { userId: bot.user_id, botId: bot.id, mode: "bot" as const };
  const row = await ensureSession(owner);
  await sendMessage(owner, row.session_id, text, key);
}
