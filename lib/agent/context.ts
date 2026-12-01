import "server-only";

import {
  FIRST_EMAIL_OUT,
  newestAndWaiting,
  readByIds,
  WAITING_EMAILS,
  WAITING_FOLLOW_UPS,
  WAITING_PEOPLE,
} from "@/lib/bots/rows";
import {
  ANSWERED_REPLY_CHARS,
  DAILY_CAP_USD,
  FIRST_EMAILS_PER_BOT_PER_DAY,
  FOLLOW_UP_DAYS,
  LINKEDIN_PROFILES_PER_DAY,
  MAX_FOLLOW_UPS,
  STATE_ROWS,
} from "@/lib/limits";
import { providerId } from "@/lib/mail/ingest";
import { readMemory } from "@/lib/memory/memory";
import { createAdminClient } from "@/lib/supabase/admin";
import { overCap } from "@/lib/usage/ledger";

const PERSON_COLUMNS = "id, name, role, company, status, email_state, lookup_state, created_at";
const EMAIL_COLUMNS =
  "id, person_id, kind, status, held, to_address, subject, sent_at, created_at, in_reply_to";

// What the bot knows, as two system instructions outside the stored history (shared.md S12).
// Every field sits in a data tag from the shared prompt's <trust> list; text is escaped once, here.

function esc(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** A data tag: short values as attributes, text inside. */
function tag(name: string, attrs: Record<string, string | number | null | undefined>, text = "") {
  const attributes = Object.entries(attrs)
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .map(([key, value]) => ` ${key}="${esc(String(value))}"`)
    .join("");
  return text ? `<${name}${attributes}>${esc(text)}</${name}>` : `<${name}${attributes} />`;
}

function startOfUtcDay(): string {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  ).toISOString();
}

function fail(what: string, error: { message: string } | null): never {
  throw new Error(`context: ${what} read failed: ${error?.message ?? "no data"}`);
}

/** The stable part: business memory, the bot itself, and what is connected. */
export async function accountContext(userId: string, botId: string): Promise<string> {
  const admin = createAdminClient();
  const [memory, bot, account, logins, grants] = await Promise.all([
    readMemory(userId),
    admin
      .from("bots")
      .select("name, email_address, trust, sender_name")
      .eq("id", botId)
      .eq("user_id", userId)
      .single(),
    admin.from("accounts").select("rocketreach_state").eq("user_id", userId).maybeSingle(),
    admin
      .from("vault_logins")
      .select("id, site, label, version")
      .eq("user_id", userId)
      .order("site"),
    admin.from("vault_grants").select("login_id").eq("bot_id", botId).eq("user_id", userId),
  ]);
  if (bot.error) fail("bot", bot.error);
  if (account.error) fail("account", account.error);
  if (logins.error) fail("logins", logins.error);
  if (grants.error) fail("grants", grants.error);

  const allowed = new Set(grants.data.map((grant) => grant.login_id));
  const lines = [
    "<account>",
    tag("memory", { field: "sells" }, memory.memory.sells),
    tag("memory", { field: "buyers" }, memory.memory.buyers),
    tag("memory", { field: "proof" }, memory.memory.proof),
    tag("memory", { field: "voice" }, memory.memory.voice),
    tag("bot", {
      name: bot.data.name,
      address: bot.data.email_address ?? "none yet",
      sender: bot.data.sender_name,
      trust: bot.data.trust,
    }),
    tag("connected", {
      service: "rocketreach",
      state: account.data?.rocketreach_state ?? "none",
    }),
    ...logins.data.map((login) =>
      tag("login", {
        id: login.id,
        site: login.site,
        label: login.label,
        version: login.version,
        allowed: allowed.has(login.id) ? "always" : "ask",
      }),
    ),
    "</account>",
  ];
  return lines.join("\n");
}

type Person = {
  id: string;
  name: string;
  role: string;
  company: string;
  status: string;
  email_state: string;
  lookup_state: string;
};

function personLines(
  botId: string,
  people: Person[],
  emails: {
    id: string;
    person_id: string;
    kind: string;
    status: string;
    held: string | null;
    to_address: string;
    subject: string;
    sent_at: string | null;
    created_at: string;
    in_reply_to: string | null;
  }[],
  replies: {
    id: string;
    ref: string;
    person_id: string | null;
    from_address: string;
    kind: string;
    received_at: string;
    text: string;
  }[],
  // The emails that decide which replies are answered; the listed ones unless the caller lists
  // fewer than the person has.
  answering: { in_reply_to: string | null; status: string }[] = emails,
): string[] {
  // A reply is answered once an email (not discarded or failed) is written in reply to it.
  const answered = new Set(
    answering
      .filter((email) => email.in_reply_to && email.status !== "failed")
      .map((email) => email.in_reply_to),
  );
  return people.flatMap((person) => {
    // Newest first. The newest and every unanswered one are shown whole, so "Draft a reply" on any
    // of them has its text; older answered ones are cut short.
    const theirs = replies.filter((reply) => reply.person_id === person.id);
    return [
      tag("person", {
        id: person.id,
        status: person.status,
        email_state: person.email_state,
        lookup: person.lookup_state,
        name: person.name,
        role: person.role,
        company: person.company,
      }),
      ...emails
        .filter((email) => email.person_id === person.id)
        .map((email) =>
          tag(
            "email",
            {
              id: email.id,
              person: person.id,
              kind: email.kind,
              status: email.status,
              held: email.held,
              to: email.to_address,
              written: email.created_at.slice(0, 10),
              sent: email.sent_at?.slice(0, 10),
            },
            email.subject,
          ),
        ),
      ...theirs.map((reply, index) => {
        const whole = index === 0 || !answered.has(providerId(botId, reply.id));
        return tag(
          "reply",
          {
            ref: reply.ref,
            person: person.id,
            kind: reply.kind,
            from: reply.from_address,
            received: reply.received_at.slice(0, 10),
          },
          whole || reply.text.length <= ANSWERED_REPLY_CHARS
            ? reply.text
            : `${reply.text.slice(0, ANSWERED_REPLY_CHARS)}...`,
        );
      }),
    ];
  });
}

async function limitsLine(userId: string, botId: string): Promise<string> {
  const { count, error } = await createAdminClient()
    .from("emails")
    .select("id", { count: "exact", head: true })
    .eq("bot_id", botId)
    .eq("kind", "first")
    .in("status", ["sending", "sent", "unconfirmed"])
    .gte("claimed_at", startOfUtcDay());
  if (error) fail("emails today", error);
  return tag("limits", {
    first_emails_left_today: Math.max(0, FIRST_EMAILS_PER_BOT_PER_DAY - (count ?? 0)),
    follow_ups_per_first_email: MAX_FOLLOW_UPS,
    follow_up_after_days: FOLLOW_UP_DAYS,
    linkedin_profiles_per_day: LINKEDIN_PROFILES_PER_DAY,
    spend_cap_usd_per_day: DAILY_CAP_USD,
    spend_cap_reached: (await overCap(userId)) ? "yes" : "no",
  });
}

/** The changing part for a bot's chat: its people, their emails and replies, and today's limits. */
export async function recordsContext(userId: string, botId: string): Promise<string> {
  const admin = createAdminClient();
  // The newest people and emails, so a long-used bot knows its new ones; the people, emails and
  // follow-ups still waiting load whatever their age (lib/bots/rows.ts).
  const [people, waitingPeople, emails, waitingEmails, replies, followUps, limits] =
    await Promise.all([
      admin
        .from("people")
        .select(PERSON_COLUMNS)
        .eq("bot_id", botId)
        .eq("user_id", userId)
        .neq("status", "skipped")
        .order("created_at", { ascending: false })
        .limit(STATE_ROWS),
      admin
        .from("people")
        .select(`${PERSON_COLUMNS}, out:emails!left(id)`)
        .eq("bot_id", botId)
        .eq("user_id", userId)
        .in("status", WAITING_PEOPLE)
        .eq("out.kind", "first")
        .in("out.status", FIRST_EMAIL_OUT)
        .is("out", null),
      admin
        .from("emails")
        .select(EMAIL_COLUMNS)
        .eq("bot_id", botId)
        .eq("user_id", userId)
        .neq("status", "discarded")
        .order("created_at", { ascending: false })
        .limit(STATE_ROWS),
      admin
        .from("emails")
        .select(EMAIL_COLUMNS)
        .eq("bot_id", botId)
        .eq("user_id", userId)
        .in("status", WAITING_EMAILS),
      admin
        .from("inbound_messages")
        .select("id, ref, person_id, from_address, kind, received_at, text")
        .eq("bot_id", botId)
        .eq("user_id", userId)
        // Only replies: a later bounce or other message never hides what the person wrote.
        .eq("kind", "reply")
        .order("received_at", { ascending: false }),
      admin
        .from("follow_ups")
        .select("id, email_id, person_id, due_at, status")
        .eq("bot_id", botId)
        .eq("user_id", userId)
        .in("status", WAITING_FOLLOW_UPS),
      limitsLine(userId, botId),
    ]);
  if (people.error) fail("people", people.error);
  if (waitingPeople.error) fail("waiting people", waitingPeople.error);
  if (emails.error) fail("emails", emails.error);
  if (waitingEmails.error) fail("waiting emails", waitingEmails.error);
  if (replies.error) fail("replies", replies.error);
  if (followUps.error) fail("follow-ups", followUps.error);

  // The people the waiting emails, follow-ups and loaded replies name load too, so a reply from an
  // older contact keeps its person.
  const loaded = new Set([...people.data, ...waitingPeople.data].map((person) => person.id));
  const named = [
    ...new Set(
      [...waitingEmails.data, ...followUps.data, ...replies.data]
        .map((row) => row.person_id)
        .filter((id): id is string => id !== null && !loaded.has(id)),
    ),
  ];
  const { data: namedPeople, error: namedError } = await readByIds(named, (batch) =>
    admin
      .from("people")
      .select(PERSON_COLUMNS)
      .eq("bot_id", botId)
      .eq("user_id", userId)
      .in("id", batch),
  );
  if (namedError) fail("named people", namedError);
  const allPeople = newestAndWaiting(
    [people.data, waitingPeople.data, namedPeople],
    (person) => person.id,
    (person) => person.created_at,
  );
  // A loaded person whose first email is older than the newest emails gets it too, so a person
  // already emailed never looks never contacted.
  const covered = new Set(
    [...emails.data, ...waitingEmails.data]
      .filter((email) => email.kind === "first")
      .map((email) => email.person_id),
  );
  const { data: firstEmails, error: firstError } = await readByIds(
    allPeople.map((person) => person.id).filter((id) => !covered.has(id)),
    (batch) =>
      admin
        .from("emails")
        .select(EMAIL_COLUMNS)
        .eq("bot_id", botId)
        .eq("user_id", userId)
        .eq("kind", "first")
        .neq("status", "discarded")
        .in("person_id", batch),
  );
  if (firstError) fail("first emails", firstError);
  const allEmails = newestAndWaiting(
    [emails.data, waitingEmails.data, firstEmails],
    (email) => email.id,
    (email) => email.created_at,
  );

  return [
    "<records>",
    ...personLines(botId, allPeople, allEmails, replies.data),
    ...followUps.data.map((followUp) =>
      tag("follow_up", {
        id: followUp.id,
        email: followUp.email_id,
        person: followUp.person_id,
        due: followUp.due_at.slice(0, 10),
        status: followUp.status,
      }),
    ),
    limits,
    "</records>",
  ].join("\n");
}

/** A timer session sees only the person, the first email and that person's replies. */
export async function timerContext(userId: string, sessionId: string): Promise<string | null> {
  const admin = createAdminClient();
  const { data: row, error } = await admin
    .from("agent_sessions")
    .select("follow_up_id")
    .eq("session_id", sessionId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) fail("timer session", error);
  if (!row?.follow_up_id) return null;
  const { data: followUp, error: followUpError } = await admin
    .from("follow_ups")
    .select("email_id, person_id, due_at, status, bot_id")
    .eq("id", row.follow_up_id)
    .eq("user_id", userId)
    .single();
  if (followUpError) fail("follow-up", followUpError);

  const [person, email, replies, answering] = await Promise.all([
    admin
      .from("people")
      .select("id, name, role, company, status, email_state, lookup_state")
      .eq("id", followUp.person_id)
      .single(),
    admin
      .from("emails")
      .select(
        "id, person_id, kind, status, held, to_address, subject, body, sent_at, created_at, in_reply_to",
      )
      .eq("id", followUp.email_id)
      .single(),
    // Only this bot's replies: a bounce or other message is never read as what the person wrote.
    admin
      .from("inbound_messages")
      .select("id, ref, person_id, from_address, kind, received_at, text")
      .eq("person_id", followUp.person_id)
      .eq("bot_id", followUp.bot_id)
      .eq("user_id", userId)
      .eq("kind", "reply")
      .order("received_at", { ascending: false }),
    // Every live email to the person decides which replies are answered; only the first is shown.
    admin
      .from("emails")
      .select("in_reply_to, status")
      .eq("person_id", followUp.person_id)
      .eq("bot_id", followUp.bot_id)
      .eq("user_id", userId)
      .neq("status", "discarded"),
  ]);
  if (person.error) fail("person", person.error);
  if (email.error) fail("first email", email.error);
  if (replies.error) fail("replies", replies.error);
  if (answering.error) fail("person emails", answering.error);

  return [
    "<records>",
    ...personLines(followUp.bot_id, [person.data], [email.data], replies.data, answering.data),
    tag("first_email_body", { email: email.data.id }, email.data.body),
    tag("follow_up", {
      id: row.follow_up_id,
      email: followUp.email_id,
      person: followUp.person_id,
      due: followUp.due_at.slice(0, 10),
      status: followUp.status,
    }),
    await limitsLine(userId, followUp.bot_id),
    "</records>",
  ].join("\n");
}
