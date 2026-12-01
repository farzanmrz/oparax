import { calls } from "eve/events";
import { defineDynamic, defineTool } from "eve/tools";
import { z } from "zod";
import { botOf, principalOf } from "@/lib/agent/ctx";
import { setupStepOf } from "@/lib/bots/setup";
import { EMAIL_LOCAL_MAX, EMAIL_LOCAL_MIN, emailLocalSchema } from "@/lib/mail/inbox";
import { createAdminClient } from "@/lib/supabase/admin";

const proposeEmailName = defineTool({
  description: [
    "Shows the owner the card for where this bot sends from: a proposed email name for an inbox of its own, which the owner can change and create, and the owner's connected Gmail accounts with a button to connect one.",
    "Use it once in a new bot's setup, at the last step, after who it goes after, where it looks and what it is called are settled.",
    `Pass local as the part before the at sign: ${EMAIL_LOCAL_MIN} to ${EMAIL_LOCAL_MAX} lowercase letters, digits, dots or hyphens, starting with a letter, such as the owner's first name.`,
    "It returns that the card is shown; the owner picks on it, and a new address can never be changed afterwards.",
  ].join(" "),
  inputSchema: z.object({ local: z.string().min(1).max(200) }),
  async execute({ local }, ctx) {
    const { bot } = await botOf(ctx);
    if (bot.email_address || bot.inbox_state === "ready") {
      return `REFUSED: this bot already has its address, ${bot.email_address ?? "set"}. It cannot be changed.`;
    }
    const parsed = emailLocalSchema.safeParse(local);
    if (!parsed.success) {
      return `REFUSED: the email name must be ${EMAIL_LOCAL_MIN} to ${EMAIL_LOCAL_MAX} lowercase letters, digits, dots or hyphens and start with a letter. Call propose_email_name again with a name that fits.`;
    }
    return {
      card: "email_name",
      suggested: parsed.data,
      text: "The card is shown. Wait for the owner to create the inbox or pick a Gmail account on it.",
    };
  },
});

// Offered only in a bot's chat while its setup is at the last step, where it sends from. The read is memoized on
// the turn and on its setup_bot calls, so a step setup_bot moves on is seen in the same turn.
export default defineDynamic(async (ctx) => {
  const principal = principalOf(ctx.session.auth);
  if (principal?.mode !== "bot" || !principal.botId) return null;
  const botId = principal.botId;
  const setups = calls(ctx.view, { name: "setup_bot" }).length;
  const step = await ctx.memo(["setup-step", ctx.turn?.id ?? null, setups], async () => {
    const { data, error } = await createAdminClient()
      .from("bots")
      .select("setup_state, name")
      .eq("id", botId)
      .eq("user_id", principal.userId)
      .maybeSingle();
    if (error) throw new Error(`propose_email_name: bot read failed: ${error.message}`);
    return data ? setupStepOf(data.setup_state, data.name) : null;
  });
  return step === "send" ? proposeEmailName : null;
});
