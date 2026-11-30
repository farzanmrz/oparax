import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb } from "../fakes/db";

let db: FakeDb;
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));

const { memoryPatchSchema, readMemory, saveMemory } = await import("@/lib/memory/memory");

const USER = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-29T12:00:00Z"));
  db = fakeDb();
  // sb_ensure_account inserts the account row on first need.
  db.on("sb_ensure_account", (args) => {
    if (!db.rows("accounts").some((row) => row.user_id === args.p_user)) {
      db.rows("accounts").push({
        user_id: args.p_user,
        memory: {},
        memory_version: 0,
        memory_done_at: null,
      });
    }
    return null;
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("what a memory field may hold", () => {
  test.each([
    ["sells", 3000],
    ["buyers", 2500],
    ["proof", 3500],
    ["voice", 2500],
  ])("%s holds %s characters and refuses one more", (field, limit) => {
    expect(memoryPatchSchema.safeParse({ [field]: "x".repeat(limit) }).success).toBe(true);
    expect(memoryPatchSchema.safeParse({ [field]: "x".repeat(limit + 1) }).success).toBe(false);
  });

  test.each([
    "-----BEGIN RSA PRIVATE KEY-----\nMIIE",
    "our key is sk_live_abcdefghijklmnop1234",
    "sb_secret_abcdefghijklmnopqrst",
    "ghp_abcdefghijklmnopqrstuvwxyz",
    `Authorization: Bearer ${"a".repeat(30)}`,
    "bell\u0007character",
  ])("a credential or control character is refused: %s", (value) => {
    expect(memoryPatchSchema.safeParse({ sells: value }).success).toBe(false);
  });

  test("a short bearer word is ordinary text", () => {
    expect(memoryPatchSchema.safeParse({ sells: "Bearer bonds for funds" }).success).toBe(true);
  });

  test("Windows line ends are made plain and the value trimmed", () => {
    expect(memoryPatchSchema.parse({ sells: "  a\r\nb\rc  " })).toEqual({ sells: "a\nb\nc" });
  });

  test("an unknown field is refused", () => {
    expect(memoryPatchSchema.safeParse({ sells: "x", secret: "y" }).success).toBe(false);
  });
});

describe("saving", () => {
  test("an invalid patch or version is invalid and nothing is written", async () => {
    expect(await saveMemory(USER, { sells: "sk_live_abcdefghijklmnop1234" }, 0)).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(await saveMemory(USER, { sells: "ok" }, -1)).toEqual({ ok: false, error: "invalid" });
    expect(db.rows("accounts")).toEqual([]);
  });

  test("two saves against one version give one success and one stale", async () => {
    const results = await Promise.all([
      saveMemory(USER, { sells: "first tab" }, 0),
      saveMemory(USER, { sells: "second tab" }, 0),
    ]);
    expect(results.filter((r) => r.ok)).toEqual([{ ok: true, version: 1 }]);
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, error: "stale" }]);
    expect((await readMemory(USER)).version).toBe(1);
  });

  test("a save at an old version is stale", async () => {
    await saveMemory(USER, { sells: "a" }, 0);
    expect(await saveMemory(USER, { sells: "b" }, 0)).toEqual({ ok: false, error: "stale" });
    expect((await readMemory(USER)).memory.sells).toBe("a");
  });

  test("memory is done the first time sells and buyers are both present", async () => {
    await saveMemory(USER, { sells: "Delivery software" }, 0);
    expect((await readMemory(USER)).doneAt).toBeNull();
    await saveMemory(USER, { buyers: "Regional grocers" }, 1);
    const done = (await readMemory(USER)).doneAt;
    expect(done).toBe("2026-11-29T12:00:00.000Z");
    vi.setSystemTime(new Date("2026-11-30T12:00:00Z"));
    await saveMemory(USER, { buyers: "" }, 2);
    expect((await readMemory(USER)).doneAt).toBe(done);
  });

  test("an account with no row reads as empty at version 0", async () => {
    expect(await readMemory(USER)).toEqual({
      memory: { sells: "", buyers: "", proof: "", voice: "" },
      version: 0,
      doneAt: null,
    });
  });
});
