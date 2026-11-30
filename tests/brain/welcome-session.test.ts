import { beforeEach, describe, expect, test, vi } from "vitest";

const checkBot = vi.fn();
const ensureSession = vi.fn();

vi.mock("@/lib/guards/bot", () => ({ checkBot: (...a: unknown[]) => checkBot(...a) }));
vi.mock("@/lib/agent/session", () => ({
  ensureSession: (...a: unknown[]) => ensureSession(...a),
  sessionTicket: () => ({ sessionId: "s", bearer: "b", expiresAt: 0 }),
}));
vi.mock("@/lib/observability/posthog-server", () => ({ reportServerException: () => {} }));
vi.mock("@/lib/owner", () => ({ routeUser: async () => ({ user: { id: "u" } }) }));

const { POST } = await import("@/app/api/welcome/session/route");
const call = () => POST(new Request("http://x/", { method: "POST" }));

beforeEach(() => {
  checkBot.mockReset();
  ensureSession.mockReset().mockResolvedValue({});
});

describe("the first setup chat's session", () => {
  test("automated traffic is refused and no session is made", async () => {
    checkBot.mockResolvedValue({ isBot: true });
    const answer = await call();
    expect(answer.status).toBe(403);
    expect(await answer.json()).toEqual({ ok: false, error: "invalid" });
    expect(ensureSession).not.toHaveBeenCalled();
  });

  test("a person gets the memory session", async () => {
    checkBot.mockResolvedValue({ isBot: false });
    expect((await call()).status).toBe(200);
    expect(ensureSession).toHaveBeenCalledWith(
      { userId: "u", botId: null, mode: "memory" },
      { fresh: false },
    );
  });
});
