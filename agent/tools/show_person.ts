import { defineDynamic, defineTool } from "eve/tools";
import { z } from "zod";
import { botOf, modeOf } from "@/lib/agent/ctx";
import { pageText, recordPageText } from "@/lib/agent/pages";
import { track } from "@/lib/analytics/events";
import { fetchPublic } from "@/lib/net/fetch-public";
import { showPerson } from "@/lib/people/people";
import { checkEvidence, type EvidenceFailure, FAILURE_REASON } from "@/lib/research/evidence";

function httpsUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

function isLinkedIn(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  return host === "linkedin.com" || host.endsWith(".linkedin.com");
}

function nobody(reason: EvidenceFailure) {
  return {
    card: "note",
    code: "nobodyConfirmed",
    text: `Nobody was shown: ${FAILURE_REASON[reason]}. Tell the owner you could not confirm this person, or find a page that says it.`,
  };
}

/** The page text the bot read, or the page read now; LinkedIn only as read on the computer. */
async function readFor(botId: string, url: URL): Promise<{ url: string; text: string } | null> {
  const stored = await pageText(botId, url.toString());
  if (stored) return { url: url.toString(), text: stored };
  if (isLinkedIn(url)) return null;
  const page = await fetchPublic(url.toString());
  if (!page.ok) return null;
  await recordPageText(botId, page.finalUrl, page.text, "fetch");
  return { url: page.finalUrl, text: page.text };
}

/** What the bot does after a card: the owner decides later, so the search goes on. */
const NEXT =
  "The person now waits in the People panel for the owner to save or skip later. Do not wait for the owner and do not ask to continue: go on to the next person now, unless you have reached the number the owner asked for, run out of leads or hit a limit.";

const showPersonTool = defineTool({
  description: [
    "Shows the owner one real person on a card with Save and Skip, after checking the page you read names them in that role at that company.",
    "Use it once per person, only after reading the page with read_page or on the computer, and never for someone the records show as saved or skipped.",
    "Pass the person's full name, their role and company as the page writes them, the https address of that page as sourceUrl, a quote copied exactly from the page that holds the name right beside the role, and an email or profileUrl only when the page shows one.",
    "It returns the person card, or a note with the fixed reason nobody was confirmed. After a card, go straight on to the next person.",
  ].join(" "),
  inputSchema: z.object({
    name: z.string().min(1).max(200),
    role: z.string().min(1).max(200),
    company: z.string().min(1).max(200),
    sourceUrl: z.string().min(1).max(2048),
    quote: z.string().min(1).max(1000),
    profileUrl: z.string().max(2048).optional(),
    email: z.string().max(320).optional(),
  }),
  async execute(input, ctx) {
    const { bot } = await botOf(ctx);
    const source = httpsUrl(input.sourceUrl);
    const page = source ? await readFor(bot.id, source) : null;
    if (!page) return nobody("page_unreadable");
    const checked = checkEvidence(page.text, input);
    if (!checked.ok) return nobody(checked.reason);

    const profile = input.profileUrl ? httpsUrl(input.profileUrl) : null;
    const label = new URL(page.url).hostname.replace(/^www\./, "");
    const shown = await showPerson(bot, {
      name: input.name.trim(),
      role: input.role.trim(),
      company: input.company.trim(),
      profileUrl: profile?.toString() ?? null,
      evidence: { label, url: page.url, quote: checked.quote },
      email: checked.email,
    });
    if (!shown.ok) {
      return {
        text: `Not shown: the owner already ${shown.status} this person. Look for someone else.`,
      };
    }
    track("person_shown", {}, bot.user_id);
    return {
      card: "person",
      personId: shown.id,
      text: checked.email
        ? `The card is shown with the address the page gives. ${NEXT}`
        : `The card is shown. ${NEXT}`,
    };
  },
});

export default defineDynamic((ctx) => (modeOf(ctx) === "bot" ? showPersonTool : null));
