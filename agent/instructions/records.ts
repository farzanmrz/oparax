import { defineDynamic, defineInstructions } from "eve/instructions";
import { recordsContext, timerContext } from "@/lib/agent/context";
import { principalOf } from "@/lib/agent/ctx";

// The changing part of what the bot knows (shared.md S12). Memoized on the turn, so one turn sees
// one consistent picture, including after an approval is answered.
export default defineDynamic(async (ctx) => {
  const principal = principalOf(ctx.session.auth);
  if (!principal?.botId || (principal.mode !== "bot" && principal.mode !== "timer")) return null;
  const { userId, botId, mode } = principal;
  const sessionId = ctx.session.id;
  const content = await ctx.memo(["records", ctx.turn?.id ?? null], () =>
    mode === "timer" ? timerContext(userId, sessionId) : recordsContext(userId, botId),
  );
  return content ? defineInstructions({ content }) : null;
});
