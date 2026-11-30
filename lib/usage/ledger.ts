import "server-only";

import { DAILY_CAP_USD } from "@/lib/limits";
import { createAdminClient } from "@/lib/supabase/admin";

export type UsageRow = {
  userId: string;
  botId: string | null;
  sessionId?: string;
  kind: "model" | "search" | "computer";
  usd: number;
  basis: "gateway" | "estimate" | "bound";
  model?: string;
  tokensIn?: number;
  tokensOut?: number;
  externalId?: string;
};

/** One paid call. A repeat of the same (kind, externalId) is ignored, so a replayed event is safe. */
export async function recordUsage(row: UsageRow): Promise<void> {
  const { error } = await createAdminClient()
    .from("usage_ledger")
    .insert({
      user_id: row.userId,
      bot_id: row.botId,
      session_id: row.sessionId ?? null,
      kind: row.kind,
      usd: Math.round(row.usd * 1e6) / 1e6,
      basis: row.basis,
      model: row.model ?? null,
      tokens_in: row.tokensIn ?? null,
      tokens_out: row.tokensOut ?? null,
      external_id: row.externalId ?? null,
    });
  // 23505 is the unique (kind, external_id) index: this call is already recorded.
  if (error && error.code !== "23505") throw new Error(`ledger: insert failed: ${error.message}`);
}

/** Whether the account's recorded spend today has reached the daily cap. Read fresh every time. */
export async function overCap(userId: string): Promise<boolean> {
  const { data, error } = await createAdminClient().rpc("sb_spent_today", { p_user: userId });
  if (error) throw new Error(`ledger: spend read failed: ${error.message}`);
  return Number(data) >= DAILY_CAP_USD;
}
