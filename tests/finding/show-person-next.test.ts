import { beforeEach, describe, expect, test, vi } from "vitest";

const showPerson = vi.fn();
vi.mock("@/lib/agent/ctx", () => ({
  modeOf: () => "bot",
  botOf: async () => ({ userId: "u", bot: { id: "b", user_id: "u" }, mode: "bot" }),
}));
vi.mock("@/lib/analytics/events", () => ({ track: () => {} }));
vi.mock("@/lib/agent/pages", () => ({
  pageText: async () => ({
    url: "https://acme.com/team",
    text: "Jane Doe, Head of Sourcing at Acme",
  }),
  recordPageText: async () => {},
}));
vi.mock("@/lib/research/evidence", () => ({
  checkEvidence: () => ({ ok: true, quote: "Jane Doe, Head of Sourcing", email: null }),
}));
vi.mock("@/lib/people/people", () => ({ showPerson: (...a: unknown[]) => showPerson(...a) }));
vi.mock("@/lib/net/fetch-public", () => ({
  fetchPublic: async () => ({
    ok: true,
    finalUrl: "https://acme.com/team",
    title: "Team",
    text: "Jane Doe, Head of Sourcing at Acme",
    links: [],
  }),
}));

const module = await import("@/agent/tools/show_person");
type Tool = { description: string; execute: (input: unknown, ctx: unknown) => Promise<unknown> };
const tool = (module.default as unknown as Record<symbol, (ctx: unknown) => Tool>)[
  Symbol.for("eve.dynamic")
]({});

beforeEach(() => showPerson.mockReset().mockResolvedValue({ ok: true, id: "p1" }));

// The result once ended with "Wait for the owner to save or skip", and the bot obeyed it: it
// stopped after every person and asked for a go-ahead, even when told to find five.
describe("what the bot is told after it shows a person", () => {
  const input = {
    name: "Jane Doe",
    role: "Head of Sourcing",
    company: "Acme",
    sourceUrl: "https://acme.com/team",
    quote: "Jane Doe, Head of Sourcing",
  };

  test("it goes on to the next person and never waits for the owner", async () => {
    const answer = (await tool.execute(input, {})) as { card: string; text: string };
    expect(answer.card).toBe("person");
    expect(answer.text).toContain("go on to the next person now");
    expect(answer.text).toContain("People panel");
    expect(answer.text).not.toMatch(/Wait for the owner/);
  });

  test("the tool's own description says the same", () => {
    expect(tool.description).toContain("go straight on to the next person");
  });
});
