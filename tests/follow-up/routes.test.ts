import { NextResponse } from "next/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

const USER = "11111111-1111-4111-8111-111111111111";
const processDue = vi.fn();
const rpc = vi.fn();
const afterTasks: (() => unknown)[] = [];
let signedIn = true;

vi.mock("@/lib/followups/due", () => ({ processDue: (...a: unknown[]) => processDue(...a) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: (...a: unknown[]) => rpc(...a) }),
}));
vi.mock("@/lib/owner", () => ({
  routeUser: async () =>
    signedIn
      ? { user: { id: USER } }
      : NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 }),
}));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => {
    afterTasks.push(task);
  },
}));

const job = await import("@/app/api/jobs/follow-ups/route");
const hook = await import("@/app/api/hooks/open/follow-ups/route");

function jobCall(authorization?: string) {
  const headers = authorization ? { authorization } : undefined;
  return job.GET(new Request("http://x/api/jobs/follow-ups", { headers }));
}

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "s3cret-value");
  processDue.mockReset().mockResolvedValue(0);
  rpc.mockReset().mockImplementation(async (name: string) => ({
    data: name === "sb_claim_run" ? true : null,
    error: null,
  }));
  afterTasks.length = 0;
  signedIn = true;
});

describe("the follow-up job", () => {
  test("with the right secret it takes the run claim, does every account's work and releases", async () => {
    const response = await jobCall("Bearer s3cret-value");
    expect(response.status).toBe(200);
    expect(processDue).toHaveBeenCalledWith({});
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(["sb_claim_run", "sb_release_run"]);
  });

  test("a run where any follow-up failed answers 500, after releasing its claim", async () => {
    processDue.mockResolvedValue(1);
    const response = await jobCall("Bearer s3cret-value");
    expect(response.status).toBe(500);
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(["sb_claim_run", "sb_release_run"]);
  });

  test("a wrong or missing secret answers 401 and does nothing", async () => {
    expect((await jobCall("Bearer wrong-value!")).status).toBe(401);
    expect((await jobCall()).status).toBe(401);
    expect(processDue).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  test("no secret configured refuses even an empty bearer", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await jobCall("Bearer ")).status).toBe(401);
    expect(processDue).not.toHaveBeenCalled();
  });

  test("a run already in progress is skipped", async () => {
    rpc.mockResolvedValue({ data: false, error: null });
    const response = await jobCall("Bearer s3cret-value");
    expect(await response.json()).toEqual({ ok: true, skipped: true });
    expect(processDue).not.toHaveBeenCalled();
  });
});

describe("the open hook", () => {
  test("answers 204 at once and then does only the signed-in person's follow-ups", async () => {
    const response = await hook.POST();
    expect(response.status).toBe(204);
    expect(processDue).not.toHaveBeenCalled();
    await afterTasks[0]?.();
    expect(processDue).toHaveBeenCalledWith({ userId: USER });
  });

  test("signed out answers 401 and schedules nothing", async () => {
    signedIn = false;
    const response = await hook.POST();
    expect(response.status).toBe(401);
    expect(afterTasks).toEqual([]);
  });
});
