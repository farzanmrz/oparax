import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb, type Row } from "../fakes/db";
import { fakeGoogle } from "../fakes/google";

let db: FakeDb;
const agentmail = vi.fn();

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/analytics/events", () => ({ track: () => {} }));
vi.mock("@/lib/observability/posthog-server", () => ({ reportServerLog: () => {} }));
vi.mock("@/lib/mail/agentmail", () => ({
  getMessage: (...a: unknown[]) => agentmail("getMessage", ...a),
  listMessages: (...a: unknown[]) => agentmail("listMessages", ...a),
}));

const { syncBotInbox } = await import("@/lib/mail/ingest");

const USER = "11111111-1111-4111-8111-111111111111";
const BOT = "33333333-3333-4333-8333-333333333333";
const JANE = "44444444-4444-4444-8444-444444444444";
const FIRST = "55555555-5555-4555-8555-555555555555";
const OLD = "66666666-6666-4666-8666-666666666666";
const ACCOUNT = "77777777-7777-4777-8777-777777777777";
const NOW = new Date("2026-11-30T12:00:00Z");
const DAY = 24 * 3600_000;

let google: ReturnType<typeof fakeGoogle>;

const gmailBot: Row = {
  id: BOT,
  user_id: USER,
  name: "Scout",
  inbox_id: null,
  inbox_state: "none",
  mail_account_id: ACCOUNT,
  email_address: "sam@gmail.com",
  created_at: "2026-11-01T00:00:00Z",
};

const sentEmail = (id: string, thread: string, sentAt: Date): Row => ({
  id,
  bot_id: BOT,
  user_id: USER,
  person_id: JANE,
  kind: "first",
  status: "sent",
  thread_id: thread,
  provider_message_id: `gm-${id}`,
  claimed_at: sentAt.toISOString(),
  sent_at: sentAt.toISOString(),
  to_address: "jane@acme.com",
});

beforeEach(() => {
  vi.stubEnv("GOOGLE_GMAIL_CLIENT_ID", "client-1");
  vi.stubEnv("GOOGLE_GMAIL_CLIENT_SECRET", "secret-1");
  vi.setSystemTime(NOW);
  google = fakeGoogle();
  vi.stubGlobal("fetch", google.fetch);
  agentmail.mockReset();
  db = fakeDb({
    tables: {
      bots: [{ ...gmailBot }],
      mail_accounts: [
        {
          id: ACCOUNT,
          user_id: USER,
          address: "sam@gmail.com",
          secret_id: "secret-1",
          state: "connected",
        },
      ],
      people: [{ id: JANE, bot_id: BOT, user_id: USER, email: "jane@acme.com" }],
      emails: [
        sentEmail(FIRST, "gt-1", new Date(NOW.getTime() - 2 * DAY)),
        sentEmail(OLD, "gt-old", new Date(NOW.getTime() - 30 * DAY)),
      ],
      follow_ups: [
        {
          id: "f-1",
          bot_id: BOT,
          user_id: USER,
          person_id: JANE,
          email_id: FIRST,
          status: "scheduled",
        },
      ],
    },
  });
  db.on("sb_secret_read", () => "refresh-1");
  // sb_ingest_message's effects (the migration): store once, and a reply or bounce cancels the
  // person's waiting follow-up.
  db.on("sb_ingest_message", (args) => {
    if (db.rows("inbound_messages").some((row) => row.id === args.p_id)) return "duplicate";
    db.rows("inbound_messages").push({
      id: args.p_id,
      bot_id: args.p_bot,
      user_id: args.p_user,
      thread_id: args.p_thread_id,
      kind: args.p_kind,
      person_id: args.p_person,
      from_address: args.p_from,
      text: args.p_text,
      received_at: args.p_received_at,
    });
    if (args.p_kind === "reply" || args.p_kind === "bounce") {
      for (const row of db.rows("follow_ups")) {
        if (
          row.person_id === args.p_person &&
          ["scheduled", "drafted"].includes(String(row.status))
        ) {
          Object.assign(row, { status: "cancelled", cancel_reason: args.p_kind });
        }
      }
    }
    return "inserted";
  });
  google.add({ id: "gm-first", threadId: "gt-1", labelIds: ["SENT"] });
});

afterEach(() => {
  expect(agentmail).not.toHaveBeenCalled();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const reply = (patch: Partial<Parameters<typeof google.add>[0]> = {}) =>
  google.add({
    id: "gm-reply",
    threadId: "gt-1",
    labelIds: ["INBOX", "UNREAD"],
    internalDate: String(NOW.getTime() - 3600_000),
    headers: { From: "Jane Doe <jane@acme.com>", Subject: "Re: Faster shipping" },
    text: "Sounds good, let's talk.\n\nOn Fri, Nov 28, 2026 at 9:00 AM Sam Lee <sam@gmail.com> wrote:\n> Hi Jane",
    ...patch,
  });

describe("reading replies from Gmail", () => {
  test("a reply in the bot's own thread is stored and cancels the follow-up", async () => {
    reply();
    expect(await syncBotInbox(db.find("bots", BOT) as never)).toBe(true);
    expect(db.rows("inbound_messages")).toEqual([
      expect.objectContaining({
        id: "gm-reply",
        thread_id: "gt-1",
        kind: "reply",
        person_id: JANE,
        from_address: "jane@acme.com",
        // The quoted earlier message is left out of what the bot reads.
        text: "Sounds good, let's talk.",
      }),
    ]);
    expect(db.find("follow_ups", "f-1")).toMatchObject({
      status: "cancelled",
      cancel_reason: "reply",
    });
  });

  test("two new replies are stored oldest first though the thread read gives no time", async () => {
    // Added newest first, so the thread lists the later reply before the earlier one.
    reply({ id: "gm-later", internalDate: String(NOW.getTime() - 600_000) });
    reply({ id: "gm-earlier", internalDate: String(NOW.getTime() - 7200_000) });
    expect(await syncBotInbox(db.find("bots", BOT) as never)).toBe(true);
    expect(db.rows("inbound_messages").map((row) => row.id)).toEqual(["gm-earlier", "gm-later"]);
  });

  test("only the bot's own watched threads are read, and the mailbox is never listed", async () => {
    reply();
    google.add({ id: "gm-other", threadId: "gt-other", headers: { From: "boss@work.com" } });
    google.add({ id: "gm-late", threadId: "gt-old", headers: { From: "jane@acme.com" } });
    await syncBotInbox(db.find("bots", BOT) as never);
    const reads = google.calls.filter((call) => call.startsWith("GET gmail"));
    expect(reads.filter((call) => call.includes("/threads/"))).toEqual([
      "GET gmail.googleapis.com/gmail/v1/users/me/threads/gt-1?format=minimal",
    ]);
    expect(reads.some((call) => /\/messages\?/.test(call))).toBe(false);
    expect(reads.some((call) => call.includes("gm-other") || call.includes("gm-late"))).toBe(false);
  });

  test("a thread past the watch window is still read while its follow-up waits", async () => {
    db.rows("follow_ups").push({
      id: "f-2",
      bot_id: BOT,
      person_id: JANE,
      email_id: OLD,
      status: "drafted",
    });
    google.add({ id: "gm-late", threadId: "gt-old", headers: { From: "jane@acme.com" } });
    await syncBotInbox(db.find("bots", BOT) as never);
    expect(db.rows("inbound_messages").map((row) => row.id)).toEqual(["gm-late"]);
  });

  test("a message already stored is not read again", async () => {
    reply();
    await syncBotInbox(db.find("bots", BOT) as never);
    const before = google.calls.length;
    await syncBotInbox(db.find("bots", BOT) as never);
    const again = google.calls.slice(before);
    expect(again.some((call) => call.includes("/messages/gm-reply"))).toBe(false);
    expect(db.rows("inbound_messages")).toHaveLength(1);
  });

  test("a mailer-daemon message in the thread is a bounce of that person", async () => {
    reply({
      id: "gm-bounce",
      headers: {
        From: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>",
        "X-Failed-Recipients": "jane@acme.com",
        Subject: "Delivery Status Notification (Failure)",
      },
      text: "Address not found",
    });
    await syncBotInbox(db.find("bots", BOT) as never);
    expect(db.rows("inbound_messages")[0]).toMatchObject({ kind: "bounce", person_id: JANE });
    expect(db.find("follow_ups", "f-1")?.status).toBe("cancelled");
  });

  test("a message Gmail put in spam is kept apart and cancels nothing", async () => {
    reply({ labelIds: ["SPAM"] });
    await syncBotInbox(db.find("bots", BOT) as never);
    expect(db.rows("inbound_messages")[0]).toMatchObject({ kind: "other", person_id: null });
    expect(db.find("follow_ups", "f-1")?.status).toBe("scheduled");
  });

  test("a grant that is gone reads nothing and does not hold the job up", async () => {
    reply();
    google.answerToken(400, { error: "invalid_grant" });
    expect(await syncBotInbox(db.find("bots", BOT) as never)).toBe(true);
    expect(db.rows("inbound_messages")).toEqual([]);
    expect(db.find("mail_accounts", ACCOUNT)?.state).toBe("reconnect");
  });

  test("Google not answering leaves the sync unfinished", async () => {
    google.answerToken(503, {});
    expect(await syncBotInbox(db.find("bots", BOT) as never)).toBe(false);
  });
});
