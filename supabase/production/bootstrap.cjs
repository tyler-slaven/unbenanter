// One-time, owner-only import of a reconciled private workbook + Sleeper export.
// Generates SQL locally; it never connects to a database. Default is rollback.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const uuid=(prefix,n)=>`${prefix}0000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
function buildPayload(input,closedAt){
  assert.equal(input.version,1);assert.equal(input.newEventCount,0,'Review all new transactions before importing');
  assert.ok(input.draftRef&&Number.isFinite(Date.parse(input.sourceSyncDate))&&Number.isFinite(Date.parse(input.transactionsAsOf))&&(closedAt===null||Number.isFinite(Date.parse(closedAt))));
  const teams=input.teams,players=input.directory,ids=new Set(teams.map(t=>t.id)),directory=new Set(players.map(p=>p.id));
  assert.equal(teams.length,12);assert.equal(ids.size,12);assert.equal(directory.size,players.length);
  for(let i=1;i<=12;i++)assert.ok(ids.has(i));
  const contracts=[],obligations=[],events=[],byPlayer=new Map(),pickNos=new Set();
  const original=new Map(teams.map(t=>[t.id,{count:0,cents:0}]));
  for(const a of input.awards){
    assert.ok(directory.has(a.playerId)&&ids.has(a.teamId)&&ids.has(a.originalTeamId));
    assert.ok(a.startYear===2026&&[2026,2027,2028].includes(a.endYear)&&(!a.releaseYear||a.releaseYear===2027&&a.endYear>=2027));
    assert.ok(Number.isInteger(a.salaryCents)&&a.salaryCents>0&&a.salaryCents%100===0);
    assert.ok(Number.isInteger(a.pickNo)&&a.pickNo>=1&&a.pickNo<=228&&!pickNos.has(a.pickNo)&&!byPlayer.has(a.playerId));
    const term=a.endYear-2025,rookie=!!a.rookie,id=uuid('4',a.pickNo);
    assert.equal(a.optionYear??null,rookie&&term===3&&!a.releaseYear?2029:null);
    const contract={id,player_id:a.playerId,rights_team_id:a.teamId,first_year:2026,salary_cents:a.salaryCents,term,rookie,option_status:rookie&&term===3?(a.releaseYear?'declined':'available'):'none',released_year:a.releaseYear??null,source_pick_no:a.pickNo};
    contracts.push(contract);pickNos.add(a.pickNo);byPlayer.set(a.playerId,{a,contract,holder:a.originalTeamId,cut:false});
    const paid=original.get(a.originalTeamId);paid.count++;paid.cents+=a.salaryCents;
    for(let year=2026;year<=a.endYear;year++){
      const dead=!!a.releaseYear&&year>=a.releaseYear;
      obligations.push({contract_id:id,player_id:a.playerId,year,paying_team_id:year===2026?a.originalTeamId:a.teamId,kind:dead?'dead_cap':'salary',cents:dead?a.salaryCents/(year===2027?2:4):a.salaryCents,committed_at:year===2026?input.sourceSyncDate:null});
    }
  }
  assert.equal(contracts.length,228);for(const t of original.values())assert.ok(t.count===19&&t.cents<=20000);
  assert.equal([...original.values()].reduce((n,t)=>n+t.cents,0),input.historicalSpend);
  const eventKeys=new Set();
  for(const e of input.events){
    const row=byPlayer.get(e.id),key=e.transactionId+'|'+e.id;
    assert.ok(row&&!row.cut&&row.a.endYear>2026&&row.holder===e.from&&e.transactionId&&!eventKeys.has(key)&&Date.parse(e.date)<=Date.parse(input.sourceSyncDate));
    eventKeys.add(key);const id=uuid('5',events.length+1),contract_id=row.contract.id;
    assert.ok(e.action==='TRADE'?ids.has(e.to)&&e.to!==e.from:e.action==='DROP'&&e.to===null);
    const result=e.action==='TRADE'?{contracts:[{contract_id,from_team:e.from,to_team:e.to}]}:{contract_id};
    events.push({id,action:e.action==='TRADE'?'trade':'cut',created_at:e.date,effective_year:2027,payload:{source:'2026 reconciled Sleeper history',source_transaction_id:e.transactionId,result}});
    if(e.action==='TRADE')row.holder=e.to;else{row.cut=true;for(const o of obligations)if(o.contract_id===contract_id&&o.kind==='dead_cap')o.last_event_id=id;}
  }
  for(const {a,holder,cut} of byPlayer.values()){assert.equal(holder,a.teamId);assert.equal(cut,!!a.releaseYear);}
  const expected=input.expected;assert.equal(expected.length,12);assert.equal(new Set(expected.map(t=>t.teamId)).size,12);
  for(const t of expected){
    assert.ok(ids.has(t.teamId));const sums=(year,kind)=>obligations.filter(o=>o.year===year&&o.paying_team_id===t.teamId&&o.kind===kind);
    const total=rows=>rows.reduce((n,o)=>n+o.cents,0),sal=sums(2027,'salary');
    assert.equal(sal.length,t.retained);assert.equal(total(sal),t.salary);assert.equal(total(sums(2027,'dead_cap')),t.dead2027);assert.equal(total(sums(2028,'dead_cap')),t.dead2028);assert.equal(20000-t.salary-t.dead2027,t.budget);
  }
  assert.equal(players.length-obligations.filter(o=>o.year===2027&&o.kind==='salary').length,input.projectedAvailable);
  return {teams,players,contracts,obligations,events,expected,draftRef:input.draftRef,closedAt,historicalSpend:input.historicalSpend,projectedAvailable:input.projectedAvailable};
}
function renderBody(payload){
  const json=JSON.stringify(payload);assert.ok(!json.includes('$payload$')&&!json.includes('$bootstrap$'));
  return fs.readFileSync(path.join(__dirname,'bootstrap.sql'),'utf8').replace('/*PRIVATE_PAYLOAD*/',()=>`$payload$${json}$payload$::jsonb`);
}
if(require.main===module){
  const dir=path.resolve(__dirname,'../../private'),input=JSON.parse(fs.readFileSync(path.join(dir,'production-import-input.json'),'utf8'));
  const stage=process.argv.includes('--stage'),active=process.argv.includes('--active'),confirmation=process.argv.find(x=>x.startsWith('--confirmed-end='))?.slice(16);
  if(active)assert.ok(!confirmation,'Active-season import must not specify an end date');
  if(stage&&!active){assert.ok(confirmation&&Number.isFinite(Date.parse(confirmation))&&Date.parse(confirmation)<=Date.now(),'Explicit confirmed season-end timestamp required');assert.ok(Date.parse(input.sourceSyncDate)>=Date.parse(confirmation)&&Date.parse(input.transactionsAsOf)>=Date.parse(input.sourceSyncDate),'Refresh workbook and Sleeper after confirmed season end');}
  const p=buildPayload(input,active?null:stage?confirmation:input.sourceSyncDate),out=path.join(dir,'production-'+(active?'active-':'')+(stage?'stage.sql':'dry-run.sql'));
  fs.writeFileSync(out,`begin;\n${renderBody(p)}\n${stage?'commit':'rollback'};\n`);
  console.log(`${stage?'STAGING':'ROLLBACK ONLY'} SQL generated locally: ${out}. No database contacted.`);
}
module.exports={buildPayload,renderBody};
