import "server-only";

import { z } from "zod";
import type { Mail, Message, Sent } from "@/lib/mail/agentmail";

// The only Gmail API client. It holds no token of its own: each call gets the access token the
// caller exchanged for this request, and every answer is schema-checked. Never logs a token.

const API = "https://gmail.googleapis.com/gmail/v1/users/me/";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
/** As the AgentMail client waits (lib/mail/agentmail.ts). */
const TIMEOUT_MS = 16_000;
/** Statuses that mean Google refused the call before it took effect. */
const DEFINITE = new Set([400, 403, 404]);
/**
 * The reasons Gmail gives for a 403 that is a sending or rate limit, not a refusal
 * (developers.google.com/workspace/gmail/api/guides/handle-errors).
 */
const LIMIT_REASONS = new Set([
  "dailyLimitExceeded",
  "userRateLimitExceeded",
  "rateLimitExceeded",
  "quotaExceeded",
]);
/** The most messages one sent-mail search reads back. */
const SEARCH_LIMIT = 20;

export const GMAIL_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.readonly",
] as const;

const errorSchema = z
  .object({
    error: z
      .object({
        status: z.string().max(200).optional(),
        errors: z.array(z.object({ reason: z.string().max(200).optional() }).loose()).optional(),
      })
      .loose(),
  })
  .loose();

const headerSchema = z.object({ name: z.string().max(1000), value: z.string() }).loose();
type Part = {
  mimeType?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string | null };
  parts?: Part[];
};
const partSchema: z.ZodType<Part> = z.lazy(() =>
  z
    .object({
      mimeType: z.string().max(200).optional(),
      headers: z.array(headerSchema).optional(),
      body: z.object({ data: z.string().nullish() }).loose().optional(),
      parts: z.array(partSchema).optional(),
    })
    .loose(),
);

const gmailMessageSchema = z
  .object({
    id: z.string().min(1).max(1000),
    threadId: z.string().min(1).max(1000),
    labelIds: z.array(z.string().max(200)).default([]),
    internalDate: z.string().regex(/^\d{1,16}$/),
    payload: partSchema.optional(),
  })
  .loose();
export type GmailMessage = z.infer<typeof gmailMessageSchema>;

const threadSchema = z
  .object({
    id: z.string().min(1).max(1000),
    messages: z
      .array(
        z
          .object({
            id: z.string().min(1).max(1000),
            labelIds: z.array(z.string().max(200)).default([]),
            internalDate: z.string().regex(/^\d{1,16}$/),
          })
          .loose(),
      )
      .default([]),
  })
  .loose();
export type GmailThread = z.infer<typeof threadSchema>;

const sentSchema = z
  .object({ id: z.string().min(1).max(1000), threadId: z.string().min(1).max(1000) })
  .loose();

const listSchema = z
  .object({
    messages: z
      .array(z.object({ id: z.string().min(1).max(1000), threadId: z.string().max(1000) }).loose())
      .default([]),
  })
  .loose();

const tokenSchema = z
  .object({ access_token: z.string().min(1).max(4000), expires_in: z.number().optional() })
  .loose();

const tokenErrorSchema = z.object({ error: z.string().max(200) }).loose();

async function call<T>(
  token: string,
  method: "GET" | "POST",
  path: string,
  schema: z.ZodType<T>,
  body?: unknown,
): Promise<Mail<T>> {
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  let response: Response;
  try {
    response = await fetch(new URL(path, API), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      // A redirect is never followed, so the token never reaches another host.
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { ok: false, kind: "unclear", status: 0, code: null };
  }
  const json: unknown = await response.json().catch(() => null);
  if (response.ok) {
    const parsed = schema.safeParse(json);
    return parsed.success
      ? { ok: true, value: parsed.data }
      : { ok: false, kind: "unclear", status: response.status, code: null };
  }
  const reasons = (errorSchema.safeParse(json).data?.error.errors ?? []).map((e) => e.reason);
  if (response.status === 429 || reasons.some((reason) => reason && LIMIT_REASONS.has(reason))) {
    return { ok: false, kind: "rate_limited", status: response.status, code: "limit_exceeded" };
  }
  // A 401 with a token exchanged moments ago: the owner took the access away.
  if (response.status === 401) {
    return { ok: false, kind: "definite", status: 401, code: "gmailReconnect" };
  }
  const kind = DEFINITE.has(response.status) ? "definite" : "unclear";
  return { ok: false, kind, status: response.status, code: reasons[0] ?? null };
}

/**
 * A refresh token for an access token, kept only by the caller for this request. "revoked" is
 * Google's `invalid_grant`: the grant is gone and only a new sign-in brings it back.
 */
export async function accessToken(
  refreshToken: string,
): Promise<{ ok: true; token: string } | { ok: false; error: "revoked" | "unclear" }> {
  const clientId = process.env.GOOGLE_GMAIL_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_GMAIL_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("gmail: GOOGLE_GMAIL_CLIENT_ID is not set");
  let response: Response;
  try {
    response = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { ok: false, error: "unclear" };
  }
  const json: unknown = await response.json().catch(() => null);
  if (response.ok) {
    const parsed = tokenSchema.safeParse(json);
    return parsed.success
      ? { ok: true, token: parsed.data.access_token }
      : { ok: false, error: "unclear" };
  }
  const code = tokenErrorSchema.safeParse(json).data?.error;
  return { ok: false, error: code === "invalid_grant" ? "revoked" : "unclear" };
}

/** Sends one raw RFC 2822 message, in `threadId` when it continues a thread. */
export async function sendRaw(token: string, raw: string, threadId?: string | null) {
  const answer = await call(token, "POST", "messages/send", sentSchema, {
    raw,
    ...(threadId ? { threadId } : {}),
  });
  return answer.ok
    ? ({
        ok: true,
        value: { message_id: answer.value.id, thread_id: answer.value.threadId },
      } as const)
    : answer;
}

export function getGmailMessage(
  token: string,
  id: string,
  format: "full" | "metadata" | "minimal",
) {
  const params = new URLSearchParams({ format });
  if (format === "metadata") {
    for (const name of ["Message-ID", "References", "Subject", "To", "X-Oparax-Attempt"]) {
      params.append("metadataHeaders", name);
    }
  }
  return call(token, "GET", `messages/${encodeURIComponent(id)}?${params}`, gmailMessageSchema);
}

/** One thread the bot started: its messages' ids, labels and times, without their content. */
export function getThread(token: string, id: string) {
  return call(token, "GET", `threads/${encodeURIComponent(id)}?format=minimal`, threadSchema);
}

/** The ids of the account's messages that match one search, newest first. */
export function searchMessages(token: string, q: string) {
  const params = new URLSearchParams({ q, maxResults: String(SEARCH_LIMIT) });
  return call(token, "GET", `messages?${params}`, listSchema);
}

/** A header's value, by name in any case. */
export function headerOf(message: GmailMessage, name: string): string | null {
  const lower = name.toLowerCase();
  return message.payload?.headers?.find((h) => h.name.toLowerCase() === lower)?.value ?? null;
}

function decode(data: string | null | undefined): string {
  return data ? Buffer.from(data, "base64url").toString("utf8") : "";
}

/** The first text/plain part, else the first text/html part with its tags removed. */
function bodyText(part: Part | undefined): string {
  const all: Part[] = [];
  const walk = (node: Part | undefined) => {
    if (!node) return;
    all.push(node);
    for (const child of node.parts ?? []) walk(child);
  };
  walk(part);
  const plain = all.find((node) => node.mimeType === "text/plain" && node.body?.data);
  if (plain) return decode(plain.body?.data).replace(/\r\n?/g, "\n");
  const html = all.find((node) => node.mimeType === "text/html" && node.body?.data);
  return decode(html?.body?.data)
    .replace(/<(br|\/p|\/div)\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

/** A reply's own words: the text before the quoted earlier message, when there is one. */
export function withoutQuote(text: string): string {
  const cuts = [/^On\s[\s\S]{0,300}?wrote:\s*$/m, /^>/m]
    .map((pattern) => text.search(pattern))
    .filter((index) => index > 0);
  const own = cuts.length > 0 ? text.slice(0, Math.min(...cuts)).trim() : text.trim();
  return own || text.trim();
}

/**
 * A Gmail message in the shape the ingest reads (lib/mail/agentmail.ts `Message`). Gmail's label
 * ids are lowercased, so SENT reads as "sent" and SPAM as "spam" as the ingest expects.
 */
export function toMessage(accountId: string, message: GmailMessage): Message {
  const headers: Record<string, string> = {};
  for (const header of message.payload?.headers ?? []) headers[header.name] = header.value;
  const text = bodyText(message.payload);
  const references = headerOf(message, "References");
  return {
    inbox_id: accountId,
    message_id: message.id,
    thread_id: message.threadId,
    labels: message.labelIds.map((label) => label.toLowerCase()),
    timestamp: new Date(Number(message.internalDate)).toISOString(),
    from: headerOf(message, "From") ?? "",
    to: (headerOf(message, "To") ?? "")
      .split(",")
      .map((to) => to.trim())
      .filter(Boolean),
    subject: headerOf(message, "Subject"),
    in_reply_to: headerOf(message, "In-Reply-To"),
    references: references ? references.split(/\s+/).filter(Boolean) : null,
    headers,
    text,
    extracted_text: withoutQuote(text),
  };
}

/** A header word in RFC 2047 form when it is not plain ASCII. */
function encodeWord(value: string): string {
  return /^[\x20-\x7e]*$/.test(value)
    ? value
    : `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

/** The sender as `"Name" <address>`, with nothing in the name that could break the header. */
function mailbox(name: string, address: string): string {
  const clean = name.replace(/[\r\n"\\<>]/g, "").trim();
  if (!clean) return `<${address}>`;
  return /^[\x20-\x7e]*$/.test(clean)
    ? `"${clean}" <${address}>`
    : `${encodeWord(clean)} <${address}>`;
}

export type Outgoing = {
  fromName: string;
  fromAddress: string;
  to: string;
  subject: string;
  text: string;
  messageId: string;
  attempt: string;
  inReplyTo: string | null;
  references: string | null;
};

/**
 * The raw message for `messages.send`, base64url as Gmail takes it: plain text, the body exactly as
 * approved (base64 transfer encoding keeps every character), nothing added to it.
 */
export function buildRaw(message: Outgoing): string {
  const oneLine = (value: string) => value.replace(/[\r\n]+/g, " ").trim();
  const lines = [
    `From: ${mailbox(message.fromName, oneLine(message.fromAddress))}`,
    `To: <${oneLine(message.to)}>`,
    `Subject: ${encodeWord(oneLine(message.subject))}`,
    `Message-ID: ${oneLine(message.messageId)}`,
    ...(message.inReplyTo ? [`In-Reply-To: ${oneLine(message.inReplyTo)}`] : []),
    ...(message.references ? [`References: ${oneLine(message.references)}`] : []),
    `X-Oparax-Attempt: ${oneLine(message.attempt)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
  ];
  const body = Buffer.from(message.text.replace(/\r?\n/g, "\r\n"), "utf8")
    .toString("base64")
    .replace(/.{1,76}/g, "$&\r\n");
  return Buffer.from(`${lines.join("\r\n")}\r\n\r\n${body}`, "utf8").toString("base64url");
}

/** The answer a `Sent` carries, for callers that settle a send found in the sent mail. */
export type Found = { sent: Sent; sentAt: string };
