// PostHog initializes on every page load, including sign-in, sign-up, forgot-password,
// reset-password, and confirm pages. Session Replay starts with it. URLs on those pages lose their
// query and fragment before anything is sent (see lib/observability/posthog-client.ts).
//
// Session Replay records product text and ordinary inputs unmasked. This is an owner decision:
// the owner needs to see what a person typed into the product to understand what happened.
// Password inputs remain masked. Network bodies, headers, and cookies are never
// captured. Identity persists in localStorage.

import { initBotId } from "botid/client/core";
import { initPostHog } from "@/lib/observability/posthog-client";

initPostHog();
// The + button's route and the first setup chat's session route check BotID (shared.md S10), so
// their requests carry the BotID challenge.
initBotId({
  protect: [
    { path: "/api/bots", method: "POST" },
    { path: "/api/welcome/session", method: "POST" },
  ],
});
