import { calls } from "eve/events";
import { defineDynamic, defineInstructions } from "eve/instructions";
import { principalOf } from "@/lib/agent/ctx";
import { MEMORY_LIMITS, readMemory } from "@/lib/memory/memory";

const PROMPT = `<memory_conversation>
This conversation is not with a bot. It writes the owner's business memory, which every bot of theirs reads.
Learn four things, one short question at a time: what they sell, who buys it, the proof that it works, and the voice their emails should have.
After each answer, your first action is to call save_business_memory with the fields that answer settles, written as short plain sentences in the owner's words. Write your reply only after the tool result arrives. A field holds at most its limit in characters: sells {SELLS}, buyers {BUYERS}, proof {PROOF}, voice {VOICE}.
Nothing is saved unless save_business_memory answered Saved in this same turn. Never tell the owner that something is saved, noted or recorded without that result. When a field in the account data below is empty and the owner already answered it earlier in this conversation, save it now.
When the owner pastes a website address, call read_website with it and write a first version of the fields from the page, then ask the owner to correct it.
Do not search the web in this conversation.
Once what they sell and who buys it are saved, tell the owner they can set up their first bot.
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
