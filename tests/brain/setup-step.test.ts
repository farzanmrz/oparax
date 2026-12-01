import { beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb } from "../fakes/db";

let db: FakeDb;
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
// The view's calls, counted by name: the code under test only counts setup_bot calls.
vi.mock("eve/events", () => ({
  calls: (view: { names: string[] }, filter: { name: string }) =>
    view.names.filter((name) => name === filter.name),
}));

const proposeModule = await import("@/agent/tools/propose_email_name");
const botModule = await import("@/agent/instructions/bot");

const USER = "11111111-1111-4111-8111-111111111111";
const BOT = "33333333-3333-4333-8333-333333333333";
type Resolve = Record<symbol, (ctx: unknown) => Promise<unknown>>;
const resolve = (module: { default: unknown }, ctx: unknown) =>
  (module.default as Resolve)[Symbol.for("eve.dynamic")](ctx);

function turnContext() {
  const cache = new Map<string, unknown>();
  const names: string[] = [];
  return {
    names,
    ctx: {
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
      view: { names },
      memo: async (key: unknown, fn: () => unknown) => {
        const id = JSON.stringify(key);
        if (!cache.has(id)) cache.set(id, await fn());
        return cache.get(id);
      },
    },
  };
}

beforeEach(() => {
  db = fakeDb({
    tables: {
      bots: [{ id: BOT, user_id: USER, name: "Scout", instructions: "", setup_state: "where" }],
    },
  });
});

describe("a setup step moved on in the same turn", () => {
  test("the email-name tool appears after setup_bot moves the bot to send", async () => {
    const { ctx, names } = turnContext();
    expect(await resolve(proposeModule, ctx)).toBeNull();
    Object.assign(db.find("bots", BOT) ?? {}, { setup_state: "send" });
    names.push("setup_bot");
    expect(await resolve(proposeModule, ctx)).not.toBeNull();
  });

  test("the setup instructions show the new step after setup_bot", async () => {
    const { ctx, names } = turnContext();
    expect(JSON.stringify(await resolve(botModule, ctx))).toContain('step=\\"where\\"');
    Object.assign(db.find("bots", BOT) ?? {}, { setup_state: "send" });
    names.push("setup_bot");
    expect(JSON.stringify(await resolve(botModule, ctx))).toContain('step=\\"send\\"');
  });
});
