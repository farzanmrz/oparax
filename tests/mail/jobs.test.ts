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
});
