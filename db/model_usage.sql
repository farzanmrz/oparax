-- Apply after workspace.sql. Only the Oparax server writes these receipts.
-- A null amount means the gateway did not report a charge. An explicitly
-- reported zero (including a zero-priced request) is stored as zero.
create table if not exists outreach.gateway_usage (
  event_id uuid primary key,
  occurred_at timestamptz not null check (isfinite(occurred_at)),
  generation_id text check (generation_id ~ '^gen[_-][A-Za-z0-9._:-]{1,180}$'),
  bot_ref text check (bot_ref ~ '^[0-9a-f]{32}$'),
  run_ref text check (run_ref ~ '^[0-9a-f]{32}$'),
  task text not null check (task ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,95}$'),
  requested_model text check (requested_model ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$'),
  model_id text check (model_id ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$'),
  outcome text not null check (outcome in ('response','failed','interrupted')),
  input_tokens bigint check (input_tokens >= 0),
  output_tokens bigint check (output_tokens >= 0),
  billed_usd numeric check (billed_usd >= 0 and billed_usd < 'Infinity'::numeric),
  estimated_text_usd numeric check (estimated_text_usd >= 0 and estimated_text_usd < 'Infinity'::numeric)
);
-- Some installations began recording attempts before workspace attribution existed.
alter table outreach.gateway_usage
  add column if not exists workspace_ref text check (workspace_ref ~ '^[0-9a-f]{32}$');
create index if not exists gateway_usage_workspace_time_idx on outreach.gateway_usage(workspace_ref, occurred_at) where workspace_ref is not null;
create unique index if not exists gateway_usage_generation_idx on outreach.gateway_usage(generation_id) where generation_id is not null;
create index if not exists gateway_usage_time_idx on outreach.gateway_usage(occurred_at);
create index if not exists gateway_usage_model_time_idx on outreach.gateway_usage(model_id, occurred_at);
create index if not exists gateway_usage_bot_time_idx on outreach.gateway_usage(bot_ref, occurred_at) where bot_ref is not null;
create index if not exists gateway_usage_run_idx on outreach.gateway_usage(run_ref) where run_ref is not null;

alter table outreach.gateway_usage enable row level security;
revoke all on outreach.gateway_usage from public, anon, authenticated;

create or replace function public.outreach_model_usage_record(entry jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  receipt_id uuid := (entry->>'eventId')::uuid;
  generation text := entry->>'generationId';
  billed numeric := (entry->>'billedUsd')::numeric;
begin
  insert into outreach.gateway_usage (
    event_id, occurred_at, generation_id, workspace_ref, bot_ref, run_ref, task, requested_model,
    model_id, outcome, input_tokens, output_tokens, billed_usd, estimated_text_usd
  ) values (
    receipt_id, (entry->>'at')::timestamptz, generation, entry->>'workspaceRef', entry->>'botRef', entry->>'runRef',
    entry->>'task', entry->>'requestedModel', entry->>'modelId', entry->>'outcome',
    (entry->>'inputTokens')::bigint, (entry->>'outputTokens')::bigint, billed, (entry->>'estimatedTextUsd')::numeric
  ) on conflict do nothing;
  if found then return true; end if;

  -- A final provider receipt can supply an exact charge after an interrupted
  -- stream or a response that only included tokens. Never replace a known charge.
  if billed is not null then
    update outreach.gateway_usage g
    set billed_usd = billed,
        outcome = case when entry->>'outcome' = 'response' then 'response' else g.outcome end,
        input_tokens = coalesce(g.input_tokens, (entry->>'inputTokens')::bigint),
        output_tokens = coalesce(g.output_tokens, (entry->>'outputTokens')::bigint),
        model_id = coalesce(entry->>'modelId', g.model_id)
    where g.billed_usd is null and (g.generation_id = generation or
      (g.event_id = receipt_id and g.generation_id is not distinct from generation));
    return found;
  end if;
  return false;
end $$;

revoke all on function public.outreach_model_usage_record(jsonb) from public, anon, authenticated;
grant execute on function public.outreach_model_usage_record(jsonb) to service_role;
notify pgrst, 'reload schema';
