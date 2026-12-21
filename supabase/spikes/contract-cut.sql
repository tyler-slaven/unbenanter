-- Disposable development slice, not the production schema or a live-data import.
-- Tables stay in an unexposed schema; public RPCs are narrow invoker wrappers.
create schema ledger_spike;
revoke all on schema ledger_spike from public, anon, authenticated;

create table ledger_spike.season (
  year integer primary key,
  cap_cents integer not null check (cap_cents > 0),
  required_slots integer not null check (required_slots > 0),
  phase text not null check (phase in ('planned','offseason_open','draft_locked','active','closed')),
  cutoff_at timestamptz,
  locked_at timestamptz,
  check (phase <> 'offseason_open' or cutoff_at is not null)
);
create table ledger_spike.league_state (
  id boolean primary key default true check (id),
  working_year integer not null references ledger_spike.season,
  latest_committed_year integer not null references ledger_spike.season,
  revision bigint not null default 0,
  check (latest_committed_year <= working_year)
);
create table ledger_spike.team (id integer primary key, name text not null);
create table ledger_spike.team_season (
  team_id integer references ledger_spike.team,
  year integer references ledger_spike.season,
  locked_budget_cents integer,
  locked_vacancies integer,
  locked_retained_players text[],
  primary key (team_id, year)
);
create table ledger_spike.membership (
  user_id uuid primary key references auth.users(id),
  team_id integer not null references ledger_spike.team,
  active boolean not null default true
);
create table ledger_spike.player (id text primary key, name text not null);
create table ledger_spike.contract (
  id uuid primary key default gen_random_uuid(),
  player_id text not null references ledger_spike.player,
  rights_team_id integer not null references ledger_spike.team,
  first_year integer not null references ledger_spike.season,
  -- Whole-dollar bids guarantee exact 50% and 25% cents in this spike.
  salary_cents integer not null check (salary_cents > 0 and salary_cents % 100 = 0),
  term integer not null check (term between 1 and 3),
  rookie boolean not null default false,
  option_status text not null default 'none' check (option_status in ('none','available','exercised','declined','expired')),
  released_year integer references ledger_spike.season,
  unique (id, player_id),
  check (option_status = 'none' or (rookie and term = 3))
);
create table ledger_spike.action_event (
  id uuid primary key default gen_random_uuid(),
  request_id uuid unique,
  actor_id uuid,
  action text not null check (action in ('cut','lock')),
  created_at timestamptz not null default clock_timestamp(),
  effective_year integer not null references ledger_spike.season,
  payload jsonb not null
);
create table ledger_spike.cap_obligation (
  contract_id uuid not null,
  player_id text not null,
  year integer not null references ledger_spike.season,
  paying_team_id integer not null references ledger_spike.team,
  kind text not null check (kind in ('salary','dead_cap','void')),
  cents integer not null check (cents >= 0),
  committed_at timestamptz,
  last_event_id uuid references ledger_spike.action_event,
  primary key (contract_id, year),
  foreign key (contract_id, player_id) references ledger_spike.contract(id, player_id),
  check ((kind = 'void' and cents = 0) or (kind <> 'void' and cents > 0))
);
create unique index one_player_salary_per_year on ledger_spike.cap_obligation (player_id, year) where kind = 'salary';
create index obligations_team_year on ledger_spike.cap_obligation (paying_team_id, year);

-- No direct API reads or writes to the ledger or identities. Even if a schema is
-- accidentally exposed, RLS defaults to deny and table grants remain absent.
do $$ declare t text; begin
  foreach t in array array['season','league_state','team','team_season','membership','player','contract','action_event','cap_obligation'] loop
    execute format('alter table ledger_spike.%I enable row level security', t);
  end loop;
end $$;
revoke all on all tables in schema ledger_spike from public, anon, authenticated;

create function ledger_spike.budget(p_team integer, p_year integer)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'available_cents', x.available, 'vacancies', x.vacancies,
    'minimum_cents', x.vacancies * 100,
    'discretionary_cents', x.available - x.vacancies * 100,
    'ready', x.available >= x.vacancies * 100)
  from (
    select coalesce(ts.locked_budget_cents, s.cap_cents - coalesce(sum(o.cents), 0)) as available,
      coalesce(ts.locked_vacancies, greatest(0, s.required_slots - count(*) filter (where o.kind = 'salary'))) as vacancies
    from ledger_spike.season s
    left join ledger_spike.team_season ts on ts.year = s.year and ts.team_id = p_team
    left join ledger_spike.cap_obligation o on o.year = s.year and o.paying_team_id = p_team
    where s.year = p_year
    group by s.cap_cents, s.required_slots, ts.locked_budget_cents, ts.locked_vacancies
  ) x;
$$;

-- One preview implementation; caller cannot specify the actor, payer, date or rate.
create function ledger_spike.compute_preview(p_contract uuid, p_actor uuid, p_at timestamptz)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  c ledger_spike.contract%rowtype;
  st ledger_spike.league_state%rowtype;
  s ledger_spike.season%rowtype;
  first_open integer; effective integer; option_year integer;
  changes jsonb; before_budget jsonb; after_budget jsonb;
  freed integer; vacancy_delta integer; available integer; vacancies integer;
begin
  select * into c from ledger_spike.contract where id = p_contract;
  if not found or p_actor is null or not exists (
    select 1 from ledger_spike.membership where user_id = p_actor and team_id = c.rights_team_id and active
  ) then raise exception 'Not authorized for this contract' using errcode = '42501'; end if;
  if c.released_year is not null then raise exception 'Contract already cut'; end if;
  select * into strict st from ledger_spike.league_state where id;
  select * into strict s from ledger_spike.season where year = st.working_year;
  first_open := greatest(st.latest_committed_year + 1, st.working_year +
    case when s.phase = 'offseason_open' and p_at >= s.cutoff_at then 1 else 0 end);
  if c.option_status = 'available' and c.first_year + 3 >= first_open then option_year := c.first_year + 3; end if;
  if exists (select 1 from ledger_spike.cap_obligation where contract_id = c.id and year >= first_open
    and kind = 'salary' and committed_at is null and paying_team_id <> c.rights_team_id)
  then raise exception 'Ledger payer mismatch'; end if;

  select min(year), coalesce(jsonb_agg(jsonb_build_object('year',year,'before_cents',cents,
    'after_cents',case rn when 1 then cents / 2 when 2 then cents / 4 else 0 end,
    'after_kind',case when rn <= 2 then 'dead_cap' else 'void' end) order by year), '[]'::jsonb)
  into effective, changes from (
    select year,cents,row_number() over (order by year) rn from ledger_spike.cap_obligation
    where contract_id = c.id and year >= first_open and kind = 'salary' and committed_at is null
  ) q;
  effective := least(effective, option_year);
  if effective is null then raise exception 'No future contractual rights'; end if;
  -- Preview budget in the upcoming auction year, even if the cut takes effect later.
  -- The locked-year snapshot stays unchanged after the deadline.
  before_budget := ledger_spike.budget(c.rights_team_id, s.year);
  select coalesce(sum(x.before_cents - x.after_cents),0), count(*) into freed, vacancy_delta
    from jsonb_to_recordset(changes) as x(year integer,before_cents integer,after_cents integer) where x.year = s.year;
  available := (before_budget->>'available_cents')::integer + freed;
  vacancies := (before_budget->>'vacancies')::integer + vacancy_delta;
  after_budget := jsonb_build_object('available_cents',available,'vacancies',vacancies,'minimum_cents',vacancies*100,
    'discretionary_cents',available-vacancies*100,'ready',available>=vacancies*100);
  return jsonb_build_object('contract_id',c.id,'revision',st.revision,'effective_year',effective,
    'changes',changes,'relinquishes_option',option_year is not null,'budget_year',s.year,
    'budget_before',before_budget,'budget_after',after_budget);
end $$;

-- Only called while holding the singleton financial-write lock. The UTC timestamp
-- is obtained on the server AFTER the lock is acquired; clients cannot backdate.
create function ledger_spike.ensure_lock(p_at timestamptz)
returns void language plpgsql set search_path = '' as $$
declare s ledger_spike.season%rowtype; event_id uuid;
begin
  select se.* into strict s from ledger_spike.season se join ledger_spike.league_state st on st.working_year = se.year where st.id;
  if s.phase <> 'offseason_open' or p_at < s.cutoff_at then return; end if;
  insert into ledger_spike.action_event(action,effective_year,payload) values ('lock',s.year,jsonb_build_object('cutoff_at',s.cutoff_at)) returning id into event_id;
  insert into ledger_spike.team_season(team_id,year,locked_budget_cents,locked_vacancies,locked_retained_players)
    select t.id,s.year,s.cap_cents-coalesce(sum(o.cents),0),greatest(0,s.required_slots-count(*) filter(where o.kind='salary')),
      coalesce(array_agg(o.player_id order by o.player_id) filter(where o.kind='salary'),'{}'::text[])
    from ledger_spike.team t left join ledger_spike.cap_obligation o on o.paying_team_id=t.id and o.year=s.year group by t.id
    on conflict (team_id,year) do update set locked_budget_cents=excluded.locked_budget_cents,
      locked_vacancies=excluded.locked_vacancies,locked_retained_players=excluded.locked_retained_players;
  update ledger_spike.cap_obligation set committed_at=p_at,last_event_id=event_id where year=s.year and committed_at is null and kind<>'void';
  update ledger_spike.contract set option_status='expired' where option_status='available' and first_year+3=s.year;
  update ledger_spike.season set phase='draft_locked',locked_at=p_at where year=s.year;
  update ledger_spike.league_state set latest_committed_year=s.year,revision=revision+1 where id;
end $$;

create function ledger_spike.preview_cut(p_contract uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select ledger_spike.compute_preview(p_contract,auth.uid(),statement_timestamp());
$$;

create function ledger_spike.confirm_cut(p_contract uuid,p_revision bigint,p_effective_year integer,p_request uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); at_time timestamptz; preview jsonb; result jsonb; prior ledger_spike.action_event%rowtype; event_id uuid;
begin
  if actor is null or p_request is null or p_revision is null or p_effective_year is null then raise exception 'Invalid cut request' using errcode='42501'; end if;
  perform 1 from ledger_spike.league_state where id for update;
  at_time := clock_timestamp();
  -- A successful retry returns exactly the prior response; it must still be the same authorized actor and payload.
  if not exists (select 1 from ledger_spike.contract c join ledger_spike.membership m on m.team_id=c.rights_team_id
    where c.id=p_contract and m.user_id=actor and m.active) then raise exception 'Not authorized for this contract' using errcode='42501'; end if;
  select * into prior from ledger_spike.action_event where request_id = p_request;
  if found then
    if prior.actor_id is distinct from actor or prior.action <> 'cut' or prior.payload->'request' is distinct from
       jsonb_build_object('contract_id',p_contract,'revision',p_revision,'effective_year',p_effective_year)
    then raise exception 'Request ID already used'; end if;
    return prior.payload->'result';
  end if;
  preview := ledger_spike.compute_preview(p_contract,actor,at_time);
  if (preview->>'revision')::bigint <> p_revision or (preview->>'effective_year')::integer <> p_effective_year
    then raise exception 'Preview is stale; refresh before confirming' using errcode='40001'; end if;
  perform ledger_spike.ensure_lock(at_time);
  update ledger_spike.league_state set revision=revision+1 where id returning revision into p_revision;
  result := preview || jsonb_build_object('committed',true,'revision',p_revision);
  insert into ledger_spike.action_event(request_id,actor_id,action,effective_year,payload)
    values(p_request,actor,'cut',p_effective_year,jsonb_build_object('request',jsonb_build_object('contract_id',p_contract,
      'revision',preview->'revision','effective_year',p_effective_year),'result',result)) returning id into event_id;
  update ledger_spike.cap_obligation o set kind=x.after_kind,cents=x.after_cents,last_event_id=event_id
    from jsonb_to_recordset(preview->'changes') as x(year integer,after_kind text,after_cents integer)
    where o.contract_id=p_contract and o.year=x.year and o.committed_at is null and o.kind='salary';
  update ledger_spike.contract set released_year=p_effective_year,
    option_status=case when option_status='available' then 'declined' else option_status end where id=p_contract;
  return result;
end $$;

-- Explicit grants and no elevated functions in the API-exposed public schema.
revoke execute on all functions in schema ledger_spike from public,anon,authenticated;
grant usage on schema ledger_spike to authenticated;
grant execute on function ledger_spike.preview_cut(uuid), ledger_spike.confirm_cut(uuid,bigint,integer,uuid) to authenticated;
create function public.spike_preview_cut(p_contract uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$ select ledger_spike.preview_cut(p_contract) $$;
create function public.spike_confirm_cut(p_contract uuid,p_revision bigint,p_effective_year integer,p_request uuid) returns jsonb
language sql security invoker set search_path = '' as $$ select ledger_spike.confirm_cut(p_contract,p_revision,p_effective_year,p_request) $$;
revoke execute on function public.spike_preview_cut(uuid),public.spike_confirm_cut(uuid,bigint,integer,uuid) from public,anon,authenticated;
grant execute on function public.spike_preview_cut(uuid),public.spike_confirm_cut(uuid,bigint,integer,uuid) to authenticated;
