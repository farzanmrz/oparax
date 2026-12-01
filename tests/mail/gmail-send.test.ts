import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb, type Row } from "../fakes/db";
import { fakeGoogle } from "../fakes/google";
import { installSendFunctions } from "../fakes/mail";

let db: FakeDb;
const agentmail = vi.fn();

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/analytics/events", () => ({ track: () => {} }));
vi.mock("@/lib/observability/posthog-server", () => ({ reportServerLog: () => {} }));
// A Gmail bot never calls AgentMail: every AgentMail call is recorded and fails the test below.
vi.mock("@/lib/mail/agentmail", () => ({
  sendMessage: (...a: unknown[]) => agentmail("sendMessage", ...a),
  replyToMessage: (...a: unknown[]) => agentmail("replyToMessage", ...a),
  listMessages: (...a: unknown[]) => agentmail("listMessages", ...a),
  getMessage: (...a: unknown[]) => agentmail("getMessage", ...a),
  updateDisplayName: (...a: unknown[]) => agentmail("updateDisplayName", ...a),
}));

const { sendEmail, settleBot, settleUnconfirmed } = await import("@/lib/mail/send");

const USER = "11111111-1111-4111-8111-111111111111";
const BOT = "33333333-3333-4333-8333-333333333333";
const PERSON = "44444444-4444-4444-8444-444444444444";
const EMAIL = "55555555-5555-4555-8555-555555555555";
const FIRST = "66666666-6666-4666-8666-666666666666";
const ACCOUNT = "77777777-7777-4777-8777-777777777777";
const ATTEMPT = "88888888-8888-4888-8888-888888888888";
const NOW = new Date("2026-11-30T12:00:00Z");
const BODY = "Hi Jane,\n\nWe help teams like Acme ship faster. Ünïcode stays.\n\nBest,\nSam";

let google: ReturnType<typeof fakeGoogle>;
let vault: Map<string, string>;

function bot(patch: Row = {}): Row {
  return {
    id: BOT,
    user_id: USER,
    name: "Scout",
    sender_name: "Sam Lee",
    inbox_id: null,
    inbox_state: "none",
    mail_account_id: ACCOUNT,
    email_address: "sam@gmail.com",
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
    error: null,
    created_at: "2026-11-29T09:00:00Z",
    ...patch,
  };
}

function setup(
  rows: { email?: Row; bot?: Row; account?: Row; extra?: Record<string, Row[]> } = {},
) {
  db = fakeDb({
    tables: {
      bots: [rows.bot ?? bot()],
      emails: [rows.email ?? email()],
      mail_accounts: [
        rows.account ?? {
          id: ACCOUNT,
          user_id: USER,
          address: "sam@gmail.com",
          secret_id: "secret-1",
          state: "connected",
        },
      ],
      people: [
        { id: PERSON, bot_id: BOT, status: "saved", email: "jane@acme.com", email_state: "found" },
      ],
      ...rows.extra,
    },
  });
  installSendFunctions(db, () => NOW.toISOString());
  db.on("sb_secret_read", (args) => vault.get(String(args.p_id)) ?? null);
}

const input = { emailId: EMAIL, botId: BOT, userId: USER, version: 2, by: "owner" as const };
const stored = () => db.find("emails", EMAIL) ?? {};
const sends = () => google.calls.filter((call) => call.startsWith("POST gmail"));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("GOOGLE_GMAIL_CLIENT_ID", "client-1");
  vi.stubEnv("GOOGLE_GMAIL_CLIENT_SECRET", "secret-1");
  google = fakeGoogle();
  vi.stubGlobal("fetch", google.fetch);
  vault = new Map([["secret-1", "refresh-1"]]);
  agentmail.mockReset();
  setup();
});

afterEach(() => {
  expect(agentmail).not.toHaveBeenCalled();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("a first email through Gmail", () => {
  test("goes out as the approved plain text from the owner's address, nothing added", async () => {
    expect(await sendEmail(input)).toEqual({ ok: true });
    expect(google.sent).toHaveLength(1);
    const [message] = google.sent;
    const attempt = String(stored().attempt);
    expect(message.headers).toMatchObject({
      From: '"Sam Lee" <sam@gmail.com>',
      To: "<jane@acme.com>",
      Subject: "Faster shipping at Acme",
      "Message-ID": `<${attempt}@oparax.ai>`,
      "X-Oparax-Attempt": attempt,
      "Content-Type": 'text/plain; charset="UTF-8"',
    });
    expect(message.headers["In-Reply-To"]).toBeUndefined();
    expect(message.threadId).toBeUndefined();
    expect(message.text).toBe(BODY);
    expect(stored()).toMatchObject({
      status: "sent",
      provider_message_id: "gm-1",
      thread_id: "gt-1",
    });
  });

  test("a follow-up continues the first email's thread with its Message-ID and References", async () => {
    setup({
      email: email({
        kind: "follow_up",
        subject: "Re: Faster shipping at Acme",
        in_reply_to: "gm-first",
        thread_id: "gt-first",
      }),
      extra: {
        follow_ups: [{ id: "f-1", email_id: FIRST, follow_up_email_id: EMAIL, status: "drafted" }],
      },
    });
    db.rows("emails").push(
      email({
        id: FIRST,
        status: "sent",
        claimed_at: "2026-11-27T09:00:00Z",
        sent_at: "2026-11-27T09:00:00Z",
        thread_id: "gt-first",
        provider_message_id: "gm-first",
      }),
    );
    google.add({
      id: "gm-first",
      threadId: "gt-first",
      labelIds: ["SENT"],
      headers: { "Message-ID": "<first@oparax.ai>", Subject: "Faster shipping at Acme" },
    });
    expect(await sendEmail(input)).toEqual({ ok: true });
    const [message] = google.sent;
    expect(message.threadId).toBe("gt-first");
    expect(message.headers).toMatchObject({
      Subject: "Re: Faster shipping at Acme",
      "In-Reply-To": "<first@oparax.ai>",
      References: "<first@oparax.ai>",
    });
    expect(stored().thread_id).toBe("gt-first");
  });

  test("Gmail's sending limit holds the draft for tomorrow", async () => {
    google.answerSend(429, { error: { status: "RESOURCE_EXHAUSTED" } });
    expect(await sendEmail(input)).toEqual({ ok: false, error: "mailCapReached" });
    expect(stored()).toMatchObject({ status: "draft", held: "mail_cap" });
  });

  test("an answer that never came leaves the send unconfirmed, never failed", async () => {
    google.answerSend(503, {});
    expect(await sendEmail(input)).toEqual({ ok: false, error: "unconfirmed" });
    expect(stored().status).toBe("unconfirmed");
  });
});

describe("a send in doubt is never sent twice", () => {
  const unconfirmed = (patch: Row = {}) =>
    email({
      status: "unconfirmed",
      attempt: ATTEMPT,
      claimed_at: new Date(NOW.getTime() - 60_000).toISOString(),
      ...patch,
    });

  test("found by its Message-ID in the sent mail, it is finished without a repeat", async () => {
    setup({ email: unconfirmed() });
    google.add({
      id: "gm-9",
      threadId: "gt-9",
      labelIds: ["SENT"],
      internalDate: String(NOW.getTime() - 50_000),
      headers: { "Message-ID": `<${ATTEMPT}@oparax.ai>`, To: "<jane@acme.com>" },
    });
    await settleUnconfirmed(bot() as never, stored() as never);
    expect(sends()).toEqual([]);
    expect(stored()).toMatchObject({
      status: "sent",
      provider_message_id: "gm-9",
      thread_id: "gt-9",
      sent_at: new Date(NOW.getTime() - 50_000).toISOString(),
    });
  });

  test("found by recipient and its attempt header when Gmail replaced the Message-ID", async () => {
    setup({ email: unconfirmed() });
    google.add({
      id: "gm-9",
      threadId: "gt-9",
      labelIds: ["SENT"],
      internalDate: String(NOW.getTime() - 50_000),
      headers: {
        "Message-ID": "<CAreplaced@mail.gmail.com>",
        To: "<jane@acme.com>",
        "X-Oparax-Attempt": ATTEMPT,
      },
    });
    await settleUnconfirmed(bot() as never, stored() as never);
    expect(sends()).toEqual([]);
    expect(stored()).toMatchObject({ status: "sent", provider_message_id: "gm-9" });
  });

  test("not found yet, it stays unconfirmed and nothing is sent", async () => {
    setup({ email: unconfirmed() });
    await settleUnconfirmed(bot() as never, stored() as never);
    expect(sends()).toEqual([]);
    expect(stored().status).toBe("unconfirmed");
  });

  test("still not found after the wait, it is failed and still nothing is sent", async () => {
    setup({
      email: unconfirmed({ claimed_at: new Date(NOW.getTime() - 16 * 60_000).toISOString() }),
    });
    await settleUnconfirmed(bot() as never, stored() as never);
    expect(sends()).toEqual([]);
    expect(stored()).toMatchObject({ status: "failed", error: "notSent" });
  });
});

describe("a Gmail grant that is gone", () => {
  test("keeps the email a draft, marks the account to reconnect and sends nothing", async () => {
    google.answerToken(400, { error: "invalid_grant" });
    expect(await sendEmail(input)).toEqual({ ok: false, error: "gmailReconnect" });
    expect(stored()).toMatchObject({ status: "draft", error: "gmailReconnect", attempt: null });
    expect(db.find("mail_accounts", ACCOUNT)?.state).toBe("reconnect");
    expect(sends()).toEqual([]);
  });

  test("a 401 on the send itself returns the claimed email to a draft, not a failure", async () => {
    google.answerSend(401, { error: { status: "UNAUTHENTICATED" } });
    expect(await sendEmail(input)).toEqual({ ok: false, error: "gmailReconnect" });
    expect(stored()).toMatchObject({ status: "draft", error: "gmailReconnect" });
  });

  test("a trusted bot sends the waiting draft once the account is connected again", async () => {
    setup({ bot: bot({ trust: "auto" }), email: email({ error: "gmailReconnect" }) });
    await settleBot(bot({ trust: "auto" }) as never);
    expect(google.sent).toHaveLength(1);
    expect(stored().status).toBe("sent");
  });

  test("while it still needs reconnecting, the job sends nothing and asks Google nothing", async () => {
    setup({
      bot: bot({ trust: "auto" }),
      email: email({ error: "gmailReconnect" }),
      account: {
        id: ACCOUNT,
        user_id: USER,
        address: "sam@gmail.com",
        secret_id: null,
        state: "reconnect",
      },
    });
    await settleBot(bot({ trust: "auto" }) as never);
    expect(google.calls).toEqual([]);
    expect(stored().status).toBe("draft");
  });
});
