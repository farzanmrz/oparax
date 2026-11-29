import { beforeEach, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb } from "../fakes/db";

let db: FakeDb;
const track = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/analytics/events", () => ({ track: (...a: unknown[]) => track(...a) }));

const hook = (await import("@/agent/hooks/cap")).default as unknown as {
  events: { "model.requested": (event: unknown, ctx: unknown) => Promise<void> };
};

const USER = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  track.mockReset();
  db = fakeDb({ tables: { agent_sessions: [{ session_id: "s-1", user_id: USER }] } });
});

test("in one session only the model call after the cap is reached is cancelled", async () => {
  const spends = [2.5, 3];
  db.on("sb_spent_today", () => spends.shift());
  const cancel = vi.fn();
  const ctx = { session: { id: "s-1" }, cancel };

  await hook.events["model.requested"]({}, ctx);
  expect(cancel).not.toHaveBeenCalled();
  await hook.events["model.requested"]({}, ctx);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(cancel).toHaveBeenCalledWith("capReached");
  expect(track).toHaveBeenCalledWith("cap_reached", { limit: "spend" }, USER);
});

test("a session Oparax does not know is left alone", async () => {
  db.on("sb_spent_today", () => 99);
  const cancel = vi.fn();
  await hook.events["model.requested"]({}, { session: { id: "unknown" }, cancel });
  expect(cancel).not.toHaveBeenCalled();
});

test("a turn whose session row is gone is still capped for the account that started it", async () => {
  db.on("sb_spent_today", () => 99);
  const cancel = vi.fn();
  const auth = {
    initiator: {
      authenticator: "oparax",
      principalType: "user",
      principalId: USER,
      attributes: { botId: "33333333-3333-4333-8333-333333333333", mode: "timer" },
    },
  };
  await hook.events["model.requested"]({}, { session: { id: "removed", auth }, cancel });
  expect(cancel).toHaveBeenCalledWith("capReached");
  expect(track).toHaveBeenCalledWith("cap_reached", { limit: "spend" }, USER);
});
