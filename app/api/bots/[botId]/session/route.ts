import { NextResponse } from "next/server";
import { ensureSession, sessionTicket } from "@/lib/agent/session";
import { reportServerException } from "@/lib/observability/posthog-server";
import { routeBot } from "@/lib/owner";

type Params = { params: Promise<{ botId: string }> };

/** The bot chat's Eve session in this runtime and a bearer for its stream and messages. */
export async function POST(_request: Request, { params }: Params) {
  const owned = await routeBot((await params).botId);
  if (owned instanceof NextResponse) return owned;
  if (owned.bot.deleting_at) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }
  try {
    const row = await ensureSession({ userId: owned.user.id, botId: owned.bot.id, mode: "bot" });
    return NextResponse.json(sessionTicket(row), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    reportServerException(error, { tags: { area: "session" }, distinctId: owned.user.id });
    return NextResponse.json({ ok: false, error: "unavailable" }, { status: 503 });
  }
}
