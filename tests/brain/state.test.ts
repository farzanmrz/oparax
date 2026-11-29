import { describe, expect, test, vi } from "vitest";
import { fakeDb, type Row } from "../fakes/db";

const db = fakeDb();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/agent/ticket", () => ({ runtimeKey: () => "local" }));
vi.mock("@/lib/usage/ledger", () => ({ overCap: async () => false }));

const { readBotState } = await import("@/lib/bots/state");
const { readByIds } = await import("@/lib/bots/rows");
const { HISTORY_ROWS, IDS_PER_READ, STATE_ROWS } = await import("@/lib/limits");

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
        // Read long ago, all but the oldest.
        seen_at: minute === 1 ? null : at(minute),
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
    // The newest replies, and the oldest one too because it is still unseen.
    const refs = state.replies.map((row) => row.ref);
    expect(refs).toHaveLength(STATE_ROWS + 1);
    expect(refs.at(-1)).toBe(`r-${count}`);
    expect(refs[0]).toBe("r-1");
    expect(refs[1]).toBe(`r-${count - STATE_ROWS + 1}`);
  });
});

describe("a long-used bot's people, follow-ups and messages", () => {
  function person(minute: number, patch: Row = {}): Row {
    return {
      id: `p-${minute}`,
      bot_id: BOT,
      user_id: USER,
      name: `Person ${minute}`,
      role: "CEO",
      company: "Acme",
      evidence: [],
      status: "saved",
      email_state: "found",
      lookup_state: "none",
      created_at: at(minute),
      ...patch,
    };
  }

  test("the newest load, with every one still waiting and the people waiting rows name", async () => {
    for (const table of ["people", "emails", "follow_ups", "inbound_messages"]) {
      db.rows(table).length = 0;
    }
    const count = STATE_ROWS + 50;
    // Every person was emailed, except: p-1 is shown, p-2 is saved with no email yet, p-3 has an
    // old failed email, p-4 has an old scheduled follow-up, p-5 an old unseen bounce.
    for (let minute = 1; minute <= count; minute++) {
      db.rows("people").push(person(minute, minute === 1 ? { status: "shown" } : {}));
      if (minute === 1 || minute === 2) continue;
      db.rows("emails").push(
        email(minute, {
          id: `e-${minute}`,
          person_id: `p-${minute}`,
          status: minute === 3 ? "failed" : "sent",
        }),
      );
      db.rows("follow_ups").push({
        id: `f-${minute}`,
        bot_id: BOT,
        person_id: `p-${minute}`,
        email_id: `e-${minute}`,
        due_at: at(minute + 5000),
        status: minute === 4 ? "scheduled" : "sent",
        cancel_reason: null,
        created_at: at(minute),
      });
    }
    // Messages the chat does not show never push out the ones it does.
    for (let minute = 1; minute <= count; minute++) {
      db.rows("inbound_messages").push({
        ref: `o-${minute}`,
        bot_id: BOT,
        user_id: USER,
        person_id: null,
        from_address: "news@shop.com",
        subject: "Sale",
        text: "Sale",
        kind: "other",
        received_at: at(count + minute),
        seen_at: null,
      });
    }
    db.rows("inbound_messages").push({
      ref: "b-5",
      bot_id: BOT,
      user_id: USER,
      person_id: "p-5",
      from_address: "mailer-daemon@acme.com",
      subject: "Undelivered",
      text: "",
      kind: "bounce",
      received_at: at(5),
      seen_at: null,
    });
    const state = await readBotState({
      user: { id: USER },
      supabase: db.client,
      bot: { id: BOT, user_id: USER, open_interactions: [] },
    } as never);

    const ids = state.people.map((row) => row.id);
    expect(ids.slice(0, 5)).toEqual(["p-1", "p-2", "p-3", "p-4", "p-5"]);
    expect(ids.at(-1)).toBe(`p-${count}`);
    expect(ids).toHaveLength(STATE_ROWS + 5);
    const followUps = state.followUps.map((row) => row.id);
    expect(followUps[0]).toBe("f-4");
    expect(followUps).toHaveLength(STATE_ROWS + 1);
    expect(state.replies.map((row) => row.ref)).toEqual(["b-5"]);
  });
});

describe("a reply card already marked seen", () => {
  test("keeps its person when the person is older than the newest rows", async () => {
    for (const table of ["people", "emails", "follow_ups", "inbound_messages"]) {
      db.rows(table).length = 0;
    }
    for (let minute = 1; minute <= STATE_ROWS + 50; minute++) {
      db.rows("people").push({
        id: `p-${minute}`,
        bot_id: BOT,
        user_id: USER,
        name: `Person ${minute}`,
        role: "CEO",
        company: "Acme",
        evidence: [],
        status: "saved",
        email_state: "found",
        lookup_state: "none",
        created_at: at(minute),
      });
      db.rows("emails").push(email(minute, { person_id: `p-${minute}` }));
    }
    db.rows("inbound_messages").push({
      ref: "r-late",
      bot_id: BOT,
      user_id: USER,
      person_id: "p-1",
      from_address: "jane@acme.com",
      subject: "Re: Hi",
      text: "Yes",
      kind: "reply",
      received_at: at(10_000),
      seen_at: at(10_001),
    });
    const state = await readBotState({
      user: { id: USER },
      supabase: db.client,
      bot: { id: BOT, user_id: USER, open_interactions: [] },
    } as never);
    expect(state.replies.map((row) => row.ref)).toEqual(["r-late"]);
    expect(state.people.map((row) => row.id)).toContain("p-1");
  });
});

describe("reading people by id", () => {
  test("a long list is read in requests of a bounded size, and every row comes back", async () => {
    const ids = Array.from({ length: IDS_PER_READ * 2 + 5 }, (_, index) => `id-${index}`);
    const sizes: number[] = [];
    const { data, error } = await readByIds(ids, async (batch) => {
      sizes.push(batch.length);
      return { data: batch.map((id) => ({ id })), error: null };
    });
    expect(sizes).toEqual([IDS_PER_READ, IDS_PER_READ, 5]);
    expect(data.map((row) => row.id)).toEqual(ids);
    expect(error).toBeNull();
  });

  test("no ids makes no request", async () => {
    const read = vi.fn();
    expect(await readByIds([], read)).toEqual({ data: [], error: null });
    expect(read).not.toHaveBeenCalled();
  });
});

describe("a person emailed long ago", () => {
  test("keeps their sent first email when newer emails pass the limit", async () => {
    for (const table of ["people", "emails", "follow_ups", "inbound_messages"]) {
      db.rows(table).length = 0;
    }
    for (const id of ["p-1", "p-2"]) {
      db.rows("people").push({
        id,
        bot_id: BOT,
        user_id: USER,
        name: id,
        role: "CEO",
        company: "Acme",
        evidence: [],
        status: "saved",
        email_state: "found",
        lookup_state: "none",
        created_at: at(0),
      });
    }
    // p-1's first email, then more of p-2's emails than one read loads.
    db.rows("emails").push(email(1, { id: "first-1", person_id: "p-1" }));
    for (let minute = 2; minute <= STATE_ROWS + 50; minute++) {
      db.rows("emails").push(email(minute, { person_id: "p-2", kind: "reply" }));
    }
    db.rows("emails").push(
      email(STATE_ROWS + 60, { id: "old-discarded", person_id: "p-2", status: "discarded" }),
    );
    const state = await readBotState({
      user: { id: USER },
      supabase: db.client,
      bot: { id: BOT, user_id: USER, open_interactions: [] },
    } as never);
    const ids = state.emails.map((row) => row.id);
    expect(ids[0]).toBe("first-1");
    expect(ids).toHaveLength(STATE_ROWS + 1);
    expect(ids).not.toContain("old-discarded");
  });
});

describe("a very long chat", () => {
  test("shows its newest messages, oldest first", async () => {
    db.rows("agent_sessions").length = 0;
    db.rows("chat_messages").length = 0;
    for (let id = 1; id <= HISTORY_ROWS + 50; id++) {
      db.rows("chat_messages").push({
        id,
        bot_id: BOT,
        user_id: USER,
        role: id % 2 ? "owner" : "bot",
        text: `m-${id}`,
      });
    }
    const state = await readBotState({
      user: { id: USER },
      supabase: db.client,
      bot: { id: BOT, user_id: USER, open_interactions: [] },
    } as never);
    const texts = state.history.map((row) => row.text);
    expect(texts).toHaveLength(HISTORY_ROWS);
    expect(texts[0]).toBe("m-51");
    expect(texts.at(-1)).toBe(`m-${HISTORY_ROWS + 50}`);
  });
});
