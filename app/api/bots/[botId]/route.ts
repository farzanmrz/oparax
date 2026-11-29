import { NextResponse } from "next/server";
import { botPatchSchema, updateBot } from "@/lib/bots/write";
import { routeBot } from "@/lib/owner";

type Params = { params: Promise<{ botId: string }> };

/** The instructions panel's save: name, instructions, trust and sender name. */
export async function PATCH(request: Request, { params }: Params) {
  const owned = await routeBot((await params).botId);
  if (owned instanceof NextResponse) return owned;
  if (owned.bot.deleting_at) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }

  const body = botPatchSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });
  const bot = await updateBot(owned.bot, body.data);
  return NextResponse.json({
    ok: true,
    bot: {
      name: bot.name,
      instructions: bot.instructions,
      trust: bot.trust,
      senderName: bot.sender_name,
    },
  });
}
