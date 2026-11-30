import { defineDynamic, defineTool } from "eve/tools";
import { z } from "zod";
import { botOf, modeOf } from "@/lib/agent/ctx";
import { botInstructionsSchema, botNameSchema, setupBot } from "@/lib/bots/write";
import { INSTRUCTIONS_MAX } from "@/lib/limits";
import { EMAIL_LOCAL_MAX, emailLocalSchema } from "@/lib/mail/inbox";

/** An email name to put on the card, made from the bot's name; the owner can change it there. */
function emailNameFrom(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^[^a-z]+/, "")
    .slice(0, EMAIL_LOCAL_MAX)
    .replace(/-+$/, "");
  const parsed = emailLocalSchema.safeParse(slug);
  return parsed.success ? parsed.data : "sales";
}

const setupBotTool = defineTool({
  description: [
    "Saves what the guided setup has settled: the bot's instructions, its name and the next setup step.",
    "Use it during a new bot's setup each time the owner settles who it goes after, where it looks or what it is called.",
    `Pass step as where after who it goes after is settled and as send after where it looks is settled, each time with the instructions written so far as plain rules, at most ${INSTRUCTIONS_MAX} characters. Pass name only with step send, after the owner has accepted or given a name.`,
    "It returns the setup step the bot is now on.",
  ].join(" "),
  // Plain shapes for the model; the trimming rules run in execute, as the routes run them.
  inputSchema: z.object({
    name: z.string().min(1).max(60).optional(),
    instructions: z.string().max(INSTRUCTIONS_MAX).optional(),
    step: z.enum(["where", "send"]),
  }),
  async execute(raw, ctx) {
    const { bot } = await botOf(ctx);
    const name = raw.name === undefined ? undefined : botNameSchema.safeParse(raw.name);
    const instructions =
      raw.instructions === undefined
        ? undefined
        : botInstructionsSchema.safeParse(raw.instructions);
    if (name?.success === false || instructions?.success === false) {
      return "REFUSED: the name must be a short line and the instructions within the limit. Shorten them and call setup_bot again.";
    }
    // The name is the conversation's third step: it is saved only when the bot was already on
    // that step before this call, so one passed while settling where it looks is not saved and
    // the owner is still asked.
    const early = name !== undefined && (raw.step === "where" || bot.setup_state !== "send");
    const input = {
      step: raw.step,
      name: early ? undefined : name?.data,
      instructions: instructions?.data,
    };
    if (bot.setup_state === "done") {
      return "REFUSED: this bot's setup is already done. Change its instructions with the owner on the Instructions panel instead.";
    }
    const { setupState } = await setupBot(bot, input);
    if (early) {
      return {
        text: `Saved. The setup step is now ${setupState}. The name was not saved: propose it to the owner at the naming step.`,
      };
    }
    // The name was the third step, so the last one starts here: the email name card is shown by
    // this result itself, and does not wait on the model to ask for it.
    if (input.name !== undefined && setupState === "send" && !bot.email_address) {
      return {
        card: "email_name",
        suggested: emailNameFrom(input.name),
        text: "Saved. The setup step is now send, and the card for where it sends from is shown. Tell the owner they pick one of two ways on the card: a new address of the bot's own, whose name they can change before pressing create and which cannot be changed later, or one of their own Gmail accounts, which the card lists with a button to connect one. Do not call propose_email_name again, and do not ask the owner for an email address.",
      };
    }
    return { text: `Saved. The setup step is now ${setupState}.` };
  },
});

export default defineDynamic((ctx) => (modeOf(ctx) === "bot" ? setupBotTool : null));
