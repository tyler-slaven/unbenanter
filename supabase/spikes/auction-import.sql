-- Reviewed auction import, development ledger. No live Sleeper writes.
alter table ledger_spike.season add column auction_finalized_at timestamptz,
  add column auction_source_ref text;
alter table ledger_spike.team_season add column sleeper_roster_id integer;
create unique index unique_season_sleeper_roster on ledger_spike.team_season(year,sleeper_roster_id) where sleeper_roster_id is not null;
alter table ledger_spike.contract add column source_draft_ref text,
  add column source_pick_no integer, add column term_pending boolean not null default false;
alter table ledger_spike.contract add constraint auction_source_pair check
  ((source_draft_ref is null and source_pick_no is null) or (source_draft_ref is not null and source_pick_no>0));
alter table ledger_spike.contract add constraint pending_term_shape check (not term_pending or (term=1 and option_status='none' and source_draft_ref is not null));
create unique index unique_auction_pick on ledger_spike.contract(source_draft_ref,source_pick_no) where source_draft_ref is not null;
alter table ledger_spike.action_event drop constraint action_event_action_check;
alter table ledger_spike.action_event add constraint action_event_action_check check(action in ('cut','lock','trade','correction','schedule','season_close','auction_import'));

-- The locked auction budget is immutable. During the active season, display the
-- remaining cap and vacancies after purchases instead of the pre-auction reserve.
create or replace function ledger_spike.budget(p_team integer,p_year integer)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('available_cents',x.available,'vacancies',x.vacancies,
    'minimum_cents',x.vacancies*100,'discretionary_cents',x.available-x.vacancies*100,'ready',x.available>=x.vacancies*100)
  from (
    select case when s.phase='draft_locked' and ts.locked_budget_cents is not null then ts.locked_budget_cents
      else s.cap_cents-coalesce(sum(o.cents),0) end available,
      case when s.phase='draft_locked' and ts.locked_vacancies is not null then ts.locked_vacancies
      else greatest(0,s.required_slots-count(*) filter(where o.kind='salary')) end vacancies
    from ledger_spike.season s left join ledger_spike.team_season ts on ts.year=s.year and ts.team_id=p_team
    left join ledger_spike.cap_obligation o on o.year=s.year and o.paying_team_id=p_team where s.year=p_year
    group by s.phase,s.cap_cents,s.required_slots,ts.locked_budget_cents,ts.locked_vacancies
  ) x;
$$;

-- Commissioner-supplied reviewed data is validated against the authoritative
-- ledger, not against mutable browser calculations. Rehearsals are read-only.
create function ledger_spike.auction_plan(p_input jsonb,p_at timestamptz)
returns jsonb language plpgsql stable set search_path='' as $$
declare st ledger_spike.league_state%rowtype; s ledger_spike.season%rowtype;
  picked record; franchise record; existing ledger_spike.cap_obligation%rowtype;
  directory_name text; draft_ref text; source text; issues jsonb:='[]'; summaries jsonb:='[]';
  seen_picks integer[]:='{}'; seen_players text[]:='{}'; counts jsonb; info jsonb;
  new_count integer:=0; keeper_count integer:=0; spent bigint; acquired integer; reserve integer; vacancies integer;
  effective_lock boolean; calendar_ready boolean; map_count integer; mapped_count integer; pending boolean;
begin
  select * into strict st from ledger_spike.league_state where id;
  select * into strict s from ledger_spike.season where year=st.working_year;
  if s.phase not in ('offseason_open','draft_locked') then raise exception 'Auction import is only available for an open or locked offseason'; end if;
  if p_input is null or jsonb_typeof(p_input)<>'object' or octet_length(p_input::text)>500000 then raise exception 'Invalid import payload'; end if;
  source:=p_input->>'source'; draft_ref:=p_input->>'draft_ref';
  if source is null or source not in ('sleeper','manual') or draft_ref is null or draft_ref !~ '^[A-Za-z0-9_-]{1,100}$'
    or (source='sleeper' and draft_ref !~ '^[0-9]{1,30}$') then raise exception 'Valid draft reference and source required'; end if;
  if p_input->>'year' is distinct from s.year::text then raise exception 'Draft season does not match the working year'; end if;
  if jsonb_typeof(p_input->'picks') is distinct from 'array' or jsonb_array_length(p_input->'picks')>400
    or jsonb_typeof(p_input->'roster_map') is distinct from 'object' then raise exception 'Invalid picks or roster mapping'; end if;
  if exists(select 1 from jsonb_each(p_input->'roster_map') m where m.key !~ '^[1-9][0-9]{0,5}$'
     or jsonb_typeof(m.value)<>'number' or m.value::text !~ '^[1-9][0-9]{0,8}$') then raise exception 'Invalid roster mapping'; end if;
  select count(*),count(distinct value),count(t.id) into map_count,mapped_count,acquired
  from jsonb_each_text(p_input->'roster_map') m left join ledger_spike.team t on t.id=m.value::integer;
  if map_count<>mapped_count or acquired<>map_count then raise exception 'Roster mapping must be one-to-one and use known franchises'; end if;
  if exists(select 1 from ledger_spike.team_season ts where ts.year=s.year and ts.sleeper_roster_id is not null
    and (p_input->'roster_map'->>ts.sleeper_roster_id::text) is distinct from ts.team_id::text)
    then raise exception 'Mapping conflicts with the existing season mapping'; end if;
  if exists(select 1 from ledger_spike.contract where source_draft_ref=draft_ref) then raise exception 'Draft reference was already imported'; end if;
  for picked in select * from jsonb_to_recordset(p_input->'picks') as x(
    pick_no integer,player_id text,roster_id integer,amount_cents integer,keeper boolean,rookie boolean,name text,position text)
  loop
    if picked.pick_no is null or picked.pick_no<=0 or picked.roster_id is null or picked.roster_id<=0
      or picked.player_id is null or picked.player_id !~ '^[A-Za-z0-9_-]{1,64}$' or picked.keeper is null
      or picked.amount_cents is null or picked.amount_cents<0 or picked.amount_cents%100<>0
      or (not picked.keeper and (picked.amount_cents<100 or picked.rookie is null))
      then raise exception 'Invalid pick row: % (positive whole-dollar bid and rookie classification required for awards)',coalesce(picked.pick_no::text,'missing number'); end if;
    if picked.pick_no=any(seen_picks) then issues:=issues||jsonb_build_array(format('Duplicate pick number %s',picked.pick_no)); end if;
    if picked.player_id=any(seen_players) then issues:=issues||jsonb_build_array(format('Player %s appears more than once',picked.player_id)); end if;
    seen_picks:=array_append(seen_picks,picked.pick_no); seen_players:=array_append(seen_players,picked.player_id);
    select p.name into directory_name from ledger_spike.player p where p.id=picked.player_id;
    if not found then issues:=issues||jsonb_build_array(format('Pick %s: %s (%s) is missing from the player catalog',picked.pick_no,coalesce(picked.name,'Unknown player'),picked.player_id)); end if;
    if not (p_input->'roster_map' ? picked.roster_id::text) then
      issues:=issues||jsonb_build_array(format('Pick %s: Sleeper roster %s is not mapped',picked.pick_no,picked.roster_id)); end if;
    select * into existing from ledger_spike.cap_obligation o where o.year=s.year and o.player_id=picked.player_id and o.kind='salary';
    if picked.keeper then
      keeper_count:=keeper_count+1;
      if not found or existing.paying_team_id::text is distinct from p_input->'roster_map'->>picked.roster_id::text
        then issues:=issues||jsonb_build_array(format('Pick %s: %s is not a retained player of the mapped franchise',picked.pick_no,coalesce(directory_name,picked.player_id)));
      elsif picked.amount_cents>0 and picked.amount_cents<>existing.cents then
        issues:=issues||jsonb_build_array(format('Pick %s: retained salary differs for %s',picked.pick_no,directory_name)); end if;
    else
      new_count:=new_count+1;
      if found then issues:=issues||jsonb_build_array(format('Pick %s: %s already has a retained salary; do not charge twice',picked.pick_no,coalesce(directory_name,picked.player_id))); end if;
      if s.phase='draft_locked' and not exists(select 1 from jsonb_array_elements(coalesce(s.locked_inventory,'[]')) i
        where i->>'id'=picked.player_id and i->>'availability'='available') then
        issues:=issues||jsonb_build_array(format('Pick %s: %s was not available in the locked inventory',picked.pick_no,coalesce(directory_name,picked.player_id))); end if;
    end if;
  end loop;
  for franchise in select t.id,t.name from ledger_spike.team t order by t.id loop
    info:=ledger_spike.budget(franchise.id,s.year);
    reserve:=(info->>'available_cents')::integer; vacancies:=(info->>'vacancies')::integer;
    select coalesce(sum(x.amount_cents),0),count(*) into spent,acquired
    from jsonb_to_recordset(p_input->'picks') as x(roster_id integer,amount_cents integer,keeper boolean)
    where not x.keeper and p_input->'roster_map'->>x.roster_id::text=franchise.id::text;
    if reserve<vacancies*100 then issues:=issues||jsonb_build_array(format('%s: locked/projected budget is below the $1-per-vacancy minimum',franchise.name)); end if;
    if acquired<>vacancies then issues:=issues||jsonb_build_array(format('%s: %s new awards for %s required vacancies',franchise.name,acquired,vacancies)); end if;
    if spent>reserve then issues:=issues||jsonb_build_array(format('%s: awards exceed available auction budget by %s cents',franchise.name,spent-reserve)); end if;
    summaries:=summaries||jsonb_build_array(jsonb_build_object('team_id',franchise.id,'budget_cents',reserve,'vacancies',vacancies,
      'awards',acquired,'spent_cents',spent,'remaining_cents',reserve-spent));
  end loop;
  effective_lock:=s.phase='draft_locked' or (s.cutoff_at is not null and p_at>=s.cutoff_at);
  calendar_ready:=s.auction_at is not null and (p_at at time zone 'America/New_York')::date>=(s.auction_at at time zone 'America/New_York')::date;
  pending:=s.assignment_cutoff_at is not null and p_at<s.assignment_cutoff_at;
  return jsonb_build_object('year',s.year,'revision',st.revision,'source',source,'draft_ref',draft_ref,'new_count',new_count,'keeper_count',keeper_count,
    'issues',issues,'teams',summaries,'ready',jsonb_array_length(issues)=0,'terms_pending',pending,
    'can_finalize',jsonb_array_length(issues)=0 and effective_lock and calendar_ready and coalesce((p_input->>'confirmed_complete')::boolean,false),
    'rehearsal',not(effective_lock and calendar_ready),'confirmed_complete',coalesce((p_input->>'confirmed_complete')::boolean,false));
end $$;

create function ledger_spike.preview_auction(p_input jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform ledger_spike.require_commissioner();
  return ledger_spike.auction_plan(p_input,statement_timestamp());
end $$;

create function ledger_spike.confirm_auction(p_input jsonb,p_revision bigint,p_request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare st ledger_spike.league_state%rowtype; actor uuid; prior ledger_spike.action_event%rowtype; req jsonb; result jsonb; plan jsonb;
  at_time timestamptz; event_id uuid:=gen_random_uuid(); new_revision bigint; picked record; yr integer; contract_id uuid; mapped integer;
begin
  if p_revision is null or p_request is null then raise exception 'Invalid auction import request'; end if;
  select * into strict st from ledger_spike.league_state where id for update;
  actor:=ledger_spike.require_commissioner(); at_time:=clock_timestamp();
  req:=jsonb_build_object('input',p_input,'revision',p_revision);
  select * into prior from ledger_spike.action_event where request_id=p_request;
  if found then
    if prior.actor_id is distinct from actor or prior.action<>'auction_import' or prior.payload->'request' is distinct from req then raise exception 'Request ID already used'; end if;
    return prior.payload->'result';
  end if;
  if st.revision<>p_revision then raise exception 'Preview is stale; review the import again' using errcode='40001'; end if;
  plan:=ledger_spike.auction_plan(p_input,at_time);
  if not (plan->>'can_finalize')::boolean then raise exception 'Auction cannot be finalized; resolve all import issues and confirm a completed auction'; end if;
  -- A clock-derived lock may not yet have been materialized; do it now, then
  -- revalidate against the exact immutable inventory in the same transaction.
  perform ledger_spike.ensure_lock(at_time);
  plan:=ledger_spike.auction_plan(p_input,at_time);
  if not (plan->>'can_finalize')::boolean then raise exception 'Auction cannot be finalized against the locked roster'; end if;
  yr:=(plan->>'year')::integer;
  update ledger_spike.league_state set revision=revision+1 where id returning revision into new_revision;
  result:=plan||jsonb_build_object('event_id',event_id,'revision',new_revision,'committed',true);
  insert into ledger_spike.action_event(id,request_id,actor_id,action,effective_year,payload)
    values(event_id,p_request,actor,'auction_import',yr,jsonb_build_object('request',req,'result',result));
  for picked in select * from jsonb_to_recordset(p_input->'picks') as x(pick_no integer,player_id text,roster_id integer,amount_cents integer,keeper boolean,rookie boolean)
    where not keeper
  loop
    mapped:=(p_input->'roster_map'->>picked.roster_id::text)::integer;
    insert into ledger_spike.contract(player_id,rights_team_id,first_year,salary_cents,term,rookie,source_draft_ref,source_pick_no,term_pending)
      values(picked.player_id,mapped,yr,picked.amount_cents,1,picked.rookie,plan->>'draft_ref',picked.pick_no,(plan->>'terms_pending')::boolean)
      returning id into contract_id;
    insert into ledger_spike.cap_obligation(contract_id,player_id,year,paying_team_id,kind,cents,committed_at,last_event_id)
      values(contract_id,picked.player_id,yr,mapped,'salary',picked.amount_cents,at_time,event_id);
  end loop;
  update ledger_spike.team_season ts set sleeper_roster_id=m.key::integer
    from jsonb_each_text(p_input->'roster_map') m where ts.year=yr and ts.team_id=m.value::integer;
  update ledger_spike.season set phase='active',auction_finalized_at=at_time,auction_source_ref=plan->>'draft_ref' where year=yr;
  return result;
end $$;

revoke execute on function ledger_spike.auction_plan(jsonb,timestamptz),ledger_spike.preview_auction(jsonb),ledger_spike.confirm_auction(jsonb,bigint,uuid) from public,anon,authenticated;
grant execute on function ledger_spike.preview_auction(jsonb),ledger_spike.confirm_auction(jsonb,bigint,uuid) to authenticated;
create function public.spike_preview_auction(p_input jsonb) returns jsonb
language sql stable security invoker set search_path='' as $$ select ledger_spike.preview_auction(p_input) $$;
create function public.spike_confirm_auction(p_input jsonb,p_revision bigint,p_request uuid) returns jsonb
language sql security invoker set search_path='' as $$ select ledger_spike.confirm_auction(p_input,p_revision,p_request) $$;
revoke execute on function public.spike_preview_auction(jsonb),public.spike_confirm_auction(jsonb,bigint,uuid) from public,anon,authenticated;
grant execute on function public.spike_preview_auction(jsonb),public.spike_confirm_auction(jsonb,bigint,uuid) to authenticated;

create or replace function ledger_spike.season_plan(p_action text,p_input jsonb,p_at timestamptz)
returns jsonb language plpgsql stable set search_path='' as $$
declare st ledger_spike.league_state%rowtype; s ledger_spike.season%rowtype; nxt ledger_spike.season%rowtype;
  d date; cal jsonb; shortfalls jsonb; plan jsonb;
begin
  select * into strict st from ledger_spike.league_state where id;
  select * into strict s from ledger_spike.season where year=st.working_year;
  plan:=jsonb_build_object('action',p_action,'year',s.year,'revision',st.revision);
  if p_action='schedule' then
    if s.phase<>'offseason_open' or (s.cutoff_at is not null and p_at>=s.cutoff_at) then
      raise exception 'Cannot change the auction date after the roster deadline'; end if;
    d:=(p_input->>'auction_date')::date;
    if d is null or extract(year from d)<>s.year then raise exception 'Select an auction date in the working season'; end if;
    cal:=ledger_spike.auction_calendar(d);
    if (cal->>'cutoff_at')::timestamptz<=p_at then raise exception 'Auction date must leave a future 14-day roster deadline'; end if;
    return plan||jsonb_build_object('before',jsonb_build_object('auction_at',s.auction_at,'cutoff_at',s.cutoff_at,'assignment_cutoff_at',s.assignment_cutoff_at),'after',cal);
  elsif p_action='lock' then
    if s.phase<>'offseason_open' or s.cutoff_at is null or p_at<s.cutoff_at then
      raise exception 'Roster lock is not due'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('team_id',t.id,'available_cents',(b->>'available_cents')::integer,
      'minimum_cents',(b->>'minimum_cents')::integer,'shortfall_cents',-(b->>'discretionary_cents')::integer) order by t.id),'[]')
      into shortfalls from ledger_spike.team t cross join lateral ledger_spike.budget(t.id,s.year) b where not (b->>'ready')::boolean;
    return plan||jsonb_build_object('cutoff_at',s.cutoff_at,'shortfalls',shortfalls);
  elsif p_action='season_close' then
    if s.phase<>'active' or st.latest_committed_year<>s.year then raise exception 'Only an active, finalized auction season may be closed'; end if;
    if exists(select 1 from ledger_spike.contract where first_year=s.year and term_pending)
      then raise exception 'Resolve pending auction contract terms before closeout'; end if;
    if not coalesce((p_input->>'confirmed_end')::boolean,false) then raise exception 'Confirm the league season and final records are complete'; end if;
    if exists(select 1 from ledger_spike.cap_obligation where year=s.year and kind<>'void' and committed_at is null)
      then raise exception 'Current-season obligations must be finalized before closeout'; end if;
    select * into nxt from ledger_spike.season where year=s.year+1;
    if found and nxt.phase<>'planned' then raise exception 'Next season is not planned'; end if;
    if nxt.cutoff_at is not null and nxt.cutoff_at<=p_at then raise exception 'Next season calendar must be reviewed before closeout'; end if;
    return plan||jsonb_build_object('next_year',s.year+1,'next_auction_at',nxt.auction_at,'next_cutoff_at',nxt.cutoff_at,
      'next_cap_cents',coalesce(nxt.cap_cents,s.cap_cents),'next_required_slots',coalesce(nxt.required_slots,s.required_slots));
  else raise exception 'Unknown season action'; end if;
end $$;


create or replace function ledger_spike.read_snapshot()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'openYear',st.working_year,'revision',st.revision,'snapshotAt',statement_timestamp(),
    'seasonCapCents',current_season.cap_cents,'requiredSlots',current_season.required_slots,
    'seasons',(select coalesce(jsonb_agg(jsonb_build_object('year',s.year,'phase',case when s.phase='offseason_open' and s.cutoff_at is not null and statement_timestamp()>=s.cutoff_at then 'draft_locked' else s.phase end,
      'lockPending',(s.phase='offseason_open' and s.cutoff_at is not null and statement_timestamp()>=s.cutoff_at),
      'auctionFinalizedAt',s.auction_finalized_at,'lockedAt',s.locked_at,'closedAt',s.closed_at,'archive',s.closed_snapshot,
      'lockedInventory',coalesce(s.locked_inventory,case when s.phase='offseason_open' and s.cutoff_at is not null and statement_timestamp()>=s.cutoff_at then ledger_spike.lock_inventory(s.year) end),
      'capCents',s.cap_cents,'requiredSlots',s.required_slots,'cutoffAt',s.cutoff_at,
      'auctionAt',s.auction_at,'assignmentCutoffAt',s.assignment_cutoff_at) order by s.year),'[]'::jsonb)
      from ledger_spike.season s where s.year>=st.working_year or s.closed_snapshot is not null),
    'teams',(select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'initials',t.initials,'color',t.color) order by t.id),'[]'::jsonb) from ledger_spike.team t),
    'directory',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'position',p.position) order by p.id),'[]'::jsonb) from ledger_spike.player p),
    'contracts',(select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'playerId',c.player_id,'teamId',c.rights_team_id,
      'startYear',c.first_year,'endYear',c.first_year+c.term-1+case when c.option_status='exercised' then 1 else 0 end,
      'salaryCents',c.salary_cents,'termPending',c.term_pending,'optionYear',case when c.option_status='available' then c.first_year+3 end,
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
    'activity',(select coalesce(jsonb_agg(jsonb_build_object('date',q.created_at,'teamId',q.team_id,'player',q.player,
      'action',q.label,'detail',q.detail) order by q.created_at desc),'[]') from (
      select a.created_at,coalesce((select (x->>'from_team')::integer
          from ledger_spike.action_event rev cross join lateral jsonb_array_elements(rev.payload->'result'->'contracts') x
          where rev.action='correction' and rev.payload->'request'->'input'->>'event_id'=a.id::text limit 1),c.rights_team_id) team_id,
        p.name player,'Cut' label,format('Released %s+ rights',a.effective_year) detail
      from ledger_spike.action_event a join ledger_spike.contract c on c.id::text=a.payload->'result'->>'contract_id'
        join ledger_spike.player p on p.id=c.player_id where a.action='cut'
      union all
      select a.created_at,(x->>'from_team')::integer,p.name,
        case when a.action='trade' then 'Trade' else 'Correction' end,
        case when a.action='trade' then format('Rights to %s (%s+)',t.name,a.effective_year)
          when x->>'release_before' is not null then format('Cut reversed (%s+)',a.effective_year)
          else format('Trade reversed; rights to %s (%s+)',t.name,a.effective_year) end
      from ledger_spike.action_event a cross join lateral jsonb_array_elements(coalesce(a.payload->'result'->'contracts','[]')) x
        join ledger_spike.contract c on c.id::text=x->>'contract_id' join ledger_spike.player p on p.id=c.player_id
        join ledger_spike.team t on t.id=(x->>'to_team')::integer where a.action in ('trade','correction')
      order by created_at desc limit 100
    ) q)
  ) from ledger_spike.league_state st join ledger_spike.season current_season on current_season.year=st.working_year where st.id;
$$;

