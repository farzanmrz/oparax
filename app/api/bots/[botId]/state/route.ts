import { NextResponse } from "next/server";
import { readBotState } from "@/lib/bots/state";
import { routeBot } from "@/lib/owner";

type Params = { params: Promise<{ botId: string }> };

/** Everything the chat's cards and side panel show, asked for while the chat is open (S7). */
export async function GET(_request: Request, { params }: Params) {
  const owned = await routeBot((await params).botId);
  if (owned instanceof NextResponse) return owned;
  return NextResponse.json(await readBotState(owned), {
    headers: { "cache-control": "no-store" },
  });
}
