import "server-only";

import { z } from "zod";
import { getSiteOrigin } from "@/lib/site-origin";
import { createClient } from "@/lib/supabase/server";
import { safeAuthDestination } from "@/lib/validation";

const authProviderSchema = z.enum(["google", "x"]);

export async function oauthUrl(provider: unknown, next: unknown): Promise<string | null> {
  const parsed = authProviderSchema.safeParse(provider);
  if (!parsed.success) return null;

  const redirectTo = new URL("/auth/confirm", await getSiteOrigin());
  const destination = safeAuthDestination(next);
  if (destination) redirectTo.searchParams.set("next", destination);
  redirectTo.searchParams.set("method", "oauth");

  const { data, error } = await (await createClient()).auth.signInWithOAuth({
    provider: parsed.data,
    options: { redirectTo: redirectTo.toString() },
  });
  return error ? null : data.url;
}

export function signedInDestination(next: unknown): string {
  return safeAuthDestination(next) ?? "/bots";
}
