import { IDS_PER_READ } from "@/lib/limits";

/**
 * The rows named by `ids`, read in requests of at most `IDS_PER_READ` ids each; the first error
 * any request answers is returned.
 */
export async function readByIds<T>(
  ids: string[],
  read: (batch: string[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<{ data: T[]; error: { message: string } | null }> {
  const batches: string[][] = [];
  for (let start = 0; start < ids.length; start += IDS_PER_READ) {
    batches.push(ids.slice(start, start + IDS_PER_READ));
  }
  const results = await Promise.all(batches.map(read));
  return {
    data: results.flatMap((result) => result.data ?? []),
    error: results.find((result) => result.error)?.error ?? null,
  };
}

// A long-used bot has more rows than one read returns. Each list is read newest first with a limit
// from lib/limits.ts, beside the rows still waiting on someone whatever their age; this joins
// them, each row once, back into oldest first.
export function newestAndWaiting<T>(
  lists: (T[] | null)[],
  key: (row: T) => string,
  at: (row: T) => string,
): T[] {
  const rows = new Map<string, T>();
  for (const list of lists)
    for (const row of list ?? []) if (!rows.has(key(row))) rows.set(key(row), row);
  return [...rows.values()].sort((a, b) => Date.parse(at(a)) - Date.parse(at(b)));
}

/** People still waiting: shown, or saved without a first email that went out. */
export const WAITING_PEOPLE = ["shown", "saved"];
/** The first-email statuses that mean it went out (or is going out). */
export const FIRST_EMAIL_OUT = ["sending", "sent"];
/** Emails still waiting on the owner or the mail job. */
export const WAITING_EMAILS = ["draft", "failed", "unconfirmed"];
/** Follow-ups still waiting to be written or sent. */
export const WAITING_FOLLOW_UPS = ["scheduled", "drafted"];
