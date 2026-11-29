import { WelcomeChat } from "@/components/chat/welcome-chat";
import { readMemory } from "@/lib/memory/memory";
import { requireUser } from "@/lib/owner";

/** The business memory conversation, before the first bot. */
export default async function WelcomePage() {
  const { user } = await requireUser();
  const stored = await readMemory(user.id);
  return <WelcomeChat memory={stored.memory} done={stored.doneAt !== null} />;
}
