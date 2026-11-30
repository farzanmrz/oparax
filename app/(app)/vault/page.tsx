import { apps } from "@/components/apps/copy";
import { type LoginRow, VaultCard } from "@/components/apps/vault-card";
import { requireUser } from "@/lib/owner";

function fail(what: string, error: { message: string }): never {
  throw new Error(`vault: ${what} read failed: ${error.message}`);
}

/** Vault: saved logins a bot's computer fills in only after the owner allows it. */
export default async function VaultPage() {
  const { supabase } = await requireUser();
  const [bots, logins, grants] = await Promise.all([
    supabase.from("bots").select("id, name, deleting_at"),
    supabase
      .from("vault_logins")
      .select("id, site, label, username")
      .order("created_at", { ascending: true }),
    supabase.from("vault_grants").select("login_id, bot_id"),
  ]);
  if (bots.error) fail("bots", bots.error);
  if (logins.error) fail("logins", logins.error);
  if (grants.error) fail("grants", grants.error);

  // Only a bot that is not being deleted is named as allowed.
  const live = new Map(
    bots.data.filter((bot) => !bot.deleting_at).map((bot) => [bot.id, bot.name] as const),
  );
  const rows: LoginRow[] = logins.data.map((login) => ({
    ...login,
    allowed: grants.data.flatMap((grant) => {
      const name = grant.login_id === login.id ? live.get(grant.bot_id) : undefined;
      return name ? [name] : [];
    }),
  }));

  return (
    <div className="mx-auto flex w-full max-w-[760px] flex-col gap-8 px-5 py-10 desk:px-10 desk:py-12">
      <h1 className="sr-only">{apps.vault.title}</h1>
      <VaultCard logins={rows} />
    </div>
  );
}
