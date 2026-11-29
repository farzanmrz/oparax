import "server-only";

import { randomBytes } from "node:crypto";
import type { Sandbox } from "@vercel/sandbox";
import { digest, writeState } from "@/lib/computer/sandbox";
import { VIEW_GRANT_SECONDS } from "@/lib/limits";

export type GrantKind = "observe" | "control" | "fill";

/**
 * A single-use grant: a random 32-byte value for the caller, and only its digest, kind and expiry
 * inside the computer, where the proxy redeems it once by renaming the file away. A control grant
 * also carries the control move's epoch: the proxy refuses it once a newer move's epoch file
 * exists, so a grant redeemed late never takes control from a newer tab or after hand back.
 */
export async function makeGrant(
  vm: Sandbox,
  kind: GrantKind,
  epoch?: number,
): Promise<{ grant: string; expiresAt: number }> {
  const grant = randomBytes(32).toString("base64url");
  const expiresAt = Date.now() + VIEW_GRANT_SECONDS * 1000;
  const content = kind === "control" ? { kind, expiresAt, epoch } : { kind, expiresAt };
  await writeState(vm, `grants/${digest(grant)}`, JSON.stringify(content));
  return { grant, expiresAt };
}

/** Each control move writes its epoch, empty, before anything else it changes in the computer. */
export async function markEpoch(vm: Sandbox, epoch: number): Promise<void> {
  await writeState(vm, `epochs/${epoch}`, "");
}
