import { beforeEach, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb } from "../fakes/db";

let db: FakeDb;
const track = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/analytics/events", () => ({ track: (...a: unknown[]) => track(...a) }));

const { createBot } = await import("@/lib/bots/write");

const USER = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  track.mockReset();
  db = fakeDb({
    tables: {
      accounts: [
        {
          user_id: USER,
          memory: { sells: "x", buyers: "y" },
          memory_version: 1,
          memory_done_at: "2026-11-29T00:00:00Z",
        },
      ],
      bots: [],
    },
  });
  db.on("sb_slots_left", () => 3);
});

test("pressing + makes a bot in setup without counting a created bot: that happens once its inbox exists", async () => {
  const created = await createBot(USER);
  expect(created).toMatchObject({ ok: true });
  expect(db.rows("bots")).toEqual([expect.objectContaining({ user_id: USER, setup_state: "who" })]);
  expect(track).not.toHaveBeenCalledWith("bot_created", expect.anything(), USER);
});

test("pressing + before the business memory is finished makes nothing", async () => {
  db.rows("accounts")[0].memory_done_at = null;
  expect(await createBot(USER)).toEqual({ ok: false, error: "invalid" });
  expect(db.rows("bots")).toEqual([]);
});

test("pressing + while a bot is still in setup returns that bot", async () => {
  db.rows("bots").push({
    id: "bot-in-setup",
    user_id: USER,
    setup_state: "where",
    deleting_at: null,
  });
  expect(await createBot(USER)).toEqual({ ok: true, id: "bot-in-setup" });
  expect(db.rows("bots")).toHaveLength(1);
});

test("pressing + with no free bot place answers botLimit", async () => {
  db.on("sb_slots_left", () => 0);
  expect(await createBot(USER)).toEqual({ ok: false, error: "botLimit" });
  expect(db.rows("bots")).toEqual([]);
});
