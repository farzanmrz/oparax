import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb, type Row } from "../fakes/db";

let db: FakeDb;
const rocketreach = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/analytics/events", () => ({ track: () => {} }));

const findEmailModule = await import("@/agent/tools/find_email");

const USER = "11111111-1111-4111-8111-111111111111";
const BOT = "33333333-3333-4333-8333-333333333333";
const PERSON = "44444444-4444-4444-8444-444444444444";

type Tool = {
  approval: { request: (ctx: unknown) => unknown };
  execute: (input: unknown, ctx: unknown) => Promise<unknown>;
};
type Dynamic = Record<symbol, (ctx: unknown) => Promise<Tool | null>>;

const ctx = {
  session: {
    id: "s-chat",
    turn: { id: "t-1" },
    auth: {
      current: {
        authenticator: "oparax",
        principalType: "user",
        principalId: USER,
        attributes: { botId: BOT, mode: "bot" },
      },
    },
  },
  memo: (_key: unknown, fn: () => unknown) => fn(),
};

async function tool(): Promise<Tool> {
  const found = await (findEmailModule.default as unknown as Dynamic)[Symbol.for("eve.dynamic")](
    ctx,
  );
  if (!found) throw new Error("tool hidden");
  return found;
}

/** The RocketReach endpoints the tool reached, in order. */
const calls = () => rocketreach.mock.calls.map(([url]) => new URL(String(url)).pathname);

const completeProfile = {
  id: 42,
  status: "complete",
  name: "Jane Doe",
  current_employer: "Acme",
  current_employer_domain: "acme.com",
  current_work_email: "jane.doe@acme.com",
  emails: [{ email: "jane.doe@acme.com", type: "professional", smtp_valid: "valid" }],
};

function setup(person: Row = {}) {
  db = fakeDb({
    tables: {
      agent_sessions: [
        { session_id: "s-chat", bot_id: BOT, user_id: USER, mode: "bot", runtime: "local" },
      ],
      bots: [{ id: BOT, user_id: USER, deleting_at: null }],
      accounts: [{ user_id: USER, rocketreach_state: "connected", rocketreach_secret_id: "sec-1" }],
      people: [
        {
          id: PERSON,
          bot_id: BOT,
          name: "Jane Doe",
          company: "Acme",
          profile_url: null,
          email: null,
          lookup_state: "none",
          lookup_ref: null,
          ...person,
        },
      ],
    },
  });
  db.on("sb_secret_read", () => "rr-key");
}

beforeEach(() => {
  vi.stubEnv("VERCEL_ENV", "");
  rocketreach.mockReset();
  rocketreach.mockImplementation(
    async (url: URL) =>
      new Response(
        JSON.stringify(url.pathname.endsWith("checkStatus") ? [completeProfile] : completeProfile),
      ),
  );
  vi.stubGlobal("fetch", (...a: unknown[]) => rocketreach(...a));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the RocketReach lookup", () => {
  test("asks the owner on every call", async () => {
    setup();
    const lookup = await tool();
    expect(lookup.approval.request({ toolInput: { personId: PERSON } })).toBe("user-approval");
    expect(lookup.approval.request({ toolInput: { personId: PERSON } })).toBe("user-approval");
  });

  test("is not offered when RocketReach is not connected", async () => {
    setup();
    db.rows("accounts")[0].rocketreach_state = "invalid";
    expect(
      await (findEmailModule.default as unknown as Dynamic)[Symbol.for("eve.dynamic")](ctx),
    ).toBeNull();
  });

  test("an approved lookup submits once and saves a verified work address", async () => {
    setup();
    await (await tool()).execute({ personId: PERSON }, ctx);
    expect(calls()).toEqual(["/api/v2/person/lookup"]);
    expect(db.find("people", PERSON)).toMatchObject({
      email: "jane.doe@acme.com",
      email_source: "rocketreach",
      email_state: "found",
      lookup_state: "done",
      lookup_ref: "42",
    });
  });

  test("a person already pending is read back by its id, never submitted again", async () => {
    setup({ lookup_state: "pending", lookup_ref: "42" });
    await (await tool()).execute({ personId: PERSON }, ctx);
    expect(calls()).toEqual(["/api/v2/person/checkStatus"]);
    expect(db.find("people", PERSON)?.email).toBe("jane.doe@acme.com");
  });

  test("a lookup claimed by another call is not submitted again", async () => {
    setup({ lookup_state: "pending", lookup_ref: null });
    await (await tool()).execute({ personId: PERSON }, ctx);
    expect(calls()).toEqual([]);
  });

  test("a lookup cut off between its claim and the answer becomes unconfirmed, never resent", async () => {
    setup({
      lookup_state: "pending",
      lookup_ref: null,
      lookup_claimed_at: new Date(Date.now() - 16 * 60_000).toISOString(),
    });
    expect(await (await tool()).execute({ personId: PERSON }, ctx)).toMatch(/not confirmed/);
    expect(calls()).toEqual([]);
    expect(db.find("people", PERSON)?.lookup_state).toBe("unknown");
  });

  test("a recent claim with no answer yet still reads as running", async () => {
    setup({
      lookup_state: "pending",
      lookup_ref: null,
      lookup_claimed_at: new Date(Date.now() - 60_000).toISOString(),
    });
    expect(await (await tool()).execute({ personId: PERSON }, ctx)).toMatch(/already running/);
    expect(db.find("people", PERSON)?.lookup_state).toBe("pending");
  });

  test("retrying a failed lookup never reads the old one while the new one is out", async () => {
    setup({ lookup_state: "failed", lookup_ref: "41" });
    let during: unknown;
    rocketreach.mockImplementation(async (url: URL) => {
      if (url.pathname.endsWith("/lookup")) {
        // A second call while the new submission is still out.
        during = await (await tool()).execute({ personId: PERSON }, ctx);
        return new Response(JSON.stringify(completeProfile));
      }
      return new Response(JSON.stringify([completeProfile]));
    });
    await (await tool()).execute({ personId: PERSON }, ctx);
    expect(during).toMatch(/already running/);
    expect(calls()).toEqual(["/api/v2/person/lookup"]);
    expect(db.find("people", PERSON)).toMatchObject({ lookup_state: "done", lookup_ref: "42" });
  });

  test("an unclear submission is left unknown and is not retried", async () => {
    setup();
    rocketreach.mockResolvedValueOnce(new Response("oops", { status: 500 }));
    await (await tool()).execute({ personId: PERSON }, ctx);
    expect(db.find("people", PERSON)?.lookup_state).toBe("unknown");
    rocketreach.mockClear();
    await (await tool()).execute({ personId: PERSON }, ctx);
    expect(calls()).toEqual([]);
  });

  test("a rejected key marks RocketReach invalid", async () => {
    setup();
    rocketreach.mockResolvedValueOnce(new Response("{}", { status: 401 }));
    await (await tool()).execute({ personId: PERSON }, ctx);
    expect(db.rows("accounts")[0].rocketreach_state).toBe("invalid");
  });

  test("a late 401 for a key replaced meanwhile leaves the new key connected", async () => {
    setup();
    // The owner connects a new key while the old key's lookup is still waiting for its answer.
    rocketreach.mockImplementationOnce(async () => {
      db.on("sb_secret_read", () => "rr-new-key");
      return new Response("{}", { status: 401 });
    });
    await (await tool()).execute({ personId: PERSON }, ctx);
    expect(db.rows("accounts")[0].rocketreach_state).toBe("connected");
  });

  test.each([429, 403, 404])(
    "a %s on the status read keeps the lookup pending and never submits again",
    async (status) => {
      setup({ lookup_state: "pending", lookup_ref: "42" });
      rocketreach.mockResolvedValueOnce(new Response("{}", { status }));
      await (await tool()).execute({ personId: PERSON }, ctx);
      expect(db.find("people", PERSON)).toMatchObject({
        lookup_state: "pending",
        lookup_ref: "42",
      });
      rocketreach.mockClear();
      await (await tool()).execute({ personId: PERSON }, ctx);
      expect(calls()).toEqual(["/api/v2/person/checkStatus"]);
    },
  );

  test("a rejected key on the status read marks RocketReach invalid and keeps the lookup", async () => {
    setup({ lookup_state: "pending", lookup_ref: "42" });
    rocketreach.mockResolvedValueOnce(new Response("{}", { status: 401 }));
    await (await tool()).execute({ personId: PERSON }, ctx);
    expect(db.rows("accounts")[0].rocketreach_state).toBe("invalid");
    expect(db.find("people", PERSON)).toMatchObject({ lookup_state: "pending", lookup_ref: "42" });
  });

  test("a person who already has an address is not looked up", async () => {
    setup({ email: "jane@acme.com" });
    await (await tool()).execute({ personId: PERSON }, ctx);
    expect(calls()).toEqual([]);
  });
});
