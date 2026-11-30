// The numbers of shared.md section 3, each with its source. Every prompt, route and job reads its
// number from here, so a change is made once.

/** Owner, November 29: "For now 3 agentmails across everyone is fine". */
export const MAX_BOTS_TOTAL = 3;
/** Assistant's default (decision 18): dollars per account per UTC day. */
export const DAILY_CAP_USD = 3;
/** Assistant's default (decision 18). */
export const COMPUTER_IDLE_MINUTES = 15;
/** cogs.md section 2: 4 GB at $0.0212 per GB-hour plus 2 processors at $0.128 an hour. */
export const COMPUTER_BOUND_USD_PER_HOUR = 0.34;
/** Assistant's default (decision 25). */
export const PREVIEW_SECONDS = 3;
/** Assistant's default (decision 19). */
export const FOLLOW_UP_DAYS = 3;
/** Assistant's default (decision 19). */
export const MAX_FOLLOW_UPS = 1;
/** Assistant's default (decision 19). */
export const FIRST_EMAILS_PER_BOT_PER_DAY = 20;
/** Assistant's default (decision 17). */
export const LINKEDIN_PROFILES_PER_DAY = 40;
/** cogs.md section 1: the most one Parallel search through the Gateway can cost. */
export const SEARCH_USD = 0.015;
/** Assistant's default: time left under which a bot's tool call extends a running computer. */
export const COMPUTER_EXTEND_MINUTES = 5;
/** Assistant's default: the longest one browser command may run, a page load and its settling included. */
export const COMMAND_SECONDS = 90;
/** Assistant's default: the longest a login fill may hold the computer. */
export const FILL_SECONDS = 60;
/** Assistant's default: wait before a timed follow-up that produced nothing is tried again. */
export const TIMER_RETRY_HOURS = 6;
/** Assistant's default: tries before a follow-up with no email written is cancelled as failed. */
export const MAX_TIMER_TRIES = 3;
/** Owner: "to simplify its 4.7 grok everywhere for now"; in the Gateway catalog November 29. */
export const MODEL_ID = "spacexai/grok-4.7";
/** Assistant's default: how often the scheduled tick runs. */
export const JOB_MINUTES = 5;
/** Assistant's default: how often an open, idle chat asks for state. */
export const IDLE_POLL_SECONDS = 30;
/**
 * Assistant's default: a RocketReach lookup claimed this long ago with no id stored was cut off
 * between its claim and RocketReach's answer. Longer than any function may run (800 seconds).
 */
export const LOOKUP_STALE_SECONDS = 900;
/** Assistant's default: an older reply the bot already answered is shown cut to this many characters. */
export const ANSWERED_REPLY_CHARS = 300;
/**
 * Assistant's default: the newest emails and the newest received messages a bot's chat loads (the
 * API answers at most 1000 rows; drafts, failed and unconfirmed emails always load beside these).
 */
export const STATE_ROWS = 300;
/**
 * Assistant's default: the newest chat messages shown from the database before the bot's session
 * carries the conversation itself (the API answers at most 1000 rows).
 */
export const HISTORY_ROWS = 300;
/**
 * Assistant's default: the most ids one read asks for by name, so a long list of people is read in
 * several requests and no request grows past what an address can carry.
 */
export const IDS_PER_READ = 100;
/** Assistant's default: after this a `creating` inbox is looked up, not re-created. */
export const INBOX_STALE_SECONDS = 120;
/** Assistant's default. */
export const PAGE_READ_DAYS = 7;
/**
 * Assistant's default: a Gmail thread is read for replies while one of the bot's emails in it was
 * sent this many days ago or less, or while its follow-up still waits (Gmail has no push here).
 */
export const GMAIL_WATCH_DAYS = 7;
/**
 * Assistant's default: a Gmail send in doubt that the sent mail does not show is waited for this
 * long after its claim before it counts as not sent. Gmail takes no idempotency key, so a send in
 * doubt is never repeated, only looked up.
 */
export const GMAIL_SENT_SETTLE_MINUTES = 15;
/** Assistant's default: how long a started Gmail connect may take to come back. */
export const GMAIL_CONNECT_MINUTES = 10;
/** Carried from origin/main:lib/eve-bridge.mjs. */
export const TICKET_MINUTES = 15;
/** Carried from origin/main:lib/agent-desktop.mjs:7. */
export const VIEW_GRANT_SECONDS = 90;
/** Carried from origin/main:lib/agent-desktop.mjs:8. */
export const VIEW_SESSION_MINUTES = 15;
/** Carried from origin/main:lib/outreach-send.mjs. */
export const SENDING_STALE_SECONDS = 120;
/** Carried from origin/main:lib/custom-skills.mjs. */
export const INSTRUCTIONS_MAX = 4000;
/** Carried from origin/main:lib/campaign-drafts.mjs. */
export const EMAIL_LIMITS = { subject: 180, body: 3500 } as const;

/** cogs.md section 1: Grok 4.7 dollars per million tokens, by context size. */
export const MODEL_PRICES = {
  tierTokens: 200_000,
  low: { input: 2, output: 6, cachedRead: 0.5 },
  high: { input: 4, output: 12, cachedRead: 1 },
} as const;
