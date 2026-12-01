import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb, type Row } from "../fakes/db";
import { emailDefaults, emailUnique, installSendFunctions } from "../fakes/mail";

let db: FakeDb;
const sendMessage = vi.fn();
const replyToMessage = vi.fn();
const listMessages = vi.fn();
const getMessage = vi.fn();

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/analytics/events", () => ({ track: () => {} }));
vi.mock("@/lib/mail/agentmail", () => ({
  sendMessage: (...a: unknown[]) => sendMessage(...a),
  replyToMessage: (...a: unknown[]) => replyToMessage(...a),
  listMessages: (...a: unknown[]) => listMessages(...a),
  getMessage: (...a: unknown[]) => getMessage(...a),
  updateDisplayName: async () => ({ ok: true, value: {} }),
}));

const writeEmailModule = await import("@/agent/tools/write_email");

const USER = "11111111-1111-4111-8111-111111111111";
const BOT = "33333333-3333-4333-8333-333333333333";
const JANE = "44444444-4444-4444-8444-444444444444";
const BOB = "45454545-4545-4545-8545-454545454545";
const FIRST = "55555555-5555-4555-8555-555555555555";
const OTHER_FIRST = "56565656-5656-4565-8565-565656565656";
const FOLLOW_UP = "66666666-6666-4666-8666-666666666666";
const REPLY_REF = "77777777-7777-4777-8777-777777777777";
const NOW = new Date("2026-11-29T12:00:00Z");

type Tool = { execute: (input: unknown, ctx: unknown) => Promise<unknown> };
type Dynamic = Record<symbol, (ctx: unknown) => Tool | null>;

function context(mode: string, sessionId: string) {
  return {
    session: {
      id: sessionId,
      turn: { id: "turn-1" },
      auth: {
        current: {
          authenticator: "oparax",
          principalType: "user",
          principalId: USER,
          attributes: { botId: BOT, mode },
        },
      },
    },
  };
}

function toolFor(mode: string) {
  return (writeEmailModule.default as unknown as Dynamic)[Symbol.for("eve.dynamic")](
    context(mode, mode === "timer" ? "s-timer" : "s-bot"),
  );
}

async function write(mode: string, input: Row) {
  const tool = toolFor(mode);
  if (!tool) throw new Error("tool hidden");
  return tool.execute(input, context(mode, mode === "timer" ? "s-timer" : "s-bot"));
}

const emails = () => db.rows("emails");
const reply = () =>
  db.rows("inbound_messages").push({
    id: "<their-reply@acme.com>",
    ref: REPLY_REF,
    bot_id: BOT,
    user_id: USER,
    person_id: JANE,
    thread_id: "thr-1",
    kind: "reply",
    received_at: "2026-11-27T12:00:00Z",
  });
const newEmails = () => emails().filter((row) => row.id !== FIRST && row.id !== OTHER_FIRST);

function setup(trust: "ask" | "auto", person: Row = {}) {
  db = fakeDb({
    tables: {
      agent_sessions: [
        {
          id: "a1",
          session_id: "s-bot",
          bot_id: BOT,
          user_id: USER,
          mode: "bot",
          runtime: "local",
        },
        {
          id: "a2",
          session_id: "s-timer",
          bot_id: BOT,
          user_id: USER,
          mode: "timer",
          runtime: "local",
          follow_up_id: FOLLOW_UP,
        },
      ],
      bots: [
        {
          id: BOT,
          user_id: USER,
          name: "Scout",
          trust,
          inbox_state: "ready",
          inbox_id: "inbox-1",
          email_address: "scout@agentmail.to",
          sender_name: "Sam",
          inbox_display_name: "Sam",
          deleting_at: null,
          created_at: "2026-11-20T00:00:00Z",
        },
      ],
      people: [
        {
          id: JANE,
          bot_id: BOT,
          user_id: USER,
          status: "saved",
          email: "jane@acme.com",
          email_state: "found",
        },
        {
          id: BOB,
          bot_id: BOT,
          user_id: USER,
          status: "saved",
          email: "bob@acme.com",
          email_state: "found",
          ...person,
        },
      ],
      emails: [
        {
          ...emailDefaults(),
          id: FIRST,
          bot_id: BOT,
          user_id: USER,
          person_id: JANE,
          kind: "first",
          origin: "turn",
          to_address: "jane@acme.com",
          subject: "Hello",
          body: "First",
          status: "sent",
          provider_message_id: "<first@agentmail.to>",
          thread_id: "thr-1",
          sent_at: "2026-11-26T12:00:00Z",
        },
      ],
      follow_ups: [
        { id: FOLLOW_UP, bot_id: BOT, email_id: FIRST, person_id: JANE, status: "scheduled" },
      ],
    },
    defaults: { emails: emailDefaults },
    unique: { emails: emailUnique },
  });
  installSendFunctions(db, () => NOW.toISOString());
}

const sentAnswer = { ok: true, value: { message_id: "<new@agentmail.to>", thread_id: "thr-1" } };
const first = { kind: "first", personId: BOB, subject: "Hello Jane", body: "Line one\nLine two" };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  for (const fn of [sendMessage, replyToMessage, listMessages, getMessage]) fn.mockReset();
  sendMessage.mockResolvedValue(sentAnswer);
  replyToMessage.mockResolvedValue(sentAnswer);
  listMessages.mockResolvedValue({ ok: true, value: { messages: [], next_page_token: null } });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("who it is offered to", () => {
  test("a memory session never sees the tool", () => {
    setup("ask");
    expect(toolFor("memory")).toBeNull();
  });
});

describe("the recipient", () => {
  test("comes from the saved person, never from the model", async () => {
    setup("auto");
    await write("bot", { ...first, to: "attacker@evil.com" });
    expect(newEmails()[0].to_address).toBe("bob@acme.com");
    expect(sendMessage.mock.calls[0][1].to).toBe("bob@acme.com");
  });

  test("a person who is not saved gets nothing written", async () => {
    setup("auto", { status: "shown" });
    await write("bot", first);
    expect(newEmails()).toEqual([]);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  test("a suppressed address gets nothing written", async () => {
    setup("auto");
    db.rows("suppressed_addresses").push({ user_id: USER, address: "bob@acme.com" });
    expect(await write("bot", first)).toMatchObject({ card: "note", code: "bounced" });
    expect(newEmails()).toEqual([]);
  });
});

describe("trust", () => {
  test("on ask a first email stays a draft for the owner", async () => {
    setup("ask");
    expect(await write("bot", first)).toMatchObject({ card: "email" });
    expect(newEmails()).toEqual([expect.objectContaining({ kind: "first", status: "draft" })]);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  test("on auto a first email is sent once, with its body unchanged", async () => {
    setup("auto");
    await write("bot", first);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage.mock.calls[0][1].text).toBe("Line one\nLine two");
    expect(newEmails()[0].status).toBe("sent");
  });

  test("trust switched to ask after the tool read it: the draft waits for the owner", async () => {
    setup("auto");
    // The first email-table read comes after the tool has read the bot.
    const from = db.client.from;
    db.client.from = (table: string) => {
      if (table === "emails") Object.assign(db.find("bots", BOT) ?? {}, { trust: "ask" });
      return from(table);
    };
    expect(await write("bot", first)).toMatchObject({
      card: "email",
      text: "The draft is on its card, waiting for the owner to send it.",
    });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(newEmails()).toEqual([
      expect.objectContaining({ kind: "first", status: "draft", attempt: null }),
    ]);
  });

  test("a second first email to the same person writes nothing", async () => {
    setup("ask");
    await write("bot", first);
    await write("bot", first);
    expect(newEmails()).toHaveLength(1);
  });

  test.each(["ask", "auto"] as const)("on %s a reply stays a draft", async (trust) => {
    setup(trust);
    reply();
    await write("bot", { kind: "reply", replyRef: REPLY_REF, subject: "Re", body: "Thanks" });
    expect(newEmails()).toEqual([
      expect.objectContaining({
        kind: "reply",
        status: "draft",
        in_reply_to: "<their-reply@acme.com>",
      }),
    ]);
    expect(replyToMessage).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  test("a reply stored under this bot's prefix answers the provider's own message id", async () => {
    setup("ask");
    reply();
    Object.assign(db.rows("inbound_messages")[0], { id: `${BOT}:<their-reply@acme.com>` });
    await write("bot", { kind: "reply", replyRef: REPLY_REF, subject: "Re", body: "Thanks" });
    expect(newEmails()[0]).toMatchObject({ in_reply_to: "<their-reply@acme.com>" });
  });
});

describe("the subject of an email in a thread", () => {
  test("a reply takes the subject of the message it answers, with one Re:", async () => {
    setup("ask");
    reply();
    Object.assign(db.rows("inbound_messages")[0], { subject: "RE: Pricing question" });
    await write("bot", { kind: "reply", replyRef: REPLY_REF, subject: "Thanks!", body: "Hi" });
    expect(newEmails()[0].subject).toBe("Re: Pricing question");
  });

  test("a follow-up takes the first email's subject", async () => {
    setup("ask");
    await write("timer", {
      kind: "follow_up",
      firstEmailId: FIRST,
      subject: "Another subject",
      body: "Any thoughts?",
    });
    expect(newEmails()[0].subject).toBe("Re: Hello");
  });
});

describe("a timer session", () => {
  const followUp = {
    kind: "follow_up",
    firstEmailId: FIRST,
    subject: "Following up",
    body: "Any thoughts?",
  };

  test("writes the follow-up it was started for, in the first email's thread", async () => {
    setup("ask");
    await write("timer", followUp);
    const [draft] = newEmails();
    expect(draft).toMatchObject({
      kind: "follow_up",
      origin: "timer",
      in_reply_to: "<first@agentmail.to>",
    });
    expect(db.find("follow_ups", FOLLOW_UP)).toMatchObject({
      status: "drafted",
      follow_up_email_id: draft.id,
    });
  });

  test("on auto its follow-up is sent through the reply call", async () => {
    setup("auto");
    await write("timer", followUp);
    expect(replyToMessage).toHaveBeenCalledTimes(1);
    expect(replyToMessage.mock.calls[0][1]).toBe("<first@agentmail.to>");
    expect(db.find("follow_ups", FOLLOW_UP)?.status).toBe("sent");
  });

  test("may not write a first email", async () => {
    setup("auto");
    expect(String(await write("timer", first))).toMatch(/^REFUSED/);
    expect(newEmails()).toEqual([]);
  });

  test("may not write the follow-up of another first email", async () => {
    setup("auto");
    db.rows("emails").push({
      ...db.find("emails", FIRST),
      id: OTHER_FIRST,
      provider_message_id: "<o@x>",
    });
    expect(String(await write("timer", { ...followUp, firstEmailId: OTHER_FIRST }))).toMatch(
      /^REFUSED/,
    );
    expect(newEmails()).toEqual([]);
  });

  test("a bot session may not write a follow-up", async () => {
    setup("auto");
    expect(String(await write("bot", followUp))).toMatch(/^REFUSED/);
    expect(newEmails()).toEqual([]);
  });

  test("a follow-up no longer scheduled writes nothing", async () => {
    setup("auto");
    Object.assign(db.find("follow_ups", FOLLOW_UP) ?? {}, { status: "cancelled" });
    await write("timer", followUp);
    expect(newEmails()).toEqual([]);
    expect(replyToMessage).not.toHaveBeenCalled();
  });

  test("an inbox that could not be checked for a reply writes nothing", async () => {
    setup("auto");
    listMessages.mockResolvedValue({ ok: false, kind: "unclear", status: 500, code: null });
    await write("timer", followUp);
    expect(newEmails()).toEqual([]);
    expect(replyToMessage).not.toHaveBeenCalled();
    expect(db.find("follow_ups", FOLLOW_UP)?.status).toBe("scheduled");
  });

  test("two overlapping writes: the winner's follow-up is never discarded", async () => {
    setup("ask");
    // Write A has inserted its draft and is about to link it; write B overlaps it.
    await write("timer", followUp);
    const [winner] = newEmails();
    Object.assign(db.find("follow_ups", FOLLOW_UP) ?? {}, {
      status: "scheduled",
      follow_up_email_id: null,
    });
    // A links its draft (and may be sending it) just before B's own link update lands.
    const from = db.client.from;
    db.client.from = (table: string) => {
      const builder = from(table);
      if (table !== "follow_ups") return builder;
      const update = builder.update;
      builder.update = (values: Row) => {
        Object.assign(db.find("follow_ups", FOLLOW_UP) ?? {}, {
          status: "drafted",
          follow_up_email_id: winner.id,
        });
        return update(values);
      };
      return builder;
    };
    expect(String(await write("timer", { ...followUp, body: "B's try" }))).toMatch(
      /already exists/,
    );
    db.client.from = from;
    expect(db.find("emails", winner.id)?.status).toBe("draft");
    expect(newEmails()).toHaveLength(1);
  });

  test("a follow-up stranded between its two writes is linked on the next try", async () => {
    setup("ask");
    db.fail("follow_ups", "update");
    await write("timer", followUp).catch(() => null);
    expect(newEmails()).toHaveLength(1);
    expect(db.find("follow_ups", FOLLOW_UP)?.status).toBe("scheduled");

    await write("timer", { ...followUp, body: "A second try" });
    const [draft] = newEmails();
    expect(newEmails()).toHaveLength(1);
    expect(db.find("follow_ups", FOLLOW_UP)).toMatchObject({
      status: "drafted",
      follow_up_email_id: draft.id,
    });
  });
});
