import { Sparkles } from "lucide-react";
import { apps, botCount } from "@/components/apps/copy";
import { SkillDialog } from "@/components/apps/skill-dialog";
import { lift } from "@/components/one/stage";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { cn } from "@/lib/utils";

const copy = apps.skills;

export type SkillRow = {
  id: string;
  name: string;
  description: string;
  instructions: string;
  bots: number;
};

/** The account's skill library, with how many bots use each, and New skill. */
export function SkillsCard({ skills }: { readonly skills: SkillRow[] }) {
  return (
    <Card id="skills" className={cn(lift, "scroll-mt-6 gap-4 py-5 text-t1 ring-0")}>
      <CardHeader className="px-5">
        <CardTitle className="text-[16px] font-semibold text-t1">
          <h2>{copy.title}</h2>
        </CardTitle>
        <CardDescription className="text-[13px] text-t3">{copy.sub}</CardDescription>
        <CardAction>
          <SkillDialog />
        </CardAction>
      </CardHeader>
      <CardContent className="px-5">
        {skills.length === 0 ? (
          <Empty className="rounded-lg border border-dashed border-line py-8">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Sparkles className="text-[var(--brand)]" />
              </EmptyMedia>
              <EmptyTitle className="text-[14px] text-t1">{copy.emptyTitle}</EmptyTitle>
              <EmptyDescription className="text-[13px] text-t2">
                {copy.emptyDescription}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ul className="flex flex-col gap-2">
            {skills.map((skill) => (
              <li
                key={skill.id}
                className="flex items-start gap-3 rounded-lg border border-line bg-[var(--well)]/40 px-3.5 py-3"
              >
                <Sparkles
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-[var(--brand)]"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-semibold text-t1">{skill.name}</p>
                  {skill.description ? (
                    <p className="line-clamp-2 text-[13px] text-t2">{skill.description}</p>
                  ) : null}
                </div>
                <span className="shrink-0 pt-0.5 text-[12.5px] text-t3">
                  {botCount(skill.bots)}
                </span>
                <SkillDialog
                  skill={{
                    id: skill.id,
                    name: skill.name,
                    description: skill.description,
                    instructions: skill.instructions,
                  }}
                />
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
