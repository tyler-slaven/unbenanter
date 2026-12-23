-- Temporary private, read-only commissioner review before the genuine season
-- closes. Never put real records in the anonymous fictional development RPC.
create table ledger_spike.offseason_review (
  id boolean primary key default true check (id),
  snapshot jsonb not null check (jsonb_typeof(snapshot)='object' and snapshot->>'reviewOnly'='true'),
  updated_at timestamptz not null default now()
);
alter table ledger_spike.offseason_review enable row level security;
revoke all on table ledger_spike.offseason_review from public,anon,authenticated;

create function ledger_spike.read_offseason_review()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=ledger_spike.require_verified_account(); result jsonb;
begin
  if not exists(select 1 from ledger_spike.commissioner where user_id=actor) then
    raise exception 'Commissioner access required' using errcode='42501';
  end if;
  select snapshot into result from ledger_spike.offseason_review where id;
  if result is null then raise exception 'Commissioner preview has not been staged'; end if;
  return result;
end $$;
revoke all on function ledger_spike.read_offseason_review() from public,anon,authenticated;
grant execute on function ledger_spike.read_offseason_review() to authenticated;

create function public.spike_offseason_review() returns jsonb
language sql stable security invoker set search_path='' as $$
  select ledger_spike.read_offseason_review()
$$;
revoke all on function public.spike_offseason_review() from public,anon,authenticated;
grant execute on function public.spike_offseason_review() to authenticated;
