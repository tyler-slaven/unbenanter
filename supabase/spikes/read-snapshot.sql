-- Development-only read slice for the existing nine-table spike.
-- Expose a small, explicitly shaped public projection, never raw private tables.
alter table ledger_spike.team add column initials text not null default 'T',
  add column color text not null default '#4678a5' check (color ~ '^#[0-9a-fA-F]{6}$');
alter table ledger_spike.player add column position text not null default 'QB';
alter table ledger_spike.season add column auction_at timestamptz,
  add column assignment_cutoff_at timestamptz;

create function ledger_spike.read_snapshot()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'openYear',st.working_year,'revision',st.revision,'snapshotAt',statement_timestamp(),
    'seasonCapCents',current_season.cap_cents,'requiredSlots',current_season.required_slots,
    'seasons',(select coalesce(jsonb_agg(jsonb_build_object('year',s.year,'phase',s.phase,
      'capCents',s.cap_cents,'requiredSlots',s.required_slots,'cutoffAt',s.cutoff_at,
      'auctionAt',s.auction_at,'assignmentCutoffAt',s.assignment_cutoff_at) order by s.year),'[]'::jsonb)
      from ledger_spike.season s where s.year>=st.working_year),
    'teams',(select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'initials',t.initials,'color',t.color) order by t.id),'[]'::jsonb) from ledger_spike.team t),
    'directory',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'position',p.position) order by p.id),'[]'::jsonb) from ledger_spike.player p),
    'contracts',(select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'playerId',c.player_id,'teamId',c.rights_team_id,
      'startYear',c.first_year,'endYear',c.first_year+c.term-1+case when c.option_status='exercised' then 1 else 0 end,
      'salaryCents',c.salary_cents,'optionYear',case when c.option_status='available' then c.first_year+3 end,
      'releaseYear',c.released_year) order by c.id),'[]'::jsonb) from ledger_spike.contract c),
    'obligations',(select coalesce(jsonb_agg(jsonb_build_object('contractId',o.contract_id,'playerId',o.player_id,
      'year',o.year,'teamId',o.paying_team_id,'kind',o.kind,'cents',o.cents,'committed',o.committed_at is not null)
      order by o.contract_id,o.year),'[]'::jsonb) from ledger_spike.cap_obligation o where o.year>=st.working_year and o.kind<>'void'),
    'summaries',(select coalesce(jsonb_agg(jsonb_build_object('teamId',q.team_id,'year',q.year,
      'salary',q.salary,'dead',q.dead,'total',q.salary+q.dead,'count',q.retained,
      'space',(b->>'available_cents')::integer,'slots',(b->>'vacancies')::integer,'minimum',(b->>'minimum_cents')::integer,
      'discretionary',(b->>'discretionary_cents')::integer,'ready',(b->>'ready')::boolean) order by q.year,q.team_id),'[]'::jsonb)
      from (select t.id team_id,s.year,coalesce(sum(o.cents) filter(where o.kind='salary'),0) salary,
        coalesce(sum(o.cents) filter(where o.kind='dead_cap'),0) dead,count(o.contract_id) filter(where o.kind='salary') retained
        from ledger_spike.team t cross join ledger_spike.season s left join ledger_spike.cap_obligation o
        on o.year=s.year and o.paying_team_id=t.id where s.year>=st.working_year group by t.id,s.year) q
      cross join lateral ledger_spike.budget(q.team_id,q.year) b),
    'activity',(select coalesce(jsonb_agg(jsonb_build_object('date',a.created_at,'teamId',c.rights_team_id,'player',p.name,
      'action','Cut','detail',format('Released %s+ rights',a.effective_year)) order by a.created_at desc),'[]'::jsonb)
      from (select created_at,effective_year,payload->'result'->>'contract_id' contract_id from ledger_spike.action_event
        where action='cut' order by created_at desc limit 100) a
      join ledger_spike.contract c on c.id::text=a.contract_id join ledger_spike.player p on p.id=c.player_id)
  ) from ledger_spike.league_state st join ledger_spike.season current_season on current_season.year=st.working_year where st.id;
$$;

-- This function is intentionally a public READ; it has no actor or identity fields,
-- no inputs or dynamic SQL, and cannot write. Internal mutation grants are unchanged.
revoke execute on function ledger_spike.read_snapshot() from public,anon,authenticated;
grant usage on schema ledger_spike to anon;
grant execute on function ledger_spike.read_snapshot() to anon,authenticated;
create function public.spike_league_snapshot() returns jsonb
language sql stable security invoker set search_path = '' as $$ select ledger_spike.read_snapshot() $$;
revoke execute on function public.spike_league_snapshot() from public,anon,authenticated;
grant execute on function public.spike_league_snapshot() to anon,authenticated;
