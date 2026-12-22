-- Commissioner-only trade recording and audited reversal of an erroneous cut/trade.
-- Development ledger only. Never moves a committed charge or edits a past event.
alter table ledger_spike.action_event drop constraint action_event_action_check;
alter table ledger_spike.action_event add constraint action_event_action_check
  check (action in ('cut','lock','trade','correction'));
alter table ledger_spike.contract add column last_admin_event_id uuid references ledger_spike.action_event(id);

create function ledger_spike.require_commissioner()
returns uuid language plpgsql stable set search_path='' as $$
declare actor uuid:=ledger_spike.require_verified_account();
begin
  if not exists(select 1 from ledger_spike.commissioner where user_id=actor) then
    raise exception 'Commissioner access required' using errcode='42501';
  end if;
  return actor;
end $$;

-- A plan describes the exact before/after state without writing anything.
-- Fiscal year and cutoff are calculated on the server, never supplied by a user.
create function ledger_spike.admin_plan(p_action text,p_input jsonb,p_at timestamptz)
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

create function ledger_spike.preview_admin(p_action text,p_input jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform ledger_spike.require_commissioner();
  return ledger_spike.admin_plan(p_action,p_input,statement_timestamp());
end $$;

create function ledger_spike.confirm_admin(p_action text,p_input jsonb,p_revision bigint,p_first_open integer,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid; at_time timestamptz; prior ledger_spike.action_event%rowtype; request jsonb;
  preview jsonb; result jsonb; plan jsonb; row_change jsonb; event_id uuid; new_revision bigint; n integer;
begin
  if p_request is null or p_revision is null or p_first_open is null then raise exception 'Invalid request'; end if;
  perform 1 from ledger_spike.league_state where id for update;
  actor:=ledger_spike.require_commissioner();
  at_time:=clock_timestamp();
  request:=jsonb_build_object('action',p_action,'input',p_input,'revision',p_revision,'first_open',p_first_open);
  select * into prior from ledger_spike.action_event where request_id=p_request;
  if found then
    if prior.actor_id is distinct from actor or prior.action is distinct from p_action or prior.payload->'request' is distinct from request
      then raise exception 'Request ID already used'; end if;
    return prior.payload->'result';
  end if;
  preview:=ledger_spike.admin_plan(p_action,p_input,at_time);
  if (preview->>'revision')::bigint is distinct from p_revision or (preview->>'first_open')::integer is distinct from p_first_open
    then raise exception 'Preview is stale; refresh before confirming' using errcode='40001'; end if;
  perform ledger_spike.ensure_lock(at_time);
  update ledger_spike.league_state set revision=revision+1 where id returning revision into new_revision;
  event_id:=gen_random_uuid();
  result:=preview||jsonb_build_object('committed',true,'revision',new_revision,'event_id',event_id);
  insert into ledger_spike.action_event(id,request_id,actor_id,action,effective_year,payload)
    values(event_id,p_request,actor,p_action,(preview->>'effective_year')::integer,jsonb_build_object('request',request,'result',result));
  for plan in select value from jsonb_array_elements(preview->'contracts') loop
    update ledger_spike.contract set rights_team_id=(plan->>'to_team')::integer, released_year=(plan->>'release_after')::integer,
      option_status=plan->>'option_after',last_admin_event_id=event_id where id=(plan->>'contract_id')::uuid;
    for row_change in select value from jsonb_array_elements(plan->'rows') loop
      update ledger_spike.cap_obligation set paying_team_id=(row_change->>'after_team')::integer,
        kind=row_change->>'after_kind',cents=(row_change->>'after_cents')::integer,last_event_id=event_id
        where contract_id=(plan->>'contract_id')::uuid and year=(row_change->>'year')::integer and committed_at is null
          and paying_team_id=(row_change->>'before_team')::integer and kind=row_change->>'before_kind'
          and cents=(row_change->>'before_cents')::integer;
      get diagnostics n=row_count;
      if n<>1 then raise exception 'Ledger changed before confirmation'; end if;
    end loop;
  end loop;
  return result;
end $$;

-- Only authenticated commissioners can enumerate correctable source events; free-text
-- correction reasons never enter the public projection.
create function ledger_spike.admin_events()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  perform ledger_spike.require_commissioner();
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'action',a.action,'date',a.created_at,'year',a.effective_year,
    'players',(select string_agg(p.name,', ' order by p.name) from ledger_spike.contract c join ledger_spike.player p on p.id=c.player_id
      where c.id::text=a.payload->'result'->>'contract_id' or exists(select 1 from jsonb_array_elements(coalesce(a.payload->'result'->'contracts','[]')) x where x->>'contract_id'=c.id::text))
    ) order by a.created_at desc),'[]') into result
  from (select * from ledger_spike.action_event e where e.action in ('cut','trade') and e.request_id is not null
    and not exists(select 1 from ledger_spike.action_event x where x.action='correction' and x.payload->'request'->'input'->>'event_id'=e.id::text)
    order by created_at desc limit 100) a;
  return result;
end $$;

revoke execute on function ledger_spike.require_commissioner(),ledger_spike.admin_plan(text,jsonb,timestamptz),
  ledger_spike.preview_admin(text,jsonb),ledger_spike.confirm_admin(text,jsonb,bigint,integer,uuid),ledger_spike.admin_events() from public,anon,authenticated;
grant execute on function ledger_spike.preview_admin(text,jsonb),ledger_spike.confirm_admin(text,jsonb,bigint,integer,uuid),ledger_spike.admin_events() to authenticated;
create function public.spike_preview_admin(p_action text,p_input jsonb) returns jsonb
  language sql stable security invoker set search_path='' as $$ select ledger_spike.preview_admin(p_action,p_input) $$;
create function public.spike_confirm_admin(p_action text,p_input jsonb,p_revision bigint,p_first_open integer,p_request uuid) returns jsonb
  language sql security invoker set search_path='' as $$ select ledger_spike.confirm_admin(p_action,p_input,p_revision,p_first_open,p_request) $$;
create function public.spike_admin_events() returns jsonb
  language sql stable security invoker set search_path='' as $$ select ledger_spike.admin_events() $$;
revoke execute on function public.spike_preview_admin(text,jsonb),public.spike_confirm_admin(text,jsonb,bigint,integer,uuid),
  public.spike_admin_events() from public,anon,authenticated;
grant execute on function public.spike_preview_admin(text,jsonb),public.spike_confirm_admin(text,jsonb,bigint,integer,uuid),public.spike_admin_events() to authenticated;

-- Public ledger activity presents only sanitized, player-level events.
create or replace function ledger_spike.read_snapshot()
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

