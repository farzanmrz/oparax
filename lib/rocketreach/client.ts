import "server-only";

import { z } from "zod";

// The calls of origin/main:lib/rocketreach.mjs:16-39: a fixed origin, the key in the Api-Key
// header, no redirects, a 20 second limit. Responses are checked here before anything reads them.
const ORIGIN = "https://api.rocketreach.co/api/v2/";
const TIMEOUT_MS = 20_000;

/** `status` null: RocketReach gave no answer, so whether a lookup was submitted is unknown. */
export type Answer = { ok: true; body: unknown } | { ok: false; status: number | null };

async function call(key: string, path: string, params: Record<string, string> = {}) {
  const url = new URL(path, ORIGIN);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  let response: Response;
  try {
    response = await fetch(url, {
      redirect: "error",
      cache: "no-store",
      headers: { "Api-Key": key, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { ok: false, status: null } satisfies Answer;
  }
  if (!response.ok) return { ok: false, status: response.status } satisfies Answer;
  const body: unknown = await response.json().catch(() => undefined);
  return body === undefined
    ? ({ ok: false, status: null } satisfies Answer)
    : ({ ok: true, body } satisfies Answer);
}

const profileSchema = z.object({
  id: z.union([z.number().int(), z.string().regex(/^\d{1,16}$/)]).transform(String),
  status: z.string(),
  name: z.string().nullish(),
  current_employer: z.string().nullish(),
  current_employer_domain: z.string().nullish(),
  linkedin_url: z.string().nullish(),
  current_work_email: z.string().nullish(),
  emails: z
    .array(
      z.object({
        email: z.string().nullish(),
        type: z.string().nullish(),
        smtp_valid: z.string().nullish(),
      }),
    )
    .nullish(),
});

export type Profile = z.infer<typeof profileSchema>;
export type Lookup = { ok: true; profile: Profile } | { ok: false; status: number | null };

/** The account call reveals no contact and spends no lookup: it only proves the key works. */
export async function checkKey(key: string): Promise<"valid" | "invalid" | "unavailable"> {
  const answer = await call(key, "account/");
  if (answer.ok) return "valid";
  return answer.status === 401 || answer.status === 403 ? "invalid" : "unavailable";
}

/** Submits one standard person lookup, by the profile address or by name and employer. */
export async function submitLookup(
  key: string,
  by: { linkedinUrl: string } | { name: string; employer: string },
): Promise<Lookup> {
  const who: Record<string, string> =
    "linkedinUrl" in by
      ? { linkedin_url: by.linkedinUrl }
      : { name: by.name, current_employer: by.employer };
  const answer = await call(key, "person/lookup", {
    ...who,
    lookup_type: "standard",
    // Only fully verified addresses come back, never a cached guess.
    return_cached_emails: "false",
  });
  if (!answer.ok) return answer;
  const parsed = profileSchema.safeParse(answer.body);
  return parsed.success ? { ok: true, profile: parsed.data } : { ok: false, status: null };
}

/** Reads a submitted lookup by RocketReach's id instead of submitting it again. */
export async function lookupStatus(key: string, id: string): Promise<Lookup> {
  const answer = await call(key, "person/checkStatus", { ids: id });
  if (!answer.ok) return answer;
  const parsed = z.array(profileSchema).safeParse(answer.body);
  const profile = parsed.success ? parsed.data.find((row) => row.id === id) : undefined;
  return profile ? { ok: true, profile } : { ok: false, status: null };
}

const norm = (value: string | null | undefined) =>
  (value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
const GENERIC =
  /^(?:admin|billing|careers|contact|hello|help|hr|info|jobs|marketing|office|press|sales|support|team)@/i;
const FREE =
  /(^|\.)(gmail|googlemail|outlook|hotmail|live|yahoo|aol|icloud|protonmail|proton)\.[a-z.]+$/i;

/**
 * The one address RocketReach may give this person, by origin/main:lib/rocketreach.mjs:328-342:
 * a complete profile of the same name at the same employer, a professional address marked valid
 * at the employer's domain, never a shared inbox or a free-mail address.
 */
export function workAddress(
  profile: Profile,
  person: { name: string; company: string },
): string | null {
  if (profile.status !== "complete") return null;
  if (norm(profile.name) !== norm(person.name)) return null;
  if (norm(profile.current_employer) !== norm(person.company)) return null;
  const domain = (profile.current_employer_domain ?? "").toLowerCase();
  if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(domain)) return null;
  const current = profile.current_work_email?.trim().toLowerCase();
  for (const row of profile.emails ?? []) {
    const address = row.email?.trim().toLowerCase() ?? "";
    const host = address.split("@")[1] ?? "";
    if (!host || (current && current !== address)) continue;
    if (row.type !== "professional" || row.smtp_valid !== "valid") continue;
    if (GENERIC.test(address) || FREE.test(host)) continue;
    if (host === domain || host.endsWith(`.${domain}`)) return address;
  }
  return null;
}
