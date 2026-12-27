-- Optional historical fantasy statistics. Owner imports only; no contract changes.
create table ledger_spike.season_production (
  season integer primary key check (season between 2000 and 2099),
  payload jsonb not null check (
    (payload->>'source') is not distinct from 'FantasyPros'
    and (payload->>'scoring') is not distinct from 'HALF'
    and (payload->>'season') is not distinct from season::text
    and jsonb_typeof(payload->'players') is not distinct from 'object'
    and jsonb_typeof(payload->'seasonComplete') is not distinct from 'boolean'
    and (payload->>'asOf')::date is not null
  )
);
alter table ledger_spike.season_production enable row level security;
revoke all on ledger_spike.season_production from public, anon, authenticated;

-- Retain the same authorization check, snapshot fields and grants.
create or replace function ledger_spike.production_snapshot()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a jsonb:=ledger_spike.production_account_state(); result jsonb; catalog jsonb; season_stats jsonb;
begin
  if (a->>'canReadLeague') is distinct from 'true' then
    raise exception 'League access is not open for this account' using errcode='42501';
  end if;
  result:=ledger_spike.read_snapshot();
  if result is null then raise exception 'League records have not been staged'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'position',p.position,
    'nflTeam',p.nfl_team,'priorBidCents',p.prior_bid_cents,'priorStatus',p.prior_status,
    'searchRank',p.search_rank,'headshot',p.headshot,'birthDate',p.birth_date) order by p.id),'[]') into catalog from ledger_spike.player p;
  select coalesce(jsonb_object_agg(season::text,payload),'{}') into season_stats from ledger_spike.season_production;
  return jsonb_set(result,'{directory}',catalog) || jsonb_build_object('production',true,'launchOpen',(a->>'launchOpen')::boolean,'seasonStats',season_stats);
end $$;
