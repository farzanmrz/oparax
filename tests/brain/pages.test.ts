import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeDb, fakeDb } from "../fakes/db";

let db: FakeDb;
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.client }));

const { pageKey, pageText, recordPageText } = await import("@/lib/agent/pages");

const BOT = "33333333-3333-4333-8333-333333333333";
const NOW = new Date("2026-11-29T12:00:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  db = fakeDb();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("one spelling per page", () => {
  test.each([
    ["https://WWW.Acme.com/team/#jane", "https://acme.com/team"],
    ["https://acme.com/team/", "https://acme.com/team"],
    ["https://acme.com/", "https://acme.com"],
    ["https://acme.com/search?q=jane#top", "https://acme.com/search?q=jane"],
    ["https://www.linkedin.com/in/JaneDoe?trk=feed#x", "https://linkedin.com/in/JaneDoe"],
    ["https://uk.linkedin.com/in/jane/?utm=1", "https://uk.linkedin.com/in/jane"],
  ])("%s keys as %s", (raw, key) => {
    expect(pageKey(raw)).toBe(key);
  });

  test("a trailing slash before a query is the same page", () => {
    expect(pageKey("https://acme.com/team/?page=2")).toBe(pageKey("https://acme.com/team?page=2"));
    expect(pageKey("https://acme.com/?q=1")).toBe(pageKey("https://acme.com?q=1"));
  });

  test("text that is not an address has no key", () => {
    expect(pageKey("not a url")).toBeNull();
  });
});

describe("the page store", () => {
  test("text written under one spelling is read under another", async () => {
    await recordPageText(BOT, "https://www.acme.com/team/", "Jane Doe, CEO", "fetch");
    expect(await pageText(BOT, "https://acme.com/team#x")).toBe("Jane Doe, CEO");
  });

  test("another bot's reading is not this bot's", async () => {
    await recordPageText(BOT, "https://acme.com/team", "Jane Doe, CEO", "fetch");
    expect(
      await pageText("99999999-9999-4999-8999-999999999999", "https://acme.com/team"),
    ).toBeNull();
  });

  test("a row older than 7 days reads as nothing", async () => {
    db.rows("page_reads").push({
      bot_id: BOT,
      url: "https://acme.com/team",
      text: "old",
      source: "fetch",
      read_at: daysAgo(8),
    });
    expect(await pageText(BOT, "https://acme.com/team")).toBeNull();
  });

  test("a LinkedIn page counts only as read on the computer", async () => {
    db.rows("page_reads").push(
      {
        bot_id: BOT,
        url: "https://linkedin.com/in/jane",
        text: "fetched",
        source: "fetch",
        read_at: daysAgo(1),
      },
      {
        bot_id: BOT,
        url: "https://linkedin.com/in/bob",
        text: "on the computer",
        source: "computer",
        read_at: daysAgo(1),
      },
    );
    expect(await pageText(BOT, "https://www.linkedin.com/in/jane")).toBeNull();
    expect(await pageText(BOT, "https://www.linkedin.com/in/bob?trk=x")).toBe("on the computer");
  });

  test("writing a page prunes this bot's rows past 7 days", async () => {
    db.rows("page_reads").push({
      bot_id: BOT,
      url: "https://old.com",
      text: "old",
      source: "fetch",
      read_at: daysAgo(9),
    });
    await recordPageText(BOT, "https://acme.com", "new", "fetch");
    expect(db.rows("page_reads").map((row) => row.url)).toEqual(["https://acme.com"]);
  });
});
