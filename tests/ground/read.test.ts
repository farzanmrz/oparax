import { describe, expect, test } from "vitest";
import { fakeDb } from "../fakes/db";

const { listBots } = await import("@/lib/bots/read");

const bot = (id: string, patch: Record<string, unknown> = {}) => ({
  id,
  name: `Bot ${id}`,
  tone: "teal",
  state_line: "",
  open_interactions: [],
  deleting_at: null,
  created_at: `2026-11-2${id}T00:00:00Z`,
  ...patch,
});

describe("the roster", () => {
  test("marks a bot waiting on an approval, a draft, or a timed follow-up that went wrong", async () => {
    const rls = fakeDb({
      tables: {
        bots: [
          bot("1", { open_interactions: [{ id: "i", kind: "find_email", label: "Lookup" }] }),
          bot("2"),
          bot("3"),
          bot("4"),
          bot("5"),
        ],
        emails: [
          { bot_id: "2", status: "draft", origin: "turn" },
          { bot_id: "3", status: "failed", origin: "timer" },
          { bot_id: "4", status: "failed", origin: "turn" },
          { bot_id: "5", status: "sent", origin: "timer" },
        ],
      },
    });
    const roster = await listBots(rls.client as never);
    expect(roster.map((row) => [row.id, row.waiting])).toEqual([
      ["1", true],
      ["2", true],
      ["3", true],
      ["4", false],
      ["5", false],
    ]);
  });

  test("a deleting bot is absent and the rest come oldest first", async () => {
    const rls = fakeDb({
      tables: {
        bots: [bot("3"), bot("1"), bot("2", { deleting_at: "2026-11-29T00:00:00Z" })],
        emails: [],
      },
    });
    expect((await listBots(rls.client as never)).map((row) => row.id)).toEqual(["1", "3"]);
  });
});
