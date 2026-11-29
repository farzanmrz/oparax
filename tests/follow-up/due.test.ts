import { beforeEach, describe, expect, test, vi } from "vitest";

const USER = "11111111-1111-4111-8111-111111111111";
const BOT = "33333333-3333-4333-8333-333333333333";
const PERSON = "44444444-4444-4444-8444-444444444444";
const FIRST = "55555555-5555-4555-8555-555555555555";
const FOLLOW = "66666666-6666-4666-8666-666666666666";

type Row = {
  id: string;
  user_id: string;
  bot_id: string;
  person_id: string;
  email_id: string;
  due_at: string;
  status: string;
  cancel_reason: string | null;
  attempts: number;
  claimed_until: string | null;
};

let row: Row;
let bot: { id: string; user_id: string; deleting_at: string | null };
let person: { email: string | null; email_state: string };
let suppressed: boolean;
// The first email's claim and the times of the person's stored replies.
let firstClaimedAt: string | null;
let replyTimes: string[];
const filtersSeen: unknown[][] = [];

const syncBotInbox = vi.fn();
const startTimerSession = vi.fn();
const overCap = vi.fn();
const reportServerException = vi.fn();
const discardUnlinkedFollowUps = vi.fn();
const adoptEarlyReplies = vi.fn();

/** The `or(...)` text processDue passes: unclaimed, or a claim that ended before that moment. */
function claimable(orText: string): boolean {
  const at = orText.match(/lt\."([^"]+)"/)?.[1];
  if (!at) throw new Error(`unexpected or filter ${orText}`);
  return row.claimed_until === null || row.claimed_until < at;
}

/** A tiny stand-in for the admin client: just enough of the query builder for follow_ups. */
function query(table: string) {
  const eqs: Record<string, unknown> = {};
  let orText: string | null = null;
  let lte: string | null = null;
  let gte = "";
  let values: Partial<Row> | null = null;

  const matches = () =>
    Object.entries(eqs).every(([key, value]) => (row as Record<string, unknown>)[key] === value) &&
    (orText === null || claimable(orText)) &&
    (lte === null || row.due_at <= lte);

  const run = (single: boolean) => {
    if (table === "bots") return { data: bot, error: null };
    if (table === "people") return { data: person, error: null };
    if (table === "emails") {
      return {
        data: { claimed_at: firstClaimedAt, person_id: PERSON, thread_id: "thr-1" },
        error: null,
      };
    }
    if (table === "inbound_messages") {
      return { data: null, count: replyTimes.filter((at) => at >= gte).length, error: null };
    }
    if (table === "suppressed_addresses") {
      return { data: suppressed ? { address: person.email } : null, error: null };
    }
    if (values) {
      if (!matches()) return { data: [], error: null };
      Object.assign(row, values);
      return { data: [{ id: row.id }], error: null };
    }
    if (single) return { data: matches() ? { ...row } : null, error: null };
    return { data: matches() ? [{ ...row }] : [], error: null };
  };

  const chain = {
    select: () => chain,
    update: (next: Partial<Row>) => {
      values = next;
      return chain;
    },
    eq: (key: string, value: unknown) => {
      eqs[key] = value;
      filtersSeen.push(["eq", table, key, value]);
      return chain;
    },
    or: (text: string) => {
      orText = text;
      return chain;
    },
    lte: (_key: string, value: string) => {
      lte = value;
      return chain;
    },
    gte: (_key: string, value: string) => {
      gte = value;
      return chain;
    },
    order: () => chain,
    maybeSingle: async () => run(true),
    // biome-ignore lint/suspicious/noThenProperty: the real builder is awaited the same way.
    then: (resolve: (value: unknown) => void) => resolve(run(false)),
  };
  return chain;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => query(table),
    rpc: async (name: string, args: { p_reason: string }) => {
      if (name !== "sb_cancel_follow_up") throw new Error(`unexpected rpc ${name}`);
      row.status = "cancelled";
      row.cancel_reason = args.p_reason;
      return { error: null };
    },
  }),
}));
vi.mock("@/lib/mail/ingest", () => ({
  syncBotInbox: (...a: unknown[]) => syncBotInbox(...a),
  discardUnlinkedFollowUps: (...a: unknown[]) => discardUnlinkedFollowUps(...a),
}));
vi.mock("@/lib/mail/send", () => ({
  adoptEarlyReplies: (...a: unknown[]) => adoptEarlyReplies(...a),
}));
vi.mock("@/lib/agent/session", () => ({
  startTimerSession: (...a: unknown[]) => startTimerSession(...a),
}));
vi.mock("@/lib/usage/ledger", () => ({ overCap: (...a: unknown[]) => overCap(...a) }));
vi.mock("@/lib/analytics/events", () => ({ track: () => {} }));
vi.mock("@/lib/observability/posthog-server", () => ({
  reportServerException: (...a: unknown[]) => reportServerException(...a),
}));

const { processDue } = await import("@/lib/followups/due");

const HOUR = 3_600_000;

beforeEach(() => {
  row = {
    id: FOLLOW,
    user_id: USER,
    bot_id: BOT,
    person_id: PERSON,
    email_id: FIRST,
    due_at: new Date(Date.now() - 60_000).toISOString(),
    status: "scheduled",
    cancel_reason: null,
    attempts: 0,
    claimed_until: null,
  };
  bot = { id: BOT, user_id: USER, deleting_at: null };
  person = { email: "Ana@Example.com", email_state: "found" };
  suppressed = false;
  firstClaimedAt = new Date(Date.now() - 4 * 24 * HOUR).toISOString();
  replyTimes = [];
  filtersSeen.length = 0;
  syncBotInbox.mockReset().mockResolvedValue(true);
  startTimerSession.mockReset().mockResolvedValue(undefined);
  overCap.mockReset().mockResolvedValue(false);
  reportServerException.mockReset();
  discardUnlinkedFollowUps.mockReset().mockResolvedValue(undefined);
  adoptEarlyReplies.mockReset().mockResolvedValue(true);
});

describe("a due follow-up", () => {
  test("starts the bot's timer session with the server's ids, counts the try and waits 6 hours", async () => {
    expect(await processDue({})).toBe(0);
    expect(syncBotInbox).toHaveBeenCalledTimes(1);
    expect(startTimerSession).toHaveBeenCalledWith({
      userId: USER,
      botId: BOT,
      followUpId: FOLLOW,
      firstEmailId: FIRST,
    });
    expect(row.attempts).toBe(1);
    expect(row.status).toBe("scheduled");
    const wait = Date.parse(row.claimed_until ?? "") - Date.now();
    expect(wait).toBeGreaterThan(5.9 * HOUR);
    expect(wait).toBeLessThanOrEqual(6 * HOUR);
  });

  test("a second run while the first holds the claim starts nothing", async () => {
    await processDue({});
    await processDue({ userId: USER });
    expect(startTimerSession).toHaveBeenCalledTimes(1);
    expect(row.attempts).toBe(1);
  });

  test("a follow-up not yet due is left alone", async () => {
    row.due_at = new Date(Date.now() + HOUR).toISOString();
    await processDue({});
    expect(syncBotInbox).not.toHaveBeenCalled();
    expect(startTimerSession).not.toHaveBeenCalled();
  });

  test("the open hook's run only reads the signed-in person's follow-ups", async () => {
    await processDue({ userId: USER });
    expect(filtersSeen).toContainEqual(["eq", "follow_ups", "user_id", USER]);
  });
});

describe("a due follow-up that must not be written", () => {
  test("a reply recorded by the inbox sync cancels it before any session starts", async () => {
    syncBotInbox.mockImplementation(async () => {
      row.status = "cancelled";
      row.cancel_reason = "reply";
      return true;
    });
    await processDue({});
    expect(startTimerSession).not.toHaveBeenCalled();
    expect(row.cancel_reason).toBe("reply");
    expect(row.attempts).toBe(0);
  });

  test("a reply stored while the first email was unconfirmed cancels it, untried", async () => {
    replyTimes = [new Date(Date.parse(firstClaimedAt ?? "") + HOUR).toISOString()];
    await processDue({});
    expect(startTimerSession).not.toHaveBeenCalled();
    expect(row).toMatchObject({ status: "cancelled", cancel_reason: "reply", attempts: 0 });
  });

  test("early replies in the first email's thread are looked for again after the inbox sync", async () => {
    adoptEarlyReplies.mockImplementation(async () => {
      row.status = "cancelled";
      row.cancel_reason = "reply";
      return true;
    });
    await processDue({});
    expect(adoptEarlyReplies).toHaveBeenCalledWith(
      expect.objectContaining({ id: BOT }),
      expect.objectContaining({ person_id: PERSON, claimed_at: firstClaimedAt }),
      "thr-1",
    );
    expect(startTimerSession).not.toHaveBeenCalled();
    expect(row).toMatchObject({ status: "cancelled", cancel_reason: "reply", attempts: 0 });
  });

  test("an early reply that cannot be read leaves the check unfinished: no follow-up, a failed run", async () => {
    adoptEarlyReplies.mockResolvedValue(false);
    expect(await processDue({})).toBe(1);
    expect(startTimerSession).not.toHaveBeenCalled();
    expect(row).toMatchObject({ status: "scheduled", attempts: 0, claimed_until: null });
  });

  test("a reply from before the first email does not cancel it", async () => {
    replyTimes = [new Date(Date.parse(firstClaimedAt ?? "") - HOUR).toISOString()];
    await processDue({});
    expect(startTimerSession).toHaveBeenCalledTimes(1);
  });

  test("an inbox sync that could not finish releases the claim for the next run", async () => {
    syncBotInbox.mockResolvedValue(false);
    await processDue({});
    expect(startTimerSession).not.toHaveBeenCalled();
    expect(row.claimed_until).toBeNull();
    expect(row.status).toBe("scheduled");
  });

  test("an inbox sync that could not finish counts no try", async () => {
    syncBotInbox.mockResolvedValue(false);
    await processDue({});
    expect(row.attempts).toBe(0);
  });

  test("an inbox sync that could not finish counts as a failed follow-up for the run", async () => {
    syncBotInbox.mockResolvedValue(false);
    expect(await processDue({})).toBe(1);
  });

  test("a suppressed address cancels it as a bounce", async () => {
    suppressed = true;
    await processDue({});
    expect(startTimerSession).not.toHaveBeenCalled();
    expect(row).toMatchObject({ status: "cancelled", cancel_reason: "bounce" });
  });

  test("an address marked bad cancels it as a bounce", async () => {
    person.email_state = "bad";
    await processDue({});
    expect(startTimerSession).not.toHaveBeenCalled();
    expect(row).toMatchObject({ status: "cancelled", cancel_reason: "bounce" });
  });

  test("a bot being deleted is skipped", async () => {
    bot.deleting_at = new Date().toISOString();
    await processDue({});
    expect(syncBotInbox).not.toHaveBeenCalled();
    expect(startTimerSession).not.toHaveBeenCalled();
  });

  test("at the spending cap it stays scheduled, untried, for the next run", async () => {
    overCap.mockResolvedValue(true);
    await processDue({});
    expect(startTimerSession).not.toHaveBeenCalled();
    expect(row).toMatchObject({ status: "scheduled", attempts: 0, claimed_until: null });
  });

  test("after 3 tries with nothing written it is cancelled as failed", async () => {
    row.attempts = 3;
    await processDue({});
    expect(startTimerSession).not.toHaveBeenCalled();
    expect(row).toMatchObject({ status: "cancelled", cancel_reason: "failed" });
    expect(discardUnlinkedFollowUps).toHaveBeenCalledWith(USER, PERSON);
    expect(reportServerException).not.toHaveBeenCalled();
  });
});

describe("a timer session that fails to start", () => {
  test("is reported, and the try still counts so it waits 6 hours before the next", async () => {
    startTimerSession.mockRejectedValue(new Error("Eve is down"));
    await processDue({});
    expect(reportServerException).toHaveBeenCalledTimes(1);
    expect(row.attempts).toBe(1);
    expect(Date.parse(row.claimed_until ?? "") - Date.now()).toBeGreaterThan(5.9 * HOUR);
  });
});
