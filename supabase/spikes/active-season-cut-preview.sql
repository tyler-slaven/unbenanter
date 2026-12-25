-- Preview the next auction budget during an active, already-paid season.
create or replace function ledger_spike.compute_preview(p_contract uuid, p_actor uuid, p_at timestamptz)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  c ledger_spike.contract%rowtype;
  st ledger_spike.league_state%rowtype;
  s ledger_spike.season%rowtype;
  first_open integer; budget_year integer; effective integer; option_year integer;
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
  budget_year := case when s.phase = 'active' then s.year+1 else s.year end;
  before_budget := ledger_spike.budget(c.rights_team_id, budget_year);
  select coalesce(sum(x.before_cents - x.after_cents),0), count(*) into freed, vacancy_delta
    from jsonb_to_recordset(changes) as x(year integer,before_cents integer,after_cents integer) where x.year = budget_year;
  available := (before_budget->>'available_cents')::integer + freed;
  vacancies := (before_budget->>'vacancies')::integer + vacancy_delta;
  after_budget := jsonb_build_object('available_cents',available,'vacancies',vacancies,'minimum_cents',vacancies*100,
    'discretionary_cents',available-vacancies*100,'ready',available>=vacancies*100);
  return jsonb_build_object('contract_id',c.id,'revision',st.revision,'effective_year',effective,
    'changes',changes,'relinquishes_option',option_year is not null,'budget_year',budget_year,
    'budget_before',before_budget,'budget_after',after_budget);
end $$;
