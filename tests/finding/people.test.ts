import { beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb } from "../fakes/db";

let db: FakeDb;
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));

const { showPerson } = await import("@/lib/people/people");

const BOT = {
  id: "33333333-3333-4333-8333-333333333333",
  user_id: "11111111-1111-4111-8111-111111111111",
};
const evidence = {
  label: "Team page",
  url: "https://acme.com/team",
  quote: "Jane Doe, CEO of Acme",
};
const jane = { name: "Jane Doe", role: "CEO", company: "Acme", profileUrl: null, evidence };

beforeEach(() => {
  db = fakeDb({
    defaults: { people: () => ({ email: null, email_source: null, email_state: "unknown" }) },
    unique: { people: [(a, b) => a.bot_id === b.bot_id && a.identity === b.identity] },
  });
});

describe("showing a person again", () => {
  test("an address the new evidence no longer supports is dropped", async () => {
    await showPerson(BOT, { ...jane, email: "jane.doe@acme.com" });
    await showPerson(BOT, { ...jane, email: null });
    expect(db.rows("people")).toEqual([
      expect.objectContaining({
        status: "shown",
        email: null,
        email_source: null,
        email_state: "unknown",
      }),
    ]);
  });

  test("an address RocketReach found is kept", async () => {
    await showPerson(BOT, { ...jane, email: null });
    Object.assign(db.rows("people")[0], {
      email: "jane@acme.com",
      email_source: "rocketreach",
      email_state: "found",
    });
    await showPerson(BOT, { ...jane, email: null });
    expect(db.rows("people")[0]).toMatchObject({
      email: "jane@acme.com",
      email_source: "rocketreach",
    });
  });

  test("a saved person keeps everything and is not shown again", async () => {
    await showPerson(BOT, { ...jane, email: "jane.doe@acme.com" });
    db.rows("people")[0].status = "saved";
    expect(await showPerson(BOT, { ...jane, email: null })).toEqual({ ok: false, status: "saved" });
    expect(db.rows("people")[0].email).toBe("jane.doe@acme.com");
  });
});
