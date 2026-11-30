import "server-only";

import { waitUntil } from "@vercel/functions";
import { getPostHogServerClient } from "@/lib/observability/posthog-server";

type None = Record<string, never>;
type EmailKind = "first" | "follow_up" | "reply";

// The whole event vocabulary (shared.md section 4). No property carries email text, an address,
// a name, page text, a password or a key.
type EventProps = {
  signed_in: { method: "password" | "oauth" | "email_link" };
  signed_out: None;
  memory_saved: { source: "typed" | "website" };
  bot_created: None;
  bot_deleted: None;
  instructions_changed: None;
  trust_changed: { trust: "ask" | "auto" };
  skill_saved: None;
  skill_removed: None;
  person_shown: None;
  person_saved: None;
  person_skipped: None;
  email_drafted: { kind: EmailKind };
  email_sent: { kind: EmailKind; by: "owner" | "bot" };
  email_failed: None;
  reply_received: None;
  follow_up_cancelled: { reason: "reply" | "bounce" | "discarded" | "failed" };
  computer_started: None;
  control_changed: { driver: "owner" | "bot" };
  login_saved: { change: "added" | "replaced" | "deleted" };
  login_decided: { decision: "once" | "always" | "deny" };
  lookup_decided: { decision: "allow" | "deny" };
  rocketreach_changed: { state: "none" | "connected" | "invalid" };
  gmail_changed: { state: "connected" | "reconnect" | "disconnected" };
  cap_reached: { limit: "spend" | "emails" | "linkedin" | "bots" };
};

export type EventName = keyof EventProps;

export function track<E extends EventName>(
  event: E,
  props: EventProps[E],
  distinctId: string,
): void {
  try {
    const client = getPostHogServerClient();
    if (!client) return;
    client.capture({ distinctId, event, properties: props });
    waitUntil(
      client.flush().catch((error) => console.error("posthog-events: flush failed", error)),
    );
  } catch (error) {
    console.error("posthog-events: capture failed", error);
  }
}
