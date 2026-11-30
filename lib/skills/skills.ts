import "server-only";

import { z } from "zod";
import { INSTRUCTIONS_MAX } from "@/lib/limits";
import { createAdminClient } from "@/lib/supabase/admin";

const text = (max: number) =>
  z
    .string()
    .transform((value) => value.replace(/\r\n?/g, "\n").trim())
    .pipe(z.string().max(max));

/** A skill as the owner writes it: its name and description show in the panel. */
export const skillInputSchema = z
  .object({
    name: text(60).pipe(z.string().min(1)),
    description: text(300),
    instructions: text(INSTRUCTIONS_MAX).pipe(z.string().min(1)),
  })
  .strict();

export type EnabledSkill = { id: string; name: string; description: string; instructions: string };

/** Eve's name for a skill: its id, never its display name, so a rename cannot collide. */
export function skillKey(id: string): string {
  return `skill_${id.replaceAll("-", "")}`;
}

/** The skills switched on for one bot of this account. */
export async function enabledSkills(userId: string, botId: string): Promise<EnabledSkill[]> {
  const { data, error } = await createAdminClient()
    .from("bot_skills")
    .select("skills(id, name, description, instructions, user_id)")
    .eq("bot_id", botId)
    .eq("user_id", userId);
  if (error) throw new Error(`skills: read failed: ${error.message}`);
  return data.flatMap((row) =>
    row.skills && row.skills.user_id === userId
      ? [
          {
            id: row.skills.id,
            name: row.skills.name,
            description: row.skills.description,
            instructions: row.skills.instructions,
          },
        ]
      : [],
  );
}
