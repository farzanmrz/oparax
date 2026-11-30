import "server-only";

import { runtimeKey } from "@/lib/agent/ticket";
import {
  FIRST_EMAIL_OUT,
  newestAndWaiting,
  readByIds,
  WAITING_EMAILS,
  WAITING_FOLLOW_UPS,
  WAITING_PEOPLE,
} from "@/lib/bots/rows";
import {
  FIRST_EMAILS_PER_BOT_PER_DAY,
  HISTORY_ROWS,
  MAX_BOTS_TOTAL,
  STATE_ROWS,
} from "@/lib/limits";
import type { OwnedBot } from "@/lib/owner";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/database.types";
import { overCap } from "@/lib/usage/ledger";

export type OpenInteraction = { id: string; kind: string; label: string };
export type Evidence = { label: string; url: string; quote: string };

/** Everything a chat card and the side panel show for one bot (shared.md S7). */
export type BotState = {
  bot: {
    id: string;
    name: string;
    tone: "teal" | "blue";
    instructions: string;
    setupState: "who" | "where" | "send" | "done";
    trust: "ask" | "auto";
    senderName: string | null;
    emailAddress: string | null;
    inboxState: string;
    /** Set when the bot sends from one of the owner's Gmail accounts instead of its own inbox. */
    mailAccountId: string | null;
    state: "idle" | "working";
    stateLine: string;
    openInteractions: OpenInteraction[];
    deleting: boolean;
  };
  skills: { id: string; name: string; description: string; enabled: boolean }[];
  logins: { id: string; site: string; label: string; version: number; allowed: boolean }[];
  /** The owner's connected Gmail accounts, offered at the last setup step. */
  mailAccounts: { id: string; address: string; state: string }[];
  computer: { asleep: boolean; status: string; driver: string; epoch: number } | null;
  people: {
    id: string;
    name: string;
    role: string;
    company: string;
    evidence: Evidence[];
    status: string;
    emailState: string;
    lookupState: string;
  }[];
  emails: {
    id: string;
    personId: string;
    kind: string;
    origin: string;
    to: string;
    subject: string;
    body: string;
    version: number;
    status: string;
    held: string | null;
    error: string | null;
    sentAt: string | null;
  }[];
  replies: {
    ref: string;
    personId: string | null;
    from: string;
    subject: string;
    text: string;
    kind: string;
    receivedAt: string;
    seenAt: string | null;
  }[];
  followUps: {
    id: string;
    emailId: string;
    dueAt: string;
    status: string;
    cancelReason: string | null;
  }[];
  history: { role: "owner" | "bot"; text: string }[];
  limits: { emailsLeftToday: number; capReached: boolean; slotsLeft: number };
};

function list<T>(value: Json, check: (item: unknown) => item is T): T[] {
  return Array.isArray(value) ? (value as unknown[]).filter(check) : [];
}

function isInteraction(item: unknown): item is OpenInteraction {
  return (
    typeof item === "object" &&
    item !== null &&
    typeof (item as OpenInteraction).id === "string" &&
    typeof (item as OpenInteraction).kind === "string" &&
    typeof (item as OpenInteraction).label === "string"
  );
}

function isEvidence(item: unknown): item is Evidence {
  return (
    typeof item === "object" &&
    item !== null &&
    typeof (item as Evidence).label === "string" &&
    typeof (item as Evidence).url === "string" &&
    typeof (item as Evidence).quote === "string"
  );
}

function fail(what: string, error: { message: string } | null): never {
  throw new Error(`state: ${what} read failed: ${error?.message ?? "no data"}`);
}

function startOfUtcDay(): string {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  ).toISOString();
}

const EMAIL_COLUMNS =
  "id, person_id, kind, origin, to_address, subject, body, version, status, held, error, sent_at, created_at";
const PERSON_COLUMNS =
  "id, name, role, company, evidence, status, email_state, lookup_state, created_at";
const INBOUND_COLUMNS = "ref, person_id, from_address, subject, text, kind, received_at, seen_at";
const FOLLOW_UP_COLUMNS = "id, person_id, email_id, due_at, status, cancel_reason, created_at";
/** The received messages the chat shows. */
const SHOWN_KINDS = ["reply", "bounce"];

/**
 * Owner-readable tables through the caller's RLS client; server-only tables through the admin
 * client filtered by the proven user and bot.
 */
export async function readBotState({ user, supabase, bot }: OwnedBot): Promise<BotState> {
  const admin = createAdminClient();
  const [
    skills,
    links,
    logins,
    grants,
    computer,
    people,
    waitingPeople,
    emails,
    openEmails,
    replies,
    unseenReplies,
    followUps,
    waitingFollowUps,
    session,
    sentToday,
    slots,
    mailAccounts,
    capReached,
  ] = await Promise.all([
    supabase.from("skills").select("id, name, description").order("name"),
    supabase.from("bot_skills").select("skill_id").eq("bot_id", bot.id),
    supabase.from("vault_logins").select("id, site, label, version").order("site"),
    supabase.from("vault_grants").select("login_id").eq("bot_id", bot.id),
    supabase
      .from("computers")
      .select("status, driver, epoch, granted_until")
      .eq("bot_id", bot.id)
      .maybeSingle(),
    // The newest people, emails, messages and follow-ups, so a long-used bot's new ones always
    // load; the rows still waiting on someone load whatever their age (lib/bots/rows.ts).
    supabase
      .from("people")
      .select(PERSON_COLUMNS)
      .eq("bot_id", bot.id)
      .order("created_at", { ascending: false })
      .limit(STATE_ROWS),
    supabase
      .from("people")
      .select(`${PERSON_COLUMNS}, out:emails!left(id)`)
      .eq("bot_id", bot.id)
      .in("status", WAITING_PEOPLE)
      .eq("out.kind", "first")
      .in("out.status", FIRST_EMAIL_OUT)
      .is("out", null),
    supabase
      .from("emails")
      .select(EMAIL_COLUMNS)
      .eq("bot_id", bot.id)
      .neq("status", "discarded")
      .order("created_at", { ascending: false })
      .limit(STATE_ROWS),
    supabase.from("emails").select(EMAIL_COLUMNS).eq("bot_id", bot.id).in("status", WAITING_EMAILS),
    admin
      .from("inbound_messages")
      .select(INBOUND_COLUMNS)
      .eq("bot_id", bot.id)
      .eq("user_id", user.id)
      .in("kind", SHOWN_KINDS)
      .order("received_at", { ascending: false })
      .limit(STATE_ROWS),
    admin
      .from("inbound_messages")
      .select(INBOUND_COLUMNS)
      .eq("bot_id", bot.id)
      .eq("user_id", user.id)
      .in("kind", SHOWN_KINDS)
      .is("seen_at", null),
    supabase
      .from("follow_ups")
      .select(FOLLOW_UP_COLUMNS)
      .eq("bot_id", bot.id)
      .order("created_at", { ascending: false })
      .limit(STATE_ROWS),
    supabase
      .from("follow_ups")
      .select(FOLLOW_UP_COLUMNS)
      .eq("bot_id", bot.id)
      .in("status", WAITING_FOLLOW_UPS),
    admin
      .from("agent_sessions")
      .select("seeded")
      .eq("bot_id", bot.id)
      .eq("mode", "bot")
      .eq("runtime", runtimeKey())
      .maybeSingle(),
    supabase
      .from("emails")
      .select("id", { count: "exact", head: true })
      .eq("bot_id", bot.id)
      .eq("kind", "first")
      .in("status", ["sending", "sent", "unconfirmed"])
      .gte("claimed_at", startOfUtcDay()),
    admin.rpc("sb_slots_left", { p_max: MAX_BOTS_TOTAL }),
    supabase.from("mail_accounts").select("id, address, state").order("created_at"),
    overCap(user.id),
  ]);
  for (const [what, result] of Object.entries({
    skills,
    links,
    logins,
    grants,
    computer,
    people,
    waitingPeople,
    emails,
    openEmails,
    replies,
    unseenReplies,
    followUps,
    waitingFollowUps,
    session,
    sentToday,
    slots,
    mailAccounts,
  })) {
    if (result.error) fail(what, result.error);
  }

  // The people the waiting rows and the loaded messages name load too, so no card is left without
  // its person, a message already seen included.
  const loaded = new Set([...(people.data ?? []), ...(waitingPeople.data ?? [])].map((p) => p.id));
  const named = [
    ...new Set(
      [
        ...(openEmails.data ?? []),
        ...(waitingFollowUps.data ?? []),
        ...(replies.data ?? []),
        ...(unseenReplies.data ?? []),
      ]
        .map((row) => row.person_id)
        .filter((id): id is string => id !== null && !loaded.has(id)),
    ),
  ];
  const { data: namedPeople, error: namedError } = await readByIds(named, (batch) =>
    supabase.from("people").select(PERSON_COLUMNS).eq("bot_id", bot.id).in("id", batch),
  );
  if (namedError) fail("named people", namedError);
  const allPeople = newestAndWaiting(
    [people.data, waitingPeople.data, namedPeople],
    (person) => person.id,
    (person) => person.created_at,
  );
  // A loaded person whose first email is older than the newest emails gets it too, so a person
  // already emailed never shows "Write the first email" again.
  const covered = new Set(
    [...(emails.data ?? []), ...(openEmails.data ?? [])]
      .filter((email) => email.kind === "first")
      .map((email) => email.person_id),
  );
  const { data: firstEmails, error: firstError } = await readByIds(
    allPeople.map((person) => person.id).filter((id) => !covered.has(id)),
    (batch) =>
      supabase
        .from("emails")
        .select(EMAIL_COLUMNS)
        .eq("bot_id", bot.id)
        .eq("kind", "first")
        .neq("status", "discarded")
        .in("person_id", batch),
  );
  if (firstError) fail("first emails", firstError);

  // The earlier conversation shows from the database only until this runtime's session has taken
  // its first message; after that Eve's own stream carries it as imported history.
  let history: BotState["history"] = [];
  if (!session.data?.seeded) {
    const { data, error } = await admin
      .from("chat_messages")
      .select("role, text")
      .eq("bot_id", bot.id)
      .eq("user_id", user.id)
      // The newest messages, so a very long chat never drops them; shown oldest first.
      .order("id", { ascending: false })
      .limit(HISTORY_ROWS);
    if (error) fail("history", error);
    history = data
      .reverse()
      .map((row) => ({ role: row.role === "owner" ? "owner" : "bot", text: row.text }));
  }

  const enabled = new Set((links.data ?? []).map((row) => row.skill_id));
  const allowed = new Set((grants.data ?? []).map((row) => row.login_id));
  const now = Date.now();
  return {
    bot: {
      id: bot.id,
      name: bot.name,
      tone: bot.tone === "blue" ? "blue" : "teal",
      instructions: bot.instructions,
      setupState:
        (["who", "where", "send", "done"] as const).find((s) => s === bot.setup_state) ?? "who",
      trust: bot.trust === "auto" ? "auto" : "ask",
      senderName: bot.sender_name,
      emailAddress: bot.email_address,
      inboxState: bot.inbox_state,
      mailAccountId: bot.mail_account_id,
      state: bot.state === "working" ? "working" : "idle",
      stateLine: bot.state_line,
      openInteractions: list(bot.open_interactions, isInteraction),
      deleting: bot.deleting_at !== null,
    },
    skills: (skills.data ?? []).map((skill) => ({ ...skill, enabled: enabled.has(skill.id) })),
    logins: (logins.data ?? []).map((login) => ({ ...login, allowed: allowed.has(login.id) })),
    mailAccounts: mailAccounts.data ?? [],
    computer: computer.data
      ? {
          // Running only while ready and granted; no stored value says "running".
          asleep: !(
            computer.data.status === "ready" &&
            computer.data.granted_until !== null &&
            Date.parse(computer.data.granted_until) > now
          ),
          status: computer.data.status,
          driver: computer.data.driver,
          epoch: computer.data.epoch,
        }
      : null,
    people: allPeople.map((person) => ({
      id: person.id,
      name: person.name,
      role: person.role,
      company: person.company,
      evidence: list(person.evidence, isEvidence),
      status: person.status,
      emailState: person.email_state,
      lookupState: person.lookup_state,
    })),
    emails: newestAndWaiting(
      [emails.data, openEmails.data, firstEmails],
      (email) => email.id,
      (email) => email.created_at,
    ).map((email) => ({
      id: email.id,
      personId: email.person_id,
      kind: email.kind,
      origin: email.origin,
      to: email.to_address,
      subject: email.subject,
      body: email.body,
      version: email.version,
      status: email.status,
      held: email.held,
      error: email.error,
      sentAt: email.sent_at,
    })),
    replies: newestAndWaiting(
      [replies.data, unseenReplies.data],
      (reply) => reply.ref,
      (reply) => reply.received_at,
    ).map((reply) => ({
      ref: reply.ref,
      personId: reply.person_id,
      from: reply.from_address,
      subject: reply.subject,
      text: reply.text,
      kind: reply.kind,
      receivedAt: reply.received_at,
      seenAt: reply.seen_at,
    })),
    followUps: newestAndWaiting(
      [followUps.data, waitingFollowUps.data],
      (followUp) => followUp.id,
      (followUp) => followUp.created_at,
    ).map((followUp) => ({
      id: followUp.id,
      emailId: followUp.email_id,
      dueAt: followUp.due_at,
      status: followUp.status,
      cancelReason: followUp.cancel_reason,
    })),
    history,
    limits: {
      emailsLeftToday: Math.max(0, FIRST_EMAILS_PER_BOT_PER_DAY - (sentToday.count ?? 0)),
      capReached,
      slotsLeft: slots.data ?? 0,
    },
  };
}
