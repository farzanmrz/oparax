import { beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb } from "../fakes/db";

let db: FakeDb;
const setupBot = vi.fn();
const updateBot = vi.fn();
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
  updateBot: (...a: unknown[]) => updateBot(...a),
}));

const { NEW_BOT_NAME, setupStepOf } = await import("@/lib/bots/setup");
const { safeAuthDestination } = await import("@/lib/validation");
const botModule = await import("@/agent/instructions/bot");
const proposeModule = await import("@/agent/tools/propose_email_name");
const setupModule = await import("@/agent/tools/setup_bot");
const renameModule = await import("@/agent/tools/rename_bot");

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
      bots: [{ id: BOT, user_id: USER, name: NEW_BOT_NAME, instructions: "", ...fields }],
    },
  });
}

beforeEach(() => {
  setupBot.mockReset().mockResolvedValue({ setupState: "send" });
  updateBot.mockReset().mockImplementation(async (_bot, patch) => ({ name: patch.name }));
  bot({ setup_state: "who" });
});

describe("the four steps of a new bot's setup", () => {
  test("the stored state and the name give the step", () => {
    expect(setupStepOf("who", NEW_BOT_NAME)).toBe("who");
    expect(setupStepOf("where", NEW_BOT_NAME)).toBe("where");
    expect(setupStepOf("send", NEW_BOT_NAME)).toBe("name");
    expect(setupStepOf("send", "UK buyers")).toBe("send");
    expect(setupStepOf("done", "UK buyers")).toBeNull();
  });

  test("the bot is told to settle a name before the email address", async () => {
    bot({ setup_state: "send" });
    const text = JSON.stringify(await resolve(botModule, turnContext()));
    expect(text).toContain('step=\\"name\\"');
    expect(text).toContain("Propose one short name");
    expect(await resolve(proposeModule, turnContext())).toBeNull();
  });

  test("once it has a name, the email address step and its tool follow", async () => {
    bot({ setup_state: "send", name: "UK buyers" });
    expect(JSON.stringify(await resolve(botModule, turnContext()))).toContain('step=\\"send\\"');
    expect(await resolve(proposeModule, turnContext())).not.toBeNull();
  });

  test("the setup is a conversation, never a trip to a settings panel", async () => {
    const text = JSON.stringify(await resolve(botModule, turnContext()));
    expect(text).toContain("Never send them to a settings panel");
    expect(text).toContain("four steps");
  });
});

describe("saving a new bot's name during setup", () => {
  const tool = () => resolve(setupModule) as Tool;

  test("a name passed before where it looks is settled is not saved", async () => {
    const answer = await tool().execute(
      { step: "where", name: "UK buyers", instructions: "x" },
      {},
    );
    expect(setupBot.mock.calls[0][1]).toEqual({
      step: "where",
      name: undefined,
      instructions: "x",
    });
    expect((answer as { text: string }).text).toContain("The name was not saved");
  });

  test("a name passed while still on who it goes after is not saved either", async () => {
    await tool().execute({ step: "send", name: "UK buyers", instructions: "x" }, {});
    expect(setupBot.mock.calls[0][1]).toMatchObject({ step: "send", name: undefined });
  });

  test("a name passed while finishing where it looks is not saved and shows no card", async () => {
    bot({ setup_state: "where", email_address: null });
    const answer = (await tool().execute(
      { step: "send", name: "UK buyers", instructions: "x" },
      {},
    )) as { card?: string; text: string };
    expect(setupBot.mock.calls[0][1]).toEqual({
      step: "send",
      name: undefined,
      instructions: "x",
    });
    expect(answer.text).toContain("The setup step is now send");
    expect(answer.text).toContain("The name was not saved");
    expect(answer.card).toBeUndefined();
  });

  test("the name the owner accepted at the naming step is saved", async () => {
    bot({ setup_state: "send" });
    const answer = await tool().execute({ step: "send", name: "UK buyers" }, {});
    expect(setupBot.mock.calls[0][1]).toMatchObject({ step: "send", name: "UK buyers" });
    expect((answer as { text: string }).text).not.toContain("not saved");
  });
});

describe("renaming a bot by asking it", () => {
  const tool = () => resolve(renameModule) as Tool;

  test("a finished bot takes the new name", async () => {
    bot({ setup_state: "done", name: "UK buyers" });
    const answer = await tool().execute({ name: "  US brands  " }, {});
    expect(updateBot.mock.calls[0][1]).toEqual({ name: "US brands" });
    expect((answer as { text: string }).text).toContain("US brands");
  });

  test("a bot still in setup is sent back to the naming step", async () => {
    bot({ setup_state: "where" });
    expect(await tool().execute({ name: "US brands" }, {})).toMatch(/^REFUSED/);
    expect(updateBot).not.toHaveBeenCalled();
  });
});

describe("the pages a sign-in may return to", () => {
  test("Skills and Vault are their own pages", () => {
    expect(safeAuthDestination("/skills")).toBe("/skills");
    expect(safeAuthDestination("/vault")).toBe("/vault");
  });
});

describe("signing a bot in to a site", () => {
  test("at the where it looks step the bot offers signing in yourself or a saved login", async () => {
    bot({ setup_state: "where" });
    const text = JSON.stringify(await resolve(botModule, turnContext()));
    expect(text).toContain("signing in themselves on your computer");
    expect(text).toContain("Continue with Google");
    expect(text).toContain("Vault");
    expect(text).toContain("Take control");
  });
});

describe("the last setup step, where it sends from", () => {
  test("saving the name shows the email name card without waiting on the model", async () => {
    bot({ setup_state: "send" });
    const answer = (await (resolve(setupModule) as Tool).execute(
      { step: "send", name: "Mango sourcing" },
      {},
    )) as { card: string; suggested: string; text: string };
    expect(answer.card).toBe("email_name");
    expect(answer.suggested).toBe("mango-sourcing");
    expect(answer.text).toContain("do not ask the owner for an email address");
  });

  test("a name that makes no usable email name falls back to a plain one", async () => {
    bot({ setup_state: "send" });
    const answer = (await (resolve(setupModule) as Tool).execute(
      { step: "send", name: "!!" },
      {},
    )) as { suggested: string };
    expect(answer.suggested).toBe("sales");
  });

  test("a bot that already has its address gets no second card", async () => {
    bot({ setup_state: "send", email_address: "mango@agentmail.to" });
    const answer = (await (resolve(setupModule) as Tool).execute(
      { step: "send", name: "Mango sourcing" },
      {},
    )) as { card?: string };
    expect(answer.card).toBeUndefined();
  });

  test("the bot is told it cannot send from the owner's own mailbox or call setup done early", async () => {
    bot({ setup_state: "send", name: "Mango sourcing" });
    const text = JSON.stringify(await resolve(botModule, turnContext()));
    expect(text).toContain("You cannot send from the owner's own mailbox");
    expect(text).toContain("never ask the owner for an email address");
    expect(text).toContain("do not say setup is done");
    expect(text).toContain("You have no email address yet");
  });

  test("a bot with an inbox is told its own address", async () => {
    bot({ setup_state: "done", name: "Mango sourcing", email_address: "mango@agentmail.to" });
    const text = JSON.stringify(await resolve(botModule, turnContext()));
    expect(text).toContain("only from your own address, mango@agentmail.to");
  });
});
