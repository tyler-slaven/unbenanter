-- Run only on the seeded development ledger. Everything including test users rolls back.
begin;
insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at) values
 ('61000000-0000-4000-8000-000000000001','authenticated','authenticated','trade-admin@example.invalid',now(),now(),now()),
 ('61000000-0000-4000-8000-000000000002','authenticated','authenticated','trade-manager@example.invalid',now(),now(),now());
insert into ledger_spike.commissioner(user_id) values('61000000-0000-4000-8000-000000000001');
insert into ledger_spike.team(id,name) values(1001,'Trade Test A'),(1002,'Trade Test B');
insert into ledger_spike.membership(user_id,team_id) values('61000000-0000-4000-8000-000000000002',1001);
insert into ledger_spike.player(id,name) values('trade-test-one','Test One'),('trade-test-two','Test Two'),('trade-test-option','Test Option');
insert into ledger_spike.contract(id,player_id,rights_team_id,first_year,salary_cents,term,rookie,option_status) values
 ('62000000-0000-4000-8000-000000000001','trade-test-one',1001,2026,2000,3,true,'available'),
 ('62000000-0000-4000-8000-000000000002','trade-test-two',1002,2026,1700,2,false,'none'),
 ('62000000-0000-4000-8000-000000000003','trade-test-option',1001,2025,1000,3,true,'available');
insert into ledger_spike.cap_obligation(contract_id,player_id,year,paying_team_id,kind,cents,committed_at)
 select c.id,c.player_id,y,c.rights_team_id,'salary',c.salary_cents,case when y<=2026 then now() end
 from ledger_spike.contract c cross join lateral generate_series(c.first_year,c.first_year+c.term-1) y where c.id::text like '62000000%';
update ledger_spike.season set cutoff_at=clock_timestamp()+interval '1 hour' where year=2027;
select set_config('admin.moves','{"moves":[{"contract_id":"62000000-0000-4000-8000-000000000001","to_team_id":1002},{"contract_id":"62000000-0000-4000-8000-000000000002","to_team_id":1001}]}',true);
set local role anon;
do $$ begin
  begin perform public.spike_preview_admin('trade',current_setting('admin.moves')::jsonb); raise exception 'FAIL anon'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','61000000-0000-4000-8000-000000000002',true);
do $$ begin
  begin perform public.spike_preview_admin('trade',current_setting('admin.moves')::jsonb); raise exception 'FAIL manager'; exception when insufficient_privilege then null; end;
  begin perform public.spike_confirm_admin('trade',current_setting('admin.moves')::jsonb,0,2027,gen_random_uuid()); raise exception 'FAIL manager confirm'; exception when insufficient_privilege then null; end;
  begin perform public.spike_admin_events(); raise exception 'FAIL manager event list'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','61000000-0000-4000-8000-000000000001',true);
do $$ declare p jsonb; r jsonb; input jsonb:=current_setting('admin.moves')::jsonb; req uuid:=gen_random_uuid(); undo jsonb; begin
  p:=public.spike_preview_admin('trade',input);
  if p->>'effective_year' is distinct from '2027' or jsonb_array_length(p->'contracts')<>2
    or p->'contracts'->0->>'option_after' is distinct from 'available' or jsonb_array_length(p->'contracts'->0->'rows')<>2 then raise exception 'FAIL trade preview %',p; end if;
  if not exists(select 1 from jsonb_array_elements(p->'budgets') b where b->>'team_id'='1001' and b->>'year'='2027'
    and (b->>'after_budget')::integer-(b->>'before_budget')::integer=300 and b->>'before_slots'=b->>'after_slots') then raise exception 'FAIL trade cap preview %',p; end if;
  begin perform public.spike_confirm_admin('trade',input,(p->>'revision')::bigint-1,2027,gen_random_uuid()); raise exception 'FAIL stale'; exception when serialization_failure then null; end;
  r:=public.spike_confirm_admin('trade',input,(p->>'revision')::bigint,2027,req);
  if r->>'committed' is distinct from 'true' then raise exception 'FAIL confirmed trade'; end if;
  if public.spike_confirm_admin('trade',input,(p->>'revision')::bigint,2027,req) is distinct from r then raise exception 'FAIL retry'; end if;
  if not exists(select 1 from jsonb_array_elements(public.spike_admin_events()) e where e->>'id'=r->>'event_id') then raise exception 'FAIL admin audit list'; end if;
  perform set_config('admin.trade_event',r->>'event_id',true);
  begin perform public.spike_preview_admin('correction',jsonb_build_object('event_id',r->>'event_id','reason',' ')); raise exception 'FAIL empty reason'; exception when raise_exception then if sqlerrm<>'A correction reason (1-500 characters) is required' then raise; end if; end;
end $$;
reset role;
do $$ begin
  if (select rights_team_id from ledger_spike.contract where id='62000000-0000-4000-8000-000000000001')<>1002
    or (select paying_team_id from ledger_spike.cap_obligation where contract_id='62000000-0000-4000-8000-000000000001' and year=2026)<>1001
    or (select paying_team_id from ledger_spike.cap_obligation where contract_id='62000000-0000-4000-8000-000000000001' and year=2028)<>1002
    or (select paying_team_id from ledger_spike.cap_obligation where contract_id='62000000-0000-4000-8000-000000000002' and year=2027)<>1001
    then raise exception 'FAIL trade liability'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','61000000-0000-4000-8000-000000000002',true);
do $$ begin
  begin perform public.spike_preview_cut('62000000-0000-4000-8000-000000000001'); raise exception 'FAIL previous owner cut'; exception when insufficient_privilege then null; end;
  perform public.spike_preview_cut('62000000-0000-4000-8000-000000000002');
end $$;
select set_config('request.jwt.claim.sub','61000000-0000-4000-8000-000000000001',true);
do $$ declare p jsonb; r jsonb; input jsonb:=jsonb_build_object('event_id',current_setting('admin.trade_event'),'reason','Test entry error'); begin
  p:=public.spike_preview_admin('correction',input);
  r:=public.spike_confirm_admin('correction',input,(p->>'revision')::bigint,(p->>'first_open')::integer,gen_random_uuid());
  if r->>'committed' is distinct from 'true' then raise exception 'FAIL trade correction'; end if;
  begin perform public.spike_preview_admin('correction',input); raise exception 'FAIL repeat correction'; exception when raise_exception then if sqlerrm<>'This action has already been corrected' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','61000000-0000-4000-8000-000000000002',true);
do $$ declare p jsonb; r jsonb; req uuid:=gen_random_uuid(); begin
  p:=public.spike_preview_cut('62000000-0000-4000-8000-000000000001');
  r:=public.spike_confirm_cut('62000000-0000-4000-8000-000000000001',(p->>'revision')::bigint,(p->>'effective_year')::integer,req);
  perform set_config('admin.cut_request',req::text,true);
end $$;
reset role;
select set_config('admin.cut_event',(select id::text from ledger_spike.action_event where request_id=current_setting('admin.cut_request')::uuid),true);
set local role authenticated;
select set_config('request.jwt.claim.sub','61000000-0000-4000-8000-000000000001',true);
do $$ declare p jsonb; r jsonb; input jsonb:=jsonb_build_object('event_id',current_setting('admin.cut_event'),'reason','Incorrect cut'); begin
  p:=public.spike_preview_admin('correction',input);
  if p->'contracts'->0->>'option_after' is distinct from 'available' then raise exception 'FAIL restore option'; end if;
  r:=public.spike_confirm_admin('correction',input,(p->>'revision')::bigint,(p->>'first_open')::integer,gen_random_uuid());
  if r->>'committed' is distinct from 'true' then raise exception 'FAIL cut correction'; end if;
end $$;
reset role;
do $$ begin
  if (select rights_team_id from ledger_spike.contract where id='62000000-0000-4000-8000-000000000001')<>1001
    or exists(select 1 from ledger_spike.contract where id='62000000-0000-4000-8000-000000000001' and (released_year is not null or option_status<>'available'))
    or exists(select 1 from ledger_spike.cap_obligation where contract_id='62000000-0000-4000-8000-000000000001' and (kind<>'salary' or cents<>2000 or paying_team_id<>1001))
    then raise exception 'FAIL restore contract'; end if;
end $$;
-- Record a separate pre-lock trade to verify that a later lock blocks reversal.
set local role authenticated;
select set_config('request.jwt.claim.sub','61000000-0000-4000-8000-000000000001',true);
do $$ declare p jsonb; r jsonb; input jsonb:='{"moves":[{"contract_id":"62000000-0000-4000-8000-000000000002","to_team_id":1001}]}'; begin
  p:=public.spike_preview_admin('trade',input);
  r:=public.spike_confirm_admin('trade',input,(p->>'revision')::bigint,2027,gen_random_uuid());
  perform set_config('admin.locked_event',r->>'event_id',true);
end $$;
reset role;
-- After cutoff, all trades are frozen until the auction is finalized.
update ledger_spike.season set cutoff_at=clock_timestamp()-interval '1 second' where year=2027;
set local role authenticated;
select set_config('request.jwt.claim.sub','61000000-0000-4000-8000-000000000001',true);
do $$ begin
  begin perform public.spike_preview_admin('trade',current_setting('admin.moves')::jsonb); raise exception 'FAIL trade freeze'; exception when raise_exception then if sqlerrm<>'Trade entry is frozen until the auction is complete' then raise; end if; end;
end $$;
reset role;
select 1 from ledger_spike.league_state where id for update;
select ledger_spike.ensure_lock(clock_timestamp());
set local role authenticated;
do $$ begin
  begin perform public.spike_preview_admin('trade',current_setting('admin.moves')::jsonb); raise exception 'FAIL locked trade freeze'; exception when raise_exception then if sqlerrm<>'Trade entry is frozen until the auction is complete' then raise; end if; end;
end $$;
reset role;
-- Simulate auction finalization in this rollback-only test.
update ledger_spike.season set phase='active' where year=2027;
set local role authenticated;
select set_config('request.jwt.claim.sub','61000000-0000-4000-8000-000000000001',true);
do $$ declare p jsonb; r jsonb; input jsonb:='{"moves":[{"contract_id":"62000000-0000-4000-8000-000000000001","to_team_id":1002},{"contract_id":"62000000-0000-4000-8000-000000000003","to_team_id":1002}]}'; begin
  p:=public.spike_preview_admin('trade',input);
  if p->>'first_open' is distinct from '2028' or jsonb_array_length(p->'contracts'->0->'rows')<>1
    or jsonb_array_length(p->'contracts'->1->'rows')<>0 or p->'contracts'->1->>'option_after' is distinct from 'available'
    then raise exception 'FAIL post-lock future/option-only transfer %',p; end if;
  r:=public.spike_confirm_admin('trade',input,(p->>'revision')::bigint,2028,gen_random_uuid());
  if r->>'committed' is distinct from 'true' then raise exception 'FAIL post-lock confirmation'; end if;
  begin perform public.spike_preview_admin('correction',jsonb_build_object('event_id',current_setting('admin.locked_event'),'reason','Late correction')); raise exception 'FAIL locked correction'; exception when raise_exception then if sqlerrm<>'Cannot correct an action affecting a committed season' then raise; end if; end;
  perform set_config('admin.postlock_event',r->>'event_id',true);
end $$;
reset role;
do $$ begin
  if (select paying_team_id from ledger_spike.cap_obligation where contract_id='62000000-0000-4000-8000-000000000001' and year=2027)<>1001
    or (select paying_team_id from ledger_spike.cap_obligation where contract_id='62000000-0000-4000-8000-000000000001' and year=2028)<>1002
    or (select rights_team_id from ledger_spike.contract where id='62000000-0000-4000-8000-000000000003')<>1002
    then raise exception 'FAIL locked payer'; end if;
  if not exists(select 1 from jsonb_array_elements(ledger_spike.read_snapshot()->'activity') e where e->>'action'='Trade')
    or not exists(select 1 from jsonb_array_elements(ledger_spike.read_snapshot()->'activity') e where e->>'action'='Correction')
    then raise exception 'FAIL public activity'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','61000000-0000-4000-8000-000000000001',true);
do $$ declare p jsonb; input jsonb:='{"moves":[{"contract_id":"62000000-0000-4000-8000-000000000003","to_team_id":1001}]}'; begin
  p:=public.spike_preview_admin('trade',input);
  perform public.spike_confirm_admin('trade',input,(p->>'revision')::bigint,2028,gen_random_uuid());
  begin perform public.spike_preview_admin('correction',jsonb_build_object('event_id',current_setting('admin.postlock_event'),'reason','Later trade')); raise exception 'FAIL later action correction'; exception when raise_exception then if sqlerrm<>'Contract changed after this trade' then raise; end if; end;
end $$;
reset role;
rollback;
select 'PASS: authorization, balanced trade, stale and idempotent confirmation, trade and cut reversal, post-lock payer, option-only rights, sanitized activity, rollback' result;
