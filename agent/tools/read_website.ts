import { defineDynamic, defineTool } from "eve/tools";
import { z } from "zod";
import { memoryOf, modeOf } from "@/lib/agent/ctx";
import { fetchPublic, MAX_LINKS, type PageLink } from "@/lib/net/fetch-public";

/** The most page text one result carries into the conversation. */
const PAGE_CHARS = 40_000;

function esc(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/** One line per link, with the menu heading it sits under when the page nests it. */
function linkLines(links: PageLink[]): string {
  if (links.length === 0) return "";
  const lines = links.map(
    (link) => `${link.under ? `[${esc(link.under)}] ` : ""}${esc(link.label)}: ${esc(link.url)}`,
  );
  return `\n\nLinks on this page, each with the menu heading it sits under in brackets:\n${lines.join("\n")}`;
}

const readWebsite = defineTool({
  description: [
    "Reads the readable text of one public web page and lists the links on it.",
    "Use it in the business memory conversation for each address the owner gives, and again for any linked page you need.",
    "Pass one full https address, either the owner's or one from the links an earlier result listed.",
    `It returns the page's text and its links inside a website tag, at most ${PAGE_CHARS} characters of text and ${MAX_LINKS} links, or a note that the page could not be read.`,
  ].join(" "),
  inputSchema: z.object({ url: z.string().min(1).max(2048) }),
  async execute({ url }, ctx) {
    await memoryOf(ctx);
    const page = await fetchPublic(url);
    if (!page.ok) {
      return {
        card: "note",
        code: "pageUnreadable",
        text: "This page could not be read. Carry on with the other pages. When no page can be read, ask the owner to type the details instead.",
      };
    }
    const quote = (value: string) => value.replaceAll('"', "&quot;");
    return {
      text: `<website url="${quote(esc(page.finalUrl))}" title="${quote(esc(page.title))}">${esc(page.text.slice(0, PAGE_CHARS))}${linkLines(page.links)}</website>`,
    };
  },
});

export default defineDynamic((ctx) => (modeOf(ctx) === "memory" ? readWebsite : null));
