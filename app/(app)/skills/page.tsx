import { apps } from "@/components/apps/copy";
import { type SkillRow, SkillsCard } from "@/components/apps/skills-card";
import { requireUser } from "@/lib/owner";

function fail(what: string, error: { message: string }): never {
  throw new Error(`skills: ${what} read failed: ${error.message}`);
}

/** Skills: the account's library of instructions any bot can switch on. */
export default async function SkillsPage() {
  const { supabase } = await requireUser();
  const [bots, skills, botSkills] = await Promise.all([
    supabase.from("bots").select("id, deleting_at"),
    supabase
      .from("skills")
      .select("id, name, description, instructions")
      .order("created_at", { ascending: true }),
    supabase.from("bot_skills").select("bot_id, skill_id"),
  ]);
  if (bots.error) fail("bots", bots.error);
  if (skills.error) fail("skills", skills.error);
  if (botSkills.error) fail("bot skills", botSkills.error);

  // A bot being deleted no longer counts as using a skill.
  const live = new Set(bots.data.filter((bot) => !bot.deleting_at).map((bot) => bot.id));
  const rows: SkillRow[] = skills.data.map((skill) => ({
    ...skill,
    bots: botSkills.data.filter((row) => row.skill_id === skill.id && live.has(row.bot_id)).length,
  }));

  return (
    <div className="mx-auto flex w-full max-w-[760px] flex-col gap-8 px-5 py-10 desk:px-10 desk:py-12">
      <h1 className="sr-only">{apps.skills.title}</h1>
      <SkillsCard skills={rows} />
    </div>
  );
}
