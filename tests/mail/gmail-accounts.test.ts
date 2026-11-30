import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb } from "../fakes/db";
import { fakeGoogle } from "../fakes/google";

let admin: FakeDb;
/** The caller's RLS-scoped client: it sees only the signed-in owner's rows. */
let rls: FakeDb;
let signedIn: string | null;
const track = vi.fn();

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => admin.client }));
vi.mock("@/lib/analytics/events", () => ({ track: (...a: unknown[]) => track(...a) }));
vi.mock("@/lib/owner", () => ({
  routeUser: async () =>
    signedIn
      ? { user: { id: signedIn }, supabase: rls.client }
      : NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 }),
  routeBot: async (botId: string) => {
    const bot = rls.find("bots", botId);
    return bot
      ? { user: { id: signedIn }, supabase: rls.client, bot }
      : NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  },
}));

const connect = await import("@/app/api/gmail/connect/route");
const callback = await import("@/app/api/gmail/callback/route");
const accounts = await import("@/app/api/gmail/accounts/route");
const sender = await import("@/app/api/bots/[botId]/sender/route");
const { openGmail } = await import("@/lib/mail/gmail-accounts");

const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const BOT = "33333333-3333-4333-8333-333333333333";
const ACCOUNT = "44444444-4444-4444-8444-444444444444";
const FOREIGN = "55555555-5555-4555-8555-555555555555";
const CLIENT = "client-1.apps.googleusercontent.com";
const SCOPES =
  "openid email https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly";

let google: ReturnType<typeof fakeGoogle>;
/** The vault the database functions write to; the tests read it to see where a token went. */
let vault: Map<string, string>;

function idToken(email: string): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({})}.${part({
    iss: "accounts.google.com",
    aud: CLIENT,
    exp: Math.floor(Date.now() / 1000) + 3600,
    email,
    email_verified: true,
  })}.sig`;
}

function setup(rows: { accounts?: Record<string, unknown>[]; bots?: Record<string, unknown>[] }) {
  const tables = {
    mail_accounts: rows.accounts ?? [],
    bots: rows.bots ?? [],
  };
  admin = fakeDb({ tables });
  rls = fakeDb({
    tables: {
      mail_accounts: tables.mail_accounts.filter((row) => row.user_id === USER),
      bots: tables.bots.filter((row) => row.user_id === USER),
    },
  });
  admin.on("sb_secret_read", (args) => vault.get(String(args.p_id)) ?? null);
  admin.on("sb_save_mail_account", (args) => {
    const id = `secret-${vault.size + 1}`;
    vault.set(id, String(args.p_token));
    admin.rows("mail_accounts").push({
      id: ACCOUNT,
      user_id: args.p_user,
      address: String(args.p_address).toLowerCase(),
      secret_id: id,
      state: "connected",
    });
    return ACCOUNT;
  });
  admin.on("sb_disconnect_mail_account", (args) => {
    const row = admin.find("mail_accounts", args.p_id);
    if (!row || row.user_id !== args.p_user) return "gone";
    vault.delete(String(row.secret_id));
    if (admin.rows("bots").some((bot) => bot.mail_account_id === args.p_id)) {
      Object.assign(row, { secret_id: null, state: "reconnect" });
      return "kept";
    }
    admin.tables.mail_accounts = admin.rows("mail_accounts").filter((r) => r !== row);
    return "deleted";
  });
  admin.on("sb_attach_mail_account", (args) => {
    const bot = admin.find("bots", args.p_bot);
    const account = admin.find("mail_accounts", args.p_account);
    if (!bot || !account || account.user_id !== args.p_user || account.state !== "connected") {
      return false;
    }
    if (bot.email_address || bot.mail_account_id) return false;
    Object.assign(bot, {
      mail_account_id: account.id,
      email_address: account.address,
      setup_state: "done",
    });
    return true;
  });
}

beforeEach(() => {
  vi.stubEnv("GOOGLE_GMAIL_CLIENT_ID", CLIENT);
  vi.stubEnv("GOOGLE_GMAIL_CLIENT_SECRET", "secret-1");
  vi.stubEnv("BOT_SESSION_SECRET", "s".repeat(40));
  vi.stubEnv("APP_ORIGIN", "https://beta.oparax.ai");
  google = fakeGoogle();
  vi.stubGlobal("fetch", google.fetch);
  vault = new Map();
  signedIn = USER;
  track.mockReset();
  setup({});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** One press of Connect: Google's address and the cookie the browser keeps. */
async function startConnect() {
  const response = await connect.GET();
  const location = new URL(response.headers.get("location") ?? "");
  const cookie = response.cookies.get("oparax_gmail_connect");
  return { state: location.searchParams.get("state") ?? "", cookie: cookie?.value ?? "", response };
}

function callbackRequest(query: Record<string, string>, cookie?: string) {
  const url = new URL("https://beta.oparax.ai/api/gmail/callback");
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return new NextRequest(url, {
    headers: cookie ? { cookie: `oparax_gmail_connect=${cookie}` } : {},
  });
}

describe("connecting a Gmail account", () => {
  test("the start sets a short-lived httpOnly cookie for the callback only", async () => {
    const { response, cookie } = await startConnect();
    expect(response.headers.get("location")).toMatch(
      /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/,
    );
    expect(cookie).toBeTruthy();
    const set = response.headers.get("set-cookie") ?? "";
    expect(set).toContain("HttpOnly");
    expect(set).toContain("Path=/api/gmail/callback");
    expect(set).toContain("Secure");
  });

  test("a good callback stores the refresh token only through the vault function", async () => {
    const { state, cookie } = await startConnect();
    google.answerToken(200, {
      access_token: "a",
      refresh_token: "refresh-1",
      scope: SCOPES,
      id_token: idToken("Sam@Gmail.com"),
    });
    const response = await callback.GET(callbackRequest({ code: "c", state }, cookie));
    expect(response.headers.get("location")).toBe("https://beta.oparax.ai/apps?gmail=connected");
    expect(admin.rpc).toHaveBeenCalledWith("sb_save_mail_account", {
      p_user: USER,
      p_address: "sam@gmail.com",
      p_token: "refresh-1",
    });
    expect([...vault.values()]).toEqual(["refresh-1"]);
    // No row holds the token itself, and the spent cookie is cleared.
    expect(JSON.stringify(admin.rows("mail_accounts"))).not.toContain("refresh-1");
    expect(response.headers.get("set-cookie")).toContain("oparax_gmail_connect=;");
  });

  test("a callback for another signed-in user stores nothing and never reaches Google", async () => {
    const { state, cookie } = await startConnect();
    signedIn = OTHER;
    const response = await callback.GET(callbackRequest({ code: "c", state }, cookie));
    expect(response.headers.get("location")).toBe("https://beta.oparax.ai/apps?gmail=failed");
    expect(google.calls).toEqual([]);
    expect(admin.rpc).not.toHaveBeenCalledWith("sb_save_mail_account", expect.anything());
  });

  test("a callback without the start's cookie stores nothing", async () => {
    const { state } = await startConnect();
    const response = await callback.GET(callbackRequest({ code: "c", state }));
    expect(response.headers.get("location")).toBe("https://beta.oparax.ai/apps?gmail=failed");
    expect(google.calls).toEqual([]);
  });

  test("the landing page is fixed, whatever the query asks for", async () => {
    const { state, cookie } = await startConnect();
    const response = await callback.GET(
      callbackRequest({ error: "access_denied", state, next: "https://evil.example" }, cookie),
    );
    expect(response.headers.get("location")).toBe("https://beta.oparax.ai/apps?gmail=denied");
  });

  test("an unticked Gmail permission revokes what was granted and stores nothing", async () => {
    const { state, cookie } = await startConnect();
    google.answerToken(200, {
      access_token: "a",
      refresh_token: "refresh-1",
      scope: "openid email https://www.googleapis.com/auth/gmail.send",
      id_token: idToken("sam@gmail.com"),
    });
    const response = await callback.GET(callbackRequest({ code: "c", state }, cookie));
    expect(response.headers.get("location")).toBe("https://beta.oparax.ai/apps?gmail=scopes");
    expect(google.calls).toContain("POST oauth2.googleapis.com/revoke");
    expect(vault.size).toBe(0);
  });
});

describe("disconnecting", () => {
  const del = (id: string) =>
    accounts.DELETE(
      new Request("https://beta.oparax.ai/api/gmail/accounts", {
        method: "DELETE",
        body: JSON.stringify({ id }),
      }),
    );

  test("deletes the token and the row, and ends the grant at Google", async () => {
    vault.set("secret-1", "refresh-1");
    setup({
      accounts: [
        {
          id: ACCOUNT,
          user_id: USER,
          address: "sam@gmail.com",
          secret_id: "secret-1",
          state: "connected",
        },
      ],
    });
    expect((await del(ACCOUNT)).status).toBe(200);
    expect(vault.size).toBe(0);
    expect(admin.rows("mail_accounts")).toEqual([]);
    expect(google.calls).toContain("POST oauth2.googleapis.com/revoke");
  });

  test("keeps the row, waiting for reconnection, while a bot sends from it", async () => {
    vault.set("secret-1", "refresh-1");
    setup({
      accounts: [
        {
          id: ACCOUNT,
          user_id: USER,
          address: "sam@gmail.com",
          secret_id: "secret-1",
          state: "connected",
        },
      ],
      bots: [{ id: BOT, user_id: USER, mail_account_id: ACCOUNT }],
    });
    await del(ACCOUNT);
    expect(admin.find("mail_accounts", ACCOUNT)).toMatchObject({
      secret_id: null,
      state: "reconnect",
    });
    expect(vault.size).toBe(0);
  });

  test("another owner's account is not found and nothing changes", async () => {
    setup({
      accounts: [
        { id: FOREIGN, user_id: OTHER, address: "x@gmail.com", secret_id: "s", state: "connected" },
      ],
    });
    expect((await del(FOREIGN)).status).toBe(404);
    expect(admin.rpc).not.toHaveBeenCalled();
    expect(admin.rows("mail_accounts")).toHaveLength(1);
  });
});

describe("picking a Gmail account at the last setup step", () => {
  const pick = (accountId: string) =>
    sender.POST(
      new Request(`https://beta.oparax.ai/api/bots/${BOT}/sender`, {
        method: "POST",
        body: JSON.stringify({ accountId }),
      }),
      { params: Promise.resolve({ botId: BOT }) },
    );
  const newBot = {
    id: BOT,
    user_id: USER,
    name: "Scout",
    setup_state: "send",
    email_address: null,
    mail_account_id: null,
    deleting_at: null,
  };

  test("the owner's connected account becomes the bot's address and setup is done", async () => {
    setup({
      accounts: [{ id: ACCOUNT, user_id: USER, address: "sam@gmail.com", state: "connected" }],
      bots: [newBot],
    });
    const response = await pick(ACCOUNT);
    expect(await response.json()).toEqual({ ok: true, address: "sam@gmail.com" });
    expect(admin.find("bots", BOT)).toMatchObject({
      mail_account_id: ACCOUNT,
      email_address: "sam@gmail.com",
      setup_state: "done",
    });
  });

  test("another owner's account is refused before any write", async () => {
    setup({
      accounts: [{ id: FOREIGN, user_id: OTHER, address: "x@gmail.com", state: "connected" }],
      bots: [newBot],
    });
    expect(await (await pick(FOREIGN)).json()).toEqual({ ok: false, error: "invalid" });
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test("an account that needs reconnecting is refused with that reason", async () => {
    setup({
      accounts: [{ id: ACCOUNT, user_id: USER, address: "sam@gmail.com", state: "reconnect" }],
      bots: [newBot],
    });
    expect(await (await pick(ACCOUNT)).json()).toEqual({ ok: false, error: "gmailReconnect" });
    expect(admin.find("bots", BOT)?.mail_account_id).toBeNull();
  });
});

describe("a revoked grant", () => {
  test("marks the account to reconnect and gives no access token", async () => {
    vault.set("secret-1", "refresh-1");
    setup({
      accounts: [
        {
          id: ACCOUNT,
          user_id: USER,
          address: "sam@gmail.com",
          secret_id: "secret-1",
          state: "connected",
        },
      ],
    });
    google.answerToken(400, { error: "invalid_grant" });
    expect(await openGmail({ user_id: USER, mail_account_id: ACCOUNT })).toEqual({
      ok: false,
      error: "gmailReconnect",
    });
    expect(admin.find("mail_accounts", ACCOUNT)?.state).toBe("reconnect");
    expect(track).toHaveBeenCalledWith("gmail_changed", { state: "reconnect" }, USER);
  });

  test("Google not answering leaves the account connected", async () => {
    vault.set("secret-1", "refresh-1");
    setup({
      accounts: [
        {
          id: ACCOUNT,
          user_id: USER,
          address: "sam@gmail.com",
          secret_id: "secret-1",
          state: "connected",
        },
      ],
    });
    google.answerToken(503, {});
    expect(await openGmail({ user_id: USER, mail_account_id: ACCOUNT })).toEqual({
      ok: false,
      error: "notSent",
    });
    expect(admin.find("mail_accounts", ACCOUNT)?.state).toBe("connected");
  });
});
