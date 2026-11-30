import { beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb } from "../fakes/db";

// The caller's RLS-scoped client sees only their own skills; the admin client sees every row.
let rls: FakeDb;
let admin: FakeDb;
let failLink = false;

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    ...admin.client,
    from: (table: string) => {
      const builder = admin.client.from(table);
      if (table === "bot_skills" && failLink) {
        return { ...builder, upsert: async () => ({ error: { message: "down" } }) };
      }
      return builder;
    },
  }),
}));
vi.mock("@/lib/analytics/events", () => ({ track: () => {} }));
vi.mock("@/lib/owner", () => ({
  routeUser: async () => ({ user: { id: USER }, supabase: rls.client }),
  routeBot: async () => ({
    user: { id: USER },
    bot: { id: BOT, user_id: USER, deleting_at: null },
    supabase: rls.client,
  }),
}));

const USER = "11111111-1111-4111-8111-111111111111";
const BOT = "33333333-3333-4333-8333-333333333333";
const MINE_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MINE_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const THEIRS = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const botSkills = await import("@/app/api/bots/[botId]/skills/route");
const skills = await import("@/app/api/skills/route");

const params = { params: Promise.resolve({ botId: BOT }) };
const put = (skillIds: string[]) =>
  botSkills.PUT(
    new Request("http://x/", { method: "PUT", body: JSON.stringify({ skillIds }) }),
    params,
  );
const linked = () =>
  admin
    .rows("bot_skills")
    .map((row) => row.skill_id)
    .sort();

beforeEach(() => {
  failLink = false;
  const mine = [
    { id: MINE_A, user_id: USER, name: "A" },
    { id: MINE_B, user_id: USER, name: "B" },
  ];
  rls = fakeDb({ tables: { skills: mine } });
  admin = fakeDb({
    tables: {
      skills: [...mine, { id: THEIRS, user_id: "someone-else", name: "C" }],
      bot_skills: [{ bot_id: BOT, skill_id: MINE_A, user_id: USER }],
    },
  });
});

describe("a bot's skills", () => {
  test("saving switches the chosen skills on and the others off", async () => {
    expect((await put([MINE_B])).status).toBe(200);
    expect(linked()).toEqual([MINE_B]);
  });

  test("a save that fails part way leaves the bot's existing skills on", async () => {
    failLink = true;
    await expect(put([MINE_B])).rejects.toThrow();
    expect(linked()).toEqual([MINE_A]);
  });
});

describe("another account's skill", () => {
  const send = (method: string, body: unknown) =>
    new Request("http://x/", { method, body: JSON.stringify(body) });

  test("the bot's skills route refuses it and changes no link", async () => {
    expect((await put([MINE_A, THEIRS])).status).toBe(404);
    expect(linked()).toEqual([MINE_A]);
  });

  test("editing it is refused and it keeps its text", async () => {
    expect((await skills.PATCH(send("PATCH", { id: THEIRS, name: "Mine now" }))).status).toBe(404);
    expect(admin.find("skills", THEIRS)?.name).toBe("C");
  });

  test("deleting it is refused and it stays", async () => {
    expect((await skills.DELETE(send("DELETE", { id: THEIRS }))).status).toBe(404);
    expect(admin.find("skills", THEIRS)).toBeDefined();
  });
});
