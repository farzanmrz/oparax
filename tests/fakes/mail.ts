import type { FakeDb, Row } from "./db";

// Stand-ins for the mail database functions of shared.md section 1, holding their effects on the
// fake tables so the TypeScript around them can be tested.

const LIVE = ["draft", "sending", "sent", "unconfirmed", "failed"];

export const emailDefaults = (): Row => ({
  status: "draft",
  version: 1,
  held: null,
  attempt: null,
  claimed_at: null,
  provider_message_id: null,
  error: null,
  sent_at: null,
});

/** One live first email and one live follow-up per person (the partial unique indexes). */
export const emailUnique = [
  (a: Row, b: Row) =>
    a.person_id === b.person_id &&
    a.kind === b.kind &&
    (a.kind === "first" || a.kind === "follow_up") &&
    LIVE.includes(String(a.status)) &&
    LIVE.includes(String(b.status)),
];

export function installSendFunctions(db: FakeDb, now: () => string): void {
  db.on("sb_claim_email", (args) => {
    const row = db.find("emails", args.p_email);
    if (!row || row.bot_id !== args.p_bot || row.user_id !== args.p_user) return "gone";
    if (row.version !== args.p_version || !["draft", "failed"].includes(String(row.status))) {
      return "stale";
    }
    Object.assign(row, {
      status: "sending",
      attempt: args.p_attempt,
      claimed_at: now(),
      held: null,
    });
    return "claimed";
  });
  db.on("sb_finish_send", (args) => {
    const row = db.find("emails", args.p_email);
    if (!row || row.attempt !== args.p_attempt) return null;
    if (!["sending", "unconfirmed"].includes(String(row.status))) return null;
    Object.assign(row, {
      status: "sent",
      provider_message_id: args.p_message_id,
      thread_id: args.p_thread_id,
      sent_at: args.p_sent_at,
    });
    if (row.kind === "follow_up") {
      for (const followUp of db.rows("follow_ups")) {
        if (followUp.follow_up_email_id === row.id) followUp.status = "sent";
      }
    }
    return null;
  });
}
