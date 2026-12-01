import { beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb } from "../fakes/db";

let admin: FakeDb;
let rls: FakeDb;
let signedIn: { id: string } | null;
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => admin.client }));
// The caller's RLS-scoped client: it sees only the caller's own rows, as the policies do.
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    ...rls.client,
    auth: { getUser: async () => ({ data: { user: signedIn } }) },
  }),
}));

const { routeBot, routeUser } = await import("@/lib/owner");

const USER = "11111111-1111-4111-8111-111111111111";
const MINE = "33333333-3333-4333-8333-333333333333";
const FOREIGN = "34343434-3434-4434-8434-343434343434";
const MISSING = "35353535-3535-4535-8535-353535353535";

beforeEach(() => {
  signedIn = { id: USER };
  admin = fakeDb();
  rls = fakeDb({ tables: { bots: [{ id: MINE, user_id: USER, name: "Scout" }] } });
});

async function answer(result: unknown) {
  const response = result as Response;
  return { status: response.status, body: await response.json() };
}

describe("owner proof for routes", () => {
  test("signed out is 401 and nothing privileged runs", async () => {
    signedIn = null;
    expect(await answer(await routeUser())).toEqual({
      status: 401,
      body: { ok: false, error: "unauthorized" },
    });
    expect(await answer(await routeBot(MINE))).toMatchObject({ status: 401 });
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test("the caller's own bot is resolved through the RLS-scoped client", async () => {
    const owned = await routeBot(MINE);
    expect(owned).toMatchObject({ user: { id: USER }, bot: { id: MINE } });
    expect(admin.rpc).toHaveBeenCalledWith("sb_ensure_account", { p_user: USER });
  });

  test("a missing, a foreign and a malformed bot id give the identical 404", async () => {
    const answers = await Promise.all(
      [MISSING, FOREIGN, "not-a-uuid", "../../etc"].map(async (id) => answer(await routeBot(id))),
    );
    for (const each of answers) {
      expect(each).toEqual({ status: 404, body: { ok: false, error: "not_found" } });
    }
    expect(admin.rows("bots")).toEqual([]);
    expect(admin.rpc.mock.calls.every(([name]) => name === "sb_ensure_account")).toBe(true);
  });
});
