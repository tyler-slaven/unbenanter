-- Production only. Apply after the seven tested ledger migrations. Never apply to development.
-- The two gates are changed by the database owner during the reviewed cutover, not by the browser.
create table ledger_spike.production_gate (
  id boolean primary key default true check(id),
  data_ready boolean not null default false,
  launch_open boolean not null default false,
  check(not launch_open or data_ready)
);
insert into ledger_spike.production_gate(id) values(true);
alter table ledger_spike.production_gate enable row level security;
revoke all on ledger_spike.production_gate from public,anon,authenticated;

-- Persist the reconciled catalog metadata used by the real auction pool.
alter table ledger_spike.player
  add column nfl_team text,
  add column prior_bid_cents integer check(prior_bid_cents >= 0),
  add column prior_status text,
  add column search_rank integer,
  add column headshot boolean not null default false;

create function ledger_spike.production_account_state()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a jsonb:=ledger_spike.account_state(); g ledger_spike.production_gate%rowtype;
declare commissioner boolean:=coalesce((a->>'isCommissioner')::boolean,false);
begin
  select * into strict g from ledger_spike.production_gate where id;
  return a || jsonb_build_object(
    'production',true,'dataReady',g.data_ready,'launchOpen',g.launch_open,
    'canReadLeague',g.data_ready and (commissioner or (g.launch_open and a->>'teamId' is not null)),
    'availableTeams',case when g.launch_open then a->'availableTeams' else '[]'::jsonb end,
    'teams',case when g.launch_open then
      (select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'initials',t.initials,'color',t.color) order by t.id),'[]') from ledger_spike.team t)
      else '[]'::jsonb end
  );
end $$;

-- Raw read_snapshot stays inaccessible to browser roles. An approved membership
-- (or an explicitly bootstrapped commissioner) and database readiness are required.
create function ledger_spike.production_snapshot()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a jsonb:=ledger_spike.production_account_state(); result jsonb; catalog jsonb;
begin
  if (a->>'canReadLeague') is distinct from 'true' then
    raise exception 'League access is not open for this account' using errcode='42501';
  end if;
  result:=ledger_spike.read_snapshot();
  if result is null then raise exception 'League records have not been staged'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'position',p.position,
    'nflTeam',p.nfl_team,'priorBidCents',p.prior_bid_cents,'priorStatus',p.prior_status,
    'searchRank',p.search_rank,'headshot',p.headshot) order by p.id),'[]') into catalog from ledger_spike.player p;
  return jsonb_set(result,'{directory}',catalog) || jsonb_build_object('production',true,'launchOpen',(a->>'launchOpen')::boolean);
end $$;
create or replace function public.spike_account_state()
returns jsonb language sql stable security invoker set search_path='' as $$select ledger_spike.production_account_state()$$;
create or replace function public.spike_league_snapshot()
returns jsonb language sql stable security invoker set search_path='' as $$select ledger_spike.production_snapshot()$$;

-- No anonymous RPC, and no write/claims RPCs during setup.
revoke all on all functions in schema ledger_spike from public,anon,authenticated;
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'spike\_%' escape '\' loop
    execute format('revoke all on function %s from public,anon,authenticated',f.sig);
  end loop;
end $$;
grant usage on schema ledger_spike to authenticated;
grant execute on function ledger_spike.production_account_state(),ledger_spike.production_snapshot() to authenticated;
grant execute on function public.spike_account_state(), public.spike_league_snapshot() to authenticated;
