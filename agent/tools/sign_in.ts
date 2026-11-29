import { defineDynamic, defineTool } from "eve/tools";
import { chat } from "@/components/chat/copy";
import { botOf, modeOf } from "@/lib/agent/ctx";
import { signIn } from "@/lib/vault/fill";
import { signInApproval, signInInputSchema } from "@/lib/vault/grants";

const signInTool = defineTool({
  description: [
    "Signs the bot's browser, on its computer, in to a site with one of the owner's saved logins.",
    "Use it when a page you need on the computer asks you to sign in and the account data lists a saved login for that site; never type a username or password yourself.",
    "Pass loginId and version exactly as the account data lists them. The owner is asked first unless they allowed this login for this bot; you never see the password.",
    "It returns whether the sign-in finished, whether the owner must take control to finish it, or that the login changed since you asked.",
  ].join(" "),
  inputSchema: signInInputSchema,
  approval: { request: signInApproval, prompt: () => chat.signInBody },
  async execute(input, ctx) {
    const { userId, bot } = await botOf(ctx);
    return signIn(userId, bot, input);
  },
});

export default defineDynamic((ctx) => (modeOf(ctx) === "bot" ? signInTool : null));
