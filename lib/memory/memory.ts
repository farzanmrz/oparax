import "server-only";

import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";

// Limits carried from origin/main:lib/business-memory.mjs (shared.md section 3).
export const MEMORY_LIMITS = { sells: 3000, buyers: 2500, proof: 3500, voice: 2500 } as const;

export type MemoryField = keyof typeof MEMORY_LIMITS;
export type Memory = Record<MemoryField, string>;
export type StoredMemory = { memory: Memory; version: number; doneAt: string | null };
export type SaveMemoryResult =
  | { ok: true; version: number }
  | { ok: false; error: "stale" | "invalid" };

const EMPTY: Memory = { sells: "", buyers: "", proof: "", voice: "" };

// The same control-character and credential patterns origin/main rejects: a business field is
// sent to the model as data, so a pasted key must never be stored there.
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const CREDENTIAL =
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|\b(?:sb_secret_|sk_live_|ghp_|github_pat_)[A-Za-z0-9_=-]{16,}|\bBearer\s+[A-Za-z0-9._~-]{30,}/i;

function fieldSchema(limit: number) {
  return z
    .string()
    .transform((value) => value.replace(/\r\n?/g, "\n").trim())
    .pipe(
      z
        .string()
        .max(limit)
        .refine((value) => !CONTROL.test(value) && !CREDENTIAL.test(value)),
    );
}

const memorySchema = z.object({
  sells: fieldSchema(MEMORY_LIMITS.sells),
  buyers: fieldSchema(MEMORY_LIMITS.buyers),
  proof: fieldSchema(MEMORY_LIMITS.proof),
  voice: fieldSchema(MEMORY_LIMITS.voice),
});

export const memoryPatchSchema = memorySchema.partial().strict();

/** A stored field that no longer passes the rules reads as empty rather than reaching a prompt. */
function project(stored: unknown): Memory {
  const source = stored !== null && typeof stored === "object" ? stored : {};
  const memory = { ...EMPTY };
  for (const field of Object.keys(MEMORY_LIMITS) as MemoryField[]) {
    const parsed = memorySchema.shape[field].safeParse((source as Record<string, unknown>)[field]);
    if (parsed.success) memory[field] = parsed.data;
  }
  return memory;
}

export async function readMemory(userId: string): Promise<StoredMemory> {
  const { data, error } = await createAdminClient()
    .from("accounts")
    .select("memory, memory_version, memory_done_at")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`memory: read failed: ${error.message}`);
  if (!data) return { memory: { ...EMPTY }, version: 0, doneAt: null };
  return {
    memory: project(data.memory),
    version: data.memory_version,
    doneAt: data.memory_done_at,
  };
}

export async function saveMemory(
  userId: string,
  patch: unknown,
  expectedVersion: number,
): Promise<SaveMemoryResult> {
  const parsed = memoryPatchSchema.safeParse(patch);
  if (!parsed.success || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
    return { ok: false, error: "invalid" };
  }

  const admin = createAdminClient();
  const { error: ensureError } = await admin.rpc("sb_ensure_account", { p_user: userId });
  if (ensureError)
    throw new Error(`memory: account row could not be ensured: ${ensureError.message}`);

  const current = await readMemory(userId);
  if (current.version !== expectedVersion) return { ok: false, error: "stale" };

  const memory = { ...current.memory, ...parsed.data };
  const doneAt =
    current.doneAt ?? (memory.sells && memory.buyers ? new Date().toISOString() : null);
  const version = expectedVersion + 1;
  // The merge above is safe because this update only lands while the version is still the one
  // read: a save from another tab in between raises it and this one matches no row.
  const { data, error } = await admin
    .from("accounts")
    .update({ memory, memory_version: version, memory_done_at: doneAt })
    .eq("user_id", userId)
    .eq("memory_version", expectedVersion)
    .select("memory_version");
  if (error) throw new Error(`memory: save failed: ${error.message}`);
  if (data.length === 0) return { ok: false, error: "stale" };
  return { ok: true, version };
}
