import { beforeEach, describe, expect, test, vi } from "vitest";

let grantRow: { login_id: string } | null = null;
let loginRow: Record<string, unknown> | null = null;
const ensureComputer = vi.fn();
const fillOnComputer = vi.fn();
const drive = vi.fn();

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async () => ({ data: "pw", error: null }),
    from: (table: string) => {
      const row = table === "vault_grants" ? grantRow : loginRow;
      const chain = {
        select: () => chain,
        eq: () => chain,
        abortSignal: () => chain,
        update: () => ({ eq: async () => ({ error: null }) }),
        maybeSingle: async () => ({ data: row, error: null }),
      };
      return chain;
    },
  }),
}));
vi.mock("@/lib/computer/sandbox", () => ({
  ensureComputer: (...a: unknown[]) => ensureComputer(...a),
}));
vi.mock("@/lib/computer/drive", () => ({ drive: (...a: unknown[]) => drive(...a) }));
vi.mock("@/lib/computer/fill", () => ({
  fillOnComputer: (...a: unknown[]) => fillOnComputer(...a),
}));
vi.mock("@/lib/analytics/events", () => ({ track: () => {} }));

const { signInApproval } = await import("@/lib/vault/grants");
const { signIn } = await import("@/lib/vault/fill");

const USER = "11111111-1111-4111-8111-111111111111";
const BOT = "33333333-3333-4333-8333-333333333333";
const LOGIN = "22222222-2222-4222-8222-222222222222";

function context(mode: string, toolInput: unknown) {
  return {
    session: {
      id: "s",
      turn: { id: "t" },
      auth: {
        current: {
          authenticator: "oparax",
          principalType: "user",
          principalId: USER,
          attributes: { botId: BOT, mode },
        },
      },
    },
    toolInput,
    abortSignal: new AbortController().signal,
  } as unknown as Parameters<typeof signInApproval>[0];
}

beforeEach(() => {
  grantRow = null;
  loginRow = {
    id: LOGIN,
    site: "example.com",
    label: "Work",
    username: "me",
    version: 2,
    secret_id: "x",
  };
  ensureComputer.mockReset().mockResolvedValue({ ok: true });
  fillOnComputer.mockReset().mockResolvedValue("signed_in");
  drive.mockReset().mockResolvedValue({ ok: true, url: "https://example.com/login" });
});

describe("sign_in approval, every call", () => {
  test("no Always allow for this bot and login: the owner is asked", async () => {
    expect(await signInApproval(context("bot", { loginId: LOGIN, version: 2 }))).toBe(
      "user-approval",
    );
  });

  test("Always allow for this bot and login: it runs without asking", async () => {
    grantRow = { login_id: LOGIN };
    expect(await signInApproval(context("bot", { loginId: LOGIN, version: 2 }))).toBe("approved");
  });

  test("a timer or memory session is refused without asking anyone", async () => {
    for (const mode of ["timer", "memory"]) {
      expect(await signInApproval(context(mode, { loginId: LOGIN, version: 2 }))).toMatchObject({
        type: "denied",
      });
    }
  });

  test("an input that is not a login id and version is refused, not put to the owner", async () => {
    expect(await signInApproval(context("bot", { loginId: "linkedin.com" }))).toMatchObject({
      type: "denied",
    });
    expect(await signInApproval(context("bot", undefined))).toMatchObject({ type: "denied" });
  });
});

describe("sign_in after approval", () => {
  const bot = { id: BOT, user_id: USER };

  test("a replaced password (new version) types nothing and starts no computer", async () => {
    const answer = await signIn(USER, bot, { loginId: LOGIN, version: 1 });
    expect(answer).toMatchObject({ card: "note", code: "loginChanged" });
    expect(ensureComputer).not.toHaveBeenCalled();
    expect(fillOnComputer).not.toHaveBeenCalled();
  });

  test("a deleted login types nothing", async () => {
    loginRow = null;
    expect(await signIn(USER, bot, { loginId: LOGIN, version: 2 })).toMatchObject({
      code: "loginChanged",
    });
    expect(fillOnComputer).not.toHaveBeenCalled();
  });

  test("a password replaced while the computer is starting types nothing", async () => {
    ensureComputer.mockImplementation(async () => {
      loginRow = { ...loginRow, version: 3 };
      return { ok: true };
    });
    expect(await signIn(USER, bot, { loginId: LOGIN, version: 2 })).toMatchObject({
      code: "loginChanged",
    });
    expect(fillOnComputer).not.toHaveBeenCalled();
  });

  test("the spending limit is answered as it is, before anything is typed", async () => {
    ensureComputer.mockResolvedValue({ ok: false, error: "capReached" });
    expect(await signIn(USER, bot, { loginId: LOGIN, version: 2 })).toMatchObject({
      code: "capReached",
    });
    expect(fillOnComputer).not.toHaveBeenCalled();
  });

  test("the current login signs in and the answer never carries the password", async () => {
    const answer = await signIn(USER, bot, { loginId: LOGIN, version: 2 });
    expect(answer.text).toContain("Signed in to example.com");
    expect(JSON.stringify(answer)).not.toContain("pw");
  });
});
