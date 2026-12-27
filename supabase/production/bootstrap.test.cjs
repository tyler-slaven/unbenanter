// Synthetic import only; executed by the isolated localhost CI harness.
const assert=require('node:assert/strict'),{buildPayload,renderBody}=require('./bootstrap.cjs');
const date='2027-01-05T00:00:00Z',teams=Array.from({length:12},(_,i)=>({id:i+1,name:`Fixture ${i+1}`,initials:'F',color:'#123456'}));
const awards=Array.from({length:228},(_,i)=>({playerId:`p${i+1}`,originalTeamId:Math.floor(i/19)+1,teamId:Math.floor(i/19)+1,startYear:2026,endYear:2026,pickNo:i+1,salaryCents:1000,rookie:false,releaseYear:null,optionYear:null}));
Object.assign(awards[0],{teamId:2,endYear:2028,rookie:true,optionYear:2029});
Object.assign(awards[1],{teamId:3,endYear:2028,releaseYear:2027});
const events=[{id:'p1',from:1,to:2,action:'TRADE',transactionId:'t1',date},{id:'p2',from:1,to:3,action:'TRADE',transactionId:'t2',date},{id:'p2',from:3,to:null,action:'DROP',transactionId:'t3',date}];
const directory=[...awards.map(a=>({id:a.playerId,name:a.playerId,position:'QB',headshot:false,priorBidCents:a.salaryCents,birthDate:a.playerId==='p1'?'2002-09-02':null})),{id:'rental',name:'Rental',position:'RB',headshot:false,priorStatus:'2026 rental'}];
const expected=teams.map(t=>({teamId:t.id,retained:t.id===2?1:0,salary:t.id===2?1000:0,dead2027:t.id===3?500:0,dead2028:t.id===3?250:0,budget:t.id===2?19000:t.id===3?19500:20000}));
const input={version:1,sourceSyncDate:date,transactionsAsOf:date,draftRef:'fixture-draft',teams,directory,awards,events,expected,newEventCount:0,historicalSpend:228000,projectedAvailable:228};
const payload=buildPayload(input,date);
assert.throws(()=>buildPayload({...input,newEventCount:1},date));
assert.throws(()=>buildPayload({...input,expected:expected.map(t=>({...t,budget:0}))},date));
assert.throws(()=>buildPayload({...input,events:events.slice(1)},date));
console.log(`begin;
truncate ledger_spike.league_state, ledger_spike.season, ledger_spike.team, ledger_spike.player cascade;
insert into auth.users(id,email,email_confirmed_at) values ('92000000-0000-4000-8000-000000000001','bootstrap@example.invalid',now());
insert into ledger_spike.commissioner values ('92000000-0000-4000-8000-000000000001');
${renderBody(payload)}
do $$ begin
  if not exists(select 1 from ledger_spike.production_gate where data_ready and not launch_open)
    or not exists(select 1 from ledger_spike.cap_obligation where player_id='p1' and year=2026 and paying_team_id=1 and committed_at is not null)
    or not exists(select 1 from ledger_spike.cap_obligation where player_id='p1' and year=2027 and paying_team_id=2 and committed_at is null)
    or not exists(select 1 from ledger_spike.cap_obligation where player_id='p2' and year=2027 and paying_team_id=3 and cents=500 and kind='dead_cap')
    or exists(select 1 from ledger_spike.cap_obligation where player_id in ('p3','rental') and year>=2027)
    or not exists(select 1 from ledger_spike.season where year=2026 and phase='closed' and jsonb_array_length(closed_snapshot->'obligations')=228)
    or not exists(select 1 from ledger_spike.contract where player_id='p1' and option_status='available')
  then raise exception 'FAIL reconciled import'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','92000000-0000-4000-8000-000000000001',true);
do $$ declare s jsonb:=public.spike_league_snapshot(); begin
  if s->>'openYear' <> '2027' or s->>'launchOpen'<>'false' or jsonb_array_length(s->'directory')<>229 then raise exception 'FAIL commissioner preview'; end if;
  if not exists(select 1 from jsonb_array_elements(s->'directory') p where p->>'id'='p1' and p->>'birthDate'='2002-09-02') then raise exception 'FAIL bootstrap age metadata'; end if;
end $$;
reset role;
rollback;
do $$ begin
  if exists(select 1 from ledger_spike.production_gate where data_ready or launch_open) or exists(select 1 from auth.users) or exists(select 1 from ledger_spike.contract where source_draft_ref='fixture-draft') then raise exception 'FAIL bootstrap rollback'; end if;
end $$;
select 'PASS: reconciled import, original payer, future rights, dead cap, rental exclusion, private preview, rollback' result;`);

console.log(`begin;
truncate ledger_spike.league_state, ledger_spike.season, ledger_spike.team, ledger_spike.player cascade;
insert into auth.users(id,email,email_confirmed_at) values
 ('92000000-0000-4000-8000-000000000001','bootstrap@example.invalid',now()),
 ('92000000-0000-4000-8000-000000000002','manager@example.invalid',now());
insert into ledger_spike.commissioner values ('92000000-0000-4000-8000-000000000001');
${renderBody(buildPayload(input,null))}
do $$ begin
 if not exists(select 1 from ledger_spike.league_state where working_year=2026 and latest_committed_year=2026)
 or not exists(select 1 from ledger_spike.season where year=2026 and phase='active' and closed_at is null and closed_snapshot is null)
 or not exists(select 1 from ledger_spike.season where year=2027 and phase='planned')
 then raise exception 'FAIL active import'; end if;
end $$;
update ledger_spike.production_gate set launch_open=true where id;
set local role authenticated;
select set_config('request.jwt.claim.sub','92000000-0000-4000-8000-000000000002',true);
do $$ begin
 if public.spike_account_state()->>'canReadLeague'<>'false' then raise exception 'FAIL unapproved read'; end if;
 perform public.spike_request_franchise(2);
 begin perform public.spike_preview_cut('40000000-0000-4000-8000-000000000001'); raise exception 'FAIL pending cut'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','92000000-0000-4000-8000-000000000001',true);
select public.spike_review_franchise_claim('92000000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claim.sub','92000000-0000-4000-8000-000000000002',true);
do $$ declare p jsonb; begin
 if public.spike_league_snapshot()->>'openYear'<>'2026' then raise exception 'FAIL active readable'; end if;
 p:=public.spike_preview_cut('40000000-0000-4000-8000-000000000001');
 if p->>'effective_year'<>'2027' or p->>'budget_year'<>'2027' or p->'budget_after'->>'available_cents'<>'19500' then raise exception 'FAIL active cut preview %',p; end if;
 perform public.spike_confirm_cut('40000000-0000-4000-8000-000000000001',(p->>'revision')::bigint,2027,'95000000-0000-4000-8000-000000000001');
end $$;
select set_config('request.jwt.claim.sub','92000000-0000-4000-8000-000000000001',true);
do $$ declare p jsonb; begin
 p:=public.spike_preview_season('season_close','{"confirmed_end":true}');
 perform public.spike_confirm_season('season_close','{"confirmed_end":true}',(p->>'revision')::bigint,'95000000-0000-4000-8000-000000000002');
end $$;
reset role;
do $$ begin
 if not exists(select 1 from ledger_spike.season where year=2026 and phase='closed')
 or not exists(select 1 from ledger_spike.season where year=2027 and phase='offseason_open')
 or not exists(select 1 from ledger_spike.cap_obligation where player_id='p1' and year=2026 and paying_team_id=1 and cents=1000 and committed_at is not null)
 or not exists(select 1 from ledger_spike.cap_obligation where player_id='p1' and year=2027 and paying_team_id=2 and cents=500 and kind='dead_cap')
 then raise exception 'FAIL closeout must preserve paid and future obligations'; end if;
end $$;
rollback;
select 'PASS: active-season launch, franchise approval, 2027 cut budget, unchanged 2026 charges and closeout' result;`);
