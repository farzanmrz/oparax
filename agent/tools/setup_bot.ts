import { defineDynamic, defineTool } from "eve/tools";
import { z } from "zod";
import { botOf, modeOf } from "@/lib/agent/ctx";
import { botInstructionsSchema, botNameSchema, setupBot } from "@/lib/bots/write";
import { INSTRUCTIONS_MAX } from "@/lib/limits";

const setupBotTool = defineTool({
  description: [
    "Saves what the guided setup has settled: the bot's name, its instructions and the next setup step.",
    "Use it during a new bot's setup each time the owner settles who to find or where to look.",
    `Pass step as where after who to find is settled and as send after where to look is settled, with a short name and the instructions written so far as plain rules, at most ${INSTRUCTIONS_MAX} characters.`,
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
    const input = { step: raw.step, name: name?.data, instructions: instructions?.data };
    if (bot.setup_state === "done") {
      return "REFUSED: this bot's setup is already done. Change its instructions with the owner on the Instructions panel instead.";
    }
    const { setupState } = await setupBot(bot, input);
    return { text: `Saved. The setup step is now ${setupState}.` };
  },
});

export default defineDynamic((ctx) => (modeOf(ctx) === "bot" ? setupBotTool : null));
