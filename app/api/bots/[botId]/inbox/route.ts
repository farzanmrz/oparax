import { NextResponse } from "next/server";
import { z } from "zod";
import { createBotInbox } from "@/lib/mail/inbox";
import { routeBot } from "@/lib/owner";

type Params = { params: Promise<{ botId: string }> };

const bodySchema = z.object({ local: z.string().max(200) }).strict();

/** The email name card's Create inbox press: the bot's permanent address (S10). */
export async function POST(request: Request, { params }: Params) {
  const owned = await routeBot((await params).botId);
  if (owned instanceof NextResponse) return owned;
  if (owned.bot.deleting_at) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });

  const result = await createBotInbox(owned.bot, body.data.local);
  return NextResponse.json(result, { status: result.ok ? 200 : 409 });
}
