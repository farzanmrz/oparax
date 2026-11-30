import { notFound } from "next/navigation";
import { ComputerScreen } from "@/components/computer/controls";
import { readBotState } from "@/lib/bots/state";
import { requireBot } from "@/lib/owner";

/** The bot's computer at full size: its live screen, Take control, and the chat beside it. */
export default async function ComputerPage({ params }: { params: Promise<{ botId: string }> }) {
  const owned = await requireBot((await params).botId);
  if (owned.bot.deleting_at) notFound();
  return <ComputerScreen key={owned.bot.id} initial={await readBotState(owned)} />;
}
