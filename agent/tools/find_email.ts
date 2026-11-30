import { defineDynamic, defineTool } from "eve/tools";
import { z } from "zod";
import { codes } from "@/components/chat/copy";
import { botOf, principalOf } from "@/lib/agent/ctx";
import { LOOKUP_STALE_SECONDS } from "@/lib/limits";
import { type Lookup, lookupStatus, submitLookup, workAddress } from "@/lib/rocketreach/client";
import { markInvalid, readKey } from "@/lib/rocketreach/key";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Tables } from "@/lib/supabase/database.types";

type Person = Pick<
  Tables<"people">,
  | "id"
  | "name"
  | "company"
  | "profile_url"
  | "email"
  | "lookup_state"
  | "lookup_ref"
  | "lookup_claimed_at"
>;

const NOT_CONFIRMED =
  "Nothing was looked up: an earlier lookup for this person was not confirmed. Tell the owner to check their RocketReach account before trying again.";

// RocketReach answers that clearly declined the lookup, so nothing was charged and it may be
// tried again; any other failure leaves the submission unknown.
const DECLINED = new Set([400, 402, 403, 404, 429]);

function fail(what: string, error: { message: string } | null): never {
  throw new Error(`find_email: ${what} failed: ${error?.message ?? "no row"}`);
}

function isLinkedIn(raw: string | null): raw is string {
  if (!raw) return false;
  try {
    const host = new URL(raw).hostname.toLowerCase();
    return host === "linkedin.com" || host.endsWith(".linkedin.com");
  } catch {
    return false;
  }
}

async function readPerson(botId: string, personId: string): Promise<Person | null> {
  const { data, error } = await createAdminClient()
    .from("people")
    .select("id, name, company, profile_url, email, lookup_state, lookup_ref, lookup_claimed_at")
    .eq("id", personId)
    .eq("bot_id", botId)
    .maybeSingle();
  if (error) fail("person read", error);
  return data;
}

async function setLookup(personId: string, fields: Partial<Tables<"people">>): Promise<void> {
  const { error } = await createAdminClient().from("people").update(fields).eq("id", personId);
  if (error) fail("lookup write", error);
}

/** One RocketReach answer, stored on the person, and the sentence the bot reads about it. */
async function settle(
  userId: string,
  key: string,
  person: Person,
  answer: Lookup,
): Promise<string> {
  if (!answer.ok) {
    // A lookup already submitted stays pending with its id whatever the status read answers, so
    // the next call reads it again instead of submitting, and paying, a second time.
    if (person.lookup_state === "pending" && person.lookup_ref) {
      if (answer.status === 401) {
        await markInvalid(userId, key);
        return "RocketReach rejected the key while reading this lookup. Tell the owner to reconnect RocketReach on the Connect apps page; the lookup is read again after that.";
      }
      return "RocketReach did not answer for this lookup just now. Call find_email for this person again later to read the result.";
    }
    if (answer.status === 401) {
      await markInvalid(userId, key);
      await setLookup(person.id, { lookup_state: "failed" });
      return "Nothing was found: RocketReach rejected the key. Tell the owner to reconnect RocketReach on the Connect apps page.";
    }
    if (answer.status !== null && DECLINED.has(answer.status)) {
      await setLookup(person.id, { lookup_state: "failed" });
      return `Nothing was found: RocketReach declined the lookup (status ${answer.status}). Tell the owner, and move on.`;
    }
    await setLookup(person.id, { lookup_state: "unknown" });
    return "Nothing was found: RocketReach did not confirm the lookup. Tell the owner you could not confirm it, and that they can check their RocketReach account.";
  }
  const { profile } = answer;
  if (profile.status === "complete") {
    const address = workAddress(profile, person);
    const { error } = await createAdminClient()
      .from("people")
      .update(
        address
          ? {
              email: address,
              email_source: "rocketreach",
              email_state: "found",
              lookup_state: "done",
              lookup_ref: profile.id,
            }
          : { lookup_state: "done", lookup_ref: profile.id },
      )
      .eq("id", person.id)
      .is("email", null);
    if (error) fail("result write", error);
    return address
      ? "Found a verified work address. It is saved on the person; write the first email when the person is saved."
      : "RocketReach found no verified work address for this person. Tell the owner, and move on.";
  }
  if (profile.status === "failed") {
    await setLookup(person.id, { lookup_state: "failed", lookup_ref: profile.id });
    return "RocketReach could not finish this lookup. Tell the owner, and move on.";
  }
  await setLookup(person.id, { lookup_state: "pending", lookup_ref: profile.id });
  return "RocketReach is still checking this person. Call find_email for this person again later to read the result.";
}

const findEmail = defineTool({
  description: [
    "Looks up one person's verified work email address with the owner's own RocketReach account, which may charge that account.",
    "Use it only for a person in the records with no email address, when no page you read gives one; the owner is asked to allow every lookup.",
    "Pass personId, the id of that person in the records.",
    "It returns whether an address was found and saved on the person, whether RocketReach is still checking, or why nothing was found.",
  ].join(" "),
  inputSchema: z.object({ personId: z.uuid() }),
  // Every call waits for the owner: the lookup spends the customer's own credits.
  approval: { request: () => "user-approval", prompt: () => codes.lookupAsk },
  async execute({ personId }, ctx) {
    const { userId, bot } = await botOf(ctx);
    const person = await readPerson(bot.id, personId);
    if (!person) return "REFUSED: pass personId, the id of a person in the records.";
    if (person.email) return "Nothing was looked up: this person already has an email address.";
    const key = await readKey(userId);
    if (!key)
      return "REFUSED: RocketReach is not connected. Tell the owner it can be connected on the Connect apps page.";

    if (person.lookup_state === "pending" && person.lookup_ref) {
      return settle(userId, key, person, await lookupStatus(key, person.lookup_ref));
    }
    if (person.lookup_state === "done") {
      return "Nothing was looked up: RocketReach already answered for this person and found no verified work address.";
    }
    if (person.lookup_state === "unknown") return NOT_CONFIRMED;
    // A claim with no RocketReach id stored long after it was made was cut off before the answer:
    // whether RocketReach received it is unknown, so it is never submitted again automatically.
    const claimedAt = person.lookup_claimed_at ? Date.parse(person.lookup_claimed_at) : Number.NaN;
    if (
      person.lookup_state === "pending" &&
      !person.lookup_ref &&
      Date.now() - claimedAt > LOOKUP_STALE_SECONDS * 1000
    ) {
      const { error } = await createAdminClient()
        .from("people")
        .update({ lookup_state: "unknown" })
        .eq("id", person.id)
        .eq("lookup_state", "pending")
        .is("lookup_ref", null);
      if (error) fail("stale lookup write", error);
      return NOT_CONFIRMED;
    }

    // The claim makes the submission happen once, however many calls race for it. It clears the
    // id of an earlier failed lookup in the same write, so the new one is never read as the old.
    const { data: claimed, error } = await createAdminClient()
      .from("people")
      .update({
        lookup_state: "pending",
        lookup_claimed_at: new Date().toISOString(),
        lookup_ref: null,
      })
      .eq("id", person.id)
      .in("lookup_state", ["none", "failed"])
      .is("email", null)
      .select("id");
    if (error) fail("claim", error);
    if (claimed.length === 0) {
      return "Nothing was looked up: a lookup for this person is already running. Call find_email again later to read it.";
    }
    const answer = await submitLookup(
      key,
      isLinkedIn(person.profile_url)
        ? { linkedinUrl: person.profile_url }
        : { name: person.name, employer: person.company },
    );
    // RocketReach's id is stored at once, so a crash after this point is read back, never resent.
    if (answer.ok) await setLookup(person.id, { lookup_ref: answer.profile.id });
    return settle(userId, key, { ...person, lookup_state: "none", lookup_ref: null }, answer);
  },
});

// Offered in a bot's chat only while the account's RocketReach key is connected; the read is
// memoized on the turn, so one turn sees one answer.
export default defineDynamic(async (ctx) => {
  const principal = principalOf(ctx.session.auth);
  if (principal?.mode !== "bot") return null;
  const state = await ctx.memo(["rocketreach", ctx.turn?.id ?? null], async () => {
    const { data, error } = await createAdminClient()
      .from("accounts")
      .select("rocketreach_state")
      .eq("user_id", principal.userId)
      .maybeSingle();
    if (error) fail("account read", error);
    return data?.rocketreach_state ?? "none";
  });
  return state === "connected" ? findEmail : null;
});
