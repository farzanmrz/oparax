import "server-only";

import { z } from "zod";
import { reachComputer } from "@/lib/computer/sandbox";
import type { Tables } from "@/lib/supabase/database.types";

export type Command =
  | { cmd: "open"; url: string }
  | { cmd: "read" }
  | { cmd: "click"; text: string }
  | { cmd: "type"; text: string }
  | { cmd: "press"; key: string };

export type DriveResult =
  | { ok: true; text?: string; title?: string; url?: string }
  | {
      ok: false;
      error: "busy" | "failed" | "profile_needed" | "capReached" | "computerFailed";
      url?: string;
      profile?: string;
    };

/** The longest one browser command may run, a page load and its settling included. */
const COMMAND_MS = 90_000;

const answerSchema = z.union([
  z.object({
    ok: z.literal(true),
    text: z.string().optional(),
    title: z.string().optional(),
    url: z.string().optional(),
  }),
  z.object({
    ok: z.literal(false),
    error: z.enum(["busy", "failed", "profile_needed"]),
    url: z.string().optional(),
    profile: z.string().optional(),
  }),
]);

/**
 * S14: one browser command on the bot's computer, which it starts or extends first (so the cap
 * check and the usage row come with it). `approve` carries the server's approval of LinkedIn
 * profiles by their normalized name, after the visit was counted. `capOnlySpend` is for a
 * command that continues work already begun on a running computer (sandbox.ts).
 */
export async function drive(
  bot: Pick<Tables<"bots">, "id" | "user_id">,
  command: Command,
  options: { approve?: string[]; capOnlySpend?: boolean } = {},
): Promise<DriveResult> {
  const { approve, capOnlySpend } = options;
  const reached = await reachComputer(bot, { capOnlySpend });
  if (!reached.ok) return reached;
  const { vm, dir } = reached.computer;
  const run = await vm.runCommand({
    cmd: "node",
    args: [`${dir}/driver.cjs`, JSON.stringify(approve ? { ...command, approve } : command)],
    timeoutMs: COMMAND_MS,
  });
  if (run.exitCode !== 0) return { ok: false, error: "failed" };
  try {
    const parsed = answerSchema.safeParse(JSON.parse(await run.stdout()));
    return parsed.success ? parsed.data : { ok: false, error: "failed" };
  } catch {
    return { ok: false, error: "failed" };
  }
}
