import { isIP } from "node:net";
import { defineDynamic, defineTool } from "eve/tools";
import { z } from "zod";
import { botOf, modeOf } from "@/lib/agent/ctx";
import { computerFailure, driveCounted } from "@/lib/computer/visits";

/** A first check at the door; the computer's driver resolves the host and checks again. */
function allowedAddress(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return (
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    (url.port === "" || url.port === "443") &&
    isIP(host) === 0 &&
    host.includes(".") &&
    !/(^|\.)(localhost|local|internal)$/.test(host)
  );
}

const computerOpen = defineTool({
  description: [
    "Opens one web page in the bot's own browser, on its computer, which keeps the owner's sign-ins between chats.",
    "Use it for sites that need a signed-in account, such as LinkedIn; read public pages with read_page instead.",
    "Pass the full https address. Then read the page with computer_read or act on it with computer_act.",
    "The computer starts when needed and the owner can watch it. Each LinkedIn profile opened counts toward a daily limit.",
  ].join(" "),
  inputSchema: z.object({ url: z.string().min(1).max(2048) }),
  async execute({ url }, ctx) {
    const { bot } = await botOf(ctx);
    if (!allowedAddress(url)) {
      return { text: "That address is not allowed. Only public https web pages can be opened." };
    }
    const result = await driveCounted(bot, { cmd: "open", url });
    if (!result.ok) return computerFailure(result.error);
    const opened = result.url ?? url;
    return {
      card: "computer",
      line: `Opened ${new URL(opened).hostname.replace(/^www\./, "")}`,
      text: `Opened ${opened}. Read it with computer_read.`,
    };
  },
});

export default defineDynamic((ctx) => (modeOf(ctx) === "bot" ? computerOpen : null));
