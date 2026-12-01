import { vi } from "vitest";

// A stand-in for Google's token endpoint and the Gmail API, installed as the global fetch, so no
// test reaches the network. It keeps one mailbox: messages with their headers, labels and
// threads, and answers the few calls lib/mail/gmail.ts makes.

export type FakeMessage = {
  id: string;
  threadId: string;
  labelIds: string[];
  internalDate: string;
  headers: Record<string, string>;
  text: string;
};

type Answer = { status: number; body: unknown };

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** The headers and body of a raw message as `messages.send` received it. */
export function parseRaw(raw: string): { headers: Record<string, string>; text: string } {
  const message = Buffer.from(raw, "base64url").toString("utf8");
  const [head, ...rest] = message.split("\r\n\r\n");
  const headers: Record<string, string> = {};
  for (const line of head.split("\r\n")) {
    const at = line.indexOf(":");
    headers[line.slice(0, at)] = line.slice(at + 1).trim();
  }
  const text = Buffer.from(rest.join("\r\n\r\n").replace(/\r\n/g, ""), "base64")
    .toString("utf8")
    .replace(/\r\n/g, "\n");
  return { headers, text };
}

export function fakeGoogle(options: { now?: () => number } = {}) {
  const now = options.now ?? (() => Date.now());
  const messages = new Map<string, FakeMessage>();
  const sent: { raw: string; threadId?: string; headers: Record<string, string>; text: string }[] =
    [];
  const calls: string[] = [];
  let tokenAnswer: Answer = { status: 200, body: { access_token: "access-1", expires_in: 3599 } };
  let sendAnswer: Answer | null = null;
  let count = 0;

  const view = (message: FakeMessage, format: string) => ({
    id: message.id,
    threadId: message.threadId,
    labelIds: message.labelIds,
    internalDate: message.internalDate,
    ...(format === "minimal"
      ? {}
      : {
          payload: {
            mimeType: "text/plain",
            headers: Object.entries(message.headers).map(([name, value]) => ({ name, value })),
            body: { data: Buffer.from(message.text).toString("base64url") },
          },
        }),
  });

  /** The few search operators lib/mail/provider.ts uses, over the sent mail. */
  function search(q: string): FakeMessage[] {
    const terms = q.split(/\s+/);
    return [...messages.values()]
      .filter((message) => message.labelIds.includes("SENT"))
      .filter((message) =>
        terms.every((term) => {
          const [key, ...value] = term.split(":");
          const arg = value.join(":");
          if (key === "in") return arg === "sent";
          if (key === "rfc822msgid") return message.headers["Message-ID"] === `<${arg}>`;
          if (key === "to") return (message.headers.To ?? "").toLowerCase().includes(arg);
          if (key === "after") return Number(message.internalDate) / 1000 >= Number(arg);
          throw new Error(`fake google: search term ${term} is not supported`);
        }),
      );
  }

  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    calls.push(`${method} ${url.host}${url.pathname}${url.search}`);
    if (url.href === "https://oauth2.googleapis.com/token") {
      return json(tokenAnswer.status, tokenAnswer.body);
    }
    if (url.href === "https://oauth2.googleapis.com/revoke") return json(200, {});
    if (url.host !== "gmail.googleapis.com") throw new Error(`fake google: unexpected ${url}`);
    const path = url.pathname.replace("/gmail/v1/users/me/", "");
    if (method === "POST" && path === "messages/send") {
      if (sendAnswer) return json(sendAnswer.status, sendAnswer.body);
      const body = JSON.parse(String(init?.body)) as { raw: string; threadId?: string };
      const parsed = parseRaw(body.raw);
      sent.push({ ...body, ...parsed });
      count += 1;
      const message: FakeMessage = {
        id: `gm-${count}`,
        threadId: body.threadId ?? `gt-${count}`,
        labelIds: ["SENT"],
        internalDate: String(now()),
        headers: parsed.headers,
        text: parsed.text,
      };
      messages.set(message.id, message);
      return json(200, { id: message.id, threadId: message.threadId, labelIds: ["SENT"] });
    }
    const thread = /^threads\/([^/]+)$/.exec(path);
    if (method === "GET" && thread) {
      const id = decodeURIComponent(thread[1]);
      const inThread = [...messages.values()].filter((message) => message.threadId === id);
      if (inThread.length === 0) return json(404, { error: { status: "NOT_FOUND" } });
      // Google documents only ids and labels for a thread read in minimal form, so no time here.
      const minimal = inThread.map(({ id, threadId, labelIds }) => ({ id, threadId, labelIds }));
      return json(200, { id, messages: minimal });
    }
    const one = /^messages\/([^/]+)$/.exec(path);
    if (method === "GET" && one) {
      const message = messages.get(decodeURIComponent(one[1]));
      if (!message) return json(404, { error: { status: "NOT_FOUND" } });
      return json(200, view(message, url.searchParams.get("format") ?? "full"));
    }
    if (method === "GET" && path === "messages") {
      const found = search(url.searchParams.get("q") ?? "");
      return json(200, { messages: found.map(({ id, threadId }) => ({ id, threadId })) });
    }
    throw new Error(`fake google: unexpected ${method} ${url}`);
  });

  return {
    fetch,
    calls,
    sent,
    messages,
    /** A message already in the mailbox, such as a reply in one of the bot's threads. */
    add(message: Partial<FakeMessage> & { id: string; threadId: string }) {
      messages.set(message.id, {
        labelIds: ["INBOX"],
        internalDate: String(now()),
        headers: {},
        text: "",
        ...message,
      });
    },
    /** The token endpoint's next answers, such as `{ error: "invalid_grant" }` with 400. */
    answerToken(status: number, body: unknown) {
      tokenAnswer = { status, body };
    },
    /** Every send answers this instead of sending. */
    answerSend(status: number, body: unknown) {
      sendAnswer = { status, body };
    },
  };
}
