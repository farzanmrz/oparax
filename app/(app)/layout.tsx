import { PostHogUserContext } from "@/components/posthog-user-context";
import { AppShell } from "@/components/shell/app-shell";
import { listBots } from "@/lib/bots/read";
import { MEMORY_LIMITS, readMemory } from "@/lib/memory/memory";
import { requireUser } from "@/lib/owner";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, supabase } = await requireUser();
  const [bots, memory] = await Promise.all([listBots(supabase), readMemory(user.id)]);
  return (
    <>
      <PostHogUserContext id={user.id} />
      <AppShell
        account={{
          email: user.email ?? "",
          memory: memory.memory,
          version: memory.version,
          limits: MEMORY_LIMITS,
        }}
        bots={bots}
      >
        {children}
      </AppShell>
    </>
  );
}
