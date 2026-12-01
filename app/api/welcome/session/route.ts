import { NextResponse } from "next/server";
import { ensureSession, sessionTicket } from "@/lib/agent/session";
import { checkBot } from "@/lib/guards/bot";
import { reportServerException } from "@/lib/observability/posthog-server";
import { routeUser } from "@/lib/owner";

/** The business memory conversation's Eve session in this runtime, and its bearer. */
export async function POST(request: Request) {
  const verdict = await checkBot(request);
  if (verdict.isBot) return NextResponse.json({ ok: false, error: "invalid" }, { status: 403 });
  const owner = await routeUser();
  if (owner instanceof NextResponse) return owner;
  try {
    const fresh = new URL(request.url).searchParams.get("fresh") === "1";
    const row = await ensureSession(
      { userId: owner.user.id, botId: null, mode: "memory" },
      { fresh },
    );
    return NextResponse.json(sessionTicket(row), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    reportServerException(error, { tags: { area: "session" }, distinctId: owner.user.id });
    return NextResponse.json({ ok: false, error: "unavailable" }, { status: 503 });
  }
}
