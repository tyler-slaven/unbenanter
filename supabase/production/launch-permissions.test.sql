-- CI-only test of released grants while the launch gate remains closed.
-- Existing functional suites are then rerun with the same wrappers after launch.
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('93000000-0000-4000-8000-000000000001','release-admin@example.invalid',now()),
 ('93000000-0000-4000-8000-000000000002','release-member@example.invalid',now()),
 ('93000000-0000-4000-8000-000000000003','release-pending@example.invalid',now());
insert into ledger_spike.commissioner values ('93000000-0000-4000-8000-000000000001');
insert into ledger_spike.membership(user_id,team_id) values ('93000000-0000-4000-8000-000000000002',1);
do $$ begin
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'spike\_%' escape '\' and has_function_privilege('anon',p.oid,'execute')) then raise exception 'FAIL anonymous launch grant'; end if;
 if has_function_privilege('authenticated','ledger_spike.confirm_cut(uuid,bigint,integer,uuid)','execute') or has_function_privilege('authenticated','ledger_spike.read_snapshot()','execute') or has_function_privilege('authenticated','ledger_spike.require_launch()','execute') then raise exception 'FAIL raw helper privilege'; end if;
end $$;
-- Prove all 13 granted endpoints (and private wrappers, if exposed in the future)
-- are still gated on the server even for a fully verified commissioner.
create temporary table release_calls(cmd text);
insert into release_calls values
 ('select public.spike_request_franchise(2)'),
 ('select public.spike_list_franchise_claims()'),
 ('select public.spike_review_franchise_claim(gen_random_uuid(),true)'),
 ('select public.spike_preview_cut(gen_random_uuid())'),
 ('select public.spike_confirm_cut(gen_random_uuid(),0,2027,gen_random_uuid())'),
 ('select public.spike_preview_admin(''trade'',''{}'')'),
 ('select public.spike_confirm_admin(''trade'',''{}'',0,2027,gen_random_uuid())'),
 ('select public.spike_admin_events()'),
 ('select public.spike_preview_season(''schedule'',''{}'')'),
 ('select public.spike_confirm_season(''schedule'',''{}'',0,gen_random_uuid())'),
 ('select public.spike_preview_auction(''{}'')'),
 ('select public.spike_confirm_auction(''{}'',0,gen_random_uuid())'),
 ('select public.spike_save_terms(''[]'',0,gen_random_uuid())');
grant select on release_calls to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','93000000-0000-4000-8000-000000000001',true);
do $$ declare c text; begin
 for c in select cmd from release_calls union all select replace(cmd,'public.spike_','ledger_spike.production_') from release_calls loop
   begin execute c; raise exception 'FAIL closed launch call %',c;
   exception when insufficient_privilege then if sqlerrm<>'League transactions are not open' then raise; end if; end;
 end loop;
end $$;
reset role;
update ledger_spike.production_gate set data_ready=true where id;
set local role authenticated;
do $$ begin
 begin perform public.spike_list_franchise_claims(); raise exception 'FAIL staged commissioner write access'; exception when insufficient_privilege then if sqlerrm<>'League transactions are not open' then raise; end if; end;
end $$;
reset role;
update ledger_spike.production_gate set launch_open=true where id;
set local role authenticated;
select set_config('request.jwt.claim.sub','93000000-0000-4000-8000-000000000003',true);
do $$ declare a jsonb:=public.spike_request_franchise(2); begin
 if a->'claim'->>'status' is distinct from 'pending' then raise exception 'FAIL launch claim'; end if;
 if public.spike_account_state()->>'canReadLeague' is distinct from 'false' then raise exception 'FAIL pending claim read'; end if;
 begin perform public.spike_review_franchise_claim('93000000-0000-4000-8000-000000000003',true); raise exception 'FAIL self approval'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','93000000-0000-4000-8000-000000000001',true);
select public.spike_review_franchise_claim('93000000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claim.sub','93000000-0000-4000-8000-000000000003',true);
do $$ begin
 if public.spike_account_state()->>'canReadLeague' is distinct from 'true' then raise exception 'FAIL approved claim read'; end if;
 perform public.spike_league_snapshot();
end $$;
reset role;
update ledger_spike.production_gate set launch_open=false where id;
set local role authenticated;
do $$ begin
 begin perform public.spike_league_snapshot(); raise exception 'FAIL suspended manager read'; exception when insufficient_privilege then null; end;
 begin perform public.spike_preview_cut(gen_random_uuid()); raise exception 'FAIL suspended manager action'; exception when insufficient_privilege then if sqlerrm<>'League transactions are not open' then raise; end if; end;
end $$;
reset role;
rollback;
select 'PASS: 13 gated endpoints and 13 internal wrappers, no direct access, staged preview, launch claim/approval, suspension' result;
