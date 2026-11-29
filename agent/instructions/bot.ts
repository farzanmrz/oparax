import { calls } from "eve/events";
import { defineDynamic, defineInstructions } from "eve/instructions";
import { principalOf } from "@/lib/agent/ctx";
import { createAdminClient } from "@/lib/supabase/admin";

const SETUP: Record<string, string> = {
  who: "Ask who the owner wants you to find: the kind of company, the role, and anything that marks a good fit. Ask one short question at a time.",
  where:
    "Ask where to look for them: the sites, communities, lists or kinds of pages where these people show up.",
  send: "Settle how to send: suggest an email name with propose_email_name and let the owner create the inbox on its card.",
};

// The bot's own instructions, and while setup is not done, the guided setup that writes them.
export default defineDynamic(async (ctx) => {
  const principal = principalOf(ctx.session.auth);
  if (!principal?.botId || (principal.mode !== "bot" && principal.mode !== "timer")) return null;
  const { userId, botId, mode } = principal;
  // A setup_bot call earlier in this turn moves the step, so the read is taken again after it.
  const setups = calls(ctx.view, { name: "setup_bot" }).length;
  const bot = await ctx.memo(["bot", ctx.turn?.id ?? null, setups], async () => {
    const { data, error } = await createAdminClient()
      .from("bots")
      .select("name, instructions, setup_state")
      .eq("id", botId)
      .eq("user_id", userId)
      .single();
    if (error) throw new Error(`instructions: bot read failed: ${error.message}`);
    return data;
  });

  const lines = [
    "<bot_instructions>",
    `Your name is ${bot.name}. The owner wrote these instructions for you; follow them.`,
    bot.instructions.trim() || "No instructions yet.",
    "</bot_instructions>",
  ];
  const step = SETUP[bot.setup_state];
  if (mode === "bot" && step) {
    lines.push(
      `<setup step="${bot.setup_state}">`,
      "This bot is new. Set it up with the owner in a short conversation before any other work.",
      step,
      "As each answer is settled, call setup_bot with the next step, a short name for the bot once you know who it finds, and the instructions so far written as plain rules in the owner's words.",
      "</setup>",
    );
  }
  return defineInstructions({ content: lines.join("\n") });
});
