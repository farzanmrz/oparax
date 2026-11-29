-- Apply after workspace.sql. The server verifies the Oparax user or Stripe
-- webhook before calling these service-only functions.
create table if not exists outreach.billing_accounts (
  user_id uuid not null references auth.users(id) on delete cascade,
  live boolean not null,
  customer_id text check (customer_id <> ''),
  checkout_nonce uuid not null default pg_catalog.gen_random_uuid(),
  checkout_id text check (checkout_id <> ''),
  revision bigint not null default 0,
  subscription jsonb check (jsonb_typeof(subscription) = 'object'),
  primary key (user_id, live),
  unique (live, customer_id)
);

-- One charge can pay several subscription invoices. A replay is idempotent
-- for each affected subscription, including in Stripe's separate test mode.
create table if not exists outreach.billing_risk_events (
  user_id uuid not null,
  live boolean not null,
  stripe_event text not null check (stripe_event <> ''),
  event_kind text not null check (event_kind in (
    'charge.refunded', 'charge.dispute.created', 'radar.early_fraud_warning.created'
  )),
  sub_id text not null check (sub_id <> ''),
  event_at timestamptz not null,
  primary key (live, stripe_event, sub_id),
  foreign key (user_id, live) references outreach.billing_accounts(user_id, live) on delete cascade
);
create index if not exists billing_risk_account_idx on outreach.billing_risk_events(user_id, live);

alter table outreach.billing_accounts enable row level security;
alter table outreach.billing_risk_events enable row level security;
revoke all on outreach.billing_accounts, outreach.billing_risk_events from public, anon, authenticated;

create or replace function public.outreach_billing_read(uid uuid, live boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  select to_jsonb(a) into result from outreach.billing_accounts a
  where a.user_id = $1 and a.live = $2;
  if not found then
    insert into outreach.billing_accounts (user_id, live) values ($1, $2)
    on conflict on constraint billing_accounts_pkey do nothing;
    select to_jsonb(a) into strict result from outreach.billing_accounts a
    where a.user_id = $1 and a.live = $2;
  end if;
  return result;
end $$;

create or replace function public.outreach_billing_find(stripe_customer text, live boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(a) from outreach.billing_accounts a
  where a.customer_id = $1 and a.live = $2
$$;

-- A Stripe customer cannot be reassigned between workspace owners.
create or replace function public.outreach_billing_bind(uid uuid, live boolean, stripe_customer text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  if $3 is null or $3 = '' then return null; end if;
  insert into outreach.billing_accounts as a (user_id, live, customer_id) values ($1, $2, $3)
  on conflict on constraint billing_accounts_pkey do update set customer_id = excluded.customer_id
  where a.customer_id is null or a.customer_id = excluded.customer_id
  returning to_jsonb(a) into result;
  return result;
exception when unique_violation then
  return null;
end $$;

-- Both session creation and nonce rotation require the same current nonce.
create or replace function public.outreach_billing_checkout(uid uuid, live boolean, nonce uuid, session_id text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update outreach.billing_accounts a
  set checkout_id = $4, checkout_nonce = case when $4 is null then pg_catalog.gen_random_uuid() else a.checkout_nonce end
  where a.user_id = $1 and a.live = $2 and a.checkout_nonce = $3 and a.customer_id is not null
    and ($4 is null or a.checkout_id is null or a.checkout_id = $4);
  return found;
end $$;

-- The caller reads the revision before retrieving canonical subscription state
-- from Stripe. An older concurrent read must fetch Stripe again after a conflict.
create or replace function public.outreach_billing_sync(uid uuid, live boolean, expected bigint, snapshot jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update outreach.billing_accounts a
  set revision = a.revision + 1, subscription = nullif($4, 'null'::jsonb)
  where a.user_id = $1 and a.live = $2 and a.revision = $3 and a.customer_id is not null;
  return found;
end $$;

create or replace function public.outreach_billing_risk(
  uid uuid, live boolean, stripe_event text, event_kind text, sub_id text, event_at timestamptz
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  insert into outreach.billing_risk_events (user_id, live, stripe_event, event_kind, sub_id, event_at)
  values ($1, $2, $3, $4, $5, $6)
  on conflict on constraint billing_risk_events_pkey do nothing;
  return found;
end $$;

revoke all on function
  public.outreach_billing_read(uuid, boolean), public.outreach_billing_find(text, boolean),
  public.outreach_billing_bind(uuid, boolean, text), public.outreach_billing_checkout(uuid, boolean, uuid, text),
  public.outreach_billing_sync(uuid, boolean, bigint, jsonb), public.outreach_billing_risk(uuid, boolean, text, text, text, timestamptz)
from public, anon, authenticated;

grant execute on function
  public.outreach_billing_read(uuid, boolean), public.outreach_billing_find(text, boolean),
  public.outreach_billing_bind(uuid, boolean, text), public.outreach_billing_checkout(uuid, boolean, uuid, text),
  public.outreach_billing_sync(uuid, boolean, bigint, jsonb), public.outreach_billing_risk(uuid, boolean, text, text, text, timestamptz)
to service_role;

notify pgrst, 'reload schema';
