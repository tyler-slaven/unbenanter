-- Owner-editable post-auction terms. Existing auction salaries are immutable.
-- term_pending means "no election made"; at cutoff its effective term is one year.
-- No cron job or separate table is required.
alter table ledger_spike.action_event drop constraint action_event_action_check;
alter table ledger_spike.action_event add constraint action_event_action_check
  check(action in ('cut','lock','trade','correction','schedule','season_close','auction_import','term_assignment'));

create function ledger_spike.assignment_open(p_s ledger_spike.season,p_at timestamptz)
returns boolean language sql stable set search_path='' as $$
  select coalesce(p_s.phase='active' and p_s.auction_finalized_at is not null
    and p_at<p_s.assignment_cutoff_at,false)
$$;
create function ledger_spike.term_editable(p_c ledger_spike.contract,p_s ledger_spike.season,p_at timestamptz)
returns boolean language sql stable set search_path='' as $$
  select ledger_spike.assignment_open(p_s,p_at)
    and p_c.first_year=p_s.year and p_c.source_draft_ref is not null
    and p_c.source_draft_ref is not distinct from p_s.auction_source_ref
    and p_c.released_year is null and p_c.last_admin_event_id is null
$$;

-- Save just changed selections, all or nothing. No commissioner bypass.
-- All mutations serialize on the same league-state row as cuts, trades and imports.
create function ledger_spike.save_terms(p_choices jsonb,p_revision bigint,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare st ledger_spike.league_state%rowtype; s ledger_spike.season%rowtype;
  c ledger_spike.contract%rowtype; prior ledger_spike.action_event%rowtype;
  actor uuid:=auth.uid(); owner_team integer; at_time timestamptz; req jsonb; result jsonb;
  choice record; seen uuid[]:='{}'; changes jsonb:='[]'; item jsonb;
  event_id uuid:=gen_random_uuid(); new_revision bigint; next_term integer;
begin
  if actor is null or p_revision is null or p_request is null then raise exception 'Invalid or unauthorized term request' using errcode='42501'; end if;
  select * into strict st from ledger_spike.league_state where id for update;
  at_time:=clock_timestamp();
  select team_id into owner_team from ledger_spike.membership where user_id=actor and active;
  if not found then raise exception 'An approved franchise is required' using errcode='42501'; end if;
  req:=jsonb_build_object('choices',p_choices,'revision',p_revision);
  select * into prior from ledger_spike.action_event where request_id=p_request;
  if found then
    if prior.actor_id is distinct from actor or prior.action<>'term_assignment' or prior.payload->'request' is distinct from req
      then raise exception 'Request ID already used'; end if;
    return prior.payload->'result';
  end if;
  if st.revision<>p_revision then raise exception 'Roster changed; refresh before saving your terms' using errcode='40001'; end if;
  select * into strict s from ledger_spike.season where year=st.working_year;
  if not ledger_spike.assignment_open(s,at_time) then raise exception 'Contract assignment window is closed'; end if;
  if jsonb_typeof(p_choices) is distinct from 'array' then raise exception 'Invalid contract selections'; end if;
  if jsonb_array_length(p_choices) not between 1 and s.required_slots then raise exception 'Select at least one eligible player'; end if;
  if exists(select 1 from jsonb_array_elements(p_choices) v
    where jsonb_typeof(v) is distinct from 'object'
       or jsonb_typeof(v->'term') is distinct from 'number' or v->>'term' not in ('1','2','3')
       or jsonb_typeof(v->'contract_id') is distinct from 'string')
    then raise exception 'Choose one, two or three years for each player'; end if;
  for choice in select * from jsonb_to_recordset(p_choices) as x(contract_id uuid,term integer) loop
    if choice.contract_id is null or choice.contract_id=any(seen) then raise exception 'Duplicate or missing contract'; end if;
    seen:=array_append(seen,choice.contract_id);
    select * into c from ledger_spike.contract where id=choice.contract_id;
    if not found or c.rights_team_id<>owner_team then raise exception 'Not authorized for this contract' using errcode='42501'; end if;
    if not ledger_spike.term_editable(c,s,at_time) then raise exception 'Only newly drafted, untransferred contracts can be assigned'; end if;
    -- Reject any unexpected future ledger history rather than overwriting it.
    if exists(select 1 from ledger_spike.cap_obligation o where o.contract_id=c.id and o.year>s.year
        and (o.committed_at is not null or o.kind not in ('salary','void') or o.paying_team_id<>owner_team or (o.kind='salary' and o.cents<>c.salary_cents)))
      or not exists(select 1 from ledger_spike.cap_obligation o where o.contract_id=c.id and o.year=s.year
        and o.kind='salary' and o.paying_team_id=owner_team and o.cents=c.salary_cents and o.committed_at is not null)
      then raise exception 'Unexpected salary ledger; contact the commissioner'; end if;
    if c.term_pending or c.term<>choice.term then
      changes:=changes||jsonb_build_array(jsonb_build_object('contract_id',c.id,'player_id',c.player_id,'team_id',owner_team,
        'annual_salary_cents',c.salary_cents,'before_term',c.term,'before_pending',c.term_pending,
        'after_term',choice.term,'before_option',c.option_status,
        'after_option',case when c.rookie and choice.term=3 then 'available' else 'none' end));
    end if;
  end loop;
  if jsonb_array_length(changes)=0 then raise exception 'No term changes to save'; end if;
  -- Future years may be needed beyond the currently configured calendar.
  insert into ledger_spike.season(year,cap_cents,required_slots,phase)
    select y,s.cap_cents,s.required_slots,'planned' from generate_series(s.year+1,s.year+2) y
    on conflict(year) do nothing;
  update ledger_spike.league_state set revision=revision+1 where id returning revision into new_revision;
  result:=jsonb_build_object('event_id',event_id,'revision',new_revision,'year',s.year,'changes',changes,'committed',true);
  insert into ledger_spike.action_event(id,request_id,actor_id,action,effective_year,payload)
    values(event_id,p_request,actor,'term_assignment',s.year,jsonb_build_object('request',req,'result',result));
  for item in select value from jsonb_array_elements(changes) loop
    select * into strict c from ledger_spike.contract where id=(item->>'contract_id')::uuid;
    next_term:=(item->>'after_term')::integer;
    update ledger_spike.contract set term=next_term,term_pending=false,option_status=item->>'after_option' where id=c.id;
    -- Preserve superseded provisional rows as zero-value obligations for provenance.
    update ledger_spike.cap_obligation set kind='void',cents=0,last_event_id=event_id
      where contract_id=c.id and year>=s.year+next_term and committed_at is null and kind='salary';
    insert into ledger_spike.cap_obligation(contract_id,player_id,year,paying_team_id,kind,cents,last_event_id)
      select c.id,c.player_id,y,owner_team,'salary',c.salary_cents,event_id from generate_series(s.year+1,s.year+next_term-1) y
      on conflict(contract_id,year) do update set kind='salary',cents=excluded.cents,last_event_id=excluded.last_event_id;
  end loop;
  return result;
end $$;

revoke execute on function ledger_spike.assignment_open(ledger_spike.season,timestamptz),
 ledger_spike.term_editable(ledger_spike.contract,ledger_spike.season,timestamptz),
 ledger_spike.save_terms(jsonb,bigint,uuid) from public,anon,authenticated;
grant execute on function ledger_spike.save_terms(jsonb,bigint,uuid) to authenticated;
create function public.spike_save_terms(p_choices jsonb,p_revision bigint,p_request uuid)
returns jsonb language sql security invoker set search_path='' as $$
  select ledger_spike.save_terms(p_choices,p_revision,p_request)
$$;
revoke execute on function public.spike_save_terms(jsonb,bigint,uuid) from public,anon,authenticated;
grant execute on function public.spike_save_terms(jsonb,bigint,uuid) to authenticated;

-- Once the clock passes the shared deadline, untouched one-year contracts
-- are final. The pending flag remains as provenance of the automatic default.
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
    if ledger_spike.assignment_open(s,p_at)
      then raise exception 'Contract assignment window is still open'; end if;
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
      'salaryCents',c.salary_cents,'rookie',c.rookie,'auctionAward',c.source_draft_ref is not null,
      'termPending',c.term_pending and ledger_spike.term_editable(c,current_season,statement_timestamp()),
      'termEditable',ledger_spike.term_editable(c,current_season,statement_timestamp()),
      'termDefaulted',c.source_draft_ref is not null and not ledger_spike.term_editable(c,current_season,statement_timestamp())
        and (c.term_pending or exists(select 1 from ledger_spike.season a where a.year=c.first_year
          and (a.assignment_cutoff_at is null or a.auction_finalized_at>=a.assignment_cutoff_at))),
      'optionYear',case when c.option_status='available' then c.first_year+3 end,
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
      union all
      select a.created_at,(x->>'team_id')::integer,p.name,'Contract term',
        format('%s-year deal%s',(x->>'after_term'),case when x->>'after_option'='available' then ' + rookie option' else '' end)
      from ledger_spike.action_event a cross join lateral jsonb_array_elements(coalesce(a.payload->'result'->'changes','[]')) x
        join ledger_spike.player p on p.id=x->>'player_id' where a.action='term_assignment'
      order by created_at desc limit 100
    ) q)
  ) from ledger_spike.league_state st join ledger_spike.season current_season on current_season.year=st.working_year where st.id;
$$;

