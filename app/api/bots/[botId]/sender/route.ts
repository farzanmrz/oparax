import { NextResponse } from "next/server";
import { z } from "zod";
import { accountIdSchema, attachMailAccount } from "@/lib/mail/gmail-accounts";
import { routeBot } from "@/lib/owner";

type Params = { params: Promise<{ botId: string }> };

const bodySchema = z.object({ accountId: accountIdSchema }).strict();

/** The last setup step's Gmail choice: the bot sends from this connected account. */
export async function POST(request: Request, { params }: Params) {
  const owned = await routeBot((await params).botId);
  if (owned instanceof NextResponse) return owned;
  if (owned.bot.deleting_at) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });

  const result = await attachMailAccount(owned, body.data.accountId);
  return NextResponse.json(result, { status: result.ok ? 200 : 409 });
}
