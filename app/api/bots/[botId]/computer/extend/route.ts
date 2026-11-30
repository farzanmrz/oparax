import { NextResponse } from "next/server";
import { z } from "zod";
import { isRunning, previewToken, reachComputer } from "@/lib/computer/sandbox";
import { COMPUTER_EXTEND_MINUTES } from "@/lib/limits";
import { routeBot } from "@/lib/owner";

type Params = { params: Promise<{ botId: string }> };

const bodySchema = z.object({ epoch: z.number().int().min(0) });
const activitySchema = z.object({ lastInput: z.number() });

/**
 * Keeps a computer awake while the owner works on it. The page asks at most once a minute after
 * the owner typed or moved the pointer; the server checks that with the proxy's own record of the
 * last input it passed through, so an open tab alone never extends a computer.
 */
export async function POST(request: Request, { params }: Params) {
  const owned = await routeBot((await params).botId);
  if (owned instanceof NextResponse) return owned;
  if (owned.bot.deleting_at) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });

  const { data: row, error } = await owned.supabase
    .from("computers")
    .select("status, driver, epoch, granted_until, endpoint")
    .eq("bot_id", owned.bot.id)
    .maybeSingle();
  if (error) throw new Error(`computer extend: row read failed: ${error.message}`);
  if (!row || row.epoch !== body.data.epoch || row.driver !== "owner") {
    return NextResponse.json({ ok: false, error: "stale" }, { status: 409 });
  }
  if (!isRunning(row) || !row.endpoint?.startsWith("https://") || !row.granted_until) {
    return NextResponse.json({ ok: false, error: "computerAsleep" });
  }

  let lastInput = 0;
  try {
    const response = await fetch(`${row.endpoint}/activity`, {
      headers: {
        authorization: `Bearer ${previewToken(owned.bot.id, Date.parse(row.granted_until))}`,
      },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(2_000),
    });
    const parsed = activitySchema.safeParse(response.ok ? await response.json() : null);
    if (parsed.success) lastInput = parsed.data.lastInput;
  } catch {
    // An unreachable proxy reads as no input.
  }
  if (Date.now() - lastInput > COMPUTER_EXTEND_MINUTES * 60_000) {
    return NextResponse.json({ ok: true, extended: false });
  }
  const reached = await reachComputer(owned.bot);
  if (!reached.ok) return NextResponse.json({ ok: false, error: reached.error });
  if (reached.capped) return NextResponse.json({ ok: false, error: "capReached" });
  return NextResponse.json({ ok: true, extended: reached.extended });
}
