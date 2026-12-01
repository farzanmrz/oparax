import type { TicketClaims } from "@/lib/agent/ticket";

/** The route below Eve's mount, whatever prefix the host serves it under. */
function eveRoute(pathname: string): string {
  const at = pathname.indexOf("/eve/v1/");
  return at >= 0 ? pathname.slice(at + "/eve/v1".length) : pathname;
}

/** The operation id a session-create body carries, when that is all it carries. */
export function createOperationOf(body: unknown): string | null {
  if (typeof body !== "object" || body === null || Object.keys(body).length !== 1) return null;
  if (!("operationId" in body) || typeof body.operationId !== "string") return null;
  return body.operationId;
}

/** Whether a verified ticket admits exactly this request (shared.md S6). */
export function ticketAdmits(
  claims: TicketClaims,
  method: string,
  pathname: string,
  bodyOperationId: string | null,
): boolean {
  const route = eveRoute(pathname);
  const session = claims.sessionId ? `/session/${encodeURIComponent(claims.sessionId)}` : null;
  if (claims.scope === "create") {
    return (
      method === "POST" &&
      route === "/session" &&
      !!claims.operationId &&
      bodyOperationId === claims.operationId
    );
  }
  if (claims.scope === "session" && session) {
    return (
      (method === "GET" && route === `${session}/stream`) ||
      (method === "POST" && route === session) ||
      // The chat's Stop button.
      (method === "POST" && route === `${session}/cancel`)
    );
  }
  if (claims.scope === "end" && session) {
    return method === "POST" && route === `${session}/end`;
  }
  return false;
}
