import { defineDynamic, defineInstructions } from "eve/instructions";
import { accountContext } from "@/lib/agent/context";
import { principalOf } from "@/lib/agent/ctx";

// The stable part of what the bot knows (shared.md S12): read once per turn.
export default defineDynamic(async (ctx) => {
  const principal = principalOf(ctx.session.auth);
  if (!principal?.botId || (principal.mode !== "bot" && principal.mode !== "timer")) return null;
  const { userId, botId } = principal;
  const content = await ctx.memo(["account", ctx.turn?.id ?? null], () =>
    accountContext(userId, botId),
  );
  return defineInstructions({ content });
});
