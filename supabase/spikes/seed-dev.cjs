// Emit a one-time, fictional development seed. No network or dependencies.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const context = {window:{}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../../prototype/demo-data.js'),'utf8'),context);
const sample=context.window.demoFixtures;
const seed={teams:sample.teams.map(({id,name,initials,color})=>({id,name,initials,color})),
  players:sample.directory.map(p=>({...p})),contracts:[],obligations:[],events:[]};
const uuid=(prefix,n)=>`${prefix}0000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
let n=0;
function contract({playerId,teamId,startYear,endYear,salaryCents,optionYear=null,releaseYear=null}){
  const id=uuid('2',++n);
  seed.contracts.push({id,player_id:playerId,rights_team_id:teamId,first_year:startYear,salary_cents:salaryCents,
    term:endYear-startYear+1,rookie:!!optionYear,option_status:optionYear?'available':'none',released_year:releaseYear});
  const eventId=releaseYear?uuid('3',n):null;
  if(releaseYear)seed.events.push({id:eventId,effective_year:releaseYear,created_at:`${releaseYear-1}-12-01T16:00:00Z`,
    payload:{source:'fictional fixture',result:{contract_id:id}}});
  for(let year=startYear;year<=endYear;year++){
    const dead=releaseYear!==null&&year>=releaseYear;
    const cents=dead?(year===releaseYear?salaryCents/2:year===releaseYear+1?salaryCents/4:0):salaryCents;
    if(cents)seed.obligations.push({contract_id:id,player_id:playerId,year,paying_team_id:teamId,kind:dead?'dead_cap':'salary',cents,
      committed_at:year<=2026?`${year}-12-31T00:00:00Z`:null,last_event_id:dead?eventId:null});
  }
}
sample.contracts.forEach(contract);
// Reconstruct sample prior dead cap from valid whole-dollar contracts rather
// than importing the static UI's illustrative aggregate penalties as ledger rows.
for(const t of sample.teams){
  const whole=Math.floor(t.dead/50)*100,rem=t.dead%50;
  if(whole){const playerId=`released-${t.id}-a`;seed.players.push({id:playerId,name:`Former player ${t.id}A`,position:'RB'});
    contract({playerId,teamId:t.id,startYear:2026,endYear:2028,salaryCents:whole,releaseYear:2027});}
  if(rem){const playerId=`released-${t.id}-b`;seed.players.push({id:playerId,name:`Former player ${t.id}B`,position:'WR'});
    contract({playerId,teamId:t.id,startYear:2025,endYear:2027,salaryCents:rem*4,releaseYear:2026});}
}
const payload=JSON.stringify(seed);
if(payload.includes('$fixtures$'))throw Error('Invalid fixture delimiter');
console.log(`begin;
do $seed$
declare f jsonb := $fixtures$${payload}$fixtures$::jsonb;
begin
  if exists(select 1 from ledger_spike.league_state) or exists(select 1 from ledger_spike.team) or exists(select 1 from ledger_spike.contract)
    then raise exception 'Development fixture must only be seeded into the empty spike'; end if;
  insert into ledger_spike.season(year,cap_cents,required_slots,phase,cutoff_at,auction_at,assignment_cutoff_at) values
    (2025,20000,19,'closed',null,null,null),(2026,20000,19,'closed',null,null,null),
    (2027,20000,19,'offseason_open','2027-08-23T04:00:00Z','2027-08-29T23:59:00-04:00','2027-09-06T04:00:00Z'),
    (2028,20000,19,'planned',null,null,null),(2029,20000,19,'planned',null,null,null);
  insert into ledger_spike.league_state(id,working_year,latest_committed_year) values(true,2027,2026);
  insert into ledger_spike.team(id,name,initials,color) select * from jsonb_to_recordset(f->'teams') x(id integer,name text,initials text,color text);
  insert into ledger_spike.player(id,name,position) select * from jsonb_to_recordset(f->'players') x(id text,name text,position text);
  insert into ledger_spike.contract(id,player_id,rights_team_id,first_year,salary_cents,term,rookie,option_status,released_year)
    select * from jsonb_to_recordset(f->'contracts') x(id uuid,player_id text,rights_team_id integer,first_year integer,salary_cents integer,term integer,rookie boolean,option_status text,released_year integer);
  insert into ledger_spike.action_event(id,action,effective_year,created_at,payload)
    select id,'cut',effective_year,created_at,payload from jsonb_to_recordset(f->'events') x(id uuid,effective_year integer,created_at timestamptz,payload jsonb);
  insert into ledger_spike.cap_obligation(contract_id,player_id,year,paying_team_id,kind,cents,committed_at,last_event_id)
    select * from jsonb_to_recordset(f->'obligations') x(contract_id uuid,player_id text,year integer,paying_team_id integer,kind text,cents integer,committed_at timestamptz,last_event_id uuid);
end $seed$;
commit;
select count(*) team_count from ledger_spike.team;`);
