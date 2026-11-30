import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb, type Row } from "../fakes/db";
import { fakeGoogle } from "../fakes/google";

let db: FakeDb;
const syncBotInbox = vi.fn();
const settleBot = vi.fn();
const agentmail = vi.fn();

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/analytics/events", () => ({ track: () => {} }));
vi.mock("@/lib/observability/posthog-server", () => ({
  reportServerException: () => {},
  reportServerLog: () => {},
}));
vi.mock("@/lib/agent/session", () => ({ endEveSession: async () => {} }));
vi.mock("@/lib/mail/agentmail", () => ({
  findInboxByClientId: (...a: unknown[]) => agentmail("findInboxByClientId", ...a),
  getInbox: (...a: unknown[]) => agentmail("getInbox", ...a),
  deleteInbox: (...a: unknown[]) => agentmail("deleteInbox", ...a),
  createInbox: (...a: unknown[]) => agentmail("createInbox", ...a),
  getMessage: (...a: unknown[]) => agentmail("getMessage", ...a),
}));

const { hasMailbox, openMailbox } = await import("@/lib/mail/provider");
const { finishDeletion } = await import("@/lib/mail/delete-bot");
const { createBotInbox } = await import("@/lib/mail/inbox");

const USER = "11111111-1111-4111-8111-111111111111";
const ACCOUNT = "77777777-7777-4777-8777-777777777777";

const agentBot: Row = {
  id: "b-agent",
  user_id: USER,
  inbox_id: "inbox-1",
  inbox_state: "ready",
  mail_account_id: null,
  email_address: "scout@agentmail.to",
  deleting_at: null,
};
const gmailBot: Row = {
  id: "b-gmail",
  user_id: USER,
  inbox_id: null,
  inbox_state: "none",
  mail_account_id: ACCOUNT,
  email_address: "sam@gmail.com",
  deleting_at: null,
};
const newBot: Row = {
  id: "b-new",
  user_id: USER,
  inbox_id: null,
  inbox_state: "none",
  mail_account_id: null,
  email_address: null,
  deleting_at: null,
};

let google: ReturnType<typeof fakeGoogle>;

beforeEach(() => {
  vi.stubEnv("GOOGLE_GMAIL_CLIENT_ID", "client-1");
  vi.stubEnv("GOOGLE_GMAIL_CLIENT_SECRET", "secret-1");
  google = fakeGoogle();
  vi.stubGlobal("fetch", google.fetch);
  for (const fn of [syncBotInbox, settleBot, agentmail]) fn.mockReset();
  db = fakeDb({
    tables: {
      bots: [{ ...agentBot }, { ...gmailBot }, { ...newBot }],
      mail_accounts: [
        {
          id: ACCOUNT,
          user_id: USER,
          address: "sam@gmail.com",
          secret_id: "s-1",
          state: "connected",
        },
      ],
    },
  });
  db.on("sb_secret_read", () => "refresh-1");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.doUnmock("@/lib/mail/ingest");
  vi.doUnmock("@/lib/mail/send");
  vi.resetModules();
});

describe("picking the provider for a bot", () => {
  test("a ready inbox or a Gmail account is somewhere to send from; a new bot has neither", () => {
    expect(hasMailbox(agentBot as never)).toBe(true);
    expect(hasMailbox(gmailBot as never)).toBe(true);
    expect(hasMailbox(newBot as never)).toBe(false);
    expect(hasMailbox({ ...agentBot, inbox_state: "creating" } as never)).toBe(false);
  });

  test("an AgentMail bot opens its inbox without asking Google anything", async () => {
    const opened = await openMailbox(agentBot as never);
    expect(opened.ok && opened.box.kind).toBe("agentmail");
    expect(google.calls).toEqual([]);
  });

  test("a Gmail bot opens its account with an access token from its stored grant", async () => {
    const opened = await openMailbox(gmailBot as never);
    expect(opened.ok && opened.box.kind).toBe("gmail");
    expect(google.calls).toEqual(["POST oauth2.googleapis.com/token"]);
    const body = new URLSearchParams(String(google.fetch.mock.calls[0][1]?.body));
    expect(body.get("refresh_token")).toBe("refresh-1");
    expect(body.get("grant_type")).toBe("refresh_token");
  });

  test("a Gmail account waiting for reconnection opens nothing", async () => {
    Object.assign(db.find("mail_accounts", ACCOUNT) ?? {}, { state: "reconnect" });
    expect(await openMailbox(gmailBot as never)).toEqual({ ok: false, error: "gmailReconnect" });
    expect(google.calls).toEqual([]);
  });
});

describe("the mail job and the rest of the mail code", () => {
  test("the job syncs and settles every bot with a mailbox, Gmail ones included", async () => {
    vi.doMock("@/lib/mail/ingest", () => ({
      syncBotInbox: (...a: unknown[]) => syncBotInbox(...a),
    }));
    vi.doMock("@/lib/mail/send", () => ({ settleBot: (...a: unknown[]) => settleBot(...a) }));
    syncBotInbox.mockResolvedValue(true);
    const { runMail } = await import("@/lib/mail/jobs");
    expect(await runMail(USER)).toBe(0);
    const synced = syncBotInbox.mock.calls.map(([bot]) => (bot as Row).id).sort();
    expect(synced).toEqual(["b-agent", "b-gmail"]);
    expect(settleBot.mock.calls.map(([bot]) => (bot as Row).id).sort()).toEqual([
      "b-agent",
      "b-gmail",
    ]);
  });

  test("a Gmail bot being deleted goes at once, with no AgentMail call", async () => {
    Object.assign(db.find("bots", "b-gmail") ?? {}, { deleting_at: "2026-11-30T12:00:00Z" });
    expect(await finishDeletion(db.find("bots", "b-gmail") as never)).toBe("deleted");
    expect(db.find("bots", "b-gmail")).toBeUndefined();
    expect(agentmail).not.toHaveBeenCalled();
  });

  test("a bot that sends from Gmail cannot also get an inbox of its own", async () => {
    const bot = { ...newBot, mail_account_id: ACCOUNT };
    expect(await createBotInbox(bot as never, "scout")).toEqual({ ok: false, error: "invalid" });
    expect(agentmail).not.toHaveBeenCalled();
  });
});
