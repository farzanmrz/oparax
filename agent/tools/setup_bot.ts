import { defineDynamic, defineTool } from "eve/tools";
import { z } from "zod";
import { botOf, modeOf } from "@/lib/agent/ctx";
import { botInstructionsSchema, botNameSchema, setupBot } from "@/lib/bots/write";
import { INSTRUCTIONS_MAX } from "@/lib/limits";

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
    // The name is the conversation's third step: one passed before where it looks is settled is
    // not saved, so the owner is still asked.
    const early = name !== undefined && (raw.step === "where" || bot.setup_state === "who");
    const input = {
      step: raw.step,
      name: early ? undefined : name?.data,
      instructions: instructions?.data,
    };
    if (bot.setup_state === "done") {
      return "REFUSED: this bot's setup is already done. Change its instructions with the owner on the Instructions panel instead.";
    }
    const { setupState } = await setupBot(bot, input);
    return {
      text: early
        ? `Saved. The setup step is now ${setupState}. The name was not saved: propose it to the owner at the naming step.`
        : `Saved. The setup step is now ${setupState}.`,
    };
  },
});

export default defineDynamic((ctx) => (modeOf(ctx) === "bot" ? setupBotTool : null));
