// Build a LOCAL read-only 2027 projection from commissioner records and Sleeper.
// No database or Sleeper writes. Inputs and generated preview stay under /private.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {birthDate}=require('./player-birthdates.cjs');
const root=path.resolve(__dirname,'..'),dir=path.join(root,'private');
const read=name=>JSON.parse(fs.readFileSync(path.join(dir,name+'.json'),'utf8').replace(/^\uFEFF/,''));
const source=read(process.argv[2]||'contract-source-2026-12-23');
const draft=read('sleeper-draft'),rosters=read('sleeper-rosters'),users=read('sleeper-users'),catalog=read('sleeper-player-catalog'),league=read('sleeper-league');
const tx=read('sleeper-transactions').filter(t=>t.status==='complete').sort((a,b)=>a.status_updated-b.status_updated||a.transaction_id.localeCompare(b.transaction_id));
const byId=(rows,key)=>new Map(rows.map(r=>[r[key],r]));
const awards=byId(source.auction,'playerId'),picks=byId(draft,'player_id'),assignments=byId(source.assignments,'playerId');
assert.equal(draft.length,awards.size,'Original auction row count');assert.equal(picks.size,draft.length,'Unique auction players');
for(const [id,a] of awards){const pick=picks.get(id);assert.ok(pick,`Missing pick ${id}`);assert.equal(pick.roster_id,a.teamId,`Original roster ${id}`);assert.equal(Number(pick.metadata.amount)*100,a.salaryCents,`Original bid ${id}`);}
const teamByName=byId(source.publicTeams,'name'),teamById=byId(source.publicTeams,'id'),ownerById=byId(users,'user_id');
assert.equal(rosters.length,12);assert.equal(teamById.size,12);
const colors=['#366b73','#7655a0','#8b4a3b','#31639c','#72613d','#4b7952','#96612c','#3f566a','#904c6a','#447f71','#7266a0','#905644'];
const teams=rosters.map(r=>{const u=ownerById.get(r.owner_id),p=teamById.get(r.roster_id);assert.equal(u.display_name,p.manager,`Roster identity ${r.roster_id}`);return {id:r.roster_id,name:u.metadata.team_name||p.name,initials:p.name.split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase(),color:colors[r.roster_id-1]};}).sort((a,b)=>a.id-b.id);
const rostered=new Map();for(const r of rosters)for(const id of r.players||[]){assert.ok(!rostered.has(id),`Player on two rosters ${id}`);rostered.set(id,r.roster_id);}
for(const a of source.assignments){const d=awards.get(a.playerId);assert.ok(d,`Nonauction contract ${a.playerId}`);assert.equal(a.teamId,d.teamId);assert.equal(a.salaryCents,d.salaryCents);assert.ok([1,2,3].includes(a.term)&&a.end===2026+a.term-1&&a.start===2026);assert.equal(a.option,a.rookie&&a.term===3);}
const contracts=draft.map(p=>{const a=assignments.get(p.player_id);return {id:'2026-'+p.player_id,playerId:p.player_id,teamId:p.roster_id,startYear:2026,endYear:a?.end??2026,salaryCents:Number(p.metadata.amount)*100,optionYear:a?.option?2029:null,releaseYear:null};});
const multi=byId(contracts.filter(c=>c.endYear>2026),'playerId'),activity=[],charges=[],events=[];
const playerName=id=>awards.get(id)?.name||catalog[id]?.full_name||id;
for(const t of tx){for(const [id,from] of Object.entries(t.drops||{})){const c=multi.get(id);if(!c||c.releaseYear)continue;assert.equal(c.teamId,from,`Unexpected contract holder ${id}`);const to=t.adds?.[id],date=new Date(t.created).toISOString();events.push({transactionId:t.transaction_id,id,from,to:to??null,action:to?'TRADE':'DROP',date});
  if(to){assert.ok(teamById.has(to));c.teamId=to;activity.push({date,teamId:to,player:playerName(id),action:'Trade',detail:`Contract acquired from ${teamById.get(from).name}`});}
  else{c.releaseYear=2027;c.optionYear=null;for(let y=2027;y<=c.endYear;y++)charges.push({id:`${c.id}-${y}`,teamId:from,year:y,cents:c.salaryCents/(y===2027?2:4),player:playerName(id),reason:'Dead cap'});activity.push({date,teamId:from,player:playerName(id),action:'Cut',detail:'Future rights released'});}
}}
const nameToId=byId(source.auction,'name');const eventKey=e=>[e.transactionId,e.id,e.from,e.to,e.action].join('|');
const expected=source.publicEvents.map(e=>({transactionId:e.transactionId,id:nameToId.get(e.name)?.playerId,from:teamByName.get(e.from)?.id,to:teamByName.get(e.to)?.id??null,action:e.action.startsWith('DROP')?'DROP':'TRADE'}));
// A newly completed trade/cut after the public sync is legitimate but must be reviewed.
const historical=events.filter(e=>e.date<=source.syncDate);assert.deepEqual(historical.map(eventKey).sort(),expected.map(eventKey).sort(),'Published transaction reconciliation');
const newEvents=events.filter(e=>e.date>source.syncDate);
for(const d of source.publicDead){const c=multi.get(nameToId.get(d.name)?.playerId),team=teamByName.get(d.team)?.id;
  assert.ok(c?.releaseYear===2027&&c.teamId===team,`Released contract ${d.name}`);
  assert.equal(c.salaryCents,d.salaryCents);assert.equal(c.salaryCents,d.retainedCents);
  assert.equal(charges.find(x=>x.id===`${c.id}-2027`)?.cents??0,d.dead2027Cents,d.name);
  assert.equal(charges.find(x=>x.id===`${c.id}-2028`)?.cents??0,d.dead2028Cents,d.name);
}
const active=contracts.filter(c=>c.endYear>=2027&&!c.releaseYear);for(const c of active)assert.equal(rostered.get(c.playerId),c.teamId,`Continuing contract absent from live team: ${playerName(c.playerId)}`);
const audit=[];for(const p of source.publicTeams){const keep=active.filter(c=>c.teamId===p.id),salary=keep.reduce((s,c)=>s+c.salaryCents,0),dead=y=>charges.filter(c=>c.teamId===p.id&&c.year===y).reduce((s,c)=>s+c.cents,0);const current={team:p.name,retained:keep.length,salary:salary/100,dead2027:dead(2027)/100,dead2028:dead(2028)/100,budget:(20000-salary-dead(2027))/100};audit.push(current);if(!newEvents.length){assert.equal(keep.length,p.count,p.name);assert.equal(salary+dead(2027),p.committedCents,p.name);assert.equal(dead(2027),p.dead2027Cents,p.name);assert.equal(dead(2028),p.dead2028Cents,p.name);for(const c of keep){const a=p.contracts.find(x=>x.name===playerName(c.playerId));assert.ok(a,`Missing public contract ${c.playerId}`);assert.equal(a.salaryCents,c.salaryCents);assert.equal(a.end,c.endYear);assert.equal(a.option,!!c.optionYear);}}}
const positions=new Set(['QB','RB','WR','TE','K','DEF']);const eligible=new Set([...picks.keys(),...rostered.keys()]);
for(const [id,p] of Object.entries(catalog))if(positions.has(p.position)&&p.active&&(p.team||p.search_rank<=1500||p.position==='DEF'))eligible.add(id);
// The 2026 roster is evidence for reconciliation, not a source of 2027 rights.
// One-year deals/defaults expire; waiver/FA rentals never become contracts.
// Keep historical winning bids as market context but never expose a rental's current roster.
const directory=[...eligible].map(id=>{const p=catalog[id],d=awards.get(id);assert.ok(p||d,`Missing catalog entry ${id}`);const position=p?.position||d.position;return {id,name:p?.full_name||d?.name||`${p.first_name||''} ${p.last_name||''}`.trim()||id,position,nflTeam:p?.team||d?.nflTeam||'',priorBidCents:d?.salaryCents??null,priorStatus:multi.has(id)?null:d?'2026 deal expired':rostered.has(id)?'2026 rental':null,searchRank:Number.isFinite(p?.search_rank)?p.search_rank:null,headshot:/^\d+$/.test(id),birthDate:position==='DEF'?null:birthDate(p)};});
const released=contracts.filter(c=>c.releaseYear).length,uncontracted=directory.length-active.length;
assert.equal(directory.filter(p=>active.some(c=>c.playerId===p.id)).length,active.length);
const futureContracts=contracts.filter(c=>c.endYear>=2027);
const expiredContracts=contracts.length-futureContracts.length;
const rentals=[...rostered.keys()].filter(id=>!picks.has(id)).length;
assert.equal(futureContracts.length,active.length+released);
assert.ok(futureContracts.every(c=>assignments.get(c.playerId)?.term>1),'No expired/waiver rentals in future rights ledger');
assert.ok(charges.every(c=>futureContracts.some(f=>c.id.startsWith(f.id+'-'))),'No dead cap on rentals or one-year deals');
const snapshot={teams,directory,contracts:futureContracts,charges,activity:activity.reverse().map(a=>({...a,date:a.date.slice(0,10)})),seasonCapCents:20000,requiredSlots:19,openYear:2027,demoTeamId:4,reviewOnly:true,sourceDate:fs.statSync(path.join(dir,'sleeper-transactions.json')).mtime.toISOString().slice(0,10),seasons:[2027,2028,2029].map(year=>({year,phase:year===2027?'offseason_open':'planned',capCents:20000,requiredSlots:19}))};
// Optional, read-only historical production from private verified export.
const statsName='fantasypros-season-stats-2026';
if(fs.existsSync(path.join(dir,statsName+'.json'))){
  const stats=read(statsName);
  if(stats.source==='FantasyPros'&&stats.season===2026&&stats.scoring==='HALF'&&stats.players) snapshot.seasonStats={2026:stats};
}
// Optional, separately verified FantasyPros export remains private.
const benchmarkName='fantasypros-auction-values-2027';
if(fs.existsSync(path.join(dir,benchmarkName+'.json'))){
  const benchmark=read(benchmarkName);
  assert.ok(benchmark&&benchmark.source==='FantasyPros'&&benchmark.season===2027&&benchmark.scoring==='HALF'&&benchmark.budgetCents===20000&&benchmark.teamCount===12,'Expected 2027 FantasyPros 12-team half-PPR $200 values');
  assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(benchmark.asOf)&&Number.isFinite(Date.parse(benchmark.asOf)),'FantasyPros source as-of date required');
  assert.ok(benchmark.valuesCents&&typeof benchmark.valuesCents==='object'&&!Array.isArray(benchmark.valuesCents),'Expected values keyed by Sleeper player ID');
  const entries=Object.entries(benchmark.valuesCents),ids=new Set(directory.map(p=>p.id));
  assert.ok(entries.length,'FantasyPros values must not be empty');
  for(const [id,value] of entries){
    assert.ok(ids.has(id),`Unmatched FantasyPros player ID: ${id}; reconcile the catalog first`);
    assert.ok(Number.isInteger(value)&&value>=0&&value<=20000,`Invalid FantasyPros value for ${id}`);
  }
  snapshot.auctionValues={2027:benchmark};
}
const report={league:league.name,auctionPicks:draft.length,totalAuctionDollars:draft.reduce((s,p)=>s+Number(p.metadata.amount),0),assignedContracts:assignments.size,initialMultiYear:multi.size,active:active.length,released,expiredContracts,rentals,validatedTransactionCount:historical.length,newEvents,rosterCount:rosters.length,directoryCount:directory.length,projectedAvailable:uncontracted,teams:audit};
fs.writeFileSync(path.join(dir,'offseason-reconciliation.json'),JSON.stringify(report,null,2));
fs.writeFileSync(path.join(dir,'offseason-preview.json'),JSON.stringify(snapshot));
// Preserve original auction payers separately from current contractual rights.
// The bootstrap generator consumes this private, reconciled input, not the UI preview.
const bootstrap={version:1,sourceSyncDate:source.syncDate,transactionsAsOf:fs.statSync(path.join(dir,'sleeper-transactions.json')).mtime.toISOString(),draftRef:String(league.draft_id),teams,directory,events,newEventCount:newEvents.length,
  awards:contracts.map(c=>({...c,originalTeamId:awards.get(c.playerId).teamId,pickNo:picks.get(c.playerId).pick_no,rookie:assignments.get(c.playerId)?.rookie===true||String(picks.get(c.playerId).metadata.years_exp)==='0'})),
  expected:audit.map((t,i)=>({teamId:source.publicTeams[i].id,retained:t.retained,salary:Math.round(t.salary*100),dead2027:Math.round(t.dead2027*100),dead2028:Math.round(t.dead2028*100),budget:Math.round(t.budget*100)})),
  historicalSpend:report.totalAuctionDollars*100,projectedAvailable:report.projectedAvailable};
fs.writeFileSync(path.join(dir,'production-import-input.json'),JSON.stringify(bootstrap));
const preview=path.join(dir,'offseason-preview');fs.mkdirSync(preview,{recursive:true});
for(const f of ['index.html','styles.css','app.js','backend.js','auth.js','auction-import.js','theme.js'])fs.copyFileSync(path.join(root,'prototype',f),path.join(preview,f));
fs.writeFileSync(path.join(preview,'demo-data.js'),'// PRIVATE read-only review; never publish.\nwindow.demoFixtures='+JSON.stringify(snapshot)+';\n');
// Do not load the remote authentication library for this review, even accidentally.
const localHtml=fs.readFileSync(path.join(preview,'index.html'),'utf8').replace(/^\s*<script defer src="https:\/\/cdn\.jsdelivr\.net[^\n]*<\/script>\r?\n/m,'');
fs.writeFileSync(path.join(preview,'index.html'),localHtml,'utf8');
console.log(JSON.stringify(report,null,2));console.log('Private preview:',path.join(preview,'index.html'));
