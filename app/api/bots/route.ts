import { NextResponse } from "next/server";
import { createBot } from "@/lib/bots/write";
import { checkBot } from "@/lib/guards/bot";
import { routeUser } from "@/lib/owner";

/** The + button: answers the bot already in setup, or a new one while a bot place is free. */
export async function POST(request: Request) {
  const verdict = await checkBot(request);
  if (verdict.isBot) return NextResponse.json({ ok: false, error: "invalid" }, { status: 403 });
  const owner = await routeUser();
  if (owner instanceof NextResponse) return owner;

  const result = await createBot(owner.user.id);
  if (result.ok) return NextResponse.json(result);
  return NextResponse.json(result, { status: result.error === "botLimit" ? 409 : 400 });
}
