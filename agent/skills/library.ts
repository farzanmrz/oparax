import { defineDynamic, defineSkill } from "eve/skills";
import { principalOf } from "@/lib/agent/ctx";
import { enabledSkills, skillKey } from "@/lib/skills/skills";

// One Eve skill per skill the owner switched on for this bot. The memory conversation has none.
export default defineDynamic(async (ctx) => {
  const principal = principalOf(ctx.session.auth);
  if (!principal?.botId || principal.mode === "memory") return null;
  const { userId, botId } = principal;
  const skills = await ctx.memo(["skills", ctx.turn?.id ?? null], () =>
    enabledSkills(userId, botId),
  );
  if (skills.length === 0) return null;
  return Object.fromEntries(
    skills.map((skill) => [
      skillKey(skill.id),
      defineSkill({
        description: skill.description || skill.name,
        content: `<skill name="${skill.name.replaceAll('"', "'")}">\n${skill.instructions}\n</skill>`,
      }),
    ]),
  );
});
