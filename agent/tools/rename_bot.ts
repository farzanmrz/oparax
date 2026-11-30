import { defineDynamic, defineTool } from "eve/tools";
import { z } from "zod";
import { botOf, modeOf } from "@/lib/agent/ctx";
import { botNameSchema, updateBot } from "@/lib/bots/write";

const renameBot = defineTool({
  description: [
    "Changes this bot's name.",
    "Use it when the owner asks in the chat to rename the bot after its setup is done.",
    "Pass name as the short name the owner gave.",
    "It returns the name the bot now has.",
  ].join(" "),
  inputSchema: z.object({ name: z.string().min(1).max(60) }),
  async execute({ name }, ctx) {
    const { bot } = await botOf(ctx);
    if (bot.setup_state !== "done") {
      return "REFUSED: this bot is still in setup. Pass the name to setup_bot at the naming step instead.";
    }
    const parsed = botNameSchema.safeParse(name);
    if (!parsed.success) {
      return "REFUSED: the name must be one short line. Ask the owner for a shorter name and call rename_bot again.";
    }
    const saved = await updateBot(bot, { name: parsed.data });
    return { text: `Saved. The bot is now called ${saved.name}.` };
  },
});

export default defineDynamic((ctx) => (modeOf(ctx) === "bot" ? renameBot : null));
