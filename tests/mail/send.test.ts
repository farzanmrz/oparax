import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb, type Row } from "../fakes/db";

let db: FakeDb;
const sendMessage = vi.fn();
const replyToMessage = vi.fn();
const listMessages = vi.fn();
const updateDisplayName = vi.fn();
const getMessage = vi.fn();
const track = vi.fn();
const reportServerLog = vi.fn();

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/analytics/events", () => ({ track: (...a: unknown[]) => track(...a) }));
vi.mock("@/lib/observability/posthog-server", () => ({
  reportServerLog: (...a: unknown[]) => reportServerLog(...a),
}));
vi.mock("@/lib/mail/agentmail", () => ({
  sendMessage: (...a: unknown[]) => sendMessage(...a),
  replyToMessage: (...a: unknown[]) => replyToMessage(...a),
  listMessages: (...a: unknown[]) => listMessages(...a),
  updateDisplayName: (...a: unknown[]) => updateDisplayName(...a),
  getMessage: (...a: unknown[]) => getMessage(...a),
}));

const { sendEmail, settleBot, settleUnconfirmed, threadSubject } = await import("@/lib/mail/send");

const USER = "11111111-1111-4111-8111-111111111111";
const BOT = "33333333-3333-4333-8333-333333333333";
const PERSON = "44444444-4444-4444-8444-444444444444";
const EMAIL = "55555555-5555-4555-8555-555555555555";
const FIRST = "66666666-6666-4666-8666-666666666666";
const NOW = new Date("2026-11-29T12:00:00Z");
const BODY = "Hi Jane,\n\nWe help teams like Acme ship faster.\n\nBest,\nSam";

const sent = (id = "msg-1") => ({ ok: true, value: { message_id: id, thread_id: "thr-1" } });
const refused = (kind: string, status: number, code: string | null = null) => ({
  ok: false,
  kind,
  status,
  code,
});

function bot(patch: Row = {}): Row {
  return {
    id: BOT,
    user_id: USER,
    name: "Scout",
    inbox_id: "inbox-1",
    inbox_state: "ready",
    sender_name: "Sam",
    inbox_display_name: "Sam",
    trust: "ask",
    deleting_at: null,
    ...patch,
  };
}

function email(patch: Row = {}): Row {
  return {
    id: EMAIL,
    bot_id: BOT,
    user_id: USER,
    person_id: PERSON,
    kind: "first",
    origin: "turn",
    to_address: "jane@acme.com",
    subject: "Faster shipping at Acme",
    body: BODY,
    version: 2,
    status: "draft",
    held: null,
    attempt: null,
    claimed_at: null,
    in_reply_to: null,
    thread_id: null,
    provider_message_id: null,
    created_at: "2026-11-28T09:00:00Z",
    ...patch,
  };
}

function setup(rows: { email?: Row; bot?: Row; person?: Row; extra?: Record<string, Row[]> } = {}) {
  db = fakeDb({
    tables: {
      bots: [rows.bot ?? bot()],
      emails: [rows.email ?? email()],
      people: [
        rows.person ?? {
          id: PERSON,
          bot_id: BOT,
          status: "saved",
          email: "Jane@Acme.com",
          email_state: "found",
        },
      ],
      ...rows.extra,
    },
  });
  // sb_claim_email's effect on a draft at the right version (shared.md section 1).
  db.on("sb_claim_email", (args) => {
    const row = db.find("emails", args.p_email);
    if (!row) return "gone";
    if (row.version !== args.p_version || !["draft", "failed"].includes(String(row.status))) {
      return "stale";
    }
    Object.assign(row, {
      status: "sending",
      attempt: args.p_attempt,
      claimed_at: NOW.toISOString(),
      held: null,
      error: null,
    });
    return "claimed";
  });
  db.on("sb_finish_send", (args) => {
    const row = db.find("emails", args.p_email);
    if (
      row &&
      row.attempt === args.p_attempt &&
      ["sending", "unconfirmed"].includes(String(row.status))
    ) {
      Object.assign(row, {
        status: "sent",
        provider_message_id: args.p_message_id,
        thread_id: args.p_thread_id,
        sent_at: args.p_sent_at,
      });
    }
    return null;
  });
}

const input = { emailId: EMAIL, botId: BOT, userId: USER, version: 2, by: "owner" as const };
const stored = () => db.find("emails", EMAIL) ?? {};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  for (const fn of [
    sendMessage,
    replyToMessage,
    listMessages,
    updateDisplayName,
    getMessage,
    track,
    reportServerLog,
  ]) {
    fn.mockReset();
  }
  updateDisplayName.mockResolvedValue({ ok: true, value: {} });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("claims that send nothing", () => {
  test("a stale version answers stale and nothing reaches AgentMail", async () => {
    setup();
    expect(await sendEmail({ ...input, version: 1 })).toEqual({ ok: false, error: "stale" });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(stored().status).toBe("draft");
  });

  test("an email that is gone answers not_found", async () => {
    setup();
    db.on("sb_claim_email", () => "gone");
    expect(await sendEmail(input)).toEqual({ ok: false, error: "not_found" });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  test("the daily first-email limit answers emailsCapReached", async () => {
    setup();
    db.on("sb_claim_email", () => "cap");
    expect(await sendEmail(input)).toEqual({ ok: false, error: "emailsCapReached" });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(track).toHaveBeenCalledWith("cap_reached", { limit: "emails" }, USER);
  });

  test("a retried failed first email at the cap becomes a held draft", async () => {
    setup({ email: email({ status: "failed", error: "notSent" }) });
    db.on("sb_claim_email", () => {
      Object.assign(stored(), { held: "emails_cap" });
      return "cap";
    });
    expect(await sendEmail(input)).toEqual({ ok: false, error: "emailsCapReached" });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(stored()).toMatchObject({ status: "draft", held: "emails_cap", error: null });
  });

  test("a draft edited before the claim answers stale and runs nothing tied to the claim", async () => {
    setup();
    const onClaimed = vi.fn(async () => {});
    expect(await sendEmail({ ...input, version: 1, onClaimed })).toEqual({
      ok: false,
      error: "stale",
    });
    expect(onClaimed).not.toHaveBeenCalled();
  });

  test("the step tied to the claim runs once it holds, and its failure still sends", async () => {
    setup();
    sendMessage.mockResolvedValue(sent());
    const onClaimed = vi.fn(async () => {
      throw new Error("trust write down");
    });
    expect(await sendEmail({ ...input, onClaimed })).toEqual({ ok: true });
    expect(onClaimed).toHaveBeenCalledTimes(1);
  });

  test("an email of another bot or user is not found", async () => {
    setup();
    expect(await sendEmail({ ...input, userId: "99999999-9999-4999-8999-999999999999" })).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(sendMessage).not.toHaveBeenCalled();
  });
});

describe("checks after the claim", () => {
  test("a suppressed address is not written to", async () => {
    setup({ extra: { suppressed_addresses: [{ user_id: USER, address: "jane@acme.com" }] } });
    expect(await sendEmail(input)).toEqual({ ok: false, error: "notSent" });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(stored().status).toBe("failed");
  });

  test("a person who is no longer saved is not written to", async () => {
    setup({
      person: {
        id: PERSON,
        bot_id: BOT,
        status: "skipped",
        email: "jane@acme.com",
        email_state: "found",
      },
    });
    expect(await sendEmail(input)).toEqual({ ok: false, error: "notSent" });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  test("a changed address on the person is not written to", async () => {
    setup({
      person: {
        id: PERSON,
        bot_id: BOT,
        status: "saved",
        email: "j.doe@acme.com",
        email_state: "found",
      },
    });
    expect(await sendEmail(input)).toEqual({ ok: false, error: "notSent" });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  const followUp = (status: string, replies: Row[] = []) =>
    setup({
      email: email({ kind: "follow_up", origin: "timer", in_reply_to: "first-msg" }),
      extra: {
        follow_ups: [{ id: "fu", email_id: FIRST, follow_up_email_id: EMAIL, status }],
        inbound_messages: replies,
      },
    });

  test("a cancelled follow-up is discarded, not sent", async () => {
    followUp("cancelled");
    db.rows("emails").push(email({ id: FIRST, status: "sent", sent_at: "2026-11-26T12:00:00Z" }));
    expect(await sendEmail(input)).toEqual({ ok: false, error: "stale" });
    expect(replyToMessage).not.toHaveBeenCalled();
    expect(stored().status).toBe("discarded");
  });

  test("a follow-up is not sent after the person replied to the first email", async () => {
    followUp("drafted", [
      {
        id: "in-1",
        bot_id: BOT,
        person_id: PERSON,
        kind: "reply",
        received_at: "2026-11-27T08:00:00Z",
      },
    ]);
    db.rows("emails").push(email({ id: FIRST, status: "sent", sent_at: "2026-11-26T12:00:00Z" }));
    expect(await sendEmail(input)).toEqual({ ok: false, error: "stale" });
    expect(replyToMessage).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
    expect(stored().status).toBe("discarded");
  });
});

describe("a reply while the first email was unconfirmed", () => {
  test("no follow-up is sent when the reply came before the send was confirmed", async () => {
    setup({
      email: email({ kind: "follow_up", origin: "timer", in_reply_to: "first-msg" }),
      extra: {
        follow_ups: [{ id: "fu", email_id: FIRST, follow_up_email_id: EMAIL, status: "drafted" }],
        inbound_messages: [
          {
            id: "in-1",
            bot_id: BOT,
            person_id: PERSON,
            kind: "reply",
            received_at: "2026-11-26T12:00:00Z",
          },
        ],
      },
    });
    db.rows("emails").push(
      email({
        id: FIRST,
        status: "sent",
        claimed_at: "2026-11-26T10:00:00Z",
        sent_at: "2026-11-26T14:00:00Z",
      }),
    );
    expect(await sendEmail(input)).toEqual({ ok: false, error: "stale" });
    expect(replyToMessage).not.toHaveBeenCalled();
  });

  test("a reply received at the exact moment of the claim also stops the follow-up", async () => {
    setup({
      email: email({ kind: "follow_up", origin: "timer", in_reply_to: "first-msg" }),
      extra: {
        follow_ups: [{ id: "fu", email_id: FIRST, follow_up_email_id: EMAIL, status: "drafted" }],
        inbound_messages: [
          {
            id: "in-1",
            bot_id: BOT,
            person_id: PERSON,
            kind: "reply",
            received_at: "2026-11-26T10:00:00Z",
          },
        ],
      },
    });
    db.rows("emails").push(
      email({ id: FIRST, status: "sent", claimed_at: "2026-11-26T10:00:00Z" }),
    );
    expect(await sendEmail(input)).toEqual({ ok: false, error: "stale" });
    expect(replyToMessage).not.toHaveBeenCalled();
  });
});

describe("a claimed email", () => {
  test("goes out with the stored subject and body exactly, and only the attempt header added", async () => {
    setup();
    sendMessage.mockResolvedValue(sent());
    expect(await sendEmail(input)).toEqual({ ok: true });

    const attempt = db.rpc.mock.calls.find(([name]) => name === "sb_claim_email")?.[1]?.p_attempt;
    expect(sendMessage).toHaveBeenCalledTimes(1);
    const [inbox, message, key] = sendMessage.mock.calls[0];
    expect(inbox).toBe("inbox-1");
    expect(message.to).toBe("jane@acme.com");
    expect(message.subject).toBe("Faster shipping at Acme");
    expect(message.text).toBe(BODY);
    expect(message.text.toLowerCase()).not.toContain("unsubscribe");
    expect(message.headers).toEqual({ "X-Oparax-Attempt": attempt });
    expect(key).toBe(attempt);
    expect(stored().status).toBe("sent");
    expect(stored().provider_message_id).toBe("msg-1");
    expect(track).toHaveBeenCalledWith("email_sent", { kind: "first", by: "owner" }, USER);
  });

  test("a reply goes through the reply call to the message it answers", async () => {
    setup({ email: email({ kind: "reply", in_reply_to: "their-msg" }) });
    replyToMessage.mockResolvedValue(sent());
    expect(await sendEmail(input)).toEqual({ ok: true });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(replyToMessage).toHaveBeenCalledWith(
      "inbox-1",
      "their-msg",
      expect.objectContaining({ to: "jane@acme.com", text: BODY }),
      expect.any(String),
    );
  });

  test("a changed sender name reaches AgentMail before the email", async () => {
    setup({ bot: bot({ sender_name: "Samantha" }) });
    sendMessage.mockResolvedValue(sent());
    await sendEmail(input);
    expect(updateDisplayName).toHaveBeenCalledWith("inbox-1", "Samantha");
    expect(db.find("bots", BOT)?.inbox_display_name).toBe("Samantha");
  });

  test("AgentMail's daily limit holds the draft for tomorrow", async () => {
    setup();
    sendMessage.mockResolvedValue(refused("rate_limited", 429));
    expect(await sendEmail(input)).toEqual({ ok: false, error: "mailCapReached" });
    expect(stored()).toMatchObject({ status: "draft", held: "mail_cap" });
  });

  test("a definite rejection fails the email", async () => {
    setup();
    sendMessage.mockResolvedValue(refused("definite", 422, "validation_error"));
    expect(await sendEmail(input)).toEqual({ ok: false, error: "notSent" });
    expect(stored().status).toBe("failed");
  });

  test.each([
    ["a timeout", refused("unclear", 0)],
    ["a server error", refused("unclear", 500)],
  ])("%s leaves it unconfirmed", async (_name, answer) => {
    setup();
    sendMessage.mockResolvedValue(answer);
    expect(await sendEmail(input)).toEqual({ ok: false, error: "unconfirmed" });
    expect(stored().status).toBe("unconfirmed");
  });
});

describe("settling an unconfirmed email", () => {
  const ATTEMPT = "77777777-7777-4777-8777-777777777777";
  const unconfirmed = (claimedAt: string) =>
    email({ status: "unconfirmed", attempt: ATTEMPT, claimed_at: claimedAt });

  test("inside the provider's window the same call is repeated with the same key", async () => {
    const row = unconfirmed("2026-11-29T11:00:00Z");
    setup({ email: row });
    sendMessage.mockResolvedValue(sent("msg-9"));
    await settleUnconfirmed(bot() as never, row as never);
    expect(sendMessage).toHaveBeenCalledWith(
      "inbox-1",
      {
        to: "jane@acme.com",
        subject: "Faster shipping at Acme",
        text: BODY,
        headers: { "X-Oparax-Attempt": ATTEMPT },
      },
      ATTEMPT,
    );
    expect(stored()).toMatchObject({ status: "sent", provider_message_id: "msg-9" });
  });

  const sentItem = (attempt: string, id: string) => ({
    message_id: id,
    thread_id: "thr",
    headers: { "x-oparax-attempt": attempt },
  });

  test("outside the window a match in the sent mail finishes it without sending", async () => {
    const row = unconfirmed("2026-11-27T11:00:00Z");
    setup({ email: row });
    listMessages
      .mockResolvedValueOnce({
        ok: true,
        value: { messages: [sentItem("other", "m-a")], next_page_token: "p2" },
      })
      .mockResolvedValueOnce({
        ok: true,
        value: { messages: [sentItem(ATTEMPT, "m-b")], next_page_token: null },
      });
    await settleUnconfirmed(bot() as never, row as never);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(stored()).toMatchObject({ status: "sent", provider_message_id: "m-b" });
  });

  test("a send confirmed hours later keeps the time it was listed as sent", async () => {
    const row = unconfirmed("2026-11-27T11:00:00Z");
    setup({ email: row });
    listMessages.mockResolvedValueOnce({
      ok: true,
      value: {
        messages: [{ ...sentItem(ATTEMPT, "m-b"), timestamp: "2026-11-27T11:00:04Z" }],
        next_page_token: null,
      },
    });
    await settleUnconfirmed(bot() as never, row as never);
    expect(stored()).toMatchObject({ status: "sent", sent_at: "2026-11-27T11:00:04Z" });
  });

  test("a successful repeat is dated by the provider's own send time", async () => {
    const row = unconfirmed("2026-11-29T08:00:00Z");
    setup({ email: row });
    sendMessage.mockResolvedValue(sent("msg-9"));
    getMessage.mockResolvedValueOnce({
      ok: true,
      value: { message_id: "msg-9", thread_id: "thr-1", timestamp: "2026-11-29T11:40:00Z" },
    });
    await settleUnconfirmed(bot() as never, row as never);
    expect(getMessage).toHaveBeenCalledWith("inbox-1", "msg-9");
    expect(stored()).toMatchObject({ status: "sent", sent_at: "2026-11-29T11:40:00Z" });
  });

  test("a repeat whose message cannot be read keeps the claim's time", async () => {
    const row = unconfirmed("2026-11-29T11:00:00Z");
    setup({ email: row });
    sendMessage.mockResolvedValue(sent("msg-9"));
    getMessage.mockResolvedValueOnce(refused("unclear", 500));
    await settleUnconfirmed(bot() as never, row as never);
    expect(stored()).toMatchObject({ status: "sent", sent_at: "2026-11-29T11:00:00Z" });
  });

  test("a listed send to the recipient without headers is read in full before anything fails", async () => {
    const row = unconfirmed("2026-11-27T11:00:00Z");
    setup({ email: row });
    const bare = { message_id: "m-c", thread_id: "thr", to: ["Jane <jane@acme.com>"] };
    listMessages.mockResolvedValue({
      ok: true,
      value: { messages: [bare], next_page_token: null },
    });
    getMessage.mockResolvedValueOnce({
      ok: true,
      value: { ...bare, headers: { "X-Oparax-Attempt": ATTEMPT } },
    });
    await settleUnconfirmed(bot() as never, row as never);
    expect(stored()).toMatchObject({ status: "sent", provider_message_id: "m-c" });

    setup({ email: unconfirmed("2026-11-27T11:00:00Z") });
    getMessage.mockResolvedValueOnce(refused("unclear", 500));
    await settleUnconfirmed(bot() as never, stored() as never);
    expect(stored().status).toBe("unconfirmed");
  });

  test("an incomplete listing changes nothing", async () => {
    const row = unconfirmed("2026-11-27T11:00:00Z");
    setup({ email: row });
    listMessages
      .mockResolvedValueOnce({
        ok: true,
        value: { messages: [sentItem("other", "m-a")], next_page_token: "p2" },
      })
      .mockResolvedValueOnce(refused("unclear", 500));
    await settleUnconfirmed(bot() as never, row as never);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(stored().status).toBe("unconfirmed");
  });

  test("only a complete listing with no match fails it", async () => {
    const row = unconfirmed("2026-11-27T11:00:00Z");
    setup({ email: row });
    listMessages.mockResolvedValueOnce({
      ok: true,
      value: { messages: [sentItem("other", "m-a")], next_page_token: null },
    });
    await settleUnconfirmed(bot() as never, row as never);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(stored().status).toBe("failed");
  });
});

describe("repeating an uncertain send", () => {
  const ATTEMPT = "88888888-8888-4888-8888-888888888888";
  const inWindow = (patch: Row = {}) =>
    email({
      status: "unconfirmed",
      attempt: ATTEMPT,
      claimed_at: "2026-11-29T11:00:00Z",
      ...patch,
    });
  const listing = (attempts: string[]) =>
    listMessages.mockResolvedValue({
      ok: true,
      value: {
        messages: attempts.map((attempt, i) => ({
          message_id: `m-${i}`,
          thread_id: "thr",
          headers: { "X-Oparax-Attempt": attempt },
        })),
        next_page_token: null,
      },
    });

  test("the provider's limit on the repeat leaves it unconfirmed, never a draft to send again", async () => {
    const row = inWindow();
    setup({ email: row });
    sendMessage.mockResolvedValue(refused("definite", 403, "limit_exceeded"));
    await settleUnconfirmed(bot() as never, row as never);
    expect(stored()).toMatchObject({ status: "unconfirmed", held: null });
  });

  test("a rejected repeat says nothing about the first call, so the email stays unconfirmed", async () => {
    const row = inWindow();
    setup({ email: row });
    sendMessage.mockResolvedValue(refused("definite", 401, "unauthorized"));
    await settleUnconfirmed(bot() as never, row as never);
    expect(stored().status).toBe("unconfirmed");
    expect(track).not.toHaveBeenCalledWith("email_failed", {}, USER);
  });

  test("no repeat goes to an address suppressed since; a match in the sent mail still finishes it", async () => {
    const row = inWindow();
    setup({
      email: row,
      extra: { suppressed_addresses: [{ user_id: USER, address: "jane@acme.com" }] },
    });
    listing([ATTEMPT]);
    await settleUnconfirmed(bot() as never, row as never);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(stored().status).toBe("sent");
  });

  test("no repeat goes to an address suppressed since, and without a match it stays unconfirmed", async () => {
    const row = inWindow();
    setup({
      email: row,
      extra: { suppressed_addresses: [{ user_id: USER, address: "jane@acme.com" }] },
    });
    listing([]);
    await settleUnconfirmed(bot() as never, row as never);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(stored().status).toBe("unconfirmed");
  });

  test("no follow-up repeat goes out after the person replied", async () => {
    const row = inWindow({ kind: "follow_up", origin: "timer", in_reply_to: "first-msg" });
    setup({
      email: row,
      extra: {
        follow_ups: [{ id: "fu", email_id: FIRST, follow_up_email_id: EMAIL, status: "drafted" }],
        inbound_messages: [
          {
            id: "in-1",
            bot_id: BOT,
            person_id: PERSON,
            kind: "reply",
            received_at: "2026-11-29T11:30:00Z",
          },
        ],
      },
    });
    db.rows("emails").push(email({ id: FIRST, status: "sent", sent_at: "2026-11-26T12:00:00Z" }));
    listing([]);
    await settleUnconfirmed(bot() as never, row as never);
    expect(replyToMessage).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });
});

describe("the bot sending on its own", () => {
  test("trust switched to ask after the caller read it: nothing is claimed or sent", async () => {
    setup({ bot: bot({ trust: "ask" }) });
    expect(await sendEmail({ ...input, by: "bot" })).toEqual({ ok: false, error: "ownerSends" });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(stored()).toMatchObject({ status: "draft", attempt: null });
  });

  test("the held-mail job with a bot read as auto, now ask, leaves the held draft", async () => {
    setup({
      bot: bot({ trust: "ask" }),
      email: email({ held: "mail_cap", updated_at: "2026-11-28T09:00:00Z" }),
    });
    await settleBot(bot({ trust: "auto" }) as Parameters<typeof settleBot>[0]);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(stored()).toMatchObject({ status: "draft", held: "mail_cap", attempt: null });
  });

  test("trust switched to ask during the sender rename: nothing is sent, the draft keeps its hold", async () => {
    setup({
      bot: bot({ trust: "auto", sender_name: "Sam Lee" }),
      email: email({ held: "mail_cap" }),
    });
    updateDisplayName.mockImplementation(async () => {
      Object.assign(db.find("bots", BOT) ?? {}, { trust: "ask" });
      return { ok: true, value: {} };
    });
    expect(await sendEmail({ ...input, by: "bot" })).toEqual({ ok: false, error: "ownerSends" });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(stored()).toMatchObject({ status: "draft", held: "mail_cap" });
  });

  test("on auto the bot's own send goes out", async () => {
    setup({ bot: bot({ trust: "auto" }) });
    sendMessage.mockResolvedValue(sent());
    expect(await sendEmail({ ...input, by: "bot" })).toEqual({ ok: true });
  });
});

describe("the subject of a threaded email", () => {
  test("one Re: in front of the parent's subject, held to the limit", () => {
    expect(threadSubject("Faster shipping")).toBe("Re: Faster shipping");
    expect(threadSubject("re: RE:Faster shipping")).toBe("Re: Faster shipping");
    expect(threadSubject("x".repeat(400))?.length).toBe(180);
  });

  test("a parent with no subject gives none, so the written one is kept", () => {
    expect(threadSubject(null)).toBeNull();
    expect(threadSubject("  Re:  ")).toBeNull();
  });
});

describe("a reply that arrived before the send's thread was stored", () => {
  // Stored as `other` because no email had the thread yet; the provider still has its labels.
  function early(id: string, receivedAt: string) {
    db.rows("inbound_messages").push({
      id,
      bot_id: BOT,
      user_id: USER,
      kind: "other",
      person_id: null,
      thread_id: "thr-1",
      received_at: receivedAt,
    });
  }
  const provider = (labels: string[], from = "Bob <bob@acme.com>") => ({
    ok: true,
    value: { message_id: "x", labels, from, thread_id: "thr-1" },
  });

  test("a colleague's answer since the claim becomes the reply and stops the follow-up", async () => {
    setup();
    early("in-colleague", NOW.toISOString());
    early("in-before", "2026-11-29T11:00:00Z");
    getMessage.mockResolvedValue(provider(["received"]));
    sendMessage.mockResolvedValue(sent());
    expect(await sendEmail(input)).toEqual({ ok: true });
    expect(db.find("inbound_messages", "in-colleague")).toMatchObject({
      kind: "reply",
      person_id: PERSON,
    });
    expect(db.find("inbound_messages", "in-before")?.kind).toBe("other");
    expect(db.rpc).toHaveBeenCalledWith("sb_cancel_follow_up", {
      p_user: USER,
      p_person: PERSON,
      p_reason: "reply",
    });
  });

  test("a message the provider marked as spam stays other and stops nothing", async () => {
    setup();
    early("in-spam", NOW.toISOString());
    getMessage.mockResolvedValue(provider(["received", "spam"]));
    sendMessage.mockResolvedValue(sent());
    expect(await sendEmail(input)).toEqual({ ok: true });
    expect(db.find("inbound_messages", "in-spam")?.kind).toBe("other");
    expect(db.rpc.mock.calls.map(([name]) => name)).not.toContain("sb_cancel_follow_up");
  });

  // The follow-up of a first email sent in thr-1, whose early reply was stored after the first look.
  function followUpOfSentFirst() {
    setup({
      email: email({ kind: "follow_up", origin: "timer", in_reply_to: "first-msg" }),
      extra: {
        follow_ups: [{ id: "fu", email_id: FIRST, follow_up_email_id: EMAIL, status: "drafted" }],
      },
    });
    db.rows("emails").push(
      email({
        id: FIRST,
        status: "sent",
        thread_id: "thr-1",
        claimed_at: "2026-11-26T10:00:00Z",
        sent_at: "2026-11-26T10:00:01Z",
      }),
    );
    early("in-late", "2026-11-26T10:00:00Z");
  }

  test("one stored after the first look is found before the follow-up goes, and stops it", async () => {
    followUpOfSentFirst();
    getMessage.mockResolvedValue(provider(["received"]));
    replyToMessage.mockResolvedValue(sent("msg-2"));
    expect(await sendEmail(input)).toEqual({ ok: false, error: "stale" });
    expect(replyToMessage).not.toHaveBeenCalled();
    expect(db.find("inbound_messages", "in-late")).toMatchObject({
      kind: "reply",
      person_id: PERSON,
    });
  });

  test("one whose refetch fails sends no follow-up and keeps the draft", async () => {
    followUpOfSentFirst();
    getMessage.mockResolvedValue(refused("unclear", 500));
    expect(await sendEmail(input)).toEqual({ ok: false, error: "notSent" });
    expect(replyToMessage).not.toHaveBeenCalled();
    expect(stored().status).toBe("draft");
    expect(db.find("inbound_messages", "in-late")?.kind).toBe("other");
  });

  test("spam in the thread stays other and the follow-up still goes", async () => {
    followUpOfSentFirst();
    getMessage.mockResolvedValue(provider(["received", "spam"]));
    replyToMessage.mockResolvedValue(sent("msg-2"));
    expect(await sendEmail(input)).toEqual({ ok: true });
    expect(db.find("inbound_messages", "in-late")?.kind).toBe("other");
  });

  test("the early-reply read failing after delivery still answers sent", async () => {
    setup();
    early("in-colleague", NOW.toISOString());
    getMessage.mockRejectedValue(new Error("network down"));
    sendMessage.mockResolvedValue(sent());
    expect(await sendEmail(input)).toEqual({ ok: true });
    expect(stored().status).toBe("sent");
    expect(reportServerLog).toHaveBeenCalledWith(
      "send: early replies step failed",
      expect.objectContaining({ scope: "mail" }),
      { distinctId: USER },
    );
  });
});

describe("a follow-up paused because an early reply could not be read", () => {
  // A follow-up of a first email sent in thr-1, with one early message in the thread.
  function pausedFollowUp(trust: string) {
    setup({
      bot: bot({ trust }),
      email: email({ kind: "follow_up", origin: "timer", in_reply_to: "first-msg" }),
      extra: {
        follow_ups: [{ id: "fu", email_id: FIRST, follow_up_email_id: EMAIL, status: "drafted" }],
        inbound_messages: [
          {
            id: "in-early",
            bot_id: BOT,
            user_id: USER,
            kind: "other",
            person_id: null,
            thread_id: "thr-1",
            received_at: "2026-11-26T10:00:00Z",
          },
        ],
      },
    });
    db.rows("emails").push(
      email({
        id: FIRST,
        status: "sent",
        thread_id: "thr-1",
        claimed_at: "2026-11-26T10:00:00Z",
        sent_at: "2026-11-26T10:00:01Z",
      }),
    );
  }
  const spam = {
    ok: true,
    value: { message_id: "x", labels: ["spam"], from: "Bob <bob@acme.com>", thread_id: "thr-1" },
  };
  const auto = bot({ trust: "auto" }) as Parameters<typeof settleBot>[0];

  test("is marked to be tried again whoever pressed send", async () => {
    pausedFollowUp("ask");
    getMessage.mockResolvedValue(refused("unclear", 500));
    expect(await sendEmail(input)).toEqual({ ok: false, error: "notSent" });
    expect(stored()).toMatchObject({ status: "draft", error: "replyCheck" });
  });

  test("a trusted bot's is sent by a later run of the mail job", async () => {
    pausedFollowUp("auto");
    getMessage.mockResolvedValue(refused("unclear", 500));
    await settleBot(auto);
    expect(replyToMessage).not.toHaveBeenCalled();
    Object.assign(stored(), { status: "draft", error: "replyCheck", attempt: null });
    getMessage.mockResolvedValue(spam);
    replyToMessage.mockResolvedValue(sent("msg-2"));
    await settleBot(auto);
    expect(replyToMessage).toHaveBeenCalledTimes(1);
    expect(stored().status).toBe("sent");
  });

  test("it keeps its mark through a switch to ask and back, then goes", async () => {
    pausedFollowUp("ask");
    Object.assign(stored(), { error: "replyCheck" });
    // The job read the bot as auto; the owner had switched it to ask.
    await settleBot(auto);
    expect(replyToMessage).not.toHaveBeenCalled();
    expect(stored()).toMatchObject({ status: "draft", error: "replyCheck" });
    Object.assign(db.find("bots", BOT) ?? {}, { trust: "auto" });
    getMessage.mockResolvedValue(spam);
    replyToMessage.mockResolvedValue(sent("msg-2"));
    await settleBot(auto);
    expect(replyToMessage).toHaveBeenCalledTimes(1);
  });

  test("one also held by the mail limit waits for the day to turn, then goes", async () => {
    pausedFollowUp("auto");
    // Held and paused at noon today: the limit was reached today.
    Object.assign(stored(), {
      held: "mail_cap",
      error: "replyCheck",
      updated_at: NOW.toISOString(),
    });
    getMessage.mockResolvedValue(spam);
    replyToMessage.mockResolvedValue(sent("msg-2"));
    await settleBot(auto);
    expect(replyToMessage).not.toHaveBeenCalled();
    expect(stored()).toMatchObject({ status: "draft", held: "mail_cap", error: "replyCheck" });
    vi.setSystemTime(new Date("2026-11-30T09:00:00Z"));
    await settleBot(auto);
    expect(replyToMessage).toHaveBeenCalledTimes(1);
    expect(stored().status).toBe("sent");
  });

  test("one paused but not held is sent by the next run the same day", async () => {
    pausedFollowUp("auto");
    Object.assign(stored(), { error: "replyCheck", updated_at: NOW.toISOString() });
    getMessage.mockResolvedValue(spam);
    replyToMessage.mockResolvedValue(sent("msg-2"));
    await settleBot(auto);
    expect(replyToMessage).toHaveBeenCalledTimes(1);
    expect(stored().status).toBe("sent");
  });

  test("a bot on ask does not send it", async () => {
    pausedFollowUp("ask");
    Object.assign(stored(), { error: "replyCheck" });
    getMessage.mockResolvedValue(spam);
    await settleBot(bot({ trust: "ask" }) as Parameters<typeof settleBot>[0]);
    expect(replyToMessage).not.toHaveBeenCalled();
    expect(stored()).toMatchObject({ status: "draft", error: "replyCheck" });
  });
});
