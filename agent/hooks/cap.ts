import { defineHook } from "eve/hooks";
import { principalOf } from "@/lib/agent/ctx";
import { track } from "@/lib/analytics/events";
import { createAdminClient } from "@/lib/supabase/admin";
import { overCap } from "@/lib/usage/ledger";

// The daily cap's door before every model call of every session: a cancel from model.requested
// takes effect before that call is made (node_modules/eve/docs/guides/hooks.md).
export default defineHook({
  events: {
    async "model.requested"(_event, ctx) {
      const { data, error } = await createAdminClient()
        .from("agent_sessions")
        .select("user_id")
        .eq("session_id", ctx.session.id)
        .maybeSingle();
      if (error) throw new Error(`cap: session read failed: ${error.message}`);
      // A turn can outlive its row (a timer row removed, a bot deleted mid-turn): the account is
      // then the one that started the session. A session with neither is not Oparax's.
      const userId =
        data?.user_id ??
        (ctx.session.auth ? principalOf(ctx.session.auth, "initiator")?.userId : null);
      if (!userId || !(await overCap(userId))) return;
      track("cap_reached", { limit: "spend" }, userId);
      ctx.cancel("capReached");
    },
  },
});
