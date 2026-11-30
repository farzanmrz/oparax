import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { TICKET_MINUTES } from "@/lib/limits";

export type SessionMode = "bot" | "memory" | "timer";
export type TicketScope = "create" | "session" | "end";

const claimsSchema = z
  .object({
    uid: z.uuid(),
    botId: z.uuid().nullable(),
    mode: z.enum(["bot", "memory", "timer"]),
    scope: z.enum(["create", "session", "end"]),
    sessionId: z.string().min(1).max(200).optional(),
    operationId: z.string().min(1).max(200).optional(),
    exp: z.number().int(),
  })
  .strict();

export type TicketClaims = z.infer<typeof claimsSchema>;

/** Where this server reaches itself: APP_ORIGIN on a deployment, the dev server on localhost. */
export function appOrigin(): string {
  return process.env.APP_ORIGIN || "http://localhost:3000";
}

/** Localhost and the beta deployment share one database but not one Eve store. */
export function runtimeKey(): string {
  const env = process.env.VERCEL_ENV;
  return env ? `${env}:${process.env.VERCEL_GIT_COMMIT_REF ?? ""}` : "local";
}

function mac(data: string): string {
  const secret = process.env.BOT_SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("ticket: BOT_SESSION_SECRET is not set");
  // The purpose string keeps a ticket from ever verifying as another signed value of this app.
  return createHmac("sha256", secret).update(`ticket:${data}`).digest("base64url");
}

export function mintTicket(input: Omit<TicketClaims, "exp">): {
  bearer: string;
  expiresAt: number;
} {
  const expiresAt = Date.now() + TICKET_MINUTES * 60_000;
  const data = Buffer.from(JSON.stringify({ ...input, exp: expiresAt })).toString("base64url");
  return { bearer: `${data}.${mac(data)}`, expiresAt };
}

export function verifyTicket(bearer: string | null | undefined): TicketClaims | null {
  if (!bearer || bearer.length > 2000) return null;
  const [data, signature, extra] = bearer.split(".");
  if (!data || !signature || extra !== undefined) return null;
  const expected = Buffer.from(mac(data));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const parsed = claimsSchema.safeParse(JSON.parse(Buffer.from(data, "base64url").toString()));
    if (!parsed.success || parsed.data.exp <= Date.now()) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

/** Headers for this server's own calls to Eve's routes on its origin. */
export function eveHeaders(bearer: string): Record<string, string> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${bearer}`,
    "content-type": "application/json",
  };
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  if (bypass) headers["x-vercel-protection-bypass"] = bypass;
  return headers;
}
