import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb, type Row } from "../fakes/db";

let db: FakeDb;
const eve = vi.fn();
const track = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));
vi.mock("@/lib/analytics/events", () => ({ track: (...a: unknown[]) => track(...a) }));

const { decidePerson } = await import("@/lib/people/decide");

const USER = "11111111-1111-4111-8111-111111111111";
const BOT = "33333333-3333-4333-8333-333333333333";
const PERSON = "44444444-4444-4444-8444-444444444444";

function owned(bot: Row = {}) {
  return {
    user: { id: USER },
    supabase: {},
    bot: { id: BOT, user_id: USER, open_interactions: [], ...bot },
    person: { id: PERSON },
  } as never;
}

/** The messages the server sent to the bot's chat session in Eve. */
const told = () =>
  eve.mock.calls
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)))
    .filter((body) => typeof body.message === "string");

beforeEach(() => {
  vi.stubEnv("BOT_SESSION_SECRET", "s".repeat(32));
  vi.stubEnv("VERCEL_ENV", "");
  track.mockReset();
  eve.mockReset();
  eve.mockImplementation(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    return new Response(JSON.stringify(body.message ? { deliveryId: "d-1" } : { status: "idle" }));
  });
  vi.stubGlobal("fetch", (...a: unknown[]) => eve(...a));
  db = fakeDb({
    tables: {
      people: [{ id: PERSON, bot_id: BOT, status: "shown" }],
      agent_sessions: [
        {
          id: "a1",
          session_id: "s-chat",
          bot_id: BOT,
          user_id: USER,
          mode: "bot",
          runtime: "local",
        },
      ],
    },
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Save and Skip", () => {
  test("Save moves a shown person to saved and tells the bot once, by the person's id", async () => {
    expect(await decidePerson(owned(), "saved")).toEqual({ ok: true, told: true });
    expect(db.find("people", PERSON)?.status).toBe("saved");
    expect(told()).toEqual([
      { message: `I saved the person with id ${PERSON}.`, idempotencyKey: `saved:${PERSON}` },
    ]);
    expect(track).toHaveBeenCalledWith("person_saved", {}, USER);
  });

  test("Skip moves a shown person to skipped and tells the bot nothing", async () => {
    expect(await decidePerson(owned(), "skipped")).toEqual({ ok: true, told: false });
    expect(db.find("people", PERSON)?.status).toBe("skipped");
    expect(told()).toEqual([]);
  });

  test("a second press, or the other button after one, is stale", async () => {
    await decidePerson(owned(), "saved");
    eve.mockClear();
    expect(await decidePerson(owned(), "saved")).toEqual({ ok: false });
    expect(await decidePerson(owned(), "skipped")).toEqual({ ok: false });
    expect(db.find("people", PERSON)?.status).toBe("saved");
    expect(told()).toEqual([]);
  });

  test("while the bot waits on an approval it is not told, and the save stands", async () => {
    const waiting = owned({
      open_interactions: [{ id: "i-1", kind: "find_email", label: "Lookup" }],
    });
    expect(await decidePerson(waiting, "saved")).toEqual({ ok: true, told: false });
    expect(db.find("people", PERSON)?.status).toBe("saved");
    expect(told()).toEqual([]);
  });

  test("when Eve cannot be told the save still stands", async () => {
    eve.mockResolvedValue(new Response("{}", { status: 500 }));
    expect(await decidePerson(owned(), "saved")).toEqual({ ok: true, told: false });
    expect(db.find("people", PERSON)?.status).toBe("saved");
  });
});
