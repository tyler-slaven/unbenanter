-- Transactional development fixture; no real season is closed.
begin;
insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at) values
 ('71000000-0000-4000-8000-000000000001','authenticated','authenticated','season-admin@example.invalid',now(),now(),now()),
 ('71000000-0000-4000-8000-000000000002','authenticated','authenticated','season-manager@example.invalid',now(),now(),now());
insert into ledger_spike.commissioner(user_id) values('71000000-0000-4000-8000-000000000001');
insert into ledger_spike.team(id,name) values(1001,'Season Test');
insert into ledger_spike.membership(user_id,team_id) values('71000000-0000-4000-8000-000000000002',1001);
insert into ledger_spike.player(id,name) values('season-test-player','Season Test Player');
insert into ledger_spike.contract(id,player_id,rights_team_id,first_year,salary_cents,term,rookie,option_status) values
 ('72000000-0000-4000-8000-000000000001','season-test-player',1001,2026,19900,3,false,'none');
insert into ledger_spike.cap_obligation(contract_id,player_id,year,paying_team_id,kind,cents,committed_at)
 select c.id,c.player_id,y,c.rights_team_id,'salary',c.salary_cents,case when y<=2026 then now() end
 from ledger_spike.contract c cross join lateral generate_series(2026,2028) y where c.id='72000000-0000-4000-8000-000000000001';
set local role anon;
do $$ begin
 begin perform public.spike_preview_season('schedule','{"auction_date":"2027-08-29"}'); raise exception 'FAIL anon'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000002',true);
do $$ begin
 begin perform public.spike_preview_season('schedule','{"auction_date":"2027-08-29"}'); raise exception 'FAIL manager'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
do $$ declare p jsonb; r jsonb; i jsonb:='{"auction_date":"2027-08-29"}'; req uuid:=gen_random_uuid(); begin
 p:=public.spike_preview_season('schedule',i);
 if (p->'after'->>'cutoff_at')::timestamptz<>'2027-08-16T04:00Z'::timestamptz then raise exception 'FAIL calendar %',p; end if;
 begin perform public.spike_confirm_season('schedule',i,(p->>'revision')::bigint-1,req); raise exception 'FAIL stale'; exception when serialization_failure then null; end;
 r:=public.spike_confirm_season('schedule',i,(p->>'revision')::bigint,req);
 if public.spike_confirm_season('schedule',i,(p->>'revision')::bigint,req) is distinct from r then raise exception 'FAIL retry'; end if;
 begin perform public.spike_preview_season('lock','{}'); raise exception 'FAIL early lock'; exception when raise_exception then if sqlerrm<>'Roster lock is not due' then raise; end if; end;
 begin perform public.spike_preview_season('season_close','{"confirmed_end":true}'); raise exception 'FAIL early close'; exception when raise_exception then if sqlerrm<>'Only an active, finalized auction season may be closed' then raise; end if; end;
end $$;
reset role;
update ledger_spike.season set cutoff_at=clock_timestamp()-interval '5 seconds' where year=2027;
do $$ declare s jsonb:=ledger_spike.read_snapshot()->'seasons'->0; begin
 if s->>'phase'<>'draft_locked' or s->>'lockPending'<>'true' or s->'lockedInventory' is null then raise exception 'FAIL effective lock'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
do $$ declare p jsonb; r jsonb; req uuid:=gen_random_uuid(); begin
 begin perform public.spike_preview_admin('trade','{"moves":[]}'); raise exception 'FAIL trade freeze'; exception when raise_exception then if sqlerrm<>'Trade entry is frozen until the auction is complete' then raise; end if; end;
 p:=public.spike_preview_season('lock','{}');
 if not exists(select 1 from jsonb_array_elements(p->'shortfalls') x where x->>'team_id'='1001' and x->>'shortfall_cents'='1700') then raise exception 'FAIL shortfall %',p; end if;
 r:=public.spike_confirm_season('lock','{}',(p->>'revision')::bigint,req);
 if public.spike_confirm_season('lock','{}',(p->>'revision')::bigint,req) is distinct from r then raise exception 'FAIL lock retry'; end if;
end $$;
reset role;
do $$ begin
 if not exists(select 1 from ledger_spike.season where year=2027 and phase='draft_locked' and locked_inventory is not null) or
 not exists(select 1 from ledger_spike.team_season where team_id=1001 and year=2027 and locked_budget_cents=100 and locked_vacancies=18 and 'season-test-player'=any(locked_retained_players))
 then raise exception 'FAIL frozen inventory'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000002',true);
do $$ declare p jsonb; begin
 p:=public.spike_preview_cut('72000000-0000-4000-8000-000000000001');
 if p->>'effective_year'<>'2028' then raise exception 'FAIL future cut'; end if;
 perform public.spike_confirm_cut('72000000-0000-4000-8000-000000000001',(p->>'revision')::bigint,2028,gen_random_uuid());
end $$;
reset role;
do $$ begin
 if not exists(select 1 from ledger_spike.cap_obligation o join ledger_spike.season s on s.year=o.year where o.player_id='season-test-player' and o.year=2027 and o.kind='salary' and o.cents=19900 and o.committed_at=s.cutoff_at)
 or not exists(select 1 from ledger_spike.cap_obligation where player_id='season-test-player' and year=2028 and kind='dead_cap' and cents=9950) then raise exception 'FAIL paid salary/dead cap'; end if;
end $$;
-- Simulate a successfully finalized auction solely inside the rolled-back fixture.
update ledger_spike.season set phase='active' where year=2027;
set local role authenticated;
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
do $$ declare p jsonb; r jsonb; begin
 p:=public.spike_preview_season('season_close','{"confirmed_end":true}');
 if p->>'next_year'<>'2028' then raise exception 'FAIL rollover preview'; end if;
 r:=public.spike_confirm_season('season_close','{"confirmed_end":true}',(p->>'revision')::bigint,gen_random_uuid());
end $$;
reset role;
do $$ declare a jsonb; begin
 select closed_snapshot into a from ledger_spike.season where year=2027 and phase='closed';
 if a is null or not exists(select 1 from jsonb_array_elements(a->'obligations') x where x->>'playerId'='season-test-player' and x->>'cents'='19900')
 or not exists(select 1 from ledger_spike.season where year=2028 and phase='offseason_open' and cutoff_at is null)
 or not exists(select 1 from ledger_spike.league_state where working_year=2028 and latest_committed_year=2027) then raise exception 'FAIL rollover archive %',a; end if;
 perform ledger_spike.ensure_lock(clock_timestamp());
 if not exists(select 1 from ledger_spike.season where year=2028 and phase='offseason_open') then raise exception 'FAIL undated season'; end if;
 if ledger_spike.read_snapshot()->'seasons'->0->'archive' is distinct from a then raise exception 'FAIL archived reader'; end if;
end $$;
rollback;
select 'PASS: calendar, authorization, deadlines, stale and retry, shortfall lock, frozen charges, future cut, rollover archive and undated offseason' result;
