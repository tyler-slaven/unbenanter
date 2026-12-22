-- Development-only season calendar, hard roster lock, and closeout.
-- Date-only commissioner input uses Eastern calendar dates, not client clock time.
alter table ledger_spike.season drop constraint season_check;
alter table ledger_spike.season add column locked_inventory jsonb,
  add column closed_at timestamptz, add column closed_snapshot jsonb;
alter table ledger_spike.action_event drop constraint action_event_action_check;
alter table ledger_spike.action_event add constraint action_event_action_check
  check(action in ('cut','lock','trade','correction','schedule','season_close'));

create function ledger_spike.auction_calendar(p_date date)
returns jsonb language sql immutable set search_path='' as $$
  select jsonb_build_object('auction_at',(p_date+time '23:59') at time zone 'America/New_York',
    'cutoff_at',((p_date-13)::timestamp) at time zone 'America/New_York',
    'assignment_cutoff_at',((p_date+8)::timestamp) at time zone 'America/New_York');
$$;

-- Inventory as of the contractual auction lock; all unexercised options lapse.
create function ledger_spike.lock_inventory(p_year integer)
returns jsonb language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'position',p.position,
    'availability',case when o.contract_id is not null then 'retained' else 'available' end,
    'reason',case when o.contract_id is not null then 'Continuing contract'
      when exists(select 1 from ledger_spike.contract c where c.player_id=p.id and c.released_year<=p_year) then 'Released'
      when exists(select 1 from ledger_spike.contract c where c.player_id=p.id and c.first_year+c.term-1<p_year) then 'Expired contract'
      else 'Uncontracted' end,
    'contract',case when o.contract_id is not null then jsonb_build_object('id',o.contract_id,'teamId',o.paying_team_id,'salaryCents',o.cents) end)
    order by p.name,p.id),'[]')
  from ledger_spike.player p left join ledger_spike.cap_obligation o
    on o.player_id=p.id and o.year=p_year and o.kind='salary';
$$;

-- Stored as of confirmed closeout, independent of later rights transfers.
-- This is a contract-ledger archive, not a claim to archived Sleeper standings.
create function ledger_spike.close_snapshot(p_year integer)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object(
    'directory',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'position',p.position) order by p.id),'[]') from ledger_spike.player p),
    'contracts',(select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'playerId',c.player_id,'teamId',c.rights_team_id,
      'startYear',c.first_year,'endYear',c.first_year+c.term-1+case when c.option_status='exercised' then 1 else 0 end,
      'salaryCents',c.salary_cents,'optionYear',case when c.option_status='available' then c.first_year+3 end,
      'releaseYear',c.released_year) order by c.id),'[]') from ledger_spike.contract c where c.first_year<=p_year),
    'obligations',(select coalesce(jsonb_agg(jsonb_build_object('contractId',o.contract_id,'playerId',o.player_id,
      'year',o.year,'teamId',o.paying_team_id,'kind',o.kind,'cents',o.cents,'committed',o.committed_at is not null)
      order by o.contract_id),'[]') from ledger_spike.cap_obligation o where o.year=p_year and o.kind<>'void'),
    'summaries',(select coalesce(jsonb_agg(jsonb_build_object('teamId',q.team_id,'year',p_year,'salary',q.salary,'dead',q.dead,
      'total',q.salary+q.dead,'count',q.retained,'space',s.cap_cents-q.salary-q.dead,
      'slots',greatest(0,s.required_slots-q.retained),'minimum',greatest(0,s.required_slots-q.retained)*100,
      'discretionary',s.cap_cents-q.salary-q.dead-greatest(0,s.required_slots-q.retained)*100,
      'ready',s.cap_cents-q.salary-q.dead>=greatest(0,s.required_slots-q.retained)*100) order by q.team_id),'[]')
      from (select t.id team_id,coalesce(sum(o.cents) filter(where o.kind='salary'),0) salary,
        coalesce(sum(o.cents) filter(where o.kind='dead_cap'),0) dead,count(o.contract_id) filter(where o.kind='salary') retained
        from ledger_spike.team t left join ledger_spike.cap_obligation o on o.paying_team_id=t.id and o.year=p_year group by t.id) q)
  ) from ledger_spike.season s where s.year=p_year;
$$;

-- Always called with the league singleton locked. Preserve the actual deadline
-- as the effective paid timestamp, even if materialization happens later.
create function ledger_spike.materialize_lock(p_at timestamptz,p_actor uuid,p_request uuid,p_input jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare s ledger_spike.season%rowtype; event_id uuid:=gen_random_uuid(); new_revision bigint;
  shortfalls jsonb; result jsonb;
begin
  select se.* into strict s from ledger_spike.season se join ledger_spike.league_state st on st.working_year=se.year where st.id;
  if s.phase<>'offseason_open' or s.cutoff_at is null or p_at<s.cutoff_at then return null; end if;
  insert into ledger_spike.action_event(id,request_id,actor_id,action,effective_year,payload)
    values(event_id,p_request,p_actor,'lock',s.year,jsonb_build_object('request',p_input,'cutoff_at',s.cutoff_at));
  insert into ledger_spike.team_season(team_id,year,locked_budget_cents,locked_vacancies,locked_retained_players)
    select t.id,s.year,s.cap_cents-coalesce(sum(o.cents),0),greatest(0,s.required_slots-count(*) filter(where o.kind='salary')),
      coalesce(array_agg(o.player_id order by o.player_id) filter(where o.kind='salary'),'{}'::text[])
    from ledger_spike.team t left join ledger_spike.cap_obligation o on o.paying_team_id=t.id and o.year=s.year group by t.id
    on conflict(team_id,year) do update set locked_budget_cents=excluded.locked_budget_cents,
      locked_vacancies=excluded.locked_vacancies,locked_retained_players=excluded.locked_retained_players;
  update ledger_spike.cap_obligation set committed_at=s.cutoff_at,last_event_id=event_id
    where year=s.year and committed_at is null and kind<>'void';
  update ledger_spike.contract set option_status='expired' where option_status='available' and first_year+3=s.year;
  update ledger_spike.season set phase='draft_locked',locked_at=p_at,locked_inventory=ledger_spike.lock_inventory(s.year) where year=s.year;
  update ledger_spike.league_state set latest_committed_year=s.year,revision=revision+1 where id returning revision into new_revision;
  select coalesce(jsonb_agg(jsonb_build_object('team_id',team_id,'available_cents',locked_budget_cents,
    'minimum_cents',locked_vacancies*100,'shortfall_cents',locked_vacancies*100-locked_budget_cents) order by team_id),'[]')
    into shortfalls from ledger_spike.team_season where year=s.year and locked_budget_cents<locked_vacancies*100;
  result:=jsonb_build_object('action','lock','year',s.year,'revision',new_revision,'event_id',event_id,
    'cutoff_at',s.cutoff_at,'materialized_at',p_at,'shortfalls',shortfalls,'committed',true);
  update ledger_spike.action_event set payload=payload||jsonb_build_object('result',result) where id=event_id;
  return result;
end $$;

create or replace function ledger_spike.ensure_lock(p_at timestamptz)
returns void language plpgsql set search_path='' as $$
begin
  perform ledger_spike.materialize_lock(p_at,null,null,null);
end $$;

create function ledger_spike.season_plan(p_action text,p_input jsonb,p_at timestamptz)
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

create function ledger_spike.preview_season(p_action text,p_input jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform ledger_spike.require_commissioner();
  return ledger_spike.season_plan(p_action,p_input,statement_timestamp());
end $$;

create function ledger_spike.confirm_season(p_action text,p_input jsonb,p_revision bigint,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid; st ledger_spike.league_state%rowtype; at_time timestamptz; request jsonb; plan jsonb; result jsonb;
  prior ledger_spike.action_event%rowtype; new_revision bigint; yr integer; event_id uuid:=gen_random_uuid();
begin
  if p_revision is null or p_request is null then raise exception 'Invalid season request'; end if;
  select * into strict st from ledger_spike.league_state where id for update;
  actor:=ledger_spike.require_commissioner();
  at_time:=clock_timestamp();
  request:=jsonb_build_object('action',p_action,'input',p_input,'revision',p_revision);
  select * into prior from ledger_spike.action_event where request_id=p_request;
  if found then
    if prior.actor_id is distinct from actor or prior.action is distinct from p_action or prior.payload->'request' is distinct from request
      then raise exception 'Request ID already used'; end if;
    return prior.payload->'result';
  end if;
  if st.revision<>p_revision then raise exception 'Preview is stale; refresh before confirming' using errcode='40001'; end if;
  plan:=ledger_spike.season_plan(p_action,p_input,at_time);
  yr:=(plan->>'year')::integer;
  if p_action='lock' then
    result:=ledger_spike.materialize_lock(at_time,actor,p_request,request);
    if result is null then raise exception 'Roster lock is not due'; end if;
    return result;
  elsif p_action='schedule' then
    update ledger_spike.season set auction_at=(plan->'after'->>'auction_at')::timestamptz,
      cutoff_at=(plan->'after'->>'cutoff_at')::timestamptz,assignment_cutoff_at=(plan->'after'->>'assignment_cutoff_at')::timestamptz where year=yr;
  elsif p_action='season_close' then
    update ledger_spike.season set phase='closed',closed_at=at_time,closed_snapshot=ledger_spike.close_snapshot(yr) where year=yr;
    insert into ledger_spike.season(year,cap_cents,required_slots,phase) values(yr+1,(plan->>'next_cap_cents')::integer,
      (plan->>'next_required_slots')::integer,'planned') on conflict(year) do nothing;
    update ledger_spike.season set phase='offseason_open' where year=yr+1;
    update ledger_spike.league_state set working_year=yr+1 where id;
  end if;
  update ledger_spike.league_state set revision=revision+1 where id returning revision into new_revision;
  result:=plan||jsonb_build_object('event_id',event_id,'revision',new_revision,'committed',true);
  insert into ledger_spike.action_event(id,request_id,actor_id,action,effective_year,payload)
    values(event_id,p_request,actor,p_action,yr,jsonb_build_object('request',request,'result',result));
  return result;
end $$;

revoke execute on function ledger_spike.auction_calendar(date),ledger_spike.lock_inventory(integer),ledger_spike.close_snapshot(integer),
  ledger_spike.materialize_lock(timestamptz,uuid,uuid,jsonb),ledger_spike.season_plan(text,jsonb,timestamptz),
  ledger_spike.preview_season(text,jsonb),ledger_spike.confirm_season(text,jsonb,bigint,uuid) from public,anon,authenticated;
grant execute on function ledger_spike.preview_season(text,jsonb),ledger_spike.confirm_season(text,jsonb,bigint,uuid) to authenticated;
create function public.spike_preview_season(p_action text,p_input jsonb) returns jsonb
  language sql stable security invoker set search_path='' as $$ select ledger_spike.preview_season(p_action,p_input) $$;
create function public.spike_confirm_season(p_action text,p_input jsonb,p_revision bigint,p_request uuid) returns jsonb
  language sql security invoker set search_path='' as $$ select ledger_spike.confirm_season(p_action,p_input,p_revision,p_request) $$;
revoke execute on function public.spike_preview_season(text,jsonb),public.spike_confirm_season(text,jsonb,bigint,uuid) from public,anon,authenticated;
grant execute on function public.spike_preview_season(text,jsonb),public.spike_confirm_season(text,jsonb,bigint,uuid) to authenticated;

-- Existing illustrative calendar: authorized move from T-7 to T-14, before either cutoff.
do $$ declare s ledger_spike.season%rowtype; cal jsonb; begin
  perform 1 from ledger_spike.league_state where id for update;
  select se.* into s from ledger_spike.season se join ledger_spike.league_state st on st.working_year=se.year where st.id;
  if found and s.phase='offseason_open' and s.auction_at is not null then
    cal:=ledger_spike.auction_calendar((s.auction_at at time zone 'America/New_York')::date);
    if s.cutoff_at is distinct from (cal->>'cutoff_at')::timestamptz then
      if s.cutoff_at is not null and s.cutoff_at<=clock_timestamp() or (cal->>'cutoff_at')::timestamptz<=clock_timestamp() then
        raise exception 'Calendar change would affect an already reached deadline'; end if;
      update ledger_spike.season set cutoff_at=(cal->>'cutoff_at')::timestamptz where year=s.year;
      update ledger_spike.league_state set revision=revision+1 where id;
      insert into ledger_spike.action_event(action,effective_year,payload) values('schedule',s.year,jsonb_build_object(
        'source','T-14 calendar migration','before',jsonb_build_object('cutoff_at',s.cutoff_at),
        'result',jsonb_build_object('year',s.year,'after',cal)));
    end if;
  end if;
end $$;

create or replace function ledger_spike.admin_plan(p_action text,p_input jsonb,p_at timestamptz)
returns jsonb language plpgsql stable set search_path='' as $$
declare st ledger_spike.league_state%rowtype; s ledger_spike.season%rowtype;
  c ledger_spike.contract%rowtype; source ledger_spike.action_event%rowtype;
  first_open integer; effective integer; move jsonb; rows jsonb; plans jsonb:='[]';
  destination integer; current_option text; original_option text;
  from_team integer; to_team integer; restored_year integer; plan jsonb; row_change jsonb;
  affected_year integer; budgets jsonb; seen uuid[]:='{}'; target uuid;
begin
  select * into strict st from ledger_spike.league_state where id;
  select * into strict s from ledger_spike.season where year=st.working_year;
  first_open:=greatest(st.latest_committed_year+1,st.working_year+
    case when s.phase='offseason_open' and p_at>=s.cutoff_at then 1 else 0 end);
  if p_action='trade' then
    if s.phase not in ('offseason_open','active') or
       (s.phase='offseason_open' and s.cutoff_at is not null and p_at>=s.cutoff_at)
      then raise exception 'Trade entry is frozen until the auction is complete'; end if;
    if jsonb_typeof(p_input->'moves') is distinct from 'array' then raise exception 'Select contracts to trade'; end if;
    if jsonb_array_length(p_input->'moves') not between 1 and 30 then raise exception 'Select 1 to 30 contracts'; end if;
    for move in select value from jsonb_array_elements(p_input->'moves') loop
      select * into c from ledger_spike.contract where id=(move->>'contract_id')::uuid;
      destination:=(move->>'to_team_id')::integer;
      if not found or c.id is null or c.released_year is not null
        or c.id=any(seen) or destination is null or destination=c.rights_team_id
        or not exists(select 1 from ledger_spike.team where id=destination) then
        raise exception 'Invalid or duplicate contract transfer';
      end if;
      seen:=array_append(seen,c.id);
      if exists(select 1 from ledger_spike.cap_obligation where contract_id=c.id and year>=first_open
          and kind='salary' and committed_at is null and paying_team_id<>c.rights_team_id) then
        raise exception 'Ledger payer mismatch';
      end if;
      select coalesce(jsonb_agg(jsonb_build_object('year',year,'before_team',paying_team_id,'after_team',destination,
        'before_kind',kind,'after_kind',kind,'before_cents',cents,'after_cents',cents) order by year),'[]'),min(year)
      into rows,affected_year from ledger_spike.cap_obligation
      where contract_id=c.id and year>=first_open and kind='salary' and committed_at is null;
      current_option:=case when c.option_status='available' and c.first_year+3<first_open then 'expired' else c.option_status end;
      if current_option='available' then affected_year:=least(affected_year,c.first_year+3); end if;
      if affected_year is null then raise exception 'Contract has no future rights to transfer'; end if;
      effective:=least(effective,affected_year);
      plans:=plans||jsonb_build_array(jsonb_build_object('contract_id',c.id,'from_team',c.rights_team_id,
        'to_team',destination,'release_before',c.released_year,'release_after',c.released_year,
        'option_before',current_option,'option_after',current_option,'rows',rows));
    end loop;
  elsif p_action='correction' then
    target:=(p_input->>'event_id')::uuid;
    if length(btrim(coalesce(p_input->>'reason',''))) not between 1 and 500 then raise exception 'A correction reason (1-500 characters) is required'; end if;
    select * into source from ledger_spike.action_event where id=target and action in ('cut','trade') and request_id is not null;
    if not found then raise exception 'Only a recorded cut or trade can be corrected'; end if;
    if exists(select 1 from ledger_spike.action_event where action='correction' and payload->'request'->'input'->>'event_id'=target::text)
      then raise exception 'This action has already been corrected'; end if;
    effective:=source.effective_year;
    if effective<first_open then raise exception 'Cannot correct an action affecting a committed season'; end if;
    if source.action='cut' then
      select * into c from ledger_spike.contract where id=(source.payload->'result'->>'contract_id')::uuid;
      if not found or c.released_year is distinct from effective then raise exception 'Contract changed after this cut'; end if;
      original_option:=case when (source.payload->'result'->>'relinquishes_option')::boolean then 'available' else c.option_status end;
      if original_option='available' and c.first_year+3<first_open then raise exception 'Option deadline has passed'; end if;
      select coalesce(jsonb_agg(jsonb_build_object('year',x.year,'before_team',c.rights_team_id,'after_team',c.rights_team_id,
        'before_kind',x.after_kind,'after_kind','salary','before_cents',x.after_cents,'after_cents',x.before_cents) order by x.year),'[]')
      into rows from jsonb_to_recordset(source.payload->'result'->'changes')
        as x(year integer,before_cents integer,after_cents integer,after_kind text);
      plans:=jsonb_build_array(jsonb_build_object('contract_id',c.id,'from_team',c.rights_team_id,'to_team',c.rights_team_id,
        'release_before',c.released_year,'release_after',null,'option_before',c.option_status,'option_after',original_option,'rows',rows));
    else
      for plan in select value from jsonb_array_elements(source.payload->'result'->'contracts') loop
        select * into c from ledger_spike.contract where id=(plan->>'contract_id')::uuid;
        if not found or c.last_admin_event_id is distinct from source.id or c.released_year is not null
          or c.rights_team_id is distinct from (plan->>'to_team')::integer
          or c.option_status is distinct from plan->>'option_after' then raise exception 'Contract changed after this trade'; end if;
        if c.option_status='available' and c.first_year+3<first_open then raise exception 'Option deadline has passed'; end if;
        select coalesce(jsonb_agg(jsonb_build_object('year',x.year,'before_team',x.after_team,'after_team',x.before_team,
          'before_kind',x.after_kind,'after_kind',x.before_kind,'before_cents',x.after_cents,'after_cents',x.before_cents) order by x.year),'[]')
        into rows from jsonb_to_recordset(plan->'rows') as x(year integer,before_team integer,after_team integer,
          before_kind text,after_kind text,before_cents integer,after_cents integer);
        plans:=plans||jsonb_build_array(jsonb_build_object('contract_id',c.id,'from_team',c.rights_team_id,'to_team',(plan->>'from_team')::integer,
          'release_before',null,'release_after',null,'option_before',c.option_status,'option_after',plan->>'option_before','rows',rows));
      end loop;
    end if;
    -- Every prior charge must still have the exact source event and value.
    for plan in select value from jsonb_array_elements(plans) loop
      select * into strict c from ledger_spike.contract where id=(plan->>'contract_id')::uuid;
      for row_change in select value from jsonb_array_elements(plan->'rows') loop
        affected_year:=(row_change->>'year')::integer;
        if affected_year<first_open or not exists(select 1 from ledger_spike.cap_obligation o
          where o.contract_id=c.id and o.year=affected_year and o.committed_at is null
            and o.last_event_id=source.id and o.paying_team_id=(row_change->>'before_team')::integer
            and o.kind=row_change->>'before_kind' and o.cents=(row_change->>'before_cents')::integer)
          then raise exception 'Cannot correct committed or subsequently changed charges'; end if;
        if row_change->>'after_kind'='salary' and exists(select 1 from ledger_spike.cap_obligation
          where player_id=c.player_id and year=affected_year and kind='salary' and contract_id<>c.id)
          then raise exception 'Player already has another salary obligation'; end if;
      end loop;
    end loop;
  else raise exception 'Unknown commissioner action'; end if;

  -- Summarize net changes by team and year, with the actual roster counts.
  with row_changes as (
    select x.* from jsonb_array_elements(plans) p
    cross join lateral jsonb_to_recordset(p->'rows') as x(year integer,before_team integer,after_team integer,
      before_kind text,after_kind text,before_cents integer,after_cents integer)
  ), deltas as (
    select team_id,year,sum(cap_delta)::integer cap_delta,sum(count_delta)::integer count_delta
    from (select before_team team_id,year,before_cents cap_delta,case when before_kind='salary' then -1 else 0 end count_delta from row_changes
      union all select after_team,year,-after_cents,case when after_kind='salary' then 1 else 0 end from row_changes) d
    group by team_id,year
  ), totals as (
    select d.*,b->>'available_cents' before_budget,b->>'vacancies' before_slots,
      (b->>'available_cents')::integer+d.cap_delta after_budget,
      greatest(0,se.required_slots-(select count(*) from ledger_spike.cap_obligation o
        where o.paying_team_id=d.team_id and o.year=d.year and o.kind='salary')-d.count_delta) after_slots
    from deltas d join ledger_spike.season se on se.year=d.year
      cross join lateral ledger_spike.budget(d.team_id,d.year) b
  ) select coalesce(jsonb_agg(jsonb_build_object('team_id',team_id,'year',year,
    'before_budget',before_budget::integer,'after_budget',after_budget,'before_slots',before_slots::integer,
    'after_slots',after_slots,'ready',after_budget>=after_slots*100) order by year,team_id),'[]') into budgets from totals;
  return jsonb_build_object('action',p_action,'revision',st.revision,'first_open',first_open,'effective_year',effective,
    'contracts',plans,'budgets',budgets);
end $$;


create or replace function ledger_spike.read_snapshot()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'openYear',st.working_year,'revision',st.revision,'snapshotAt',statement_timestamp(),
    'seasonCapCents',current_season.cap_cents,'requiredSlots',current_season.required_slots,
    'seasons',(select coalesce(jsonb_agg(jsonb_build_object('year',s.year,'phase',case when s.phase='offseason_open' and s.cutoff_at is not null and statement_timestamp()>=s.cutoff_at then 'draft_locked' else s.phase end,
      'lockPending',(s.phase='offseason_open' and s.cutoff_at is not null and statement_timestamp()>=s.cutoff_at),
      'lockedAt',s.locked_at,'closedAt',s.closed_at,'archive',s.closed_snapshot,
      'lockedInventory',coalesce(s.locked_inventory,case when s.phase='offseason_open' and s.cutoff_at is not null and statement_timestamp()>=s.cutoff_at then ledger_spike.lock_inventory(s.year) end),
      'capCents',s.cap_cents,'requiredSlots',s.required_slots,'cutoffAt',s.cutoff_at,
      'auctionAt',s.auction_at,'assignmentCutoffAt',s.assignment_cutoff_at) order by s.year),'[]'::jsonb)
      from ledger_spike.season s where s.year>=st.working_year or s.closed_snapshot is not null),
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

