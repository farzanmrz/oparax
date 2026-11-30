import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { verifyWebhook } = await import("@/lib/mail/agentmail");

const KEY = Buffer.from("a test signing key of enough length");
const SECRET = `whsec_${KEY.toString("base64")}`;
const NOW = new Date("2026-11-29T12:00:00Z");
const BODY = JSON.stringify({ event_type: "message.received", message: { message_id: "m1" } });

function headers(body: string, options: { id?: string | null; at?: number; sign?: string } = {}) {
  const id = options.id === undefined ? "msg_2abc" : options.id;
  const at = String(options.at ?? Math.floor(NOW.getTime() / 1000));
  const signature = createHmac("sha256", KEY)
    .update(`${id}.${at}.${options.sign ?? body}`)
    .digest("base64");
  const out = new Headers({ "svix-timestamp": at, "svix-signature": `v1,${signature}` });
  if (id !== null) out.set("svix-id", id);
  return out;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("AGENTMAIL_WEBHOOK_SECRET", SECRET);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("webhook signature", () => {
  test("a correct signature over the raw body passes", () => {
    expect(verifyWebhook(BODY, headers(BODY))).toBe(true);
  });

  test("one of several signatures may be the right one", () => {
    const good = headers(BODY);
    good.set(
      "svix-signature",
      `v1,${Buffer.alloc(32).toString("base64")} ${good.get("svix-signature")}`,
    );
    expect(verifyWebhook(BODY, good)).toBe(true);
  });

  test("a changed body fails", () => {
    expect(verifyWebhook(`${BODY} `, headers(BODY))).toBe(false);
  });

  test("a timestamp more than 5 minutes away fails", () => {
    const stale = Math.floor(NOW.getTime() / 1000) - 301;
    expect(verifyWebhook(BODY, headers(BODY, { at: stale }))).toBe(false);
  });

  test("a missing header fails", () => {
    expect(verifyWebhook(BODY, headers(BODY, { id: null }))).toBe(false);
    const unsigned = headers(BODY);
    unsigned.delete("svix-signature");
    expect(verifyWebhook(BODY, unsigned)).toBe(false);
  });

  test("a signature of another version scheme fails", () => {
    const other = headers(BODY);
    other.set("svix-signature", other.get("svix-signature")?.replace("v1,", "v2,") ?? "");
    expect(verifyWebhook(BODY, other)).toBe(false);
  });

  test("an unset secret throws instead of passing", () => {
    vi.stubEnv("AGENTMAIL_WEBHOOK_SECRET", "");
    expect(() => verifyWebhook(BODY, headers(BODY))).toThrow();
  });
});
