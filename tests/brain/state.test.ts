import { describe, expect, test, vi } from "vitest";
import { fakeDb, type Row } from "../fakes/db";

const db = fakeDb();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/agent/ticket", () => ({ runtimeKey: () => "local" }));
vi.mock("@/lib/usage/ledger", () => ({ overCap: async () => false }));

const { readBotState } = await import("@/lib/bots/state");
const { STATE_ROWS } = await import("@/lib/limits");

const USER = "11111111-1111-4111-8111-111111111111";
const BOT = "33333333-3333-4333-8333-333333333333";
const at = (minute: number) => new Date(Date.UTC(2026, 10, 1) + minute * 60_000).toISOString();

function email(minute: number, patch: Row = {}): Row {
  return {
    id: `e-${minute}`,
    bot_id: BOT,
    person_id: "p-1",
    kind: "first",
    origin: "turn",
    to_address: "jane@acme.com",
    subject: "Hi",
    body: "Body",
    version: 1,
    status: "sent",
    held: null,
    error: null,
    sent_at: at(minute),
    created_at: at(minute),
    ...patch,
  };
}

describe("a long-used bot's chat state", () => {
  test("loads the newest emails and replies, oldest first, and every email still waiting", async () => {
    const count = STATE_ROWS + 50;
    // Minute 0 is an old draft still waiting for the owner; everything after it was sent.
    db.rows("emails").push(email(0, { status: "draft" }));
    for (let minute = 1; minute <= count; minute++) db.rows("emails").push(email(minute));
    for (let minute = 1; minute <= count; minute++) {
      db.rows("inbound_messages").push({
        ref: `r-${minute}`,
        bot_id: BOT,
        user_id: USER,
        person_id: "p-1",
        from_address: "jane@acme.com",
        subject: "Re: Hi",
        text: "Reply",
        kind: "reply",
        received_at: at(minute),
        seen_at: null,
      });
    }
    const state = await readBotState({
      user: { id: USER },
      supabase: db.client,
      bot: { id: BOT, user_id: USER, open_interactions: [] },
    } as never);

    const emailIds = state.emails.map((row) => row.id);
    expect(emailIds[0]).toBe("e-0");
    expect(emailIds.at(-1)).toBe(`e-${count}`);
    expect(emailIds).toHaveLength(STATE_ROWS + 1);
    const refs = state.replies.map((row) => row.ref);
    expect(refs).toHaveLength(STATE_ROWS);
    expect(refs.at(-1)).toBe(`r-${count}`);
    expect(refs[0]).toBe(`r-${count - STATE_ROWS + 1}`);
  });
});
