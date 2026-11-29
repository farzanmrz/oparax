import { beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb } from "../fakes/db";

let db: FakeDb;
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));

const { setGrant, signInApproval } = await import("@/lib/vault/grants");

const USER = "11111111-1111-4111-8111-111111111111";
const BOT_A = "33333333-3333-4333-8333-333333333333";
const BOT_B = "34343434-3434-4434-8434-343434343434";
const LOGIN_X = "22222222-2222-4222-8222-222222222222";
const LOGIN_Y = "23232323-2323-4323-8323-232323232323";

function ask(botId: string, loginId: string) {
  return signInApproval({
    session: {
      auth: {
        current: {
          authenticator: "oparax",
          principalType: "user",
          principalId: USER,
          attributes: { botId, mode: "bot" },
        },
      },
    },
    toolInput: { loginId, version: 1 },
    abortSignal: new AbortController().signal,
  } as never);
}

beforeEach(() => {
  db = fakeDb();
});

describe("Always allow covers one bot and one login", () => {
  test("a grant for bot A and login X still asks for bot B and for login Y", async () => {
    await setGrant(USER, BOT_A, LOGIN_X, true);
    expect(await ask(BOT_A, LOGIN_X)).toBe("approved");
    expect(await ask(BOT_B, LOGIN_X)).toBe("user-approval");
    expect(await ask(BOT_A, LOGIN_Y)).toBe("user-approval");
  });

  test("switching it off asks again", async () => {
    await setGrant(USER, BOT_A, LOGIN_X, true);
    await setGrant(USER, BOT_A, LOGIN_X, false);
    expect(await ask(BOT_A, LOGIN_X)).toBe("user-approval");
  });
});
