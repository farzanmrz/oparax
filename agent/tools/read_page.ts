import { defineDynamic, defineTool } from "eve/tools";
import { z } from "zod";
import { botOf, modeOf } from "@/lib/agent/ctx";
import { recordPageText } from "@/lib/agent/pages";
import { fetchPublic } from "@/lib/net/fetch-public";

/** The most page text one result carries into the conversation. */
const PAGE_CHARS = 40_000;

function esc(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const readPage = defineTool({
  description: [
    "Reads the readable text of one public web page and keeps it, so a person found on it can be shown with show_person.",
    "Use it on a search result or a page you were given before you rely on anything it says, such as a team, staff or press page; LinkedIn is read on the computer instead.",
    "Pass the full https address of the page.",
    `It returns the page's text inside a page tag, at most ${PAGE_CHARS} characters, or a note that the page could not be read.`,
  ].join(" "),
  inputSchema: z.object({ url: z.string().min(1).max(2048) }),
  async execute({ url }, ctx) {
    const { bot } = await botOf(ctx);
    const page = await fetchPublic(url);
    if (!page.ok) {
      return {
        card: "note",
        code: "pageUnreadable",
        text: "The page could not be read. Try another page, or ask the owner to type the details.",
      };
    }
    // The evidence check reads the whole page later, not only the part shown here.
    await recordPageText(bot.id, page.finalUrl, page.text, "fetch");
    return {
      text: `<page url="${esc(page.finalUrl)}" title="${esc(page.title)}">${esc(page.text.slice(0, PAGE_CHARS))}</page>`,
    };
  },
});

export default defineDynamic((ctx) => (modeOf(ctx) === "bot" ? readPage : null));
