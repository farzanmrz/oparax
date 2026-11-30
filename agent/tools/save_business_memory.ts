import { calls } from "eve/events";
import { defineDynamic, defineTool } from "eve/tools";
import { z } from "zod";
import { memoryOf, modeOf } from "@/lib/agent/ctx";
import { track } from "@/lib/analytics/events";
import { MEMORY_LIMITS, readMemory, saveMemory } from "@/lib/memory/memory";

const field = (max: number) => z.string().max(max).optional();

/** The two fields that say what the account's bots sell, which only the owner decides. */
const SCOPE = ["sells", "buyers"] as const;

/** `source` is whether this turn read the owner's website, which the tool's own context cannot see. */
const saveBusinessMemory = (source: "typed" | "website") =>
  defineTool({
    description: [
      "Saves fields of the owner's business memory, which every one of their bots reads.",
      "Use it after each answer in the business memory conversation, for the fields that answer settles.",
      `Pass any of sells, buyers, proof and voice as short plain sentences in the owner's words, at most ${MEMORY_LIMITS.sells}, ${MEMORY_LIMITS.buyers}, ${MEMORY_LIMITS.proof} and ${MEMORY_LIMITS.voice} characters.`,
      "It returns whether the fields were saved and whether the memory is now complete enough to set up a bot.",
    ].join(" "),
    inputSchema: z.object({
      sells: field(MEMORY_LIMITS.sells),
      buyers: field(MEMORY_LIMITS.buyers),
      proof: field(MEMORY_LIMITS.proof),
      voice: field(MEMORY_LIMITS.voice),
    }),
    async execute(input, ctx) {
      const { userId } = await memoryOf(ctx);
      const patch: Record<string, string> = Object.fromEntries(
        Object.entries(input).filter((entry): entry is [string, string] => entry[1] !== undefined),
      );
      if (Object.keys(patch).length === 0) {
        return "REFUSED: no field was given. Pass at least one of sells, buyers, proof and voice.";
      }
      // The tool writes on top of whatever the owner last saved, including edits made by hand.
      const current = await readMemory(userId);
      // What they sell and who buys it are the owner's scope: a turn that read a website fills
      // them only while they are empty, and never replaces an answer already there.
      const kept =
        source === "website"
          ? SCOPE.filter((name) => patch[name] !== undefined && current.memory[name].length > 0)
          : [];
      for (const name of kept) delete patch[name];
      if (Object.keys(patch).length === 0) {
        return `REFUSED: ${kept.join(" and ")} already hold the owner's answer, and a website does not replace it. Tell the owner what else the pages showed and ask whether to change it. Save their answer in a later turn.`;
      }
      const saved = await saveMemory(userId, patch, current.version);
      if (!saved.ok) {
        return saved.error === "stale"
          ? "REFUSED: the memory changed while saving. Call save_business_memory again with the same fields."
          : "REFUSED: a field is too long or looks like a password or key. Shorten it, and never store a credential.";
      }
      track("memory_saved", { source }, userId);
      const after = await readMemory(userId);
      const done = after.doneAt ? "Saved. The memory is ready for a first bot." : "Saved.";
      return {
        text:
          kept.length > 0
            ? `${done} Not changed: ${kept.join(" and ")}, which already hold the owner's answer. Ask the owner before changing them.`
            : done,
      };
    },
  });

const fromTyping = saveBusinessMemory("typed");
const fromWebsite = saveBusinessMemory("website");

export default defineDynamic((ctx) => {
  if (modeOf(ctx) !== "memory") return null;
  const readSite = calls(ctx.view, { name: "read_website", turnId: ctx.turn?.id }).length > 0;
  return readSite ? fromWebsite : fromTyping;
});
