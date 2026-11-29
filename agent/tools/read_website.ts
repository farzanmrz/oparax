import { defineDynamic, defineTool } from "eve/tools";
import { z } from "zod";
import { memoryOf, modeOf } from "@/lib/agent/ctx";
import { fetchPublic } from "@/lib/net/fetch-public";

/** The most page text one result carries into the conversation. */
const PAGE_CHARS = 40_000;

function esc(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

const readWebsite = defineTool({
  description: [
    "Reads the readable text of one public web page, such as the owner's own website.",
    "Use it in the business memory conversation when the owner pastes a website address.",
    "Pass the full https address the owner gave.",
    `It returns the page's text inside a website tag, at most ${PAGE_CHARS} characters, or a note that the page could not be read.`,
  ].join(" "),
  inputSchema: z.object({ url: z.string().min(1).max(2048) }),
  async execute({ url }, ctx) {
    await memoryOf(ctx);
    const page = await fetchPublic(url);
    if (!page.ok) {
      return {
        card: "note",
        code: "pageUnreadable",
        text: "The page could not be read. Ask the owner to type the details instead.",
      };
    }
    const quote = (value: string) => value.replaceAll('"', "&quot;");
    return {
      text: `<website url="${quote(esc(page.finalUrl))}" title="${quote(esc(page.title))}">${esc(page.text.slice(0, PAGE_CHARS))}</website>`,
    };
  },
});

export default defineDynamic((ctx) => (modeOf(ctx) === "memory" ? readWebsite : null));
