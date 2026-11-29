import { after, NextResponse } from "next/server";
import { processDue } from "@/lib/followups/due";
import { routeUser } from "@/lib/owner";

/**
 * Posted once when a chat opens: the signed-in person's due follow-ups, even with no tick (S11).
 * The answer comes at once and the work runs after it; each follow-up's own claim keeps this and
 * the tick from both starting it.
 */
export async function POST() {
  const owner = await routeUser();
  if (owner instanceof NextResponse) return owner;
  const userId = owner.user.id;
  after(() => processDue({ userId }));
  return new NextResponse(null, { status: 204 });
}
