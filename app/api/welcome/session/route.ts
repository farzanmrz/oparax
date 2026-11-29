import { NextResponse } from "next/server";
import { ensureSession, sessionTicket } from "@/lib/agent/session";
import { reportServerException } from "@/lib/observability/posthog-server";
import { routeUser } from "@/lib/owner";

/** The business memory conversation's Eve session in this runtime, and its bearer. */
export async function POST() {
  const owner = await routeUser();
  if (owner instanceof NextResponse) return owner;
  try {
    const row = await ensureSession({ userId: owner.user.id, botId: null, mode: "memory" });
    return NextResponse.json(sessionTicket(row), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    reportServerException(error, { tags: { area: "session" }, distinctId: owner.user.id });
    return NextResponse.json({ ok: false, error: "unavailable" }, { status: 503 });
  }
}
