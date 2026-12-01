import { beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb } from "../fakes/db";

let db: FakeDb;
const setupBot = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("eve/events", () => ({
  calls: (view: { names: string[] }, filter: { name: string }) =>
    view.names.filter((name) => name === filter.name),
}));
vi.mock("@/lib/agent/ctx", async (original) => ({
  ...(await original<typeof import("@/lib/agent/ctx")>()),
  modeOf: () => "bot",
  botOf: async () => ({ userId: USER, bot: db.find("bots", BOT), mode: "bot" }),
}));
vi.mock("@/lib/bots/write", async (original) => ({
  ...(await original<typeof import("@/lib/bots/write")>()),
  setupBot: (...a: unknown[]) => setupBot(...a),
}));

const botModule = await import("@/agent/instructions/bot");
const setupModule = await import("@/agent/tools/setup_bot");
const proposeModule = await import("@/agent/tools/propose_email_name");

const USER = "11111111-1111-4111-8111-111111111111";
const BOT = "33333333-3333-4333-8333-333333333333";
type Tool = { execute: (input: unknown, ctx: unknown) => Promise<unknown> };
type Resolve = Record<symbol, (ctx: unknown) => unknown>;
const resolve = (module: { default: unknown }, ctx: unknown = {}) =>
  (module.default as Resolve)[Symbol.for("eve.dynamic")](ctx);

function turnContext() {
  const cache = new Map<string, unknown>();
  return {
    session: {
      auth: {
        current: {
          authenticator: "oparax",
          principalType: "user",
          principalId: USER,
          attributes: { botId: BOT, mode: "bot" },
        },
      },
    },
    turn: { id: "t-1" },
    view: { names: [] as string[] },
    memo: async (key: unknown, fn: () => unknown) => {
      const id = JSON.stringify(key);
      if (!cache.has(id)) cache.set(id, await fn());
      return cache.get(id);
    },
  };
}

function bot(fields: Record<string, unknown>) {
  db = fakeDb({
    tables: {
      bots: [{ id: BOT, user_id: USER, name: "Mango sourcing", instructions: "", ...fields }],
    },
  });
}

beforeEach(() => {
  setupBot.mockReset().mockResolvedValue({ setupState: "send" });
});

describe("the last setup step offers both ways to send", () => {
  test("the bot is told the two ways, that the owner picks on the card, and never to name one", async () => {
    bot({ setup_state: "send", email_address: null, mail_account_id: null });
    const text = JSON.stringify(await resolve(botModule, turnContext()));
    expect(text).toContain("new email address of this bot's own");
    expect(text).toContain("Gmail accounts, connected with Google sign-in");
    expect(text).toContain("never type or choose one yourself");
    expect(text).toContain("never say mail will go from an address the bot data does not show");
    expect(text).toContain("Setup is finished only when the bot data shows an email address");
  });

  test("saving the name shows the card and tells the model both ways", async () => {
    bot({ setup_state: "send", name: "New bot", email_address: null });
    const answer = (await (resolve(setupModule) as Tool).execute(
      { step: "send", name: "Mango sourcing" },
      {},
    )) as { card: string; text: string };
    expect(answer.card).toBe("email_name");
    expect(answer.text).toContain("one of their own Gmail accounts");
    expect(answer.text).toContain("do not ask the owner for an email address");
  });

  test("a bot sending from a connected Gmail is told that address and whose it is", async () => {
    bot({ setup_state: "done", email_address: "sam@gmail.com", mail_account_id: "a-1" });
    const text = JSON.stringify(await resolve(botModule, turnContext()));
    expect(text).toContain("only from the owner's own Gmail address, sam@gmail.com");
  });

  test("a bot with a Gmail address gets no second card", async () => {
    bot({ setup_state: "send", email_address: "sam@gmail.com", mail_account_id: "a-1" });
    const answer = await (resolve(proposeModule, turnContext()) as Promise<Tool | null>);
    const result = await answer?.execute({ local: "mango" }, {});
    expect(String(result)).toMatch(/^REFUSED/);
  });
});
