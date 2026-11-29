import type { ChannelEventContext } from "eve/channels";
import { extractBearerToken, HttpError } from "eve/channels/auth";
import { type EveAuthFn, eveChannel } from "eve/channels/eve";
import { deliveries, interaction, openInteractions, reply } from "eve/events";
import { principalOf } from "@/lib/agent/ctx";
import { verifyTicket } from "@/lib/agent/ticket";
import { track } from "@/lib/analytics/events";
import { createAdminClient } from "@/lib/supabase/admin";
import { overCap } from "@/lib/usage/ledger";

/** The earlier conversation a replacement session imports; older turns stay in the database. */
const HISTORY_LIMIT = 200;

/** The route below Eve's mount, whatever prefix the host serves it under. */
function eveRoute(request: Request): string {
  const path = new URL(request.url).pathname;
  const at = path.indexOf("/eve/v1/");
  return at >= 0 ? path.slice(at + "/eve/v1".length) : path;
}

async function createsOperation(request: Request, operationId: string): Promise<boolean> {
  // A clone, so Eve can still read the body after this check.
  const body: unknown = await request
    .clone()
    .json()
    .catch(() => null);
  return (
    typeof body === "object" &&
    body !== null &&
    Object.keys(body).length === 1 &&
    "operationId" in body &&
    body.operationId === operationId
  );
}

/** Admits a signed ticket for exactly the request it was minted for (shared.md S6). */
const ticketAuth: EveAuthFn = async (request) => {
  const claims = verifyTicket(extractBearerToken(request.headers.get("authorization")));
  if (!claims) return null;
  const route = eveRoute(request);
  const session = claims.sessionId ? `/session/${encodeURIComponent(claims.sessionId)}` : null;
  let allowed = false;
  if (claims.scope === "create") {
    allowed =
      request.method === "POST" &&
      route === "/session" &&
      !!claims.operationId &&
      (await createsOperation(request, claims.operationId));
  } else if (claims.scope === "session" && session) {
    allowed =
      (request.method === "GET" && route === `${session}/stream`) ||
      (request.method === "POST" && route === session);
  } else if (claims.scope === "end" && session) {
    allowed = request.method === "POST" && route === `${session}/end`;
  }
  if (!allowed) return null;
  const attributes: Record<string, string> = { mode: claims.mode };
  if (claims.botId) attributes.botId = claims.botId;
  return { authenticator: "oparax", principalType: "user", principalId: claims.uid, attributes };
};

async function storedSession(sessionId: string) {
  const { data, error } = await createAdminClient()
    .from("agent_sessions")
    .select("id, user_id, bot_id, mode, seeded")
    .eq("session_id", sessionId)
    .maybeSingle();
  if (error) throw new Error(`channel: session read failed: ${error.message}`);
  return data;
}

/** Claims the one-time import of the stored conversation; false when another message took it. */
async function claimSeed(rowId: string): Promise<boolean> {
  const { data, error } = await createAdminClient()
    .from("agent_sessions")
    .update({ seeded: true })
    .eq("id", rowId)
    .eq("seeded", false)
    .select("id");
  if (error) throw new Error(`channel: seed claim failed: ${error.message}`);
  return data.length > 0;
}

async function storedHistory(userId: string, botId: string | null) {
  let query = createAdminClient()
    .from("chat_messages")
    .select("id, role, text")
    .eq("user_id", userId)
    .order("id", { ascending: false })
    .limit(HISTORY_LIMIT);
  query = botId ? query.eq("bot_id", botId) : query.is("bot_id", null);
  const { data, error } = await query;
  if (error) throw new Error(`channel: history read failed: ${error.message}`);
  return data
    .reverse()
    .filter((row) => row.text.trim().length > 0)
    .map((row) => ({
      id: String(row.id),
      role: row.role === "owner" ? ("user" as const) : ("assistant" as const),
      text: row.text,
    }));
}

type Ctx = ChannelEventContext;

/** The bot a `bot` session belongs to; timer and memory sessions never touch the chat's state. */
function chatBot(ctx: Ctx): { userId: string; botId: string } | null {
  const principal = principalOf(ctx.session.auth, "initiator");
  if (!principal?.botId || principal.mode !== "bot") return null;
  return { userId: principal.userId, botId: principal.botId };
}

async function setBot(
  owner: { userId: string; botId: string },
  patch: {
    state?: string;
    state_line?: string;
    open_interactions?: { id: string; kind: string; label: string }[];
  },
) {
  const { error } = await createAdminClient()
    .from("bots")
    .update(patch)
    .eq("id", owner.botId)
    .eq("user_id", owner.userId);
  if (error) console.error("channel: bot state write failed", error.message);
}

function interactionsOf(ctx: Ctx) {
  return openInteractions(ctx.view).map((open) => ({
    id: open.interactionId,
    kind: open.call?.name ?? open.request.kind,
    label: open.request.title ?? open.call?.name ?? open.request.kind,
  }));
}

function textOf(values: readonly (string | undefined)[]): string {
  return values
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .join("\n\n");
}

export default eveChannel({
  auth: [ticketAuth],
  // A message sent while the bot works waits for the turn instead of steering it.
  turnPolicy: "queue",
  async onMessage(ctx) {
    const principal = ctx.eve.caller
      ? principalOf({ current: ctx.eve.caller, initiator: ctx.eve.caller })
      : null;
    if (!principal) throw new HttpError(401, { code: "unauthorized" });

    if (await overCap(principal.userId)) {
      track("cap_reached", { limit: "spend" }, principal.userId);
      throw new HttpError(429, { code: "capReached", message: "capReached" });
    }
    if (principal.botId) {
      const { data: bot, error } = await createAdminClient()
        .from("bots")
        .select("user_id, deleting_at")
        .eq("id", principal.botId)
        .maybeSingle();
      if (error) throw new Error(`channel: bot read failed: ${error.message}`);
      if (!bot || bot.user_id !== principal.userId || bot.deleting_at) {
        throw new HttpError(404, { code: "not_found" });
      }
    }

    const sessionId = ctx.eve.sessionId;
    const row = sessionId ? await storedSession(sessionId) : null;
    if (!row || row.user_id !== principal.userId || row.bot_id !== principal.botId) {
      throw new HttpError(404, { code: "not_found" });
    }

    // Nothing the browser sends as per-turn context reaches the model (S12).
    const base = { auth: ctx.eve.caller, clientContext: [] as string[] };
    if (row.seeded || principal.mode === "timer" || !(await claimSeed(row.id))) return base;
    const history = await storedHistory(principal.userId, principal.botId);
    return history.length > 0 ? { ...base, history } : base;
  },
  events: {
    async "turn.started"(_event, ctx) {
      const owner = chatBot(ctx);
      if (owner) await setBot(owner, { state: "working", state_line: "Working" });
    },
    async "turn.settled"(event, ctx) {
      const owner = chatBot(ctx);
      if (owner) {
        await setBot(owner, {
          state: "idle",
          state_line: "",
          open_interactions: interactionsOf(ctx),
        });
      }

      const principal = principalOf(ctx.session.auth, "initiator");
      if (!principal || principal.mode === "timer") return;
      const turnId = event.data.turnId;
      const said = textOf(
        deliveries(ctx.view, { turnId }).flatMap((delivery) =>
          (delivery.parts ?? []).map((part) => (part.kind === "text" ? part.text : undefined)),
        ),
      );
      const answered = textOf(
        reply(ctx.view, turnId).map((part) =>
          part.kind === "text" && typeof part.value === "string" ? part.value : undefined,
        ),
      );
      const rows = [
        { role: "owner", text: said },
        { role: "bot", text: answered },
      ]
        .filter((row) => row.text.length > 0)
        .map((row) => ({
          ...row,
          user_id: principal.userId,
          bot_id: principal.botId,
          session_id: ctx.session.id,
          turn_id: turnId,
        }));
      for (const row of rows) {
        const { error } = await createAdminClient().from("chat_messages").insert(row);
        // 23505: this turn was already copied (a replayed event).
        if (error && error.code !== "23505") {
          console.error("channel: chat copy failed", error.message);
        }
      }
    },
    async "interaction.opened"(_event, ctx) {
      const owner = chatBot(ctx);
      if (owner) await setBot(owner, { open_interactions: interactionsOf(ctx) });
    },
    async "interaction.settled"(event, ctx) {
      const owner = chatBot(ctx);
      if (!owner) return;
      await setBot(owner, { open_interactions: interactionsOf(ctx) });
      const { outcome } = event.data;
      if (outcome !== "accepted" && outcome !== "declined") return;
      const tool = interaction(ctx.view, event.data.interactionId)?.call?.name;
      if (tool === "sign_in") {
        track(
          "login_decided",
          { decision: outcome === "accepted" ? "once" : "deny" },
          owner.userId,
        );
      } else if (tool === "find_email") {
        track(
          "lookup_decided",
          { decision: outcome === "accepted" ? "allow" : "deny" },
          owner.userId,
        );
      }
    },
  },
});
