-- Applied via the Supabase MCP server
-- Owner-readable tables allow SELECT through RLS. Server-only tables have no client grants or policies.

create table public.accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  memory jsonb not null default '{}',
  memory_version integer not null default 0,
  memory_done_at timestamptz,
  rocketreach_secret_id uuid,
  rocketreach_state text not null default 'none' check (rocketreach_state in ('none','connected','invalid')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.accounts enable row level security;
revoke all on public.accounts from public, anon, authenticated;
grant all on public.accounts to service_role;
grant select on public.accounts to authenticated;
create policy owner_select on public.accounts for select to authenticated
  using ((select auth.uid()) = user_id);

create table public.bots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  tone text not null check (tone in ('teal','blue')),
  instructions text not null default '',
  setup_state text not null default 'who' check (setup_state in ('who','where','send','done')),
  trust text not null default 'ask' check (trust in ('ask','auto')),
  sender_name text,
  inbox_display_name text,
  email_local text,
  email_address text unique,
  inbox_id text unique,
  inbox_state text not null default 'none' check (inbox_state in ('none','creating','ready','failed','deleting')),
  inbox_claimed_at timestamptz,
  state text not null default 'idle' check (state in ('idle','working')),
  state_line text not null default '',
  open_interactions jsonb not null default '[]',
  deleting_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index bots_user_id_created_at_idx on public.bots (user_id, created_at);
create unique index bots_user_id_idx on public.bots (user_id) where setup_state <> 'done' and deleting_at is null;
alter table public.bots enable row level security;
revoke all on public.bots from public, anon, authenticated;
grant all on public.bots to service_role;
grant select on public.bots to authenticated;
create policy owner_select on public.bots for select to authenticated
  using ((select auth.uid()) = user_id);

create table public.agent_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  bot_id uuid references public.bots(id) on delete cascade,
  mode text not null check (mode in ('bot','memory','timer')),
  runtime text not null,
  session_id text not null unique,
  follow_up_id uuid unique,
  seeded boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index agent_sessions_bot_id_runtime_idx on public.agent_sessions (bot_id, runtime) where mode = 'bot';
create unique index agent_sessions_user_id_runtime_idx on public.agent_sessions (user_id, runtime) where mode = 'memory';
create index agent_sessions_user_id_idx on public.agent_sessions (user_id);
create index agent_sessions_bot_id_idx on public.agent_sessions (bot_id);
alter table public.agent_sessions enable row level security;
revoke all on public.agent_sessions from public, anon, authenticated;
grant all on public.agent_sessions to service_role;

create table public.chat_messages (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  bot_id uuid references public.bots(id) on delete cascade,
  session_id text not null,
  turn_id text not null,
  role text not null check (role in ('owner','bot')),
  text text not null,
  created_at timestamptz not null default now(),
  unique (session_id, turn_id, role)
);
create index chat_messages_bot_id_id_idx on public.chat_messages (bot_id, id);
create index chat_messages_user_id_idx on public.chat_messages (user_id);
alter table public.chat_messages enable row level security;
revoke all on public.chat_messages from public, anon, authenticated;
grant all on public.chat_messages to service_role;

create table public.skills (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  description text not null default '',
  instructions text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index skills_user_id_lower_name_idx on public.skills (user_id, lower(name));
alter table public.skills enable row level security;
revoke all on public.skills from public, anon, authenticated;
grant all on public.skills to service_role;
grant select on public.skills to authenticated;
create policy owner_select on public.skills for select to authenticated
  using ((select auth.uid()) = user_id);

create table public.bot_skills (
  bot_id uuid references public.bots(id) on delete cascade,
  skill_id uuid references public.skills(id) on delete cascade,
  user_id uuid not null,
  primary key (bot_id, skill_id)
);
create index bot_skills_skill_id_idx on public.bot_skills (skill_id);
alter table public.bot_skills enable row level security;
revoke all on public.bot_skills from public, anon, authenticated;
grant all on public.bot_skills to service_role;
grant select on public.bot_skills to authenticated;
create policy owner_select on public.bot_skills for select to authenticated
  using ((select auth.uid()) = user_id);

create table public.people (
  id uuid primary key default gen_random_uuid(),
  bot_id uuid not null references public.bots(id) on delete cascade,
  user_id uuid not null,
  identity text not null,
  name text not null,
  role text not null,
  company text not null,
  profile_url text,
  evidence jsonb not null,
  email text,
  email_source text check (email_source in ('page','rocketreach')),
  email_state text not null default 'unknown' check (email_state in ('unknown','found','bad')),
  lookup_state text not null default 'none' check (lookup_state in ('none','pending','done','failed','unknown')),
  lookup_ref text,
  lookup_claimed_at timestamptz,
  status text not null default 'shown' check (status in ('shown','saved','skipped')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bot_id, identity)
);
create index people_bot_id_status_idx on public.people (bot_id, status);
alter table public.people enable row level security;
revoke all on public.people from public, anon, authenticated;
grant all on public.people to service_role;
grant select on public.people to authenticated;
create policy owner_select on public.people for select to authenticated
  using ((select auth.uid()) = user_id);

create table public.emails (
  id uuid primary key default gen_random_uuid(),
  bot_id uuid not null references public.bots(id) on delete cascade,
  user_id uuid not null,
  person_id uuid not null references public.people(id) on delete cascade,
  kind text not null check (kind in ('first','follow_up','reply')),
  origin text not null check (origin in ('turn','timer')),
  to_address text not null,
  subject text not null,
  body text not null,
  version integer not null default 1,
  status text not null default 'draft' check (status in ('draft','sending','sent','unconfirmed','failed','discarded')),
  held text check (held in ('emails_cap','mail_cap')),
  attempt uuid,
  claimed_at timestamptz,
  provider_message_id text unique,
  thread_id text,
  in_reply_to text,
  error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index emails_bot_id_status_idx on public.emails (bot_id, status);
create index emails_person_id_idx on public.emails (person_id);
create index emails_thread_id_idx on public.emails (thread_id);
create unique index emails_first_per_person_idx on public.emails (person_id) where kind = 'first' and status in ('draft','sending','sent','unconfirmed','failed');
create unique index emails_follow_up_per_person_idx on public.emails (person_id) where kind = 'follow_up' and status in ('draft','sending','sent','unconfirmed','failed');
alter table public.emails enable row level security;
revoke all on public.emails from public, anon, authenticated;
grant all on public.emails to service_role;
grant select on public.emails to authenticated;
create policy owner_select on public.emails for select to authenticated
  using ((select auth.uid()) = user_id);

create table public.inbound_messages (
  id text primary key,
  ref uuid not null default gen_random_uuid() unique,
  bot_id uuid not null references public.bots(id) on delete cascade,
  user_id uuid not null,
  person_id uuid references public.people(id) on delete set null,
  thread_id text,
  from_address text not null,
  subject text not null default '',
  text text not null default '',
  kind text not null check (kind in ('reply','bounce','other')),
  received_at timestamptz not null,
  seen_at timestamptz,
  created_at timestamptz not null default now()
);
create index inbound_messages_bot_id_received_at_desc_idx on public.inbound_messages (bot_id, received_at desc);
create index inbound_messages_person_id_idx on public.inbound_messages (person_id);
alter table public.inbound_messages enable row level security;
revoke all on public.inbound_messages from public, anon, authenticated;
grant all on public.inbound_messages to service_role;

create table public.follow_ups (
  id uuid primary key default gen_random_uuid(),
  email_id uuid not null unique references public.emails(id) on delete cascade,
  bot_id uuid not null references public.bots(id) on delete cascade,
  user_id uuid not null,
  person_id uuid not null references public.people(id) on delete cascade,
  due_at timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled','drafted','sent','cancelled')),
  cancel_reason text check (cancel_reason in ('reply','bounce','discarded','failed')),
  attempts integer not null default 0,
  claimed_until timestamptz,
  follow_up_email_id uuid references public.emails(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index follow_ups_due_at_idx on public.follow_ups (due_at) where status = 'scheduled';
create index follow_ups_bot_id_idx on public.follow_ups (bot_id);
create index follow_ups_person_id_idx on public.follow_ups (person_id);
create index follow_ups_follow_up_email_id_idx on public.follow_ups (follow_up_email_id);
alter table public.follow_ups enable row level security;
revoke all on public.follow_ups from public, anon, authenticated;
grant all on public.follow_ups to service_role;
grant select on public.follow_ups to authenticated;
create policy owner_select on public.follow_ups for select to authenticated
  using ((select auth.uid()) = user_id);

create table public.suppressed_addresses (
  user_id uuid not null,
  address text not null,
  reason text not null check (reason in ('bounce')),
  created_at timestamptz not null default now(),
  primary key (user_id, address)
);
alter table public.suppressed_addresses enable row level security;
revoke all on public.suppressed_addresses from public, anon, authenticated;
grant all on public.suppressed_addresses to service_role;

create table public.page_reads (
  bot_id uuid not null references public.bots(id) on delete cascade,
  url text not null,
  text text not null,
  source text not null check (source in ('fetch','computer')),
  read_at timestamptz not null default now(),
  primary key (bot_id, url)
);
alter table public.page_reads enable row level security;
revoke all on public.page_reads from public, anon, authenticated;
grant all on public.page_reads to service_role;

create table public.vault_logins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  site text not null,
  label text not null,
  username text not null,
  secret_id uuid not null,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, site)
);
alter table public.vault_logins enable row level security;
revoke all on public.vault_logins from public, anon, authenticated;
grant all on public.vault_logins to service_role;
grant select on public.vault_logins to authenticated;
create policy owner_select on public.vault_logins for select to authenticated
  using ((select auth.uid()) = user_id);

create table public.vault_grants (
  login_id uuid references public.vault_logins(id) on delete cascade,
  bot_id uuid references public.bots(id) on delete cascade,
  user_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (login_id, bot_id)
);
create index vault_grants_bot_id_idx on public.vault_grants (bot_id);
alter table public.vault_grants enable row level security;
revoke all on public.vault_grants from public, anon, authenticated;
grant all on public.vault_grants to service_role;
grant select on public.vault_grants to authenticated;
create policy owner_select on public.vault_grants for select to authenticated
  using ((select auth.uid()) = user_id);

create table public.computers (
  bot_id uuid primary key references public.bots(id) on delete cascade,
  user_id uuid not null,
  status text not null default 'ready' check (status in ('starting','ready','failed')),
  driver text not null default 'bot' check (driver in ('bot','owner')),
  epoch integer not null default 0,
  granted_until timestamptz,
  endpoint text,
  last_active_at timestamptz,
  filling boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.computers enable row level security;
revoke all on public.computers from public, anon, authenticated;
grant all on public.computers to service_role;
grant select on public.computers to authenticated;
create policy owner_select on public.computers for select to authenticated
  using ((select auth.uid()) = user_id);

create table public.site_visits (
  user_id uuid not null,
  site text not null,
  identity text not null,
  day date not null,
  count integer not null default 0,
  primary key (user_id, site, identity, day)
);
alter table public.site_visits enable row level security;
revoke all on public.site_visits from public, anon, authenticated;
grant all on public.site_visits to service_role;

create table public.usage_ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  bot_id uuid,
  session_id text,
  kind text not null check (kind in ('model','search','computer')),
  usd numeric(10,6) not null,
  basis text not null check (basis in ('gateway','estimate','bound')),
  model text,
  tokens_in integer,
  tokens_out integer,
  external_id text,
  day date not null default (now() at time zone 'utc')::date,
  created_at timestamptz not null default now()
);
create unique index usage_ledger_kind_external_id_idx on public.usage_ledger (kind, external_id) where external_id is not null;
create index usage_ledger_user_id_day_idx on public.usage_ledger (user_id, day);
alter table public.usage_ledger enable row level security;
revoke all on public.usage_ledger from public, anon, authenticated;
grant all on public.usage_ledger to service_role;

create table public.run_claims (
  job text primary key,
  run_id text not null,
  expires_at timestamptz not null
);
alter table public.run_claims enable row level security;
revoke all on public.run_claims from public, anon, authenticated;
grant all on public.run_claims to service_role;

revoke all on sequence public.chat_messages_id_seq, public.usage_ledger_id_seq from public, anon, authenticated;
grant all on sequence public.chat_messages_id_seq, public.usage_ledger_id_seq to service_role;

create function public.sb_set_updated_at() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke execute on function public.sb_set_updated_at() from public, anon, authenticated;
grant execute on function public.sb_set_updated_at() to service_role;

create trigger accounts_set_updated_at before update on public.accounts
  for each row execute function public.sb_set_updated_at();
create trigger bots_set_updated_at before update on public.bots
  for each row execute function public.sb_set_updated_at();
create trigger skills_set_updated_at before update on public.skills
  for each row execute function public.sb_set_updated_at();
create trigger people_set_updated_at before update on public.people
  for each row execute function public.sb_set_updated_at();
create trigger emails_set_updated_at before update on public.emails
  for each row execute function public.sb_set_updated_at();
create trigger follow_ups_set_updated_at before update on public.follow_ups
  for each row execute function public.sb_set_updated_at();
create trigger vault_logins_set_updated_at before update on public.vault_logins
  for each row execute function public.sb_set_updated_at();
create trigger computers_set_updated_at before update on public.computers
  for each row execute function public.sb_set_updated_at();

create function public.sb_ensure_account(p_user uuid) returns void
language sql security definer set search_path = '' as $$
insert into public.accounts (user_id) values (p_user) on conflict (user_id) do nothing;
$$;
revoke execute on function public.sb_ensure_account(uuid) from public, anon, authenticated;
grant execute on function public.sb_ensure_account(uuid) to service_role;

create function public.sb_secret_read(p_id uuid) returns text
language sql stable security definer set search_path = '' as $$
select decrypted_secret from vault.decrypted_secrets where id = p_id;
$$;
revoke execute on function public.sb_secret_read(uuid) from public, anon, authenticated;
grant execute on function public.sb_secret_read(uuid) to service_role;

create function public.sb_save_login(
  p_user uuid,
  p_id uuid,
  p_site text,
  p_label text,
  p_username text,
  p_password text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  secret uuid;
  login uuid;
begin
  if p_password is null then
    raise exception 'Missing password';
  end if;
  if p_id is null then
    secret := vault.create_secret(p_password, 'login:' || p_user || ':' || lower(p_site));
    insert into public.vault_logins (user_id, site, label, username, secret_id)
    values (p_user, lower(p_site), p_label, p_username, secret) returning id into login;
    return login;
  end if;

  update public.vault_logins set version = version + 1
  where user_id = p_user and id = p_id returning secret_id into secret;
  if not found then
    raise exception 'Login unavailable';
  end if;
  perform vault.update_secret(secret, p_password);
  delete from public.vault_grants where login_id = p_id;
  return p_id;
end;
$$;
revoke execute on function public.sb_save_login(uuid, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.sb_save_login(uuid, uuid, text, text, text, text) to service_role;

create function public.sb_delete_login(p_user uuid, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  removed_secret uuid;
begin
  delete from public.vault_logins where user_id = p_user and id = p_id returning secret_id into removed_secret;
  delete from vault.secrets where id = removed_secret;
end;
$$;
revoke execute on function public.sb_delete_login(uuid, uuid) from public, anon, authenticated;
grant execute on function public.sb_delete_login(uuid, uuid) to service_role;

create function public.sb_set_rocketreach(p_user uuid, p_key text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  secret uuid;
begin
  if p_key is null then
    raise exception 'Missing key';
  end if;
  perform public.sb_ensure_account(p_user);
  select rocketreach_secret_id into strict secret from public.accounts where user_id = p_user for update;
  if secret is null then
    secret := vault.create_secret(p_key, 'rocketreach:' || p_user);
  else
    perform vault.update_secret(secret, p_key);
  end if;
  update public.accounts set rocketreach_secret_id = secret, rocketreach_state = 'connected' where user_id = p_user;
end;
$$;
revoke execute on function public.sb_set_rocketreach(uuid, text) from public, anon, authenticated;
grant execute on function public.sb_set_rocketreach(uuid, text) to service_role;

create function public.sb_clear_rocketreach(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  removed_secret uuid;
begin
  select rocketreach_secret_id into removed_secret from public.accounts where user_id = p_user for update;
  delete from vault.secrets where id = removed_secret;
  update public.accounts set rocketreach_secret_id = null, rocketreach_state = 'none' where user_id = p_user;
end;
$$;
revoke execute on function public.sb_clear_rocketreach(uuid) from public, anon, authenticated;
grant execute on function public.sb_clear_rocketreach(uuid) to service_role;

create function public.sb_slots_left(p_max integer) returns integer
language sql stable security definer set search_path = '' as $$
select (p_max - count(*))::integer from public.bots where inbox_state in ('creating','ready','deleting');
$$;
revoke execute on function public.sb_slots_left(integer) from public, anon, authenticated;
grant execute on function public.sb_slots_left(integer) to service_role;

create function public.sb_claim_inbox_slot(p_bot uuid, p_user uuid, p_max integer) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  lock table public.bots in share row exclusive mode;
  update public.bots set inbox_state = 'creating', inbox_claimed_at = now()
  where id = p_bot and user_id = p_user and inbox_state in ('none','failed')
    and public.sb_slots_left(p_max) > 0;
  return found;
end;
$$;
revoke execute on function public.sb_claim_inbox_slot(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.sb_claim_inbox_slot(uuid, uuid, integer) to service_role;

create function public.sb_claim_email(
  p_email uuid,
  p_bot uuid,
  p_user uuid,
  p_version integer,
  p_attempt uuid,
  p_daily_max integer
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  mail public.emails%rowtype;
  utc_start timestamptz := date_trunc('day', now(), 'UTC');
begin
  -- Separate drafts for the same bot compete for the same daily allowance.
  perform 1 from public.bots where id = p_bot and user_id = p_user for no key update;
  select * into mail from public.emails where id = p_email and bot_id = p_bot and user_id = p_user for update;
  if not found then return 'gone'; end if;
  if mail.version is distinct from p_version or mail.status not in ('draft','failed') then return 'stale'; end if;
  if mail.kind = 'first' and (
    select count(*) from public.emails
    where bot_id = p_bot and kind = 'first' and status in ('sending','sent','unconfirmed')
      and claimed_at >= utc_start and claimed_at < utc_start + interval '24 hours'
  ) >= p_daily_max then
    update public.emails set held = 'emails_cap' where id = p_email;
    return 'cap';
  end if;
  update public.emails set status = 'sending', attempt = p_attempt, claimed_at = now(), held = null, error = null
  where id = p_email;
  return 'claimed';
end;
$$;
revoke execute on function public.sb_claim_email(uuid, uuid, uuid, integer, uuid, integer) from public, anon, authenticated;
grant execute on function public.sb_claim_email(uuid, uuid, uuid, integer, uuid, integer) to service_role;

create function public.sb_finish_send(
  p_email uuid,
  p_attempt uuid,
  p_message_id text,
  p_thread_id text,
  p_sent_at timestamptz,
  p_follow_up_days integer
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  mail public.emails%rowtype;
begin
  update public.emails set status = 'sent', provider_message_id = p_message_id, thread_id = p_thread_id, sent_at = p_sent_at
  where id = p_email and attempt = p_attempt and status in ('sending','unconfirmed') returning * into mail;
  if not found then return; end if;
  if mail.kind = 'first' then
    insert into public.follow_ups (email_id, bot_id, user_id, person_id, due_at)
    values (mail.id, mail.bot_id, mail.user_id, mail.person_id, p_sent_at + p_follow_up_days * interval '24 hours')
    on conflict (email_id) do nothing;
  elsif mail.kind = 'follow_up' then
    update public.follow_ups set status = 'sent' where follow_up_email_id = mail.id;
  end if;
end;
$$;
revoke execute on function public.sb_finish_send(uuid, uuid, text, text, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.sb_finish_send(uuid, uuid, text, text, timestamptz, integer) to service_role;

create function public.sb_cancel_follow_up(p_user uuid, p_person uuid, p_reason text) returns void
language sql security definer set search_path = '' as $$
with cancelled as (
  update public.follow_ups set status = 'cancelled', cancel_reason = p_reason
  where user_id = p_user and person_id = p_person and status in ('scheduled','drafted')
  returning follow_up_email_id
)
update public.emails set status = 'discarded'
where user_id = p_user and person_id = p_person and status = 'draft'
  and id in (select follow_up_email_id from cancelled);
$$;
revoke execute on function public.sb_cancel_follow_up(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.sb_cancel_follow_up(uuid, uuid, text) to service_role;

create function public.sb_ingest_message(
  p_bot uuid,
  p_user uuid,
  p_id text,
  p_thread_id text,
  p_from text,
  p_subject text,
  p_text text,
  p_kind text,
  p_person uuid,
  p_received_at timestamptz
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  message public.inbound_messages%rowtype;
  inserted boolean;
  bounced_address text;
begin
  if p_person is not null and not exists (
    select 1 from public.people where id = p_person and bot_id = p_bot and user_id = p_user
  ) then
    raise exception 'Person unavailable';
  end if;
  insert into public.inbound_messages (id, bot_id, user_id, person_id, thread_id, from_address, subject, text, kind, received_at)
  values (p_id, p_bot, p_user, p_person, p_thread_id, p_from, p_subject, p_text, p_kind, p_received_at)
  on conflict (id) do nothing returning * into message;
  inserted := found;
  if not inserted then
    select * into strict message from public.inbound_messages where id = p_id and bot_id = p_bot and user_id = p_user;
  end if;
  if message.kind = 'bounce' then
    update public.people set email_state = 'bad'
    where id = message.person_id and bot_id = p_bot and user_id = p_user returning lower(email) into bounced_address;
    if bounced_address is not null then
      insert into public.suppressed_addresses (user_id, address, reason) values (p_user, bounced_address, 'bounce')
      on conflict (user_id, address) do nothing;
    end if;
  end if;
  if message.kind in ('reply','bounce') then
    perform public.sb_cancel_follow_up(p_user, message.person_id, message.kind);
  end if;
  return case when inserted then 'inserted' else 'duplicate' end;
end;
$$;
revoke execute on function public.sb_ingest_message(uuid, uuid, text, text, text, text, text, text, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.sb_ingest_message(uuid, uuid, text, text, text, text, text, text, uuid, timestamptz) to service_role;

create function public.sb_move_control(p_bot uuid, p_user uuid, p_to text, p_epoch integer) returns integer
language sql security definer set search_path = '' as $$
update public.computers set driver = p_to, epoch = epoch + 1
where bot_id = p_bot and user_id = p_user and epoch = p_epoch returning epoch;
$$;
revoke execute on function public.sb_move_control(uuid, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.sb_move_control(uuid, uuid, text, integer) to service_role;

create function public.sb_bump_site_visit(p_user uuid, p_site text, p_identity text, p_max integer) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.site_visits as visits (user_id, site, identity, day, count)
  select p_user, p_site, p_identity, (now() at time zone 'utc')::date, 1 where p_max > 0
  on conflict (user_id, site, identity, day) do update set count = visits.count + 1 where visits.count < p_max;
  return found;
end;
$$;
revoke execute on function public.sb_bump_site_visit(uuid, text, text, integer) from public, anon, authenticated;
grant execute on function public.sb_bump_site_visit(uuid, text, text, integer) to service_role;

create function public.sb_claim_run(p_job text, p_run_id text, p_ttl_seconds integer) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.run_claims as claim (job, run_id, expires_at)
  values (p_job, p_run_id, now() + make_interval(secs => p_ttl_seconds))
  on conflict (job) do update set run_id = excluded.run_id, expires_at = excluded.expires_at
  where claim.expires_at <= now();
  return found;
end;
$$;
revoke execute on function public.sb_claim_run(text, text, integer) from public, anon, authenticated;
grant execute on function public.sb_claim_run(text, text, integer) to service_role;

create function public.sb_release_run(p_job text, p_run_id text) returns void
language sql security definer set search_path = '' as $$
delete from public.run_claims where job = p_job and run_id = p_run_id;
$$;
revoke execute on function public.sb_release_run(text, text) from public, anon, authenticated;
grant execute on function public.sb_release_run(text, text) to service_role;

create function public.sb_spent_today(p_user uuid) returns numeric
language sql stable security definer set search_path = '' as $$
select coalesce(sum(usd), 0) from public.usage_ledger where user_id = p_user and day = (now() at time zone 'utc')::date;
$$;
revoke execute on function public.sb_spent_today(uuid) from public, anon, authenticated;
grant execute on function public.sb_spent_today(uuid) to service_role;
