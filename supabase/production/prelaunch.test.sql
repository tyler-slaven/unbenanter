-- Isolated CI only; never use fictional records or test identities in production.
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('92000000-0000-4000-8000-000000000001','prod-fixture-admin@example.invalid',now()),
 ('92000000-0000-4000-8000-000000000002','prod-fixture-member@example.invalid',now()),
 ('92000000-0000-4000-8000-000000000003','prod-fixture-pending@example.invalid',now()),
 ('92000000-0000-4000-8000-000000000004','prod-fixture-unverified@example.invalid',null);
insert into ledger_spike.commissioner(user_id) values ('92000000-0000-4000-8000-000000000001');
insert into ledger_spike.membership(user_id,team_id) values ('92000000-0000-4000-8000-000000000002',1);
insert into ledger_spike.franchise_claim(user_id,team_id,status) values ('92000000-0000-4000-8000-000000000003',2,'pending');
update ledger_spike.player set birth_date='2002-09-02' where id='p1';
insert into ledger_spike.season_production values (2026,'{"source":"FantasyPros","season":2026,"scoring":"HALF","asOf":"2026-12-27","seasonComplete":false,"players":{"p1":[14,200.5]}}');
do $$ begin
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'spike\_%' escape '\' and has_function_privilege('anon',p.oid,'execute')) then raise exception 'FAIL anonymous RPC grant'; end if;
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'spike\_%' escape '\' and p.proname not in ('spike_account_state','spike_league_snapshot') and has_function_privilege('authenticated',p.oid,'execute')) then raise exception 'FAIL prelaunch write RPC grant'; end if;
 if has_function_privilege('authenticated','ledger_spike.read_snapshot()','execute') or has_table_privilege('authenticated','ledger_spike.production_gate','update') then raise exception 'FAIL raw snapshot or gate privilege'; end if;
 if has_table_privilege('anon','ledger_spike.season_production','select') or has_table_privilege('authenticated','ledger_spike.season_production','select,insert,update,delete') then raise exception 'FAIL direct stats access'; end if;
end $$;
set local role anon;
do $$ begin
 begin perform public.spike_league_snapshot(); raise exception 'FAIL anon snapshot'; exception when insufficient_privilege then null; end;
 begin perform public.spike_account_state(); raise exception 'FAIL anon account'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','92000000-0000-4000-8000-000000000004',true);
do $$ begin
 begin perform public.spike_account_state(); raise exception 'FAIL unverified account'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','92000000-0000-4000-8000-000000000001',true);
do $$ declare a jsonb:=public.spike_account_state(); begin
 if a->>'production'<>'true' or a->>'canReadLeague'<>'false' or a->>'launchOpen'<>'false' or a->'teams'<>'[]'::jsonb then raise exception 'FAIL closed account state'; end if;
 begin perform public.spike_league_snapshot(); raise exception 'FAIL closed commissioner snapshot'; exception when insufficient_privilege then null; end;
end $$;
reset role;
update ledger_spike.production_gate set data_ready=true where id;
set local role authenticated;
do $$ declare a jsonb:=public.spike_league_snapshot(); begin
 if a->>'production'<>'true' or a->>'launchOpen'<>'false' or jsonb_array_length(a->'teams')<>12 then raise exception 'FAIL commissioner staging preview'; end if;
 if not exists(select 1 from jsonb_array_elements(a->'directory') p where p->>'id'='p1' and p->>'birthDate'='2002-09-02') then raise exception 'FAIL player birthdate in authorized snapshot'; end if;
 if a#>'{seasonStats,2026,players,p1}' is distinct from '[14,200.5]'::jsonb then raise exception 'FAIL staged historical stats'; end if;
 begin update ledger_spike.player set birth_date='2001-01-01' where id='p1'; raise exception 'FAIL browser could edit birthdate'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','92000000-0000-4000-8000-000000000002',true);
do $$ begin
 if public.spike_account_state()->>'canReadLeague'<>'false' then raise exception 'FAIL early member access'; end if;
 begin perform public.spike_league_snapshot(); raise exception 'FAIL closed member snapshot'; exception when insufficient_privilege then null; end;
end $$;
reset role;
update ledger_spike.production_gate set launch_open=true where id;
set local role authenticated;
do $$ declare a jsonb:=public.spike_league_snapshot(); begin
 if a->>'production'<>'true' or a->>'launchOpen'<>'true' then raise exception 'FAIL approved member read'; end if;
 if a#>'{seasonStats,2026,players,p1}' is distinct from '[14,200.5]'::jsonb then raise exception 'FAIL approved historical stats'; end if;
 begin perform public.spike_request_franchise(2); raise exception 'FAIL write permit'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','92000000-0000-4000-8000-000000000003',true);
do $$ declare a jsonb:=public.spike_account_state(); begin
 if a->>'canReadLeague'<>'false' or jsonb_array_length(a->'teams')<>12 or a->'claim'->>'status'<>'pending' then raise exception 'FAIL pending account state'; end if;
 begin perform public.spike_league_snapshot(); raise exception 'FAIL pending snapshot'; exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
select 'PASS: production prelaunch gate, authenticated preview/access, no anonymous or raw access, no browser writes' result;
