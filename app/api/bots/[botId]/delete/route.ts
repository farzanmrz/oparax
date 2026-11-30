import { NextResponse } from "next/server";
import { z } from "zod";
import { deleteBot } from "@/lib/mail/delete-bot";
import { routeBot } from "@/lib/owner";

type Params = { params: Promise<{ botId: string }> };

const bodySchema = z.object({ confirmName: z.string().max(200) }).strict();

/** Delete in the instructions panel: the bot leaves the roster now, its row once the inbox is gone. */
export async function POST(request: Request, { params }: Params) {
  const owned = await routeBot((await params).botId);
  if (owned instanceof NextResponse) return owned;
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });

  if (!(await deleteBot(owned.bot, body.data.confirmName))) {
    return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
