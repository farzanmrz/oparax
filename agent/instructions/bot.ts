import { calls } from "eve/events";
import { defineDynamic, defineInstructions } from "eve/instructions";
import { principalOf } from "@/lib/agent/ctx";
import { type SetupStep, setupStepOf } from "@/lib/bots/setup";
import { createAdminClient } from "@/lib/supabase/admin";

const SETUP: Record<SetupStep, string> = {
  who: "This is the first step, who it goes after. Ask which buyers this bot should go after: the kind of company, the role, and anything that marks a good fit. Use what the account data says the owner sells to make the question concrete. When it is settled, call setup_bot with step where and the instructions so far, and pass no name.",
  where:
    "This is the second step, where it looks. Ask where to look for these people: the sites, communities, lists or kinds of pages where they show up. Say that the public web needs nothing from the owner. When they name a site that needs signing in, such as LinkedIn, offer two ways and let them pick: signing in themselves on your computer, which works with any method such as Continue with Google, or saving a username and password under Vault at the bottom left. When they pick signing in themselves, open that site's sign-in page with computer_open, ask them to press Open on the computer panel at the top right, press Take control, sign in, press Hand back and tell you, then read the page to confirm. A sign-in is optional: they can skip it and add one later. When where to look is settled, call setup_bot with step send and the instructions so far, and pass no name.",
  name: "This is the third step, what it is called. Propose one short name for this bot, taken from who it goes after, and ask the owner to accept it or give another. When the owner answers, call setup_bot with step send and that name.",
  send: "This is the last step, where it sends from. There are two ways, and the owner picks one on a card: a new email address of this bot's own, which the owner names on the card and creates, and which cannot be changed later; or one of the owner's own Gmail accounts, connected with Google sign-in, which the card lists with a button to connect one. You cannot send from the owner's own mailbox until the owner connects it on that card and picks it there: never ask the owner for an email address, never type or choose one yourself, and never say mail will go from an address the bot data does not show. If the card is not already shown in this conversation, call propose_email_name now. Then tell the owner the two ways in plain words and that they pick on the card. Setup is finished only when the bot data shows an email address. Until then, do not say setup is done and do not start finding people.",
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
      .select("name, instructions, setup_state, email_address, mail_account_id")
      .eq("id", botId)
      .eq("user_id", userId)
      .single();
    if (error) throw new Error(`instructions: bot read failed: ${error.message}`);
    return data;
  });

  const lines = [
    "<bot_instructions>",
    `Your name is ${bot.name}. The owner wrote these instructions for you; follow them.`,
    !bot.email_address
      ? "You have no email address yet, so you cannot send email. You never send from the owner's own mailbox unless the owner connects it and picks it on the setup card."
      : bot.mail_account_id
        ? `You send email only from the owner's own Gmail address, ${bot.email_address}, which the owner connected and picked for you.`
        : `You send email only from your own address, ${bot.email_address}.`,
    bot.instructions.trim() || "No instructions yet.",
    "</bot_instructions>",
  ];
  const step = setupStepOf(bot.setup_state, bot.name);
  if (mode === "bot" && step) {
    lines.push(
      `<setup step="${step}">`,
      "This bot is new. Set it up with the owner in a short conversation before any other work. The conversation has four steps, in this order: who it goes after, where it looks, what it is called, and where it sends from.",
      "The owner sets everything up by talking with you. Never send them to a settings panel to do a step. Ask one short question at a time, and say in a few words which step this is.",
      SETUP[step],
      "Write the instructions as plain rules in the owner's words.",
      "</setup>",
    );
  }
  return defineInstructions({ content: lines.join("\n") });
});
