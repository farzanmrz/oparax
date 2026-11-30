import { apps, inboxStateOf, rocketReachStateOf } from "@/components/apps/copy";
import { InboxesCard, type InboxRow } from "@/components/apps/inboxes-card";
import { RocketReachCard } from "@/components/apps/rocketreach-card";
import { MAX_BOTS_TOTAL } from "@/lib/limits";
import { requireUser } from "@/lib/owner";
import { createAdminClient } from "@/lib/supabase/admin";

function fail(what: string, error: { message: string }): never {
  throw new Error(`apps: ${what} read failed: ${error.message}`);
}

/** Connect apps: the services a bot works through, AgentMail and RocketReach. */
export default async function AppsPage() {
  const { supabase } = await requireUser();
  // Everything the owner may read comes through the RLS-scoped client; the free places are a
  // count across every account, so only that one number is read with the admin client.
  const [bots, account, slots] = await Promise.all([
    supabase
      .from("bots")
      .select("id, name, tone, email_address, inbox_state, deleting_at")
      .order("created_at", { ascending: true }),
    supabase.from("accounts").select("rocketreach_state").maybeSingle(),
    createAdminClient().rpc("sb_slots_left", { p_max: MAX_BOTS_TOTAL }),
  ]);
  if (bots.error) fail("bots", bots.error);
  if (account.error) fail("account", account.error);
  if (slots.error) fail("places", slots.error);

  // A deleted bot stays listed while its inbox is being removed, and counts nowhere else.
  const shown = bots.data.filter((bot) => !bot.deleting_at || bot.inbox_state === "deleting");
  const inboxes: InboxRow[] = shown.map((bot) => ({
    id: bot.id,
    name: bot.name,
    tone: bot.tone === "blue" ? "blue" : "teal",
    address: bot.email_address,
    inboxState: inboxStateOf(bot.inbox_state),
  }));

  return (
    <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-8 px-5 py-10 desk:px-10 desk:py-12">
      <header className="flex flex-col gap-1.5">
        <h1 className="text-[28px] font-semibold tracking-[-0.02em] text-t1">{apps.title}</h1>
        <p className="text-[14.5px] text-t2">{apps.description}</p>
      </header>
      <div className="grid items-start gap-5 min-[1100px]:grid-cols-2">
        <InboxesCard bots={inboxes} slotsLeft={slots.data ?? 0} max={MAX_BOTS_TOTAL} />
        <RocketReachCard state={rocketReachStateOf(account.data?.rocketreach_state)} />
      </div>
    </div>
  );
}
