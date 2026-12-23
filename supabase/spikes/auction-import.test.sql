-- Development-only transactional fixture. The actual fictional offseason stays open.
begin;
insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at) values
 ('81000000-0000-4000-8000-000000000001','authenticated','authenticated','auction-admin@example.invalid',now(),now(),now()),
 ('81000000-0000-4000-8000-000000000002','authenticated','authenticated','auction-manager@example.invalid',now(),now(),now());
insert into ledger_spike.commissioner(user_id) values('81000000-0000-4000-8000-000000000001');
insert into ledger_spike.membership(user_id,team_id) values('81000000-0000-4000-8000-000000000002',1);
-- Give all existing fixture teams one or more vacancies, enough money, and known catalog entries.
update ledger_spike.season set cap_cents=50000,required_slots=(select max(n)+1 from (
 select count(*) n from ledger_spike.cap_obligation where year=2027 and kind='salary' group by paying_team_id) q),
 cutoff_at=clock_timestamp()+interval '1 hour',auction_at=clock_timestamp()+interval '1 day',
 assignment_cutoff_at=clock_timestamp()+interval '8 days' where year=2027;
create temporary table auction_fixture(pick_no integer,player_id text,roster_id integer,amount_cents integer,keeper boolean,rookie boolean,name text,position text) on commit drop;
insert into auction_fixture select row_number() over(order by t.id,i),format('auction-test-%s-%s',t.id,i),t.id,100,false,i=1,format('Auction Player %s-%s',t.id,i),'QB'
from ledger_spike.team t cross join lateral ledger_spike.budget(t.id,2027) b
cross join lateral generate_series(1,(b->>'vacancies')::integer) i;
insert into ledger_spike.player(id,name,position) select player_id,name,position from auction_fixture;
insert into auction_fixture select 999,o.player_id,o.paying_team_id,0,true,false,p.name,p.position
from ledger_spike.cap_obligation o join ledger_spike.player p on p.id=o.player_id where o.year=2027 and o.kind='salary' limit 1;
select set_config('auction.input',(select jsonb_build_object('source','manual','draft_ref','test-2027-auction','year',2027,'confirmed_complete',true,
 'roster_map',(select jsonb_object_agg(id::text,id) from ledger_spike.team),
 'picks',(select jsonb_agg(to_jsonb(f) order by pick_no) from auction_fixture f))::text),true);
select set_config('auction.retained',(select jsonb_agg(jsonb_build_object('contract',contract_id,'team',paying_team_id,'cents',cents) order by contract_id)::text
 from ledger_spike.cap_obligation where year=2027 and kind='salary'),true);
set local role anon;
do $$ begin
 begin perform public.spike_preview_auction(current_setting('auction.input')::jsonb); raise exception 'FAIL anon'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','81000000-0000-4000-8000-000000000002',true);
do $$ begin
 begin perform public.spike_preview_auction(current_setting('auction.input')::jsonb); raise exception 'FAIL manager'; exception when insufficient_privilege then null; end;
 begin perform public.spike_confirm_auction(current_setting('auction.input')::jsonb,0,gen_random_uuid()); raise exception 'FAIL manager confirm'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','81000000-0000-4000-8000-000000000001',true);
do $$ declare i jsonb:=current_setting('auction.input')::jsonb; p jsonb; begin
 p:=public.spike_preview_auction(i);
 if not (p->>'ready')::boolean or (p->>'can_finalize')::boolean or not (p->>'rehearsal')::boolean then raise exception 'FAIL rehearsal %',p; end if;
 begin perform public.spike_confirm_auction(i,(p->>'revision')::bigint,gen_random_uuid()); raise exception 'FAIL early confirmation'; exception when raise_exception then if sqlerrm not like 'Auction cannot be finalized%' then raise; end if; end;
 p:=public.spike_preview_auction(jsonb_set(i,'{picks}',(i->'picks')||jsonb_build_array(i->'picks'->0)));
 if (p->>'ready')::boolean or not ((p->'issues')::text like '%Duplicate pick number%') then raise exception 'FAIL duplicate %',p; end if;
 p:=public.spike_preview_auction(jsonb_set(i,'{picks,0,player_id}','"unknown-test-player"'));
 if (p->>'ready')::boolean or not ((p->'issues')::text like '%missing from the player catalog%') then raise exception 'FAIL unknown %',p; end if;
 p:=public.spike_preview_auction(jsonb_set(i,'{picks,0,amount_cents}','99999900'));
 if (p->>'ready')::boolean or not ((p->'issues')::text like '%exceed available auction budget%') then raise exception 'FAIL over budget %',p; end if;
 p:=public.spike_preview_auction(jsonb_set(i,'{picks}',(i->'picks')-0));
 if (p->>'ready')::boolean or not ((p->'issues')::text like '%required vacancies%') then raise exception 'FAIL missing award %',p; end if;
 p:=public.spike_preview_auction(jsonb_set(jsonb_set(i,array['picks',(jsonb_array_length(i->'picks')-1)::text,'keeper'],'false'),
 array['picks',(jsonb_array_length(i->'picks')-1)::text,'amount_cents'],'100'));
 if (p->>'ready')::boolean or not ((p->'issues')::text like '%already has a retained salary%') then raise exception 'FAIL retained duplicate %',p; end if;
end $$;
reset role;
update ledger_spike.season set cutoff_at=clock_timestamp()-interval '1 day',auction_at=clock_timestamp() where year=2027;
select 1 from ledger_spike.league_state where id for update;
select ledger_spike.ensure_lock(clock_timestamp());
set local role authenticated;
select set_config('request.jwt.claim.sub','81000000-0000-4000-8000-000000000001',true);
do $$ declare i jsonb:=current_setting('auction.input')::jsonb; p jsonb; r jsonb; req uuid:=gen_random_uuid(); begin
 p:=public.spike_preview_auction(i);
 if not (p->>'can_finalize')::boolean or not (p->>'terms_pending')::boolean then raise exception 'FAIL ready %',p; end if;
 begin perform public.spike_confirm_auction(i,(p->>'revision')::bigint-1,req); raise exception 'FAIL stale'; exception when serialization_failure then null; end;
 r:=public.spike_confirm_auction(i,(p->>'revision')::bigint,req);
 if r->>'committed'<>'true' or public.spike_confirm_auction(i,(p->>'revision')::bigint,req) is distinct from r then raise exception 'FAIL replay'; end if;
 begin perform public.spike_confirm_auction(i,(p->>'revision')::bigint,gen_random_uuid()); raise exception 'FAIL second import'; exception when serialization_failure then null; end;
 begin perform public.spike_preview_season('season_close','{"confirmed_end":true}'); raise exception 'FAIL close pending'; exception when raise_exception then if sqlerrm<>'Resolve pending auction contract terms before closeout' then raise; end if; end;
end $$;
reset role;
do $$ declare expected integer:=(select count(*) from auction_fixture where not keeper); actual integer; begin
 select count(*) into actual from ledger_spike.contract where source_draft_ref='test-2027-auction' and term_pending and term=1;
 if actual<>expected or not exists(select 1 from ledger_spike.season where year=2027 and phase='active' and auction_finalized_at is not null)
   then raise exception 'FAIL contracts or phase % != %',actual,expected; end if;
 if exists(select 1 from ledger_spike.contract c where c.source_draft_ref='test-2027-auction' and
   (select count(*) from ledger_spike.cap_obligation o where o.contract_id=c.id)<>1) or exists(
   select 1 from ledger_spike.contract c join ledger_spike.cap_obligation o on o.contract_id=c.id where c.source_draft_ref='test-2027-auction'
    and (o.year<>2027 or o.kind<>'salary' or o.committed_at is null or o.cents<>100)) then raise exception 'FAIL salary commitments'; end if;
 if exists(select 1 from jsonb_to_recordset(current_setting('auction.retained')::jsonb) x(contract uuid,team integer,cents integer)
    where not exists(select 1 from ledger_spike.cap_obligation o where o.year=2027 and o.contract_id=x.contract and o.paying_team_id=x.team and o.cents=x.cents and o.kind='salary'))
    then raise exception 'FAIL retained altered'; end if;
 if exists(select 1 from ledger_spike.team_season ts cross join lateral ledger_spike.budget(ts.team_id,2027) b where ts.year=2027
    and ((b->>'vacancies')::int<>0 or (b->>'available_cents')::int<>ts.locked_budget_cents-ts.locked_vacancies*100 or ts.sleeper_roster_id<>ts.team_id))
    then raise exception 'FAIL active budget or mapping'; end if;
 if not exists(select 1 from jsonb_array_elements(ledger_spike.read_snapshot()->'contracts') c where c->>'termPending'='true') then raise exception 'FAIL pending public projection'; end if;
end $$;
rollback;
select 'PASS: import rehearsal, authorization, discrepancy validation, protected retained salary, atomic finalization, retry, active cap, pending term and close guard' result;
