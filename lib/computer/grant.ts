import "server-only";

import { randomBytes } from "node:crypto";
import type { Sandbox } from "@vercel/sandbox";
import { digest, writeState } from "@/lib/computer/sandbox";
import { VIEW_GRANT_SECONDS } from "@/lib/limits";

export type GrantKind = "observe" | "control" | "fill";

/**
 * A single-use grant: a random 32-byte value for the caller, and only its digest, kind and expiry
 * inside the computer, where the proxy redeems it once by renaming the file away.
 */
export async function makeGrant(
  vm: Sandbox,
  kind: GrantKind,
): Promise<{ grant: string; expiresAt: number }> {
  const grant = randomBytes(32).toString("base64url");
  const expiresAt = Date.now() + VIEW_GRANT_SECONDS * 1000;
  await writeState(vm, `grants/${digest(grant)}`, JSON.stringify({ kind, expiresAt }));
  return { grant, expiresAt };
}
