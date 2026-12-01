import { notFound } from "next/navigation";
import { BotChat } from "@/components/chat/bot-chat";
import { readBotState } from "@/lib/bots/state";
import { readMemory } from "@/lib/memory/memory";
import { requireBot } from "@/lib/owner";

/** One bot: its chat in the middle, its computer and instructions on the right. */
export default async function BotPage({ params }: { params: Promise<{ botId: string }> }) {
  const owned = await requireBot((await params).botId);
  if (owned.bot.deleting_at) notFound();
  const [state, memory] = await Promise.all([readBotState(owned), readMemory(owned.bot.user_id)]);
  return <BotChat key={owned.bot.id} initial={state} sells={memory.memory.sells} />;
}
