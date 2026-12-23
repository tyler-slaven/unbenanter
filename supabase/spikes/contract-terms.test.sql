-- Runs immediately after the auction fixture in auction-import.test.sql, before rollback.
-- The real working offseason and real development accounts remain untouched.
insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at) values
 ('81000000-0000-4000-8000-000000000003','authenticated','authenticated','auction-manager2@example.invalid',now(),now(),now());
insert into ledger_spike.membership(user_id,team_id) values('81000000-0000-4000-8000-000000000003',3);
select set_config('terms.rookie',(select id::text from ledger_spike.contract where first_year=2027 and source_draft_ref='test-2027-auction' and rights_team_id=1 and rookie limit 1),true);
select set_config('terms.veteran',(select id::text from ledger_spike.contract where first_year=2027 and source_draft_ref='test-2027-auction' and rights_team_id=1 and not rookie limit 1),true);
select set_config('terms.other',(select id::text from ledger_spike.contract where first_year=2027 and source_draft_ref='test-2027-auction' and rights_team_id=3 limit 1),true);
select set_config('terms.retained',(select c.id::text from ledger_spike.contract c join ledger_spike.cap_obligation o on o.contract_id=c.id where c.rights_team_id=1 and o.year=2027 and o.kind='salary' and c.source_draft_ref is null limit 1),true);
select set_config('terms.year_salary',(select jsonb_agg(to_jsonb(o) order by o.contract_id)::text from ledger_spike.cap_obligation o where o.year=2027),true);
set local role anon;
do $$ begin
 begin perform public.spike_save_terms('[]',0,gen_random_uuid()); raise exception 'FAIL anonymous assignment'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','81000000-0000-4000-8000-000000000001',true);
do $$ declare revision bigint:=(public.spike_league_snapshot()->>'revision')::bigint; begin
 begin perform public.spike_save_terms(jsonb_build_array(jsonb_build_object('contract_id',current_setting('terms.rookie'),'term',3)),revision,gen_random_uuid());
 raise exception 'FAIL commissioner without franchise'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','81000000-0000-4000-8000-000000000002',true);
do $$ declare revision bigint:=(public.spike_league_snapshot()->>'revision')::bigint;
  i jsonb:=jsonb_build_array(jsonb_build_object('contract_id',current_setting('terms.rookie'),'term',3),jsonb_build_object('contract_id',current_setting('terms.veteran'),'term',3));
  r jsonb; req uuid:=gen_random_uuid(); begin
  if current_setting('terms.rookie')='' or current_setting('terms.veteran')='' then raise exception 'FAIL fixture requires a rookie and veteran'; end if;
  begin perform public.spike_save_terms(i,revision-1,gen_random_uuid()); raise exception 'FAIL stale revision'; exception when serialization_failure then null; end;
  begin perform public.spike_save_terms(i||jsonb_build_array(jsonb_build_object('contract_id',current_setting('terms.other'),'term',2)),revision,gen_random_uuid());
    raise exception 'FAIL cross-team batch'; exception when insufficient_privilege then null; end;
  begin perform public.spike_save_terms(jsonb_build_array(jsonb_build_object('contract_id',current_setting('terms.retained'),'term',3)),revision,gen_random_uuid());
    raise exception 'FAIL retained election'; exception when raise_exception then if sqlerrm not like 'Only newly drafted%' then raise; end if; end;
  begin perform public.spike_save_terms(jsonb_set(i,'{0,term}','4'),revision,gen_random_uuid()); raise exception 'FAIL illegal term';
    exception when raise_exception then if sqlerrm not like 'Choose one, two or three%' then raise; end if; end;
  begin perform public.spike_save_terms(i||jsonb_build_array(i->0),revision,gen_random_uuid()); raise exception 'FAIL duplicate choice';
    exception when raise_exception then if sqlerrm<>'Duplicate or missing contract' then raise; end if; end;
  if (public.spike_league_snapshot()->>'revision')::bigint<>revision then raise exception 'FAIL rejected batch modified ledger'; end if;
  r:=public.spike_save_terms(i,revision,req);
  if r->>'committed'<>'true' or jsonb_array_length(r->'changes')<>2
    or public.spike_save_terms(i,revision,req) is distinct from r then raise exception 'FAIL idempotent batch'; end if;
  begin perform public.spike_save_terms(jsonb_set(i,'{0,term}','2'),revision,req); raise exception 'FAIL mismatched retry';
    exception when raise_exception then if sqlerrm<>'Request ID already used' then raise; end if; end;
end $$;
reset role;
do $$ begin
 if exists(select 1 from ledger_spike.contract c where c.id in (current_setting('terms.rookie')::uuid,current_setting('terms.veteran')::uuid)
   and (c.term<>3 or c.term_pending or c.option_status<>case when c.rookie then 'available' else 'none' end
   or (select count(*) from ledger_spike.cap_obligation o where o.contract_id=c.id and o.year>2027 and kind='salary' and committed_at is null and cents=c.salary_cents)<>2))
   then raise exception 'FAIL three-year terms or future charges'; end if;
end $$;
set local role authenticated;
do $$ declare revision bigint:=(public.spike_league_snapshot()->>'revision')::bigint; r jsonb; begin
 r:=public.spike_save_terms(jsonb_build_array(jsonb_build_object('contract_id',current_setting('terms.rookie'),'term',1),
   jsonb_build_object('contract_id',current_setting('terms.veteran'),'term',2)),revision,gen_random_uuid());
 if not exists(select 1 from jsonb_array_elements(public.spike_league_snapshot()->'contracts') c where c->>'id'=current_setting('terms.rookie')
     and c->>'endYear'='2027' and c->>'termPending'='false' and c->>'termEditable'='true' and c->>'optionYear' is null)
   then raise exception 'FAIL revision to one-year term'; end if;
end $$;
reset role;
do $$ begin
 if exists(select 1 from ledger_spike.cap_obligation where contract_id=current_setting('terms.rookie')::uuid and year>2027 and kind<>'void')
   or (select count(*) from ledger_spike.cap_obligation where contract_id=current_setting('terms.veteran')::uuid and year>2027 and kind='salary')<>1
   then raise exception 'FAIL removing superseded salary'; end if;
end $$;
set local role authenticated;
do $$ declare revision bigint:=(public.spike_league_snapshot()->>'revision')::bigint;
  c uuid:=current_setting('terms.veteran')::uuid; p jsonb; begin
 perform public.spike_save_terms(jsonb_build_array(jsonb_build_object('contract_id',current_setting('terms.rookie'),'term',3)),revision,gen_random_uuid());
 -- A confirmed cut uses the then-current future term and prevents revisions.
 p:=public.spike_preview_cut(c);
 perform public.spike_confirm_cut(c,(p->>'revision')::bigint,(p->>'effective_year')::integer,gen_random_uuid());
 begin perform public.spike_save_terms(jsonb_build_array(jsonb_build_object('contract_id',c,'term',3)),(public.spike_league_snapshot()->>'revision')::bigint,gen_random_uuid());
  raise exception 'FAIL revise cut'; exception when raise_exception then if sqlerrm not like 'Only newly drafted%' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','81000000-0000-4000-8000-000000000001',true);
do $$ declare p jsonb; i jsonb:=jsonb_build_object('moves',jsonb_build_array(jsonb_build_object('contract_id',current_setting('terms.rookie'),'to_team_id',3))); begin
 p:=public.spike_preview_admin('trade',i);
 perform public.spike_confirm_admin('trade',i,(p->>'revision')::bigint,(p->>'first_open')::integer,gen_random_uuid());
end $$;
select set_config('request.jwt.claim.sub','81000000-0000-4000-8000-000000000003',true);
do $$ begin
 begin perform public.spike_save_terms(jsonb_build_array(jsonb_build_object('contract_id',current_setting('terms.rookie'),'term',1)),
   (public.spike_league_snapshot()->>'revision')::bigint,gen_random_uuid()); raise exception 'FAIL revise acquired contract';
   exception when raise_exception then if sqlerrm not like 'Only newly drafted%' then raise; end if; end;
end $$;
reset role;
do $$ begin
 if not exists(select 1 from ledger_spike.contract where id=current_setting('terms.rookie')::uuid and rights_team_id=3 and term=3 and option_status='available')
   or not exists(select 1 from ledger_spike.cap_obligation where contract_id=current_setting('terms.veteran')::uuid and year=2028 and kind='dead_cap' and cents=50)
   or (select jsonb_agg(to_jsonb(o) order by o.contract_id)::text from ledger_spike.cap_obligation o where o.year=2027) is distinct from current_setting('terms.year_salary')
   then raise exception 'FAIL trade, dead cap, or immutable auction charges'; end if;
end $$;
update ledger_spike.season set assignment_cutoff_at=statement_timestamp()-interval '1 second' where year=2027;
set local role authenticated;
do $$ declare p jsonb:=public.spike_league_snapshot(); begin
 if not exists(select 1 from jsonb_array_elements(p->'contracts') c where c->>'id'=current_setting('terms.other')
     and c->>'termDefaulted'='true' and c->>'termPending'='false' and c->>'termEditable'='false' and c->>'endYear'='2027')
   then raise exception 'FAIL automatic default'; end if;
 begin perform public.spike_save_terms(jsonb_build_array(jsonb_build_object('contract_id',current_setting('terms.other'),'term',2)),
   (p->>'revision')::bigint,gen_random_uuid()); raise exception 'FAIL after deadline';
   exception when raise_exception then if sqlerrm<>'Contract assignment window is closed' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','81000000-0000-4000-8000-000000000001',true);
do $$ declare p jsonb; begin
 p:=public.spike_preview_season('season_close','{"confirmed_end":true}');
 if p->>'next_year'<>'2028' then raise exception 'FAIL rollover blocked by default'; end if;
 perform public.spike_confirm_season('season_close','{"confirmed_end":true}',(p->>'revision')::bigint,gen_random_uuid());
end $$;
reset role;
do $$ begin
 if (select working_year from ledger_spike.league_state where id)<>2028 or exists(
   select 1 from ledger_spike.cap_obligation where contract_id=current_setting('terms.other')::uuid and year>2027)
   then raise exception 'FAIL default created future obligation or blocked rollover'; end if;
end $$;

