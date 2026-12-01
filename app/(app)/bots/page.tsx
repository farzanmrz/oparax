import { redirect } from "next/navigation";
import { NewBotButton } from "@/components/shell/roster";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { listBots } from "@/lib/bots/read";
import { landingContent } from "@/lib/landing/content";
import { readMemory } from "@/lib/memory/memory";
import { requireUser } from "@/lib/owner";

const copy = landingContent.shell.empty;

/** No business memory yet goes to /welcome; no bot shows the empty roster; else the first bot. */
export default async function BotsPage() {
  const { user, supabase } = await requireUser();
  const [memory, bots] = await Promise.all([readMemory(user.id), listBots(supabase)]);
  if (!memory.doneAt) redirect("/welcome");
  if (bots[0]) redirect(`/bots/${bots[0].id}`);
  return (
    <div className="flex min-h-dvh items-center justify-center p-6">
      <Empty className="max-w-md">
        <EmptyHeader>
          <EmptyTitle className="text-[20px] font-semibold tracking-[-0.02em] text-t1">
            {copy.title}
          </EmptyTitle>
          <EmptyDescription className="text-[14px] text-t2">{copy.description}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <NewBotButton labeled />
        </EmptyContent>
      </Empty>
    </div>
  );
}
