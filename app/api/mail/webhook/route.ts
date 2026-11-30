import { NextResponse } from "next/server";
import { z } from "zod";
import { messageSchema, verifyWebhook } from "@/lib/mail/agentmail";
import { bounceSchema, ingestBounce, ingestMessage } from "@/lib/mail/ingest";

const eventSchema = z.discriminatedUnion("event_type", [
  z.object({ event_type: z.literal("message.received"), message: messageSchema }).loose(),
  z.object({ event_type: z.literal("message.bounced"), bounce: bounceSchema }).loose(),
]);

/** AgentMail's webhook: the signature over the raw body first, then the event. */
export async function POST(request: Request) {
  const raw = await request.text();
  if (!verifyWebhook(raw, request.headers)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });
  }
  // Other subscribed events are acknowledged so they are not retried.
  const event = eventSchema.safeParse(json);
  if (!event.success) return new NextResponse(null, { status: 204 });

  // A failure answers 500, so AgentMail delivers the event again; a repeat is a no-op.
  if (event.data.event_type === "message.received") await ingestMessage(event.data.message);
  else await ingestBounce(event.data.bounce);
  return new NextResponse(null, { status: 204 });
}
