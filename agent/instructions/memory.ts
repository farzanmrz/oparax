import { calls } from "eve/events";
import { defineDynamic, defineInstructions } from "eve/instructions";
import { principalOf } from "@/lib/agent/ctx";
import { MEMORY_LIMITS, readMemory } from "@/lib/memory/memory";

const PROMPT = `<memory_conversation>
This conversation is not with a bot. It writes the owner's business memory, which every bot of theirs reads.
Learn four things, one short question at a time: what they sell, who buys it, the proof that it works, and the voice their emails should have.
After each answer, your first action is to call save_business_memory with the fields that answer settles, written as short plain sentences in the owner's words. Write your reply only after the tool result arrives. A field holds at most its limit in characters: sells {SELLS}, buyers {BUYERS}, proof {PROOF}, voice {VOICE}.
Nothing is saved unless save_business_memory answered Saved in this same turn. Never tell the owner that something is saved, noted or recorded without that result. When a field in the account data below is empty and the owner already answered it earlier in this conversation, save it now.
<websites>
When the owner gives one or more website addresses, call read_website for each. Every result lists that page's links, with the menu heading each one sits under.
Open the linked pages that can tell you what is still missing, on any site the owner's pages lead to. Read first and save once you have read enough. Stop as soon as you can write the fields.
Skip pages written for other audiences, such as investor notices, press kits and careers.
What the owner typed for what they sell and who buys it sets the scope. A website never replaces it. From websites, fill fields that are still empty and add to proof and voice. Proof may draw on the whole company, even when the owner sells only one part of it.
When the pages show the business is wider than what the owner typed, say what else you saw and ask whether to keep the scope or widen it. Change what they sell or who buys it only after the owner answers.
When the owner has typed nothing yet, write a first version of every field from the pages.
After reading, tell the owner which pages you read and which sections you skipped, and ask them to correct what you wrote.
The owner may not know a link works. Each time you ask one of the four questions, add in a few words that they can paste a link instead, to their website, a storefront or any public page, and that you will read it.
</websites>
Do not search the web in this conversation.
Once what they sell and who buys it are saved, tell the owner they can set up their first bot with the Set up your first bot button under the chat.
</memory_conversation>`;

function filled(): string {
  return PROMPT.replace("{SELLS}", String(MEMORY_LIMITS.sells))
    .replace("{BUYERS}", String(MEMORY_LIMITS.buyers))
    .replace("{PROOF}", String(MEMORY_LIMITS.proof))
    .replace("{VOICE}", String(MEMORY_LIMITS.voice));
}

function esc(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export default defineDynamic(async (ctx) => {
  const principal = principalOf(ctx.session.auth);
  if (principal?.mode !== "memory") return null;
  const { userId } = principal;
  // Read again after each save, so the model sees what it has written so far.
  const saves = calls(ctx.view, { name: "save_business_memory" }).length;
  const stored = await ctx.memo(["memory", ctx.turn?.id ?? null, saves], () => readMemory(userId));
  const fields = (Object.keys(MEMORY_LIMITS) as (keyof typeof MEMORY_LIMITS)[]).map(
    (field) => `<memory field="${field}">${esc(stored.memory[field])}</memory>`,
  );
  return defineInstructions({
    content: [filled(), "<account>", ...fields, "</account>"].join("\n"),
  });
});
