-- Optional public-athlete metadata, independent of the contract ledger.
-- Apply after prelaunch.sql. Existing authorization and RPC grants stay intact.
alter table ledger_spike.player add column birth_date date;

create or replace function ledger_spike.production_snapshot()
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
    'searchRank',p.search_rank,'headshot',p.headshot,'birthDate',p.birth_date) order by p.id),'[]') into catalog from ledger_spike.player p;
  return jsonb_set(result,'{directory}',catalog) || jsonb_build_object('production',true,'launchOpen',(a->>'launchOpen')::boolean);
end $$;
