import { defineInstrumentation } from "eve/instrumentation";
import { MODEL_ID, MODEL_PRICES, SEARCH_USD } from "@/lib/limits";
import { createAdminClient } from "@/lib/supabase/admin";
import { recordUsage } from "@/lib/usage/ledger";

type Owner = { userId: string; botId: string | null };

// A session's owner never changes, so one read per session and process is enough.
const owners = new Map<string, Owner>();

async function ownerOf(sessionId: string): Promise<Owner | null> {
  const known = owners.get(sessionId);
  if (known) return known;
  const { data, error } = await createAdminClient()
    .from("agent_sessions")
    .select("user_id, bot_id")
    .eq("session_id", sessionId)
    .maybeSingle();
  if (error) throw new Error(`usage: session read failed: ${error.message}`);
  if (!data) return null;
  const owner = { userId: data.user_id, botId: data.bot_id };
  owners.set(sessionId, owner);
  return owner;
}

function gatewayField(metadata: Readonly<Record<string, unknown>> | undefined, key: string) {
  const gateway = metadata?.gateway;
  if (typeof gateway !== "object" || gateway === null) return undefined;
  return (gateway as Record<string, unknown>)[key];
}

/** cogs.md section 1 prices, at the tier the call's context size falls in. */
function estimate(usage: { inputTokens?: number; outputTokens?: number; cacheRead?: number }) {
  const input = usage.inputTokens ?? 0;
  const cached = Math.min(usage.cacheRead ?? 0, input);
  const tier = input > MODEL_PRICES.tierTokens ? MODEL_PRICES.high : MODEL_PRICES.low;
  return (
    ((input - cached) * tier.input +
      cached * tier.cachedRead +
      (usage.outputTokens ?? 0) * tier.output) /
    1e6
  );
}

export default defineInstrumentation({
  events: {
    async "model.call.settled"(event) {
      if (event.outcome !== "completed") return;
      const owner = await ownerOf(event.scope.sessionId);
      if (!owner) return;
      const { usage } = event;
      const reported = Number(gatewayField(event.providerMetadata, "cost") ?? usage.costUsd);
      // The Gateway has reported $0 for real calls (cogs.md), so 0 counts as missing.
      const fromGateway = Number.isFinite(reported) && reported > 0;
      const generationId = gatewayField(event.providerMetadata, "generationId");
      await recordUsage({
        userId: owner.userId,
        botId: owner.botId,
        sessionId: event.scope.sessionId,
        kind: "model",
        usd: fromGateway
          ? reported
          : estimate({
              inputTokens: usage.inputTokens,
              outputTokens: usage.outputTokens,
              cacheRead: usage.inputTokenDetails?.cacheReadTokens,
            }),
        basis: fromGateway ? "gateway" : "estimate",
        model: event.responseModelId ?? MODEL_ID,
        tokensIn: usage.inputTokens,
        tokensOut: usage.outputTokens,
        externalId: typeof generationId === "string" ? generationId : event.idempotencyKey,
      });
    },
    // The call event names the tool even when content is not captured. Neither Eve's nor the
    // Gateway's docs say whether a call's reported cost already contains its search fee, or
    // itemize it, so each search is counted at the most one can cost (shared.md section 2).
    async "call.requested"(event) {
      if (event.toolName !== "web_search") return;
      const owner = await ownerOf(event.scope.sessionId);
      if (!owner) return;
      await recordUsage({
        userId: owner.userId,
        botId: owner.botId,
        sessionId: event.scope.sessionId,
        kind: "search",
        usd: SEARCH_USD,
        basis: "bound",
        externalId: event.idempotencyKey,
      });
    },
  },
});
