import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

// The only AgentMail client: Oparax's own key, no customer key, every answer schema-checked.

const BASE = "https://api.agentmail.to/v0/";
/** Carried from origin/main:lib/agentmail.mjs. */
const TIMEOUT_MS = 16_000;
/** Statuses that mean AgentMail definitely refused the call (origin/main:lib/agentmail.mjs). */
const DEFINITE = new Set([400, 401, 403, 404, 422]);
/** AgentMail's documented webhook tolerance (docs.agentmail.to/webhook-verification). */
const WEBHOOK_TOLERANCE_SECONDS = 300;
/** The largest page AgentMail serves for a filtered list (docs.agentmail.to, list messages). */
const PAGE_LIMIT = 100;

/**
 * A call's outcome: the checked value, or a failure with its status and AgentMail's stable error
 * code. `definite` means the call did not take effect; `unclear` (a timeout, a 409, a 5xx, an
 * answer that fails its schema) does not say.
 */
export type Mail<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      kind: "definite" | "rate_limited" | "unclear";
      status: number;
      code: string | null;
    };

// Errors carry `code` to branch on; `name` keeps older values (docs.agentmail.to/errors).
const errorSchema = z
  .object({ code: z.string().max(200).optional(), name: z.string().max(200).optional() })
  .loose();

const inboxSchema = z
  .object({
    inbox_id: z.string().min(1).max(500),
    email: z.string().min(3).max(320),
    display_name: z.string().max(500).nullish(),
    client_id: z.string().max(500).nullish(),
  })
  .loose();
export type Inbox = z.infer<typeof inboxSchema>;

const sentSchema = z
  .object({ message_id: z.string().min(1).max(1000), thread_id: z.string().min(1).max(1000) })
  .loose();
export type Sent = z.infer<typeof sentSchema>;

const messageItemSchema = z
  .object({
    inbox_id: z.string().min(1).max(500),
    message_id: z.string().min(1).max(1000),
    thread_id: z.string().min(1).max(1000),
    labels: z.array(z.string()),
    timestamp: z.string().min(1),
    from: z.string().max(1000),
    to: z.array(z.string()).nullish(),
    subject: z.string().nullish(),
    in_reply_to: z.string().nullish(),
    references: z.array(z.string()).nullish(),
    headers: z.record(z.string(), z.string()).nullish(),
  })
  .loose();
export type MessageItem = z.infer<typeof messageItemSchema>;

export const messageSchema = messageItemSchema
  .extend({ text: z.string().nullish(), extracted_text: z.string().nullish() })
  .loose();
export type Message = z.infer<typeof messageSchema>;

const messagePageSchema = z
  .object({ messages: z.array(messageItemSchema), next_page_token: z.string().nullish() })
  .loose();

const inboxPageSchema = z
  .object({ inboxes: z.array(inboxSchema), next_page_token: z.string().nullish() })
  .loose();

async function call<T>(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  schema: z.ZodType<T>,
  options: { body?: unknown; idempotencyKey?: string } = {},
): Promise<Mail<T>> {
  const key = process.env.AGENTMAIL_API_KEY;
  if (!key) throw new Error("agentmail: AGENTMAIL_API_KEY is not set");
  const headers: Record<string, string> = { authorization: `Bearer ${key}` };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.idempotencyKey) headers["idempotency-key"] = options.idempotencyKey;

  let response: Response;
  try {
    response = await fetch(new URL(path, BASE), {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: "no-store",
      // A redirect is never followed, so the key never reaches another host.
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { ok: false, kind: "unclear", status: 0, code: null };
  }
  const text = await response.text().catch(() => "");
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (response.ok) {
    const parsed = schema.safeParse(json);
    return parsed.success
      ? { ok: true, value: parsed.data }
      : { ok: false, kind: "unclear", status: response.status, code: null };
  }
  const error = errorSchema.safeParse(json).data;
  const code = error?.code ?? error?.name ?? null;
  const kind =
    response.status === 429
      ? "rate_limited"
      : DEFINITE.has(response.status)
        ? "definite"
        : "unclear";
  return { ok: false, kind, status: response.status, code };
}

const at = (...parts: string[]) => parts.map(encodeURIComponent).join("/");
const empty = z.unknown();

/** Creates the bot's inbox; a repeat with the same client id answers the existing inbox. */
export function createInbox(input: { username: string; displayName: string; clientId: string }) {
  return call("POST", "inboxes", inboxSchema, {
    body: { username: input.username, display_name: input.displayName, client_id: input.clientId },
  });
}

/** AgentMail has no lookup by client id, so the inboxes are listed page by page. */
export async function findInboxByClientId(clientId: string): Promise<Mail<Inbox | null>> {
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({ limit: String(PAGE_LIMIT) });
    if (pageToken) params.set("page_token", pageToken);
    const page = await call("GET", `inboxes?${params}`, inboxPageSchema);
    if (!page.ok) return page;
    const found = page.value.inboxes.find((inbox) => inbox.client_id === clientId);
    if (found) return { ok: true, value: found };
    pageToken = page.value.next_page_token ?? undefined;
  } while (pageToken);
  return { ok: true, value: null };
}

/** A gone inbox answers 404; one being deleted answers 409 `resource_deleting`. */
export function getInbox(inboxId: string) {
  return call("GET", at("inboxes", inboxId), inboxSchema);
}

/** Answers 202 and deletes in the background; 409 `cannot_delete` while it has its own keys. */
export function deleteInbox(inboxId: string) {
  return call("DELETE", at("inboxes", inboxId), empty);
}

export function updateDisplayName(inboxId: string, displayName: string) {
  return call("PATCH", at("inboxes", inboxId), inboxSchema, {
    body: { display_name: displayName },
  });
}

type Outgoing = { subject: string; text: string; headers: Record<string, string> };

/** A first email. The idempotency key makes a repeat answer the original message. */
export function sendMessage(inboxId: string, message: Outgoing & { to: string }, key: string) {
  return call("POST", `${at("inboxes", inboxId)}/messages/send`, sentSchema, {
    body: {
      to: [message.to],
      subject: message.subject,
      text: message.text,
      headers: message.headers,
    },
    idempotencyKey: key,
  });
}

/** An email in an existing thread, answering `messageId`; AgentMail sets its subject. */
export function replyToMessage(
  inboxId: string,
  messageId: string,
  message: Omit<Outgoing, "subject"> & { to: string },
  key: string,
) {
  return call("POST", `${at("inboxes", inboxId, "messages", messageId)}/reply`, sentSchema, {
    body: { to: [message.to], text: message.text, headers: message.headers },
    idempotencyKey: key,
  });
}

/** One page of an inbox's messages, newest first. */
export function listMessages(
  inboxId: string,
  query: { labels: string[]; after?: string; pageToken?: string },
) {
  const params = new URLSearchParams({ limit: String(PAGE_LIMIT) });
  for (const label of query.labels) params.append("labels", label);
  if (query.after) params.set("after", query.after);
  if (query.pageToken) params.set("page_token", query.pageToken);
  return call("GET", `${at("inboxes", inboxId)}/messages?${params}`, messagePageSchema);
}

export function getMessage(inboxId: string, messageId: string) {
  return call("GET", at("inboxes", inboxId, "messages", messageId), messageSchema);
}

/**
 * AgentMail signs webhooks with Svix: HMAC-SHA256 under the base64 secret after `whsec_`, over
 * `id.timestamp.body`, sent as space-separated `v1,<base64>` entries.
 */
export function verifyWebhook(raw: string, headers: Headers): boolean {
  const secret = process.env.AGENTMAIL_WEBHOOK_SECRET;
  if (!secret) throw new Error("agentmail: AGENTMAIL_WEBHOOK_SECRET is not set");
  const id = headers.get("svix-id");
  const timestamp = headers.get("svix-timestamp");
  const signatures = headers.get("svix-signature");
  if (!id || !timestamp || !signatures || !/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > WEBHOOK_TOLERANCE_SECONDS) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${raw}`).digest();
  return signatures.split(" ").some((entry) => {
    const [version, value] = entry.split(",");
    if (version !== "v1" || !value) return false;
    const given = Buffer.from(value, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}
