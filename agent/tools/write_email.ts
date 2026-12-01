import { defineDynamic, defineTool } from "eve/tools";
import { z } from "zod";
import { botOf, modeOf } from "@/lib/agent/ctx";
import { track } from "@/lib/analytics/events";
import { EMAIL_LIMITS } from "@/lib/limits";
import { providerId, syncBotInbox } from "@/lib/mail/ingest";
import { hasMailbox } from "@/lib/mail/provider";
import { bodySchema, sendEmail, subjectSchema, threadSubject } from "@/lib/mail/send";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Tables } from "@/lib/supabase/database.types";

type Bot = Tables<"bots">;
type Draft = {
  personId: string;
  kind: "first" | "follow_up" | "reply";
  origin: "turn" | "timer";
  subject: string;
  body: string;
  inReplyTo: string | null;
  threadId: string | null;
};

const idSchema = z.uuid();

function fail(what: string, error: { message: string } | null): never {
  throw new Error(`write_email: ${what} failed: ${error?.message ?? "no row"}`);
}

/** The recipient, only ever from the saved person: never from the model. */
async function recipient(
  bot: Bot,
  personId: string,
): Promise<string | "no_address" | "suppressed"> {
  const admin = createAdminClient();
  const { data: person, error } = await admin
    .from("people")
    .select("status, email, email_state")
    .eq("id", personId)
    .eq("bot_id", bot.id)
    .eq("user_id", bot.user_id)
    .maybeSingle();
  if (error) fail("person read", error);
  if (person?.status !== "saved" || person.email_state !== "found" || !person.email) {
    return "no_address";
  }
  const address = person.email.toLowerCase();
  const { data: suppressed, error: suppressedError } = await admin
    .from("suppressed_addresses")
    .select("address")
    .eq("user_id", bot.user_id)
    .eq("address", address)
    .maybeSingle();
  if (suppressedError) fail("suppression read", suppressedError);
  return suppressed ? "suppressed" : address;
}

/** The parent of a reply: a stored inbound reply of this bot from one of its people. */
async function inbound(bot: Bot, ref: string) {
  const { data, error } = await createAdminClient()
    .from("inbound_messages")
    .select("id, person_id, thread_id, kind, subject")
    .eq("ref", ref)
    .eq("bot_id", bot.id)
    .eq("user_id", bot.user_id)
    .maybeSingle();
  if (error) fail("reply read", error);
  return data?.kind === "reply" && data.person_id ? { ...data, person_id: data.person_id } : null;
}

/** The first email and the follow-up row the timer session was started for. */
async function followUpTarget(bot: Bot, sessionId: string, firstEmailId: string) {
  const admin = createAdminClient();
  const { data: session, error } = await admin
    .from("agent_sessions")
    .select("follow_up_id")
    .eq("session_id", sessionId)
    .eq("bot_id", bot.id)
    .maybeSingle();
  if (error) fail("session read", error);
  if (!session?.follow_up_id) return null;
  const { data: row, error: rowError } = await admin
    .from("follow_ups")
    .select("id, email_id, person_id, status")
    .eq("id", session.follow_up_id)
    .eq("bot_id", bot.id)
    .maybeSingle();
  if (rowError) fail("follow-up read", rowError);
  if (!row || row.email_id !== firstEmailId) return null;
  const { data: first, error: firstError } = await admin
    .from("emails")
    .select("provider_message_id, thread_id, subject")
    .eq("id", firstEmailId)
    .eq("bot_id", bot.id)
    .eq("kind", "first")
    .eq("status", "sent")
    .maybeSingle();
  if (firstError) fail("first email read", firstError);
  return first?.provider_message_id ? { row, first } : null;
}

async function insertDraft(bot: Bot, to: string, draft: Draft): Promise<string | null> {
  const { data, error } = await createAdminClient()
    .from("emails")
    .insert({
      bot_id: bot.id,
      user_id: bot.user_id,
      person_id: draft.personId,
      kind: draft.kind,
      origin: draft.origin,
      to_address: to,
      subject: draft.subject,
      body: draft.body,
      in_reply_to: draft.inReplyTo,
      thread_id: draft.threadId,
    })
    .select("id")
    .single();
  // 23505: one live first email and one live follow-up per person, so a repeat is a no-op.
  if (error?.code === "23505") return null;
  if (error) fail("insert", error);
  track("email_drafted", { kind: draft.kind }, bot.user_id);
  return data.id;
}

/**
 * The draft follow-up of this person that no follow-up row links. Writing a follow-up and linking it
 * are two writes, and only a try that stopped between them leaves one.
 */
async function strandedFollowUp(bot: Bot, personId: string): Promise<string | null> {
  const admin = createAdminClient();
  const { data: draft, error } = await admin
    .from("emails")
    .select("id")
    .eq("bot_id", bot.id)
    .eq("person_id", personId)
    .eq("kind", "follow_up")
    .eq("status", "draft")
    .maybeSingle();
  if (error) fail("stranded read", error);
  if (!draft) return null;
  const { data: linked, error: linkedError } = await admin
    .from("follow_ups")
    .select("id")
    .eq("follow_up_email_id", draft.id)
    .maybeSingle();
  if (linkedError) fail("stranded link read", linkedError);
  return linked ? null : draft.id;
}

const writeEmail = defineTool({
  description: [
    "Writes an email from this bot's inbox to one saved person, as a draft on a card in the chat, and sends it at once when the bot's trust is auto.",
    "Use it for the first email to a saved person, for an answer to a reply that person sent, or, in a timed follow-up session, for the one follow-up that session was started for.",
    `Pass kind first with personId, kind reply with replyRef (the ref of the reply in the records), or kind follow_up with firstEmailId, plus a subject of at most ${EMAIL_LIMITS.subject} characters and a body of at most ${EMAIL_LIMITS.body} characters, written exactly as it should arrive.`,
    "It returns whether the email was sent or is waiting for the owner, or a note saying why nothing was written.",
  ].join(" "),
  inputSchema: z.object({
    kind: z.enum(["first", "reply", "follow_up"]),
    personId: z.string().max(100).optional(),
    replyRef: z.string().max(100).optional(),
    firstEmailId: z.string().max(100).optional(),
    subject: z.string().max(EMAIL_LIMITS.subject * 2),
    body: z.string().max(EMAIL_LIMITS.body * 2),
  }),
  async execute(input, ctx) {
    const { bot, mode } = await botOf(ctx);
    const subject = subjectSchema.safeParse(input.subject);
    const body = bodySchema.safeParse(input.body);
    if (!subject.success || !body.success) {
      return `REFUSED: the subject must be one line of at most ${EMAIL_LIMITS.subject} characters and the body at most ${EMAIL_LIMITS.body} characters, neither empty. Shorten them and call write_email again.`;
    }
    if (!hasMailbox(bot) || !bot.email_address) {
      return "REFUSED: this bot has no address to send from yet. Finish the where it sends from step first.";
    }
    if ((mode === "timer") !== (input.kind === "follow_up")) {
      return mode === "timer"
        ? "REFUSED: this session writes only the follow-up it was started for. Pass kind follow_up."
        : "REFUSED: follow-ups are written only in their timed session. Write a first email or a reply.";
    }

    let draft: Draft;
    let followUpId: string | null = null;
    if (input.kind === "first") {
      const personId = idSchema.safeParse(input.personId);
      if (!personId.success) {
        return "REFUSED: pass personId, the id of a saved person in the records.";
      }
      draft = {
        personId: personId.data,
        kind: "first",
        origin: "turn",
        subject: subject.data,
        body: body.data,
        inReplyTo: null,
        threadId: null,
      };
    } else if (input.kind === "reply") {
      const ref = idSchema.safeParse(input.replyRef);
      const parent = ref.success ? await inbound(bot, ref.data) : null;
      if (!parent) {
        return "REFUSED: pass replyRef, the ref of a reply from one of this bot's people in the records.";
      }
      draft = {
        personId: parent.person_id,
        kind: "reply",
        origin: "turn",
        subject: threadSubject(parent.subject) ?? subject.data,
        body: body.data,
        inReplyTo: providerId(bot.id, parent.id),
        threadId: parent.thread_id,
      };
    } else {
      const firstEmailId = idSchema.safeParse(input.firstEmailId);
      // A reply that arrived since the last sync cancels the follow-up before it is written, so an
      // inbox that could not be checked writes nothing; the follow-up is tried again later.
      if (firstEmailId.success && !(await syncBotInbox(bot))) {
        return "Nothing was written: the inbox could not be checked for a reply. Stop.";
      }
      const target = firstEmailId.success
        ? await followUpTarget(bot, ctx.session.id, firstEmailId.data)
        : null;
      if (!target) {
        return "REFUSED: pass firstEmailId, the id of the sent first email this session was started for.";
      }
      if (target.row.status !== "scheduled") {
        return "Nothing was written: this follow-up is no longer due. Stop.";
      }
      followUpId = target.row.id;
      draft = {
        personId: target.row.person_id,
        kind: "follow_up",
        origin: "timer",
        subject: threadSubject(target.first.subject) ?? subject.data,
        body: body.data,
        inReplyTo: target.first.provider_message_id,
        threadId: target.first.thread_id,
      };
    }

    const to = await recipient(bot, draft.personId);
    if (to === "no_address") {
      return {
        text: "Nothing was written: this person is not saved with a found email address. Find their address first.",
      };
    }
    if (to === "suppressed") {
      return {
        card: "note",
        code: "bounced",
        text: "Nothing was written: an email to this address bounced, so it is never written to again.",
      };
    }

    // A follow-up written by an earlier try that stopped before linking it is linked now instead.
    const emailId =
      (await insertDraft(bot, to, draft)) ??
      (followUpId ? await strandedFollowUp(bot, draft.personId) : null);
    if (!emailId) {
      return `Nothing was written: a ${draft.kind === "first" ? "first email" : "follow-up"} to this person already exists in the records.`;
    }
    if (followUpId) {
      // The follow-up row moves to drafted only while it is still scheduled; else the draft goes.
      const admin = createAdminClient();
      const { data, error } = await admin
        .from("follow_ups")
        .update({ status: "drafted", follow_up_email_id: emailId })
        .eq("id", followUpId)
        .eq("status", "scheduled")
        .select("id");
      if (error) fail("follow-up link", error);
      if (data.length === 0) {
        // An overlapping write may have linked this same email first, and may be sending it.
        const { data: linked, error: linkedError } = await admin
          .from("follow_ups")
          .select("id")
          .eq("follow_up_email_id", emailId)
          .maybeSingle();
        if (linkedError) fail("follow-up link read", linkedError);
        if (linked) return "Nothing was written: this follow-up already exists. Stop.";
        const { error: discardError } = await admin
          .from("emails")
          .update({ status: "discarded" })
          .eq("id", emailId)
          .eq("status", "draft");
        if (discardError) fail("stray follow-up discard", discardError);
        return "Nothing was written: this follow-up is no longer due. Stop.";
      }
    }

    // A reply always waits for the owner (decision 20).
    if (bot.trust === "auto" && draft.kind !== "reply") {
      const sent = await sendEmail({
        emailId,
        botId: bot.id,
        userId: bot.user_id,
        version: 1,
        by: "bot",
      });
      if (sent.ok || sent.error !== "ownerSends") {
        return {
          card: "email",
          emailId,
          text: sent.ok
            ? "Sent."
            : `Not sent (${sent.error}). The card shows why; do not write it again.`,
        };
      }
    }
    return {
      card: "email",
      emailId,
      text: "The draft is on its card, waiting for the owner to send it.",
    };
  },
});

// A memory session never sees it; a timer session sees only this tool of ours.
export default defineDynamic((ctx) => {
  const mode = modeOf(ctx);
  return mode === "bot" || mode === "timer" ? writeEmail : null;
});
