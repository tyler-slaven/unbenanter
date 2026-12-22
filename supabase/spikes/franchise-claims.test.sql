-- Run against the seeded development database only. All test identities,
-- memberships, claims, and ledger actions roll back.
begin;
insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at) values
 ('40000000-0000-4000-8000-000000000001','authenticated','authenticated','claim-admin@example.invalid',now(),now(),now()),
 ('40000000-0000-4000-8000-000000000002','authenticated','authenticated','claim-manager@example.invalid',now(),now(),now()),
 ('40000000-0000-4000-8000-000000000003','authenticated','authenticated','claim-other@example.invalid',now(),now(),now()),
 ('40000000-0000-4000-8000-000000000004','authenticated','authenticated','claim-unverified@example.invalid',null,now(),now());
insert into ledger_spike.commissioner(user_id) values('40000000-0000-4000-8000-000000000001');
select set_config('claimtest.contract', (select c.id::text from ledger_spike.contract c join ledger_spike.cap_obligation o on o.contract_id=c.id where c.rights_team_id=1 and c.released_year is null and o.year=2027 and o.kind='salary' and o.committed_at is null limit 1),true);
set local role anon;
do $$ begin
  begin perform public.spike_account_state(); raise exception 'FAIL anonymous account access'; exception when insufficient_privilege then null; end;
  begin perform public.spike_request_franchise(1); raise exception 'FAIL anonymous claim'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','40000000-0000-4000-8000-000000000004',true);
do $$ begin
  begin perform public.spike_request_franchise(1); raise exception 'FAIL unverified claim'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','40000000-0000-4000-8000-000000000002',true);
do $$ declare r jsonb; begin
  r:=public.spike_account_state();
  if r->>'teamId' is not null or r->>'isCommissioner'<>'false' then raise exception 'FAIL initial access'; end if;
  r:=public.spike_request_franchise(1);
  if r->'claim'->>'status'<>'pending' or r->>'teamId' is not null then raise exception 'FAIL claim assigned access prematurely'; end if;
  begin perform public.spike_list_franchise_claims(); raise exception 'FAIL claim list access'; exception when insufficient_privilege then null; end;
  begin perform public.spike_review_franchise_claim('40000000-0000-4000-8000-000000000002',true); raise exception 'FAIL self approve'; exception when insufficient_privilege then null; end;
  begin insert into ledger_spike.membership(user_id,team_id) values('40000000-0000-4000-8000-000000000002',1); raise exception 'FAIL direct grant'; exception when insufficient_privilege then null; end;
  begin perform public.spike_preview_cut(current_setting('claimtest.contract')::uuid); raise exception 'FAIL pending cut'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','40000000-0000-4000-8000-000000000003',true);
select public.spike_request_franchise(1);
select set_config('request.jwt.claim.sub','40000000-0000-4000-8000-000000000001',true);
do $$ declare r jsonb; begin
  r:=public.spike_list_franchise_claims();
  if jsonb_array_length(r)<>2 then raise exception 'FAIL commissioner pending list'; end if;
  perform public.spike_review_franchise_claim('40000000-0000-4000-8000-000000000002',true);
  begin perform public.spike_review_franchise_claim('40000000-0000-4000-8000-000000000003',true); raise exception 'FAIL duplicate franchise';
  exception when raise_exception then if sqlerrm<>'Account or franchise unavailable' then raise; end if; end;
  perform public.spike_review_franchise_claim('40000000-0000-4000-8000-000000000003',false);
end $$;
select set_config('request.jwt.claim.sub','40000000-0000-4000-8000-000000000002',true);
do $$ declare r jsonb; begin
  r:=public.spike_account_state();
  if r->>'teamId' is distinct from '1' or r->'claim'->>'status' is distinct from 'approved' then raise exception 'FAIL approved membership'; end if;
  r:=public.spike_preview_cut(current_setting('claimtest.contract')::uuid);
  r:=public.spike_confirm_cut(current_setting('claimtest.contract')::uuid,(r->>'revision')::bigint,(r->>'effective_year')::integer,'50000000-0000-4000-8000-000000000001');
  if r->>'committed' is distinct from 'true' then raise exception 'FAIL approved owner cut'; end if;

end $$;
reset role;
do $$ begin
  if (select count(*) from ledger_spike.membership_event where subject_id in ('40000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000003'))<>4 then raise exception 'FAIL audit events'; end if;
end $$;
rollback;
select 'PASS: anonymous denied, verification, pending not authorized, self approval denied, commissioner approval, unique franchise, rejection, approved owner cut, audit, rollback' as result;
