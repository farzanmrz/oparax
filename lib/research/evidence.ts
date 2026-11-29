// The attribution rules of origin/main:lib/verify.py:778-850, reduced to what one page read can
// prove: the quote is on the page, it names the person beside the role, and the employer is on the
// page. An address is kept only by the rules of origin/main:lib/verify.py:322-343.

export type EvidenceFailure =
  | "quote_not_on_page"
  | "name_role_apart"
  | "employer_not_on_page"
  | "page_unreadable";

/** The fixed reasons the bot reads when nobody is confirmed. */
export const FAILURE_REASON: Record<EvidenceFailure, string> = {
  quote_not_on_page: "the quote is not on that page",
  name_role_apart: "the quote does not name the person right beside that role",
  employer_not_on_page: "the employer is not on that page",
  page_unreadable: "the page could not be read",
};

type Token = { value: string; start: number; end: number };
type Span = [number, number];

const WORD = /[\p{L}\p{N}]+|&/gu;
const EMAIL = /(?<![\w.@+-])[\w.!%+-]+@[\w.-]+\.[a-z]{2,}(?![\w.+-])/giu;
// Words allowed between the name, the role and the employer: press-style attributions in either
// order, never a second person's name between them.
const CONNECTORS = new Set(
  "the a an of for at from with as s is serves serving who she he our its company brand has been appointed named promoted to new joined global group responsible current currently en de del la el para como es actual".split(
    " ",
  ),
);
const PAST =
  /\b(former(?:ly)?|previous(?:ly)?|retired|ex|departing|outgoing|was|resigned|departed|late|antes|anteriormente|trabajaba|trabajó|trabajé|fui|fue)\b/iu;
const CONTACT = new Set("contact email address at via direct e mail phone tel".split(" "));
// The most words one gap between the name, the role and the employer may hold.
const MAX_GAP = 8;
// How far an address may sit from the person's name.
const EMAIL_REACH = 120;

function fold(word: string): string {
  if (word === "&") return "and";
  return word.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "");
}

function tokens(text: string): Token[] {
  return [...text.matchAll(WORD)].map((m) => ({
    value: fold(m[0]),
    start: m.index,
    end: m.index + m[0].length,
  }));
}

export function words(text: string): string[] {
  return tokens(text).map((t) => t.value);
}

function starts(values: string[], phrase: string[]): number[] {
  if (phrase.length === 0) return [];
  const found: number[] = [];
  for (let i = 0; i + phrase.length <= values.length; i++) {
    if (phrase.every((word, k) => values[i + k] === word)) found.push(i);
  }
  return found;
}

function squash(text: string): string {
  return text.normalize("NFKC").replace(/\s+/g, " ").trim();
}

/** `company/name`, folded, so one person at one employer is one record per bot. */
export function identityOf(name: string, company: string): string {
  return `${words(company).join(" ")}/${words(name).join(" ")}`;
}

/**
 * The name's character span when the quote attributes the role to it, else null. `lead` is the
 * page's own words just before the quote in the same sentence, so a trimmed quote cannot drop
 * the word that makes the role a former one.
 */
function attribution(
  quote: string,
  name: string[],
  role: string[],
  company: string[],
  lead: string[] = [],
): Span | null {
  const toks = tokens(quote);
  const values = toks.map((t) => t.value);
  const companies = starts(values, company);
  for (const p of starts(values, name)) {
    for (const r of starts(values, role)) {
      // The employer may sit inside the attribution ("Jane Doe, Acme's CEO") or elsewhere.
      for (const c of [null, ...companies]) {
        const anchors: Span[] = [
          [p, p + name.length],
          [r, r + role.length],
        ];
        if (c !== null) anchors.push([c, c + company.length]);
        anchors.sort((a, b) => a[0] - b[0]);
        const pairs = anchors.slice(1).map((b, i) => [anchors[i], b] as const);
        if (pairs.some(([a, b]) => a[1] > b[0])) continue;
        const apart = pairs.some(([a, b]) => {
          const gap = values.slice(a[1], b[0]);
          if (gap.length > MAX_GAP || gap.some((w) => !CONNECTORS.has(w))) return true;
          // A sentence boundary could otherwise join two unrelated attributions.
          return /[.!?]\s/.test(quote.slice(toks[a[1] - 1].end, toks[b[0]].start));
        });
        if (apart) continue;
        const first = anchors[0][0];
        const last = anchors[anchors.length - 1][1] - 1;
        const prefix = [...lead, ...values.slice(0, first)].slice(-4).join(" ");
        if (PAST.test(`${prefix} ${quote.slice(toks[first].start, toks[last].end)}`)) continue;
        return [toks[p].start, toks[p + name.length - 1].end];
      }
    }
  }
  return null;
}

/** An address the page prints beside this person and no one else, or null. */
function keptEmail(
  passage: string,
  nameSpan: Span,
  email: string,
  name: string[],
  allowed: Set<string>,
): string | null {
  const address = email.trim().toLowerCase();
  const found = [...passage.matchAll(EMAIL)].find((m) => m[0].toLowerCase() === address);
  if (!found) return null;
  const start = found.index;
  const end = start + found[0].length;
  if (start < nameSpan[0] - EMAIL_REACH || end > nameSpan[1] + EMAIL_REACH) return null;
  const last = name[name.length - 1];
  const local = words(address.split("@")[0]).join("");
  if (last.length < 2 || !local.includes(last)) return null;
  const gap = passage.slice(Math.min(nameSpan[1], end), Math.max(nameSpan[0], start));
  if (gap.match(EMAIL)) return null;
  // A second person shows as two capitalized words in a row that are not this person's role,
  // employer or a contact word; the same surname on an editor's line is the case this stops.
  const capitalized = [...gap.matchAll(WORD)].map(
    (m) => /^\p{Lu}/u.test(m[0]) && !allowed.has(fold(m[0])),
  );
  return capitalized.some((cap, i) => cap && capitalized[i + 1]) ? null : address;
}

export type Claim = {
  name: string;
  role: string;
  company: string;
  quote: string;
  email?: string;
};

export type Checked =
  | { ok: true; quote: string; email: string | null }
  | { ok: false; reason: EvidenceFailure };

/** Checks one claimed person against the text of the page the bot read. */
export function checkEvidence(pageText: string, claim: Claim): Checked {
  const quote = squash(claim.quote);
  const page = squash(pageText);
  if (!quote || !page.toLowerCase().includes(quote.toLowerCase())) {
    return { ok: false, reason: "quote_not_on_page" };
  }
  const name = words(claim.name);
  const role = words(claim.role);
  const company = words(claim.company);
  if (name.length < 2 || role.length === 0 || company.length === 0) {
    return { ok: false, reason: "name_role_apart" };
  }
  // The passage is the one block of the page's text that holds the quote; the words before the
  // quote in its sentence are read with it.
  const blocks = pageText.split(/\n+/).map(squash);
  const passage = blocks.find((block) => block.toLowerCase().includes(quote.toLowerCase()));
  const at = passage ? passage.toLowerCase().indexOf(quote.toLowerCase()) : -1;
  const sentenceBefore = (block: string, end: number) =>
    words(
      block
        .slice(0, end)
        .split(/[.!?]\s/)
        .at(-1) ?? "",
    );
  let lead = passage ? sentenceBefore(passage, at) : [];
  if (!passage) {
    // A quote spread over several blocks: the words before it are read from the block where it
    // starts, so "Former" on the line above a role still makes it a former one.
    const kept = blocks.filter(Boolean);
    const from = kept.join(" ").toLowerCase().indexOf(quote.toLowerCase());
    let offset = 0;
    for (const block of kept) {
      if (from < offset + block.length) {
        lead = sentenceBefore(block, Math.max(0, from - offset));
        break;
      }
      offset += block.length + 1;
    }
  }
  if (!attribution(quote, name, role, company, lead)) {
    return { ok: false, reason: "name_role_apart" };
  }
  if (starts(words(page), company).length === 0) {
    return { ok: false, reason: "employer_not_on_page" };
  }
  if (!claim.email) return { ok: true, quote, email: null };

  // The address must sit in the same passage as the quote.
  if (!passage) return { ok: true, quote, email: null };
  const span = attribution(passage.slice(at, at + quote.length), name, role, company, lead);
  if (!span) return { ok: true, quote, email: null };
  const allowed = new Set([...CONNECTORS, ...CONTACT, ...name, ...role, ...company]);
  const email = keptEmail(passage, [at + span[0], at + span[1]], claim.email, name, allowed);
  return { ok: true, quote, email };
}
