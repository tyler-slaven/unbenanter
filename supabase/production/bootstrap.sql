-- Template used exclusively by bootstrap.cjs; do not execute without its validated payload.
-- The owner stages a read-only commissioner preview in one transaction. No grants or launch.
do $bootstrap$
declare f jsonb := /*PRIVATE_PAYLOAD*/; q record; a jsonb; s jsonb;
begin
  perform 1 from ledger_spike.production_gate where id and not data_ready and not launch_open for update;
  if not found or exists(select 1 from ledger_spike.league_state) or exists(select 1 from ledger_spike.season)
    or exists(select 1 from ledger_spike.team) or exists(select 1 from ledger_spike.player)
    or exists(select 1 from ledger_spike.contract) or exists(select 1 from ledger_spike.action_event)
    or exists(select 1 from ledger_spike.membership) or (select count(*) from ledger_spike.commissioner)<>1
    then raise exception 'Bootstrap requires empty, closed production ledger and exactly one commissioner'; end if;
  insert into ledger_spike.season(year,cap_cents,required_slots,phase,closed_at,auction_source_ref) values
    (2026,20000,19,case when f->>'closedAt' is null then 'active' else 'closed' end,(f->>'closedAt')::timestamptz,f->>'draftRef'),
    (2027,20000,19,case when f->>'closedAt' is null then 'planned' else 'offseason_open' end,null,null),(2028,20000,19,'planned',null,null),(2029,20000,19,'planned',null,null);
  insert into ledger_spike.league_state(working_year,latest_committed_year) values(case when f->>'closedAt' is null then 2026 else 2027 end,2026);
  insert into ledger_spike.team(id,name,initials,color)
    select id,name,initials,color from jsonb_to_recordset(f->'teams') x(id integer,name text,initials text,color text);
  insert into ledger_spike.team_season(team_id,year,sleeper_roster_id) select id,2026,id from ledger_spike.team;
  insert into ledger_spike.player(id,name,position,nfl_team,prior_bid_cents,prior_status,search_rank,headshot,birth_date)
    select id,name,position,"nflTeam","priorBidCents","priorStatus","searchRank",headshot,case when position <> 'DEF' then "birthDate" end
    from jsonb_to_recordset(f->'players') x(id text,name text,position text,"nflTeam" text,"priorBidCents" integer,"priorStatus" text,"searchRank" integer,headshot boolean,"birthDate" date);
  insert into ledger_spike.contract(id,player_id,rights_team_id,first_year,salary_cents,term,rookie,option_status,released_year,source_draft_ref,source_pick_no)
    select id,player_id,rights_team_id,first_year,salary_cents,term,rookie,option_status,released_year,f->>'draftRef',source_pick_no
    from jsonb_to_recordset(f->'contracts') x(id uuid,player_id text,rights_team_id integer,first_year integer,salary_cents integer,term integer,rookie boolean,option_status text,released_year integer,source_pick_no integer);
  insert into ledger_spike.action_event(id,action,created_at,effective_year,payload)
    select id,action,created_at,effective_year,payload from jsonb_to_recordset(f->'events') x(id uuid,action text,created_at timestamptz,effective_year integer,payload jsonb);
  insert into ledger_spike.cap_obligation(contract_id,player_id,year,paying_team_id,kind,cents,committed_at,last_event_id)
    select contract_id,player_id,year,paying_team_id,kind,cents,committed_at,last_event_id
    from jsonb_to_recordset(f->'obligations') x(contract_id uuid,player_id text,year integer,paying_team_id integer,kind text,cents integer,committed_at timestamptz,last_event_id uuid);
  if f->>'closedAt' is not null then
    update ledger_spike.season set closed_snapshot=ledger_spike.close_snapshot(2026) where year=2026;
  end if;
  s:=ledger_spike.read_snapshot();
  if (select count(*) from ledger_spike.team)<>12 or (select count(*) from ledger_spike.contract)<>228
    or (select count(*) from ledger_spike.cap_obligation where year=2026 and kind='salary' and committed_at is not null)<>228
    or (select sum(cents) from ledger_spike.cap_obligation where year=2026)<>(f->>'historicalSpend')::integer
    or exists(select 1 from ledger_spike.cap_obligation where year>2026 and committed_at is not null)
    or (select count(*) from ledger_spike.player)-(select count(*) from ledger_spike.cap_obligation where year=2027 and kind='salary')<>(f->>'projectedAvailable')::integer
    then raise exception 'Bootstrap totals do not reconcile'; end if;
  for q in select * from jsonb_to_recordset(f->'expected') x("teamId" integer,retained integer,salary integer,"dead2027" integer,"dead2028" integer,budget integer) loop
    select x into strict a from jsonb_array_elements(s->'summaries') x where (x->>'teamId')::integer=q."teamId" and (x->>'year')::integer=2027;
    if (a->>'salary')::integer<>q.salary or (a->>'dead')::integer<>q."dead2027" or (a->>'space')::integer<>q.budget
      or (a->>'count')::integer<>q.retained or (a->>'slots')::integer<>19-q.retained
      or coalesce((select sum(cents) from ledger_spike.cap_obligation where year=2028 and paying_team_id=q."teamId" and kind='dead_cap'),0)<>q."dead2028"
      then raise exception 'Budget reconciliation failed for franchise %',q."teamId"; end if;
  end loop;
  update ledger_spike.production_gate set data_ready=true where id;
end $bootstrap$;
