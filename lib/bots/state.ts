import "server-only";

import { runtimeKey } from "@/lib/agent/ticket";
import { FIRST_EMAILS_PER_BOT_PER_DAY, MAX_BOTS_TOTAL, STATE_ROWS } from "@/lib/limits";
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
    state: "idle" | "working";
    stateLine: string;
    openInteractions: OpenInteraction[];
    deleting: boolean;
  };
  skills: { id: string; name: string; description: string; enabled: boolean }[];
  logins: { id: string; site: string; label: string; version: number; allowed: boolean }[];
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

function oldestFirst<T>(rows: T[], at: (row: T) => string): T[] {
  return [...rows].sort((a, b) => Date.parse(at(a)) - Date.parse(at(b)));
}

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
    emails,
    openEmails,
    replies,
    followUps,
    session,
    sentToday,
    slots,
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
    supabase
      .from("people")
      .select("id, name, role, company, evidence, status, email_state, lookup_state")
      .eq("bot_id", bot.id)
      .order("created_at"),
    // The newest emails and messages, so a long-used bot's new drafts and replies always load; the
    // emails still waiting on someone load whatever their age.
    supabase
      .from("emails")
      .select(EMAIL_COLUMNS)
      .eq("bot_id", bot.id)
      .neq("status", "discarded")
      .order("created_at", { ascending: false })
      .limit(STATE_ROWS),
    supabase
      .from("emails")
      .select(EMAIL_COLUMNS)
      .eq("bot_id", bot.id)
      .in("status", ["draft", "failed", "unconfirmed"]),
    admin
      .from("inbound_messages")
      .select("ref, person_id, from_address, subject, text, kind, received_at, seen_at")
      .eq("bot_id", bot.id)
      .eq("user_id", user.id)
      .order("received_at", { ascending: false })
      .limit(STATE_ROWS),
    supabase
      .from("follow_ups")
      .select("id, email_id, due_at, status, cancel_reason")
      .eq("bot_id", bot.id),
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
    overCap(user.id),
  ]);
  for (const [what, result] of Object.entries({
    skills,
    links,
    logins,
    grants,
    computer,
    people,
    emails,
    openEmails,
    replies,
    followUps,
    session,
    sentToday,
    slots,
  })) {
    if (result.error) fail(what, result.error);
  }

  // The earlier conversation shows from the database only until this runtime's session has taken
  // its first message; after that Eve's own stream carries it as imported history.
  let history: BotState["history"] = [];
  if (!session.data?.seeded) {
    const { data, error } = await admin
      .from("chat_messages")
      .select("role, text")
      .eq("bot_id", bot.id)
      .eq("user_id", user.id)
      .order("id");
    if (error) fail("history", error);
    history = data.map((row) => ({ role: row.role === "owner" ? "owner" : "bot", text: row.text }));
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
      state: bot.state === "working" ? "working" : "idle",
      stateLine: bot.state_line,
      openInteractions: list(bot.open_interactions, isInteraction),
      deleting: bot.deleting_at !== null,
    },
    skills: (skills.data ?? []).map((skill) => ({ ...skill, enabled: enabled.has(skill.id) })),
    logins: (logins.data ?? []).map((login) => ({ ...login, allowed: allowed.has(login.id) })),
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
    people: (people.data ?? []).map((person) => ({
      id: person.id,
      name: person.name,
      role: person.role,
      company: person.company,
      evidence: list(person.evidence, isEvidence),
      status: person.status,
      emailState: person.email_state,
      lookupState: person.lookup_state,
    })),
    emails: oldestFirst(
      [...(emails.data ?? []), ...(openEmails.data ?? [])].filter(
        (email, index, all) => all.findIndex((other) => other.id === email.id) === index,
      ),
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
    replies: oldestFirst(replies.data ?? [], (reply) => reply.received_at).map((reply) => ({
      ref: reply.ref,
      personId: reply.person_id,
      from: reply.from_address,
      subject: reply.subject,
      text: reply.text,
      kind: reply.kind,
      receivedAt: reply.received_at,
      seenAt: reply.seen_at,
    })),
    followUps: (followUps.data ?? []).map((followUp) => ({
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
