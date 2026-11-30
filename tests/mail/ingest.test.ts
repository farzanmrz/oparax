import { beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb, type Row } from "../fakes/db";

let db: FakeDb;
const getMessage = vi.fn();
const listMessages = vi.fn();
const track = vi.fn();

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/analytics/events", () => ({ track: (...a: unknown[]) => track(...a) }));
const reportServerLog = vi.fn();
vi.mock("@/lib/observability/posthog-server", () => ({
  reportServerLog: (...a: unknown[]) => reportServerLog(...a),
}));
vi.mock("@/lib/mail/agentmail", () => ({
  getMessage: (...a: unknown[]) => getMessage(...a),
  listMessages: (...a: unknown[]) => listMessages(...a),
}));

const { ingestBounce, ingestMessage, providerId, syncBotInbox } = await import("@/lib/mail/ingest");

const USER = "11111111-1111-4111-8111-111111111111";
const BOT = "33333333-3333-4333-8333-333333333333";
const JANE = "44444444-4444-4444-8444-444444444444";

function message(patch: Row = {}) {
  return {
    inbox_id: "inbox-1",
    message_id: "in-1",
    thread_id: "thr-new",
    labels: ["received"],
    timestamp: "2026-11-29T10:00:00Z",
    from: "Jane Doe <jane@acme.com>",
    subject: "Re: Faster shipping",
    text: "Sounds good, let's talk.",
    in_reply_to: null,
    references: null,
    headers: {},
    ...patch,
  } as never;
}

/** What the code handed to sb_ingest_message, which stores the row and its effects in SQL. */
const stored = () => db.rows("inbound_messages");

beforeEach(() => {
  track.mockReset();
  getMessage.mockReset();
  db = fakeDb({
    tables: {
      bots: [{ id: BOT, user_id: USER, inbox_id: "inbox-1", email_address: "scout@agentmail.to" }],
      people: [
        { id: JANE, bot_id: BOT, email: "jane@acme.com" },
        { id: "p-2", bot_id: BOT, email: null },
      ],
      emails: [
        {
          id: "e-1",
          bot_id: BOT,
          person_id: JANE,
          thread_id: "thr-1",
          provider_message_id: "<sent-1@agentmail.to>",
          to_address: "jane@acme.com",
        },
      ],
    },
  });
  db.on("sb_ingest_message", (args) => {
    const existing = stored().find((row) => row.id === args.p_id);
    // The SQL reads a repeated id back for this bot only; another bot's row raises.
    if (existing && existing.bot_id !== args.p_bot) return { error: { message: "no rows" } };
    if (existing) return "duplicate";
    stored().push({
      id: args.p_id,
      bot_id: args.p_bot,
      kind: args.p_kind,
      person_id: args.p_person,
      from: args.p_from,
    });
    return "inserted";
  });
});

describe("received mail", () => {
  test("a message in our thread from a colleague is still that person's reply", async () => {
    await ingestMessage(message({ thread_id: "thr-1", from: "Bob <bob@acme.com>" }));
    expect(stored()).toEqual([
      expect.objectContaining({ kind: "reply", person_id: JANE, from: "bob@acme.com" }),
    ]);
    expect(track).toHaveBeenCalledWith("reply_received", {}, USER);
  });

  test("a message answering our sent message id is that person's reply", async () => {
    await ingestMessage(message({ in_reply_to: "<sent-1@agentmail.to>", from: "x@other.com" }));
    expect(stored()[0]).toMatchObject({ kind: "reply", person_id: JANE });
  });

  test("a message from a person's address outside our threads is their reply", async () => {
    await ingestMessage(message({ from: "JANE@acme.com" }));
    expect(stored()[0]).toMatchObject({ kind: "reply", person_id: JANE });
  });

  test("a stranger's message is other", async () => {
    await ingestMessage(message({ from: "someone@else.com" }));
    expect(stored()[0]).toMatchObject({ kind: "other", person_id: null });
    expect(track).not.toHaveBeenCalled();
  });

  test.each(["spam", "unauthenticated"])(
    "mail labelled %s is other and names nobody",
    async (label) => {
      await ingestMessage(message({ thread_id: "thr-1", labels: ["received", label] }));
      expect(stored()[0]).toMatchObject({ kind: "other", person_id: null });
    },
  );

  test("a mailer-daemon message naming one of the bot's people is a bounce", async () => {
    await ingestMessage(
      message({
        from: "MAILER-DAEMON@mx.acme.com",
        text: "Delivery to jane@acme.com failed permanently.",
      }),
    );
    expect(stored()[0]).toMatchObject({ kind: "bounce", person_id: JANE });
  });

  test("a mailer-daemon message naming a stranger is other", async () => {
    await ingestMessage(
      message({ from: "mailer-daemon@mx.x.com", text: "Delivery to nobody@x.com failed." }),
    );
    expect(stored()[0]).toMatchObject({ kind: "other", person_id: null });
  });

  test("the bot's own mail and sent mail are not stored", async () => {
    await ingestMessage(message({ from: "Scout <scout@agentmail.to>" }));
    await ingestMessage(message({ labels: ["sent"], thread_id: "thr-1" }));
    expect(stored()).toEqual([]);
  });

  test("mail to another inbox is not stored", async () => {
    await ingestMessage(message({ inbox_id: "inbox-other", thread_id: "thr-1" }));
    expect(stored()).toEqual([]);
  });

  test("a body that arrived without text is read in full first", async () => {
    getMessage.mockResolvedValue({
      ok: true,
      value: message({ text: "full text", from: "jane@acme.com" }),
    });
    await ingestMessage(message({ text: null, extracted_text: null, from: "jane@acme.com" }));
    expect(getMessage).toHaveBeenCalledWith("inbox-1", "in-1");
    expect(db.rpc).toHaveBeenCalledWith(
      "sb_ingest_message",
      expect.objectContaining({ p_text: "full text" }),
    );
  });

  test("a body without text whose full read fails is not stored, and the call fails", async () => {
    getMessage.mockResolvedValue({ ok: false, kind: "unclear", status: 500, code: null });
    await expect(
      ingestMessage(message({ text: null, extracted_text: null, from: "jane@acme.com" })),
    ).rejects.toThrow();
    expect(stored()).toEqual([]);
  });

  test("a full read that succeeds with still no text is stored empty", async () => {
    getMessage.mockResolvedValue({
      ok: true,
      value: message({ text: null, extracted_text: null, from: "jane@acme.com" }),
    });
    await ingestMessage(message({ text: null, extracted_text: null, from: "jane@acme.com" }));
    expect(db.rpc).toHaveBeenCalledWith(
      "sb_ingest_message",
      expect.objectContaining({ p_text: "" }),
    );
  });

  test("a reply discards a follow-up draft no follow-up links, and keeps a linked one", async () => {
    const draft = {
      bot_id: BOT,
      user_id: USER,
      person_id: JANE,
      kind: "follow_up",
      status: "draft",
    };
    db.rows("emails").push({ ...draft, id: "loose" }, { ...draft, id: "linked" });
    db.rows("follow_ups").push({ id: "fu-1", follow_up_email_id: "linked", status: "drafted" });
    await ingestMessage(message({ thread_id: "thr-1" }));
    expect(db.find("emails", "loose")?.status).toBe("discarded");
    expect(db.find("emails", "linked")?.status).toBe("draft");
  });

  test("a repeated message is not counted as a second reply", async () => {
    await ingestMessage(message({ thread_id: "thr-1" }));
    await ingestMessage(message({ thread_id: "thr-1" }));
    expect(track).toHaveBeenCalledTimes(1);
  });
});

describe("bounce event", () => {
  const early = {
    inbox_id: "inbox-1",
    message_id: "<not-stored-yet@agentmail.to>",
    thread_id: null,
    timestamp: "2026-11-29T10:00:00Z",
    recipients: [{ address: "Bob@Acme.com" }],
  };

  test("a bounce before its send was confirmed fails, so it is delivered again", async () => {
    db.rows("emails").push({
      id: "e-2",
      bot_id: BOT,
      person_id: JANE,
      status: "unconfirmed",
      provider_message_id: null,
      to_address: "bob@acme.com",
    });
    await expect(ingestBounce(early)).rejects.toThrow();
    expect(stored()).toEqual([]);
  });

  test("a bounce matching no email and no send in doubt is acknowledged as today", async () => {
    await expect(ingestBounce(early)).resolves.toBeUndefined();
    expect(stored()).toEqual([]);
  });

  test("a bounce of one of our messages names that person", async () => {
    await ingestBounce({
      inbox_id: "inbox-1",
      message_id: "<sent-1@agentmail.to>",
      thread_id: "thr-1",
      timestamp: "2026-11-29T10:00:00Z",
      recipients: [{ address: "Jane@Acme.com" }],
    });
    expect(stored()).toEqual([
      expect.objectContaining({ kind: "bounce", person_id: JANE, from: "jane@acme.com" }),
    ]);
  });

  test("a bounce of a message that is not ours stores nothing", async () => {
    await ingestBounce({
      inbox_id: "inbox-1",
      message_id: "<unknown@x>",
      thread_id: null,
      timestamp: "2026-11-29T10:00:00Z",
      recipients: [],
    });
    expect(stored()).toEqual([]);
  });
});

describe("the inbox sync", () => {
  // The provider's received mail, served newest first, two to a page, after the given time.
  const mailbox = [
    { message_id: "m1", timestamp: "2026-11-29T08:00:00Z" },
    { message_id: "m2", timestamp: "2026-11-29T09:00:00Z" },
    { message_id: "m3", timestamp: "2026-11-29T10:00:00Z" },
  ];
  function serve() {
    listMessages.mockImplementation(
      async (_inbox: string, query: { after?: string; pageToken?: string }) => {
        const newer = mailbox
          .filter((m) => !query.after || m.timestamp > query.after)
          .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
        const start = Number(query.pageToken ?? 0);
        const items = newer
          .slice(start, start + 2)
          .map((m) => message({ ...m, from: "jane@acme.com" }));
        return {
          ok: true,
          value: {
            messages: items,
            next_page_token: start + 2 < newer.length ? String(start + 2) : null,
          },
        };
      },
    );
  }
  const readyBot = {
    id: BOT,
    user_id: USER,
    inbox_id: "inbox-1",
    inbox_state: "ready",
    created_at: "2026-11-01T00:00:00Z",
  } as never;

  test("a sync that stops part way loses no older reply", async () => {
    serve();
    getMessage.mockImplementation(async (_inbox: string, id: string) =>
      id === "m2"
        ? { ok: false, kind: "unclear", status: 500, code: null }
        : {
            ok: true,
            value: message({ ...mailbox.find((m) => m.message_id === id), from: "jane@acme.com" }),
          },
    );
    // received_at is what the next sync starts after.
    db.on("sb_ingest_message", (args) => {
      stored().push({
        id: args.p_id,
        bot_id: BOT,
        kind: args.p_kind,
        received_at: args.p_received_at,
      });
      return "inserted";
    });
    expect(await syncBotInbox(readyBot)).toBe(false);

    getMessage.mockImplementation(async (_inbox: string, id: string) => ({
      ok: true,
      value: message({ ...mailbox.find((m) => m.message_id === id), from: "jane@acme.com" }),
    }));
    expect(await syncBotInbox(readyBot)).toBe(true);
    expect(
      stored()
        .map((row) => row.id)
        .sort(),
    ).toEqual(["m1", "m2", "m3"]);
  });

  test("an older missed reply is picked up when a newer message is already stored", async () => {
    serve();
    getMessage.mockImplementation(async (_inbox: string, id: string) => ({
      ok: true,
      value: message({ ...mailbox.find((m) => m.message_id === id), from: "jane@acme.com" }),
    }));
    db.on("sb_ingest_message", (args) => {
      stored().push({ id: args.p_id, bot_id: BOT, received_at: args.p_received_at });
      return "inserted";
    });
    // m3 came by webhook; m1, a reply to the first email, was missed.
    stored().push({ id: "m3", bot_id: BOT, received_at: "2026-11-29T10:00:00Z" });
    Object.assign(db.find("emails", "e-1") ?? {}, { claimed_at: "2026-11-29T07:00:00Z" });
    db.rows("follow_ups").push({ id: "fu-1", bot_id: BOT, email_id: "e-1", status: "scheduled" });
    expect(await syncBotInbox(readyBot)).toBe(true);
    expect(
      stored()
        .map((row) => row.id)
        .sort(),
    ).toEqual(["m1", "m2", "m3"]);
  });

  test("one message the provider no longer finds is skipped and reported; the rest are stored", async () => {
    serve();
    getMessage.mockImplementation(async (_inbox: string, id: string) =>
      id === "m2"
        ? { ok: false, kind: "definite", status: 404, code: "not_found" }
        : {
            ok: true,
            value: message({ ...mailbox.find((m) => m.message_id === id), from: "jane@acme.com" }),
          },
    );
    expect(await syncBotInbox(readyBot)).toBe(true);
    expect(stored().map((row) => row.id)).toEqual(["m1", "m3"]);
    expect(reportServerLog).toHaveBeenCalledTimes(1);
  });

  test("any other failure to read a message still leaves the sync unfinished", async () => {
    serve();
    getMessage.mockResolvedValue({ ok: false, kind: "unclear", status: 500, code: null });
    expect(await syncBotInbox(readyBot)).toBe(false);
  });

  test("with no follow-up waiting the sync starts after the newest stored message", async () => {
    serve();
    stored().push({ id: "m3", bot_id: BOT, received_at: "2026-11-29T10:00:00Z" });
    expect(await syncBotInbox(readyBot)).toBe(true);
    expect(listMessages.mock.calls[0][1]).toMatchObject({ after: "2026-11-29T10:00:00Z" });
  });
});

describe("one email sent to two of the owner's bots", () => {
  const OTHER = "34343434-3434-4343-8343-343434343434";

  test("both bots store it, and the second inbox keeps syncing", async () => {
    db.rows("bots").push({
      id: OTHER,
      user_id: USER,
      inbox_id: "inbox-2",
      inbox_state: "ready",
      email_address: "closer@agentmail.to",
      created_at: "2026-11-01T00:00:00Z",
    });
    await ingestMessage(message());
    await ingestMessage(message({ inbox_id: "inbox-2" }));
    expect(stored().map((row) => [row.bot_id, row.id])).toEqual([
      [BOT, "in-1"],
      [OTHER, `${OTHER}:in-1`],
    ]);
    expect(providerId(OTHER, `${OTHER}:in-1`)).toBe("in-1");
    expect(providerId(OTHER, `${BOT}:in-1`)).toBe(`${BOT}:in-1`);

    listMessages.mockResolvedValue({
      ok: true,
      value: { messages: [message({ inbox_id: "inbox-2" })], next_page_token: null },
    });
    expect(await syncBotInbox(db.find("bots", OTHER) as never)).toBe(true);
    expect(getMessage).not.toHaveBeenCalled();
  });

  test("after the first bot is deleted, a redelivery to the second is a repeat, not a second copy", async () => {
    db.rows("bots").push({
      id: OTHER,
      user_id: USER,
      inbox_id: "inbox-2",
      email_address: "closer@agentmail.to",
    });
    await ingestMessage(message());
    await ingestMessage(message({ inbox_id: "inbox-2" }));
    // The first bot is deleted, and its stored messages with it.
    const rows = stored();
    rows.splice(
      rows.findIndex((row) => row.bot_id === BOT),
      1,
    );
    await ingestMessage(message({ inbox_id: "inbox-2" }));
    expect(stored().map((row) => [row.bot_id, row.id])).toEqual([[OTHER, `${OTHER}:in-1`]]);
  });
});
