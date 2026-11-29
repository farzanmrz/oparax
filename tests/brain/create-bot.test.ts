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
