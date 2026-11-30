import { NextResponse } from "next/server";
import { z } from "zod";
import { track } from "@/lib/analytics/events";
import { memoryPatchSchema, readMemory, saveMemory } from "@/lib/memory/memory";
import { routeUser } from "@/lib/owner";

const bodySchema = z
  .object({ patch: memoryPatchSchema, expectedVersion: z.number().int().nonnegative() })
  .strict();

export async function PUT(request: Request) {
  const owner = await routeUser();
  if (owner instanceof NextResponse) return owner;

  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });

  const result = await saveMemory(owner.user.id, body.data.patch, body.data.expectedVersion);
  if (result.ok) {
    track("memory_saved", { source: "typed" }, owner.user.id);
    return NextResponse.json({ ok: true, version: result.version });
  }
  if (result.error === "stale") {
    const latest = await readMemory(owner.user.id);
    return NextResponse.json(
      { ok: false, error: "stale", memory: latest.memory, version: latest.version },
      { status: 409 },
    );
  }
  return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });
}
