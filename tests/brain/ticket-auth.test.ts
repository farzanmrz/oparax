import { describe, expect, test } from "vitest";
import { createOperationOf, ticketAdmits } from "@/lib/agent/ticket-auth";

const base = {
  uid: "11111111-1111-4111-8111-111111111111",
  botId: "33333333-3333-4333-8333-333333333333",
  mode: "bot" as const,
  exp: 0,
};
const create = { ...base, scope: "create" as const, operationId: "op-1" };
const session = { ...base, scope: "session" as const, sessionId: "sess-A" };
const end = { ...base, scope: "end" as const, sessionId: "sess-A" };

describe("create ticket", () => {
  test("admits only the session-create request carrying its own operation id", () => {
    expect(ticketAdmits(create, "POST", "/eve/v1/session", "op-1")).toBe(true);
    expect(ticketAdmits(create, "POST", "/eve/v1/session", "op-2")).toBe(false);
    expect(ticketAdmits(create, "POST", "/eve/v1/session", null)).toBe(false);
    expect(ticketAdmits(create, "GET", "/eve/v1/session", "op-1")).toBe(false);
    expect(ticketAdmits(create, "POST", "/eve/v1/session/sess-A", "op-1")).toBe(false);
  });

  test("a create body carrying anything besides the operation id names no operation", () => {
    expect(createOperationOf({ operationId: "op-1" })).toBe("op-1");
    expect(createOperationOf({ operationId: "op-1", history: [] })).toBeNull();
    expect(createOperationOf({ operationId: 1 })).toBeNull();
    expect(createOperationOf(null)).toBeNull();
    expect(createOperationOf("op-1")).toBeNull();
  });
});

describe("session ticket", () => {
  test("admits its own session's stream and messages", () => {
    expect(ticketAdmits(session, "GET", "/eve/v1/session/sess-A/stream", null)).toBe(true);
    expect(ticketAdmits(session, "POST", "/eve/v1/session/sess-A", null)).toBe(true);
  });

  test("refuses another session, its end call and other methods", () => {
    expect(ticketAdmits(session, "GET", "/eve/v1/session/sess-B/stream", null)).toBe(false);
    expect(ticketAdmits(session, "POST", "/eve/v1/session/sess-B", null)).toBe(false);
    expect(ticketAdmits(session, "POST", "/eve/v1/session/sess-A/end", null)).toBe(false);
    expect(ticketAdmits(session, "DELETE", "/eve/v1/session/sess-A", null)).toBe(false);
    expect(ticketAdmits(session, "POST", "/eve/v1/session", null)).toBe(false);
  });

  test("admits Stop for its own session only", () => {
    expect(ticketAdmits(session, "POST", "/eve/v1/session/sess-A/cancel", null)).toBe(true);
    expect(ticketAdmits(session, "POST", "/eve/v1/session/sess-B/cancel", null)).toBe(false);
    expect(ticketAdmits(session, "GET", "/eve/v1/session/sess-A/cancel", null)).toBe(false);
    expect(ticketAdmits(end, "POST", "/eve/v1/session/sess-A/cancel", null)).toBe(false);
  });

  test("a session ticket without a session admits nothing", () => {
    const bare = { ...base, scope: "session" as const };
    expect(ticketAdmits(bare, "POST", "/eve/v1/session/", null)).toBe(false);
  });
});

describe("end ticket", () => {
  test("admits only its own session's end call", () => {
    expect(ticketAdmits(end, "POST", "/eve/v1/session/sess-A/end", null)).toBe(true);
    expect(ticketAdmits(end, "POST", "/eve/v1/session/sess-B/end", null)).toBe(false);
    expect(ticketAdmits(end, "POST", "/eve/v1/session/sess-A", null)).toBe(false);
    expect(ticketAdmits(end, "GET", "/eve/v1/session/sess-A/stream", null)).toBe(false);
  });
});
