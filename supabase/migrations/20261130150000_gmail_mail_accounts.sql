-- The owner's own Gmail accounts, connected with Google sign-in, that a bot may send from.
-- Owner-readable: the owner selects their own rows through RLS. Only the service role writes.
-- The refresh token lives only in Supabase Vault, written and deleted by the functions below.

create table public.mail_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null default 'gmail' check (provider in ('gmail')),
  address text not null check (address = lower(address)),
  secret_id uuid,
  state text not null default 'connected' check (state in ('connected','reconnect')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, address),
  -- A connected account always has its token; one waiting for reconnection may have none.
  check (state = 'reconnect' or secret_id is not null)
);
alter table public.mail_accounts enable row level security;
revoke all on public.mail_accounts from public, anon, authenticated;
grant all on public.mail_accounts to service_role;
grant select on public.mail_accounts to authenticated;
create policy owner_select on public.mail_accounts for select to authenticated
  using ((select auth.uid()) = user_id);

create trigger mail_accounts_set_updated_at before update on public.mail_accounts
  for each row execute function public.sb_set_updated_at();

-- A bot sends either from its own AgentMail inbox or from one connected Gmail account, never both.
-- Several bots may send from one Gmail account, so the address is unique only among AgentMail bots.
alter table public.bots add column mail_account_id uuid references public.mail_accounts(id);
create index bots_mail_account_id_idx on public.bots (mail_account_id);
alter table public.bots add constraint bots_one_mailbox_check
  check (mail_account_id is null or inbox_id is null);
alter table public.bots drop constraint if exists bots_email_address_key;
create unique index bots_email_address_idx on public.bots (email_address) where mail_account_id is null;

create function public.sb_save_mail_account(p_user uuid, p_address text, p_token text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  account uuid;
  secret uuid;
begin
  if p_token is null or p_address is null then
    raise exception 'Missing token';
  end if;
  select id, secret_id into account, secret from public.mail_accounts
  where user_id = p_user and address = lower(p_address) for update;
  if account is null then
    secret := vault.create_secret(p_token, 'gmail:' || p_user || ':' || lower(p_address));
    insert into public.mail_accounts (user_id, provider, address, secret_id)
    values (p_user, 'gmail', lower(p_address), secret) returning id into account;
  elsif secret is null then
    secret := vault.create_secret(p_token, 'gmail:' || p_user || ':' || lower(p_address));
    update public.mail_accounts set secret_id = secret, state = 'connected' where id = account;
  else
    perform vault.update_secret(secret, p_token);
    update public.mail_accounts set state = 'connected' where id = account;
  end if;
  return account;
end;
$$;
revoke execute on function public.sb_save_mail_account(uuid, text, text) from public, anon, authenticated;
grant execute on function public.sb_save_mail_account(uuid, text, text) to service_role;

-- Disconnect deletes the token. A row no bot points at goes with it; a row a bot still sends from
-- stays without a token, waiting for reconnection, so the bot keeps its address.
create function public.sb_disconnect_mail_account(p_user uuid, p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  removed_secret uuid;
begin
  select secret_id into removed_secret from public.mail_accounts
  where user_id = p_user and id = p_id for update;
  if not found then
    return 'gone';
  end if;
  delete from vault.secrets where id = removed_secret;
  if exists (select 1 from public.bots where mail_account_id = p_id) then
    update public.mail_accounts set secret_id = null, state = 'reconnect' where id = p_id;
    return 'kept';
  end if;
  delete from public.mail_accounts where id = p_id;
  return 'deleted';
end;
$$;
revoke execute on function public.sb_disconnect_mail_account(uuid, uuid) from public, anon, authenticated;
grant execute on function public.sb_disconnect_mail_account(uuid, uuid) to service_role;

-- The last setup step's Gmail choice: the bot takes the account's address and setup is done, only
-- while the bot has no address of either kind and the account is connected and the owner's.
create function public.sb_attach_mail_account(p_bot uuid, p_user uuid, p_account uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.bots as bot
  set mail_account_id = account.id,
      email_address = account.address,
      sender_name = coalesce(bot.sender_name, bot.name),
      inbox_state = 'none',
      setup_state = 'done'
  from public.mail_accounts as account
  where bot.id = p_bot and bot.user_id = p_user and bot.deleting_at is null
    and bot.email_address is null and bot.mail_account_id is null and bot.inbox_id is null
    and bot.inbox_state in ('none','failed')
    and account.id = p_account and account.user_id = p_user and account.state = 'connected';
  return found;
end;
$$;
revoke execute on function public.sb_attach_mail_account(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.sb_attach_mail_account(uuid, uuid, uuid) to service_role;
