import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb } from "../fakes/db";

let db: FakeDb;
const list = vi.fn();
const get = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/observability/posthog-server", () => ({
  reportServerLog: () => {},
  reportServerException: () => {},
}));
// The sandbox service the job would list and delete computers on.
vi.mock("@vercel/sandbox", () => ({
  Sandbox: {
    list: (...a: unknown[]) => list(...a),
    get: (...a: unknown[]) => get(...a),
    create: vi.fn(),
  },
}));

const job = await import("@/app/api/jobs/computers/route");

const call = (authorization?: string) =>
  job.GET(
    new Request("http://x/api/jobs/computers", authorization ? { headers: { authorization } } : {}),
  );

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "s3cret-value");
  list.mockReset();
  get.mockReset();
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

  test("one computer that fails during cleanup leaves the others handled, and the run answers 500", async () => {
    const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    list.mockResolvedValue({
      toArray: async () => [{ name: `oparax-bot-${A}` }, { name: `oparax-bot-${B}` }],
    });
    const deleted: string[] = [];
    get.mockImplementation(async ({ name }: { name: string }) => {
      if (name.endsWith(A)) throw new Error("sandbox service down");
      return { delete: async () => void deleted.push(name) };
    });
    db.rows("bots").length = 0;
    const asleep = { driver: "owner", status: "ready", granted_until: null };
    db.rows("computers").push(
      { bot_id: "c-1", user_id: "u-1", epoch: 3, ...asleep },
      { bot_id: "c-2", user_id: "u-2", epoch: 7, ...asleep },
    );
    db.on("sb_claim_run", () => true);
    const moved: unknown[] = [];
    db.on("sb_move_control", (args) => {
      if (args.p_bot === "c-1") return { error: { message: "db down" } };
      moved.push(args.p_bot);
      return 8;
    });
    const answer = await call("Bearer s3cret-value");
    expect(answer.status).toBe(500);
    expect(await answer.json()).toEqual({ ok: false, failed: 2 });
    expect(deleted).toEqual([`oparax-bot-${B}`]);
    expect(moved).toEqual(["c-2"]);
    expect(db.rpc.mock.calls.map(([name]) => name)).toContain("sb_release_run");
  });
});
