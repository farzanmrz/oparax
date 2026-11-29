import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb } from "../fakes/db";

let db: FakeDb;
const agentmail = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/analytics/events", () => ({ track: () => {} }));
vi.mock("@/lib/observability/posthog-server", () => ({ reportServerException: () => {} }));

const job = await import("@/app/api/jobs/mail/route");

const call = (authorization?: string) =>
  job.GET(
    new Request("http://x/api/jobs/mail", authorization ? { headers: { authorization } } : {}),
  );

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "s3cret-value");
  agentmail.mockReset();
  vi.stubGlobal("fetch", (...a: unknown[]) => agentmail(...a));
  db = fakeDb({ tables: { bots: [] } });
  db.on("sb_claim_run", () => true);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the mail job", () => {
  test.each([undefined, "Bearer wrong", "s3cret-value", "Bearer s3cret-valuex"])(
    "refuses the bearer %s and does nothing",
    async (authorization) => {
      const answer = await call(authorization);
      expect(answer.status).toBe(401);
      expect(db.rpc).not.toHaveBeenCalled();
      expect(agentmail).not.toHaveBeenCalled();
    },
  );

  test("refuses everyone when no secret is configured", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await call("Bearer ")).status).toBe(401);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  test("with the right bearer it takes the run claim and releases it", async () => {
    expect((await call("Bearer s3cret-value")).status).toBe(200);
    expect(db.rpc.mock.calls.map(([name]) => name)).toEqual(["sb_claim_run", "sb_release_run"]);
  });

  test("a mailbox whose sync could not finish makes the run answer 500; the rest still run", async () => {
    db.rows("bots").push(
      { id: "b-1", user_id: "u-1", inbox_id: "inbox-1", inbox_state: "ready", deleting_at: null },
      { id: "b-2", user_id: "u-2", inbox_id: "inbox-2", inbox_state: "ready", deleting_at: null },
    );
    agentmail.mockImplementation(async () => new Response("down", { status: 503 }));
    const answer = await call("Bearer s3cret-value");
    expect(answer.status).toBe(500);
    expect(await answer.json()).toEqual({ ok: false, failed: 2 });
    expect(db.rpc.mock.calls.map(([name]) => name)).toContain("sb_release_run");
  });

  test("an outage during inbox setup or bot deletion makes the run answer 500; every bot is still processed", async () => {
    const old = new Date(Date.now() - 3600_000).toISOString();
    db.rows("bots").push(
      {
        id: "b-1",
        user_id: "u-1",
        inbox_id: null,
        inbox_state: "creating",
        inbox_claimed_at: old,
        deleting_at: null,
      },
      { id: "b-2", user_id: "u-2", inbox_id: "inbox-2", inbox_state: "deleting", deleting_at: old },
      { id: "b-3", user_id: "u-3", inbox_id: "inbox-3", inbox_state: "deleting", deleting_at: old },
    );
    agentmail.mockImplementation(async () => new Response("down", { status: 503 }));
    const answer = await call("Bearer s3cret-value");
    expect(answer.status).toBe(500);
    expect(await answer.json()).toEqual({ ok: false, failed: 3 });
  });
});
