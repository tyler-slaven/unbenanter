-- Synthetic, transactional SQL integration tests. Run as the database owner
-- against the development project ONLY. All fixtures (including auth users)
-- are rolled back. Role and JWT claim simulation exercises database privileges;
-- it is not a test of HTTP JWT verification or Discord OAuth.
begin;
insert into ledger_spike.season(year,cap_cents,required_slots,phase,cutoff_at) values
  (2024,20000,19,'closed',null),(2025,20000,19,'closed',null),(2026,20000,19,'closed',null),
  (2027,20000,19,'offseason_open',clock_timestamp()+interval '1 hour'),(2028,20000,19,'planned',null);
insert into ledger_spike.league_state(id,working_year,latest_committed_year) values(true,2027,2026);
insert into ledger_spike.team values (1,'Example A'),(2,'Example B');
insert into auth.users(id,aud,role,email,created_at,updated_at) values
  ('10000000-0000-4000-8000-000000000001','authenticated','authenticated','manager-a@example.invalid',now(),now()),
  ('10000000-0000-4000-8000-000000000002','authenticated','authenticated','manager-b@example.invalid',now(),now()),
  ('10000000-0000-4000-8000-000000000003','authenticated','authenticated','unassigned@example.invalid',now(),now());
insert into ledger_spike.membership(user_id,team_id) values
  ('10000000-0000-4000-8000-000000000001',1),('10000000-0000-4000-8000-000000000002',2);
insert into ledger_spike.player values ('example-1','Example One'),('example-2','Example Two'),('example-3','Example Three'),('example-4','Example Four');
insert into ledger_spike.contract(id,player_id,rights_team_id,first_year,salary_cents,term,rookie,option_status) values
  ('20000000-0000-4000-8000-000000000001','example-1',1,2026,1700,3,false,'none'),
  ('20000000-0000-4000-8000-000000000002','example-2',1,2026,2000,3,false,'none'),
  ('20000000-0000-4000-8000-000000000003','example-3',1,2024,1000,3,true,'available'),
  ('20000000-0000-4000-8000-000000000004','example-4',2,2026,19500,2,false,'none');
insert into ledger_spike.cap_obligation(contract_id,player_id,year,paying_team_id,kind,cents,committed_at)
  select c.id,c.player_id,y,c.rights_team_id,'salary',c.salary_cents,case when y<=2026 then now() end
  from ledger_spike.contract c cross join lateral generate_series(c.first_year,c.first_year+c.term-1) y;

-- Signed-out requests cannot execute the API function at all.
set local role anon;
do $$ begin
  begin perform public.spike_preview_cut('20000000-0000-4000-8000-000000000001');
    raise exception 'FAIL: anonymous preview permitted'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Authenticated but unassigned, and another team, are both forbidden.
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
do $$ begin
  begin perform public.spike_preview_cut('20000000-0000-4000-8000-000000000001');
    raise exception 'FAIL: unassigned preview permitted'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
do $$ begin
  begin perform public.spike_confirm_cut('20000000-0000-4000-8000-000000000001',0,2027,'30000000-0000-4000-8000-000000000001');
    raise exception 'FAIL: cross-team cut permitted'; exception when insufficient_privilege then null; end;
  begin update ledger_spike.cap_obligation set cents=1;
    raise exception 'FAIL: direct ledger update permitted'; exception when insufficient_privilege then null; end;
  begin perform ledger_spike.compute_preview('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',now());
    raise exception 'FAIL: bypass helper executable'; exception when insufficient_privilege then null; end;
end $$;

-- Owner preview: $17 => $8.50 / $4.25, one extra required open slot.
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
do $$ declare p jsonb; r jsonb; repeat_result jsonb; begin
  p := public.spike_preview_cut('20000000-0000-4000-8000-000000000001');
  if p->>'effective_year' is distinct from '2027' or p->'changes'->0->>'after_cents' is distinct from '850'
    or p->'changes'->1->>'after_cents' is distinct from '425' or p->'budget_after'->>'available_cents' is distinct from '17150'
    or p->'budget_after'->>'vacancies' is distinct from '18' or p->'budget_after'->>'discretionary_cents' is distinct from '15350'
  then raise exception 'FAIL: pre-lock arithmetic %', p; end if;
  -- A rolled-back command must be retryable with the same request/revision.
  begin
    perform public.spike_confirm_cut('20000000-0000-4000-8000-000000000001',0,2027,'30000000-0000-4000-8000-000000000001');
    raise exception 'intentional rollback' using errcode='P9999';
  exception when sqlstate 'P9999' then null; end;
  r := public.spike_confirm_cut('20000000-0000-4000-8000-000000000001',0,2027,'30000000-0000-4000-8000-000000000001');
  repeat_result := public.spike_confirm_cut('20000000-0000-4000-8000-000000000001',0,2027,'30000000-0000-4000-8000-000000000001');
  if r is distinct from repeat_result or r->>'revision' is distinct from '1' then raise exception 'FAIL: idempotency'; end if;
  begin
    perform public.spike_confirm_cut('20000000-0000-4000-8000-000000000002',0,2027,'30000000-0000-4000-8000-000000000001');
    raise exception 'FAIL: mismatched request ID permitted';
  exception when raise_exception then if sqlerrm <> 'Request ID already used' then raise; end if; end;
  -- A new request with an old revision cannot change the second contract.
  begin perform public.spike_confirm_cut('20000000-0000-4000-8000-000000000002',0,2027,'30000000-0000-4000-8000-000000000002');
    raise exception 'FAIL: stale revision accepted'; exception when serialization_failure then null; end;
  -- Relinquishing an option never creates a speculative salary or penalty.
  p := public.spike_preview_cut('20000000-0000-4000-8000-000000000003');
  if p->>'relinquishes_option' is distinct from 'true' or p->'changes' is distinct from '[]'::jsonb then raise exception 'FAIL: option-only preview'; end if;
  perform public.spike_confirm_cut('20000000-0000-4000-8000-000000000003',1,2027,'30000000-0000-4000-8000-000000000003');
  p := public.spike_preview_cut('20000000-0000-4000-8000-000000000002');
  if p->>'effective_year' is distinct from '2027' or p->>'revision' is distinct from '2' then raise exception 'FAIL: before-deadline preview'; end if;
end $$;
reset role;

-- Admin advances the fixture's cutoff (no change to actual service clock).
update ledger_spike.season set cutoff_at=clock_timestamp()-interval '1 second' where year=2027;
set local role authenticated;
do $$ declare p jsonb; r jsonb; begin
  begin perform public.spike_confirm_cut('20000000-0000-4000-8000-000000000002',2,2027,'30000000-0000-4000-8000-000000000002');
    raise exception 'FAIL: pre-deadline preview accepted after deadline'; exception when serialization_failure then null; end;
  p := public.spike_preview_cut('20000000-0000-4000-8000-000000000002');
  if p->>'effective_year' is distinct from '2028' or p->'changes'->0->>'after_cents' is distinct from '1000'
    or jsonb_array_length(p->'changes')<>1 or p->'budget_after' is distinct from p->'budget_before'
  then raise exception 'FAIL: post-lock preview %',p; end if;
  r := public.spike_confirm_cut('20000000-0000-4000-8000-000000000002',2,2028,'30000000-0000-4000-8000-000000000002');
  if r->>'revision' is distinct from '4' then raise exception 'FAIL: lock and cut not both recorded'; end if;
end $$;
reset role;

-- Verify stored ledger, frozen retained roster and audit history as owner.
do $$ begin
  if (select cents from ledger_spike.cap_obligation where player_id='example-1' and year=2026) is distinct from 1700
    or (select cents from ledger_spike.cap_obligation where player_id='example-1' and year=2027) is distinct from 850
    or (select cents from ledger_spike.cap_obligation where player_id='example-1' and year=2028) is distinct from 425
    or (select cents from ledger_spike.cap_obligation where player_id='example-2' and year=2027) is distinct from 2000
    or (select committed_at from ledger_spike.cap_obligation where player_id='example-2' and year=2027) is null
    or (select kind from ledger_spike.cap_obligation where player_id='example-2' and year=2027) is distinct from 'salary'
    or (select cents from ledger_spike.cap_obligation where player_id='example-2' and year=2028) is distinct from 1000
    or (select kind from ledger_spike.cap_obligation where player_id='example-2' and year=2028) is distinct from 'dead_cap'
  then raise exception 'FAIL: stored obligations incorrect'; end if;
  if (select locked_retained_players from ledger_spike.team_season where team_id=1 and year=2027) is distinct from array['example-2']
    or (select locked_budget_cents from ledger_spike.team_season where team_id=1 and year=2027) is distinct from 17150
    or (select locked_vacancies from ledger_spike.team_season where team_id=1 and year=2027) is distinct from 18
  then raise exception 'FAIL: frozen auction snapshot incorrect'; end if;
  if (select count(*) from ledger_spike.action_event) <> 4 or (select count(*) from ledger_spike.action_event where action='lock') <> 1
    or (select count(*) from ledger_spike.action_event where action='cut') <> 3
  then raise exception 'FAIL: duplicate or incomplete audit'; end if;
  if exists(select 1 from ledger_spike.cap_obligation where player_id='example-3' and year=2027)
    or (select option_status from ledger_spike.contract where player_id='example-3') is distinct from 'declined'
  then raise exception 'FAIL: option penalty created'; end if;
  if ledger_spike.budget(2,2027)->>'ready' is distinct from 'false'
    or ledger_spike.budget(2,2027)->>'discretionary_cents' is distinct from '-1300'
  then raise exception 'FAIL: minimum budget shortfall'; end if;
end $$;

-- Revoking membership removes access, even on retries.
update ledger_spike.membership set active=false where team_id=1;
set local role authenticated;
do $$ begin
  begin perform public.spike_confirm_cut('20000000-0000-4000-8000-000000000001',0,2027,'30000000-0000-4000-8000-000000000001');
    raise exception 'FAIL: revoked member retried cut'; exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
select 'PASS: contract cut, lock, permissions, rollback, retries, option and budget assertions' as result;
