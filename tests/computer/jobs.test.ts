import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb } from "../fakes/db";

let db: FakeDb;
const list = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/observability/posthog-server", () => ({
  reportServerLog: () => {},
  reportServerException: () => {},
}));
// The sandbox service the job would list and delete computers on.
vi.mock("@vercel/sandbox", () => ({
  Sandbox: { list: (...a: unknown[]) => list(...a), get: vi.fn(), create: vi.fn() },
}));

const job = await import("@/app/api/jobs/computers/route");

const call = (authorization?: string) =>
  job.GET(
    new Request("http://x/api/jobs/computers", authorization ? { headers: { authorization } } : {}),
  );

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "s3cret-value");
  list.mockReset();
  db = fakeDb();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the computer job", () => {
  test.each([undefined, "Bearer wrong", "Bearer s3cret-valu"])(
    "refuses the bearer %s and touches no computer",
    async (authorization) => {
      expect((await call(authorization)).status).toBe(401);
      expect(db.rpc).not.toHaveBeenCalled();
      expect(list).not.toHaveBeenCalled();
    },
  );

  test("refuses everyone when no secret is configured", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await call("Bearer ")).status).toBe(401);
    expect(list).not.toHaveBeenCalled();
  });
});
