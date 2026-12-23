// Test the adapter separately from the browser and database.
const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const calls=[];
const draft={draft_id:'1234',league_id:'5678',season:'2027',sport:'nfl',type:'auction',status:'complete'};
const picks=[{draft_id:'1234',pick_no:1,player_id:'DEN',roster_id:2,is_keeper:null,metadata:{amount:'17',position:'DEF',first_name:'Denver',last_name:'Broncos',years_exp:'0'}},
 {draft_id:'1234',pick_no:2,player_id:'555',roster_id:1,is_keeper:true,metadata:{first_name:'Test',last_name:'Keeper'}}];
const window={};
vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname,'auction-import.js'),'utf8'),{window,fetch:async(url)=>{calls.push(url);return {ok:true,json:async()=>url.endsWith('/picks')?picks:draft}},AbortController,setTimeout,clearTimeout});
const adapter=window.leagueAuctionImport;
(async()=>{
 const source=await adapter.loadSleeper('https://sleeper.com/draft/nfl/1234',2027);
 assert.equal(source.picks[0].player_id,'DEN');assert.equal(source.picks[0].amount_cents,1700);assert.equal(source.picks[0].rookie,true);assert.equal(source.picks[1].keeper,true);assert.equal(source.picks[1].amount_cents,0);
 assert.deepEqual(calls,['https://api.sleeper.app/v1/draft/1234','https://api.sleeper.app/v1/draft/1234/picks']);
 await assert.rejects(adapter.loadSleeper('1234',2026),/working season/);
 draft.status='drafting';await assert.rejects(adapter.loadSleeper('1234',2027),/not complete/);
 const manual=adapter.loadManual('manual-27',2027,'pick_no\tplayer_id\troster_id\tbid\tkeeper\trookie\tname\tposition\n1\tDEN\t2\t17\tno\tyes\tDenver\tDEF\n2\t555\t1\t\tyes\t\tKeeper\t');
 assert.equal(manual.picks.length,2);assert.equal(manual.picks[1].amount_cents,0);
 assert.throws(()=>adapter.manualRows('pick_no\tplayer_id\troster_id\tbid\tkeeper\trookie\n1\tDEN\t2\t0\tno\tyes'),/whole-dollar/);
 assert.throws(()=>adapter.draftId('https://example.com/draft/nfl/1234'),/Sleeper draft ID/);
 assert.throws(()=>adapter.normalizeSleeper([{...picks[0],metadata:{}}],'1234'),/whole-dollar/);
 console.log('PASS: Sleeper draft and pick validation, defensive IDs, keeper handling, manual TSV, invalid/missing bid and draft restrictions');
})().catch(e=>{console.error(e);process.exitCode=1;});
