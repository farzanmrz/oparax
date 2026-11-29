import { NextResponse } from "next/server";
import { z } from "zod";
import { decidePerson, routePerson } from "@/lib/people/decide";

type Params = { params: Promise<{ botId: string; personId: string }> };

const bodySchema = z.object({}).strict();

/** Skip on a person's card. */
export async function POST(request: Request, context: Params) {
  const owned = await routePerson(context);
  if (owned instanceof NextResponse) return owned;
  if (!bodySchema.safeParse(await request.json().catch(() => null)).success) {
    return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });
  }
  const result = await decidePerson(owned, "skipped");
  if (!result.ok) return NextResponse.json({ ok: false, error: "stale" }, { status: 409 });
  return NextResponse.json(result);
}
