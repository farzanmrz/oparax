import { beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb } from "../fakes/db";

let db: FakeDb;
const listMessages = vi.fn();
const replyToMessage = vi.fn();
const sendMessage = vi.fn();
const syncBotInbox = vi.fn();
const sendEmail = vi.fn();

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/analytics/events", () => ({ track: () => {} }));
vi.mock("@/lib/observability/posthog-server", () => ({ reportServerException: () => {} }));
vi.mock("@/lib/mail/agentmail", () => ({
  listMessages: (...a: unknown[]) => listMessages(...a),
  replyToMessage: (...a: unknown[]) => replyToMessage(...a),
  sendMessage: (...a: unknown[]) => sendMessage(...a),
  updateDisplayName: async () => ({ ok: true, value: {} }),
}));

const USER = "11111111-1111-4111-8111-111111111111";
const BOT = "33333333-3333-4333-8333-333333333333";
const PERSON = "44444444-4444-4444-8444-444444444444";
const EMAIL = "55555555-5555-4555-8555-555555555555";
const FIRST = "88888888-8888-4888-8888-888888888888";

const bot = {
  id: BOT,
  user_id: USER,
  inbox_id: "inbox-1",
  inbox_state: "ready",
  trust: "auto",
  deleting_at: null,
  sender_name: "Sam",
  inbox_display_name: "Sam",
};

beforeEach(() => {
  for (const fn of [listMessages, replyToMessage, sendMessage, syncBotInbox, sendEmail]) {
    fn.mockReset();
  }
  db = fakeDb({
    tables: {
      bots: [{ ...bot }],
      people: [
        { id: PERSON, bot_id: BOT, status: "saved", email: "jane@acme.com", email_state: "found" },
      ],
      follow_ups: [
        {
          id: "77777777-7777-4777-8777-777777777777",
          bot_id: BOT,
          person_id: PERSON,
          email_id: FIRST,
          follow_up_email_id: EMAIL,
          status: "drafted",
        },
      ],
      emails: [
        { id: FIRST, bot_id: BOT, user_id: USER, person_id: PERSON, kind: "first", status: "sent" },
        {
          id: EMAIL,
          bot_id: BOT,
          user_id: USER,
          person_id: PERSON,
          kind: "follow_up",
          status: "unconfirmed",
          attempt: "attempt-1",
          claimed_at: new Date(Date.now() - 60_000).toISOString(),
          in_reply_to: "<first@agentmail.to>",
          to_address: "jane@acme.com",
          subject: "Re: Hello",
          body: "Following up",
          version: 1,
        },
        {
          id: "66666666-6666-4666-8666-666666666666",
          bot_id: BOT,
          user_id: USER,
          person_id: PERSON,
          kind: "follow_up",
          status: "draft",
          held: "mail_cap",
          updated_at: "2026-01-01T00:00:00Z",
          version: 1,
        },
      ],
    },
  });
});

async function runMailWithSync(synced: boolean) {
  vi.resetModules();
  vi.doMock("@/lib/mail/ingest", () => ({ syncBotInbox: async () => synced }));
  vi.doMock("@/lib/mail/inbox", () => ({ settleCreating: async () => {} }));
  vi.doMock("@/lib/mail/delete-bot", () => ({ finishDeletion: async () => {} }));
  listMessages.mockResolvedValue({ ok: true, value: { messages: [], next_page_token: null } });
  replyToMessage.mockResolvedValue({ ok: false, kind: "unknown", status: 500, code: null });
  const { runMail } = await import("@/lib/mail/jobs");
  await runMail(USER);
  vi.doUnmock("@/lib/mail/ingest");
}

describe("a failed inbox check", () => {
  test("the mail job delivers no follow-up, held or unconfirmed", async () => {
    await runMailWithSync(false);
    expect(replyToMessage).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
    expect(db.find("emails", EMAIL)?.status).toBe("unconfirmed");
  });

  test("after a good inbox check the unconfirmed follow-up is repeated", async () => {
    await runMailWithSync(true);
    expect(replyToMessage).toHaveBeenCalled();
  });

  test("the card's Send on a follow-up leaves the draft and sends nothing", async () => {
    vi.resetModules();
    vi.doMock("@/lib/mail/ingest", () => ({
      syncBotInbox: (...a: unknown[]) => syncBotInbox(...a),
    }));
    vi.doMock("@/lib/mail/send", () => ({ sendEmail: (...a: unknown[]) => sendEmail(...a) }));
    vi.doMock("@/lib/mail/actions", () => ({
      routeEmail: async () => ({
        user: { id: USER },
        bot,
        email: { id: EMAIL, kind: "follow_up", person_id: PERSON },
      }),
      readBody: async () => ({ version: 1 }),
      versionSchema: {},
    }));
    syncBotInbox.mockResolvedValue(false);
    const { POST } = await import("@/app/api/bots/[botId]/emails/[emailId]/send/route");
    const answer = await POST(new Request("http://x/", { method: "POST", body: "{}" }), {
      params: Promise.resolve({ botId: BOT, emailId: EMAIL }),
    });
    expect(answer.status).toBe(409);
    expect(await answer.json()).toEqual({ ok: false, error: "inboxUnchecked" });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
