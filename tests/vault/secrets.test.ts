import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb } from "../fakes/db";

let db: FakeDb;
const PASSWORD = "Correct-Horse-Battery-9";
const fillOnComputer = vi.fn();
const drive = vi.fn();
const reported = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    ...db.client,
    auth: { getUser: async () => ({ data: { user: { id: USER } } }) },
  }),
}));
vi.mock("@/lib/analytics/events", () => ({ track: (...a: unknown[]) => reported(...a) }));
vi.mock("@/lib/observability/posthog-server", () => ({
  reportServerException: (...a: unknown[]) => reported(...a),
  reportServerLog: (...a: unknown[]) => reported(...a),
}));
// The bot's computer is the outside service: it receives the password and nothing else does.
vi.mock("@/lib/computer/sandbox", () => ({ ensureComputer: async () => ({ ok: true }) }));
vi.mock("@/lib/computer/drive", () => ({ drive: (...a: unknown[]) => drive(...a) }));
vi.mock("@/lib/computer/fill", () => ({
  fillOnComputer: (...a: unknown[]) => fillOnComputer(...a),
}));

const { signIn } = await import("@/lib/vault/fill");
const logins = await import("@/app/api/vault/logins/route");

const USER = "11111111-1111-4111-8111-111111111111";
const BOT = { id: "33333333-3333-4333-8333-333333333333", user_id: USER };
const LOGIN = "22222222-2222-4222-8222-222222222222";

const logged: unknown[] = [];

beforeEach(() => {
  logged.length = 0;
  reported.mockReset();
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...a) => {
      logged.push(a);
    });
  }
  drive.mockReset().mockResolvedValue({ ok: true, url: "https://example.com/login" });
  fillOnComputer.mockReset().mockResolvedValue("signed_in");
  db = fakeDb({
    tables: {
      vault_logins: [
        {
          id: LOGIN,
          user_id: USER,
          site: "example.com",
          label: "Work",
          username: "me",
          version: 1,
          secret_id: "sec-1",
        },
      ],
    },
  });
  db.on("sb_secret_read", () => PASSWORD);
  db.on("sb_save_login", () => LOGIN);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Everything that left the code under test, except the one request to the computer. */
const leaked = (answer: unknown) =>
  JSON.stringify([answer, logged, reported.mock.calls, drive.mock.calls]).includes(PASSWORD);

describe("a saved password", () => {
  test.each(["signed_in", "needs_owner", "wrong_site", "failed"])(
    "a fill answering %s carries it nowhere but to the computer",
    async (result) => {
      fillOnComputer.mockResolvedValue(result);
      const answer = await signIn(USER, BOT, { loginId: LOGIN, version: 1 });
      expect(fillOnComputer.mock.calls[0][1].password).toBe(PASSWORD);
      expect(leaked(answer)).toBe(false);
    },
  );

  test("a fill that throws carries it nowhere either", async () => {
    fillOnComputer.mockRejectedValue(new Error("the computer stopped"));
    const error = await signIn(USER, BOT, { loginId: LOGIN, version: 1 }).catch((e: Error) => e);
    expect(String(error)).not.toContain(PASSWORD);
    expect(leaked(null)).toBe(false);
  });

  test("the login routes never answer with it", async () => {
    const add = await logins.POST(
      new Request("http://x/api/vault/logins", {
        method: "POST",
        body: JSON.stringify({
          site: "acme.com",
          label: "Work",
          username: "me",
          password: PASSWORD,
        }),
      }),
    );
    const replace = await logins.PATCH(
      new Request("http://x/api/vault/logins", {
        method: "PATCH",
        body: JSON.stringify({ id: LOGIN, password: PASSWORD }),
      }),
    );
    const bodies = [await add.text(), await replace.text()];
    expect(bodies).toEqual([JSON.stringify({ ok: true, id: LOGIN }), JSON.stringify({ ok: true })]);
    expect(leaked(bodies)).toBe(false);
  });
});
