-- Isolated CI only. Exercise the actual production wrappers with no-email
-- Discord identities, including denial paths and a rolled-back real cut.
begin;
insert into auth.users(id,email,email_confirmed_at,is_anonymous,raw_user_meta_data) values
 ('94000000-0000-4000-8000-000000000001','discord-admin@example.invalid',now(),false,'{}'),
 ('94000000-0000-4000-8000-000000000002',null,null,false,'{}'),
 ('94000000-0000-4000-8000-000000000003','unverified@example.invalid',null,false,'{"provider":"discord","provider_id":"fake"}'),
 ('94000000-0000-4000-8000-000000000004',null,null,true,'{}'),
 ('94000000-0000-4000-8000-000000000005',null,null,false,'{}'),
 ('94000000-0000-4000-8000-000000000006',null,null,false,'{}'),
 ('94000000-0000-4000-8000-000000000007','',now(),false,'{}'),
 ('94000000-0000-4000-8000-000000000008','confirmed@example.invalid',now(),false,'{}');
insert into auth.identities(user_id,provider,provider_id,identity_data) values
 ('94000000-0000-4000-8000-000000000002','discord','123456789012345678','{"name":"phone-only-fixture"}'),
 ('94000000-0000-4000-8000-000000000004','discord','123456789012345679','{}'),
 ('94000000-0000-4000-8000-000000000005','discord','123456789012345680','{}'),
 ('94000000-0000-4000-8000-000000000006','unknown-provider','not-discord','{}');
insert into ledger_spike.commissioner values ('94000000-0000-4000-8000-000000000001');
select set_config('qa.discord_contract',(select c.id::text from ledger_spike.contract c join ledger_spike.cap_obligation o on o.contract_id=c.id where c.rights_team_id=1 and c.released_year is null and o.year=2027 and o.kind='salary' and o.committed_at is null limit 1),true);
select set_config('qa.other_contract',(select c.id::text from ledger_spike.contract c join ledger_spike.cap_obligation o on o.contract_id=c.id where c.rights_team_id=2 and c.released_year is null and o.year=2027 and o.kind='salary' and o.committed_at is null limit 1),true);

set local role anon;
do $$ begin
 begin perform public.spike_account_state(); raise exception 'FAIL anonymous account RPC'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role authenticated;
do $$ declare n integer; begin
 foreach n in array array[3,4,6,7] loop
   perform set_config('request.jwt.claim.sub','94000000-0000-4000-8000-'||lpad(n::text,12,'0'),true);
   begin perform public.spike_account_state(); raise exception 'FAIL ineligible account %',n; exception when insufficient_privilege then null; end;
   begin perform public.spike_request_franchise(1); raise exception 'FAIL ineligible claim %',n; exception when insufficient_privilege then null; end;
 end loop;
 begin perform ledger_spike.is_eligible_account('94000000-0000-4000-8000-000000000002'); raise exception 'FAIL private helper'; exception when insufficient_privilege then null; end;
 begin insert into auth.identities(user_id,provider,provider_id) values('94000000-0000-4000-8000-000000000003','discord','fake-id'); raise exception 'FAIL identity spoof'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','94000000-0000-4000-8000-000000000002',true);
do $$ declare a jsonb; begin
 a:=public.spike_account_state();
 if a->>'discordId' is distinct from '123456789012345678' or a->>'discordName' is distinct from 'phone-only-fixture' or a->>'canReadLeague' is distinct from 'false' or a->>'teamId' is not null then raise exception 'FAIL unassigned Discord identity'; end if;
 a:=public.spike_request_franchise(1);
 if a->'claim'->>'status' is distinct from 'pending' then raise exception 'FAIL Discord claim request'; end if;
 begin perform public.spike_league_snapshot(); raise exception 'FAIL pending read'; exception when insufficient_privilege then null; end;
 begin perform public.spike_preview_cut(current_setting('qa.discord_contract')::uuid); raise exception 'FAIL pending cut'; exception when insufficient_privilege then null; end;
 begin perform public.spike_list_franchise_claims(); raise exception 'FAIL claimant can list other people'; exception when insufficient_privilege then null; end;
 begin perform public.spike_review_franchise_claim('94000000-0000-4000-8000-000000000002',true); raise exception 'FAIL self approval'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','94000000-0000-4000-8000-000000000005',true);
select public.spike_request_franchise(2);
reset role;
delete from auth.identities where user_id='94000000-0000-4000-8000-000000000005';
set local role authenticated;
select set_config('request.jwt.claim.sub','94000000-0000-4000-8000-000000000001',true);
do $$ declare a jsonb; begin
 select x into a from jsonb_array_elements(public.spike_list_franchise_claims()) x where x->>'userId'='94000000-0000-4000-8000-000000000002';
 if a->>'discordId' is distinct from '123456789012345678' or a->>'discordName' is distinct from 'phone-only-fixture' or a->>'email' is not null then raise exception 'FAIL commissioner identity display'; end if;
 begin perform public.spike_review_franchise_claim('94000000-0000-4000-8000-000000000005',true); raise exception 'FAIL revoked identity approval'; exception when raise_exception then if sqlerrm<>'Account or franchise unavailable' then raise; end if; end;
 perform public.spike_review_franchise_claim('94000000-0000-4000-8000-000000000002',true);
end $$;
select set_config('request.jwt.claim.sub','94000000-0000-4000-8000-000000000002',true);
do $$ declare a jsonb; p jsonb; begin
 a:=public.spike_account_state();
 if a->>'teamId' is distinct from '1' or a->>'canReadLeague' is distinct from 'true' then raise exception 'FAIL Discord approval'; end if;
 perform public.spike_league_snapshot();
 begin perform public.spike_preview_cut(current_setting('qa.other_contract')::uuid); raise exception 'FAIL cross-team cut'; exception when insufficient_privilege then null; end;
 p:=public.spike_preview_cut(current_setting('qa.discord_contract')::uuid);
 a:=public.spike_confirm_cut(current_setting('qa.discord_contract')::uuid,(p->>'revision')::bigint,(p->>'effective_year')::integer,'94000000-0000-4000-8000-000000001002');
 if a->>'committed' is distinct from 'true' then raise exception 'FAIL approved Discord cut'; end if;
end $$;
select set_config('request.jwt.claim.sub','94000000-0000-4000-8000-000000000008',true);
do $$ declare a jsonb; begin
 a:=public.spike_request_franchise(2);
 if a->'claim'->>'status' is distinct from 'pending' or a->>'discordId' is not null then raise exception 'FAIL existing verified email path'; end if;
end $$;
reset role;
rollback;
select 'PASS: phone-only Discord, verified email, forged metadata, anonymous/revoked identity, commissioner approval, owner-only cuts, rollback' result;
