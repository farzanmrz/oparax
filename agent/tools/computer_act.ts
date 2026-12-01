import { defineDynamic, defineTool } from "eve/tools";
import { z } from "zod";
import { botOf, modeOf } from "@/lib/agent/ctx";
import type { Command } from "@/lib/computer/drive";
import { computerFailure, driveCounted } from "@/lib/computer/visits";

const KEYS = [
  "Enter",
  "Tab",
  "Escape",
  "Backspace",
  "Delete",
  "Space",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "PageUp",
  "PageDown",
  "Home",
  "End",
] as const;

const computerAct = defineTool({
  description: [
    "Acts on the page now open in the bot's browser, on its computer: click a visible link or button by its text, type text into the focused field, or press one key.",
    `For click, value is the visible text of the link or button. For type, value is the text to type; it never types into a password field. For press, value is one of: ${KEYS.join(", ")}.`,
    "Never type a username or password: sign in with sign_in, or ask the owner to take control and sign in themselves. Read the page again with computer_read to see the result.",
  ].join(" "),
  inputSchema: z.object({
    action: z.enum(["click", "type", "press"]),
    value: z.string().min(1).max(2000),
  }),
  async execute({ action, value }, ctx) {
    const { bot } = await botOf(ctx);
    let command: Command;
    if (action === "press") {
      const key = KEYS.find((k) => k === value);
      if (!key) return { text: `Press takes one of: ${KEYS.join(", ")}.` };
      command = { cmd: "press", key };
    } else if (action === "click") {
      if (value.length > 300)
        return { text: "Click takes the visible text of one link or button." };
      command = { cmd: "click", text: value };
    } else {
      command = { cmd: "type", text: value };
    }
    const result = await driveCounted(bot, command);
    if (!result.ok) return computerFailure(result.error);
    return {
      text: `Done. The page is now ${result.url ?? "unchanged"}. Read it with computer_read.`,
    };
  },
});

export default defineDynamic((ctx) => (modeOf(ctx) === "bot" ? computerAct : null));
