// Dependency-free UI/transport smoke test; optional JSON from the real dev RPC.
// This verifies rendering and the browser request shape, not actual HTTP/CORS.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const files=['demo-data.js','backend.js','app.js'].map(f=>fs.readFileSync(path.join(__dirname,f),'utf8'));
const testSnapshot=process.argv[2]?JSON.parse(fs.readFileSync(process.argv[2],'utf8')):{
  openYear:2027,revision:0,snapshotAt:'2026-12-21T18:00:00Z',seasonCapCents:20000,requiredSlots:19,
  seasons:[{year:2027,phase:'offseason_open',capCents:20000,requiredSlots:19,cutoffAt:'2027-08-23T04:00:00Z'}],
  teams:[{id:1,name:'Database Example',initials:'DE',color:'#4678a5'}],directory:[{id:'p',name:'Database Player',position:'QB'}],
  contracts:[{id:'c',playerId:'p',teamId:1,startYear:2026,endYear:2028,salaryCents:1700,releaseYear:2028,optionYear:null}],
  obligations:[{contractId:'c',playerId:'p',teamId:1,year:2027,kind:'salary',cents:1700,committed:true}],
  summaries:[{teamId:1,year:2027,salary:1700,dead:0,total:1700,count:1,space:18300,slots:18,minimum:1800,discretionary:16500,ready:true}],activity:[]
};
function screen({mode='',hash='#overview',fetchError=false}={}){
  const elements=new Map(),winEvents={},requests=[];
  const node=id=>{if(!elements.has(id))elements.set(id,{innerHTML:'',textContent:'',value:'',events:{},
    addEventListener(name,fn){this.events[name]=fn;},showModal(){this.open=true;}});return elements.get(id);};
  const location={protocol:'https:',search:mode?'?mode='+mode:'',hash};
  const window={addEventListener:(name,fn)=>{winEvents[name]=fn;},scrollTo(){}};
  const context=vm.createContext({window,document:{querySelector:node,querySelectorAll:()=>[]},location,URLSearchParams,structuredClone,
    AbortController,setTimeout:(fn,ms)=>setTimeout(fn,ms).unref(),clearTimeout,console,
    fetch:async(url,options)=>{requests.push({url,options});return fetchError?{ok:false,status:503}:{ok:true,json:async()=>structuredClone(testSnapshot)};}});
  files.forEach(code=>vm.runInContext(code,context));
  return {node,window,requests,route(hash){location.hash=hash;winEvents.hashchange();},
    changeYear(y){node('#season').events.change({target:{value:String(y)}});},
    click(dataset){node('#view').events.click({target:{closest:()=>({dataset,disabled:false,hasAttribute:()=>false})}});}};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
  const live=screen();await tick();
  assert.equal(live.requests.length,1);
  assert.match(live.requests[0].url,/\.supabase\.co\/rest\/v1\/rpc\/spike_league_snapshot$/);
  assert.match(live.requests[0].options.headers.apikey,/^sb_publishable_/);
  assert.equal(live.requests[0].options.headers.Authorization,undefined);
  assert.match(live.node('#source-footer').textContent,/Connected to Supabase/);
  assert.ok(live.node('#view').innerHTML.includes(testSnapshot.teams[0].name.replaceAll('&','&amp;')));
  const summary=testSnapshot.summaries.find(s=>s.teamId===testSnapshot.teams[0].id&&s.year===testSnapshot.openYear);
  const money=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:summary.space%100===0?0:2,maximumFractionDigits:2}).format(summary.space/100);
  assert.ok(live.node('#view').innerHTML.includes(money),'server budget rendered');
  live.route('#teams/'+testSnapshot.teams[0].id);assert.match(live.node('#view').innerHTML,/Contract roster/);assert.doesNotMatch(live.node('#view').innerHTML,/data-cut=/);
  live.route('#pool');assert.match(live.node('#pool-results').innerHTML,/Auction inventory/);
  live.route('#my-team');assert.match(live.node('#view').innerHTML,/Sign in with Discord/);assert.doesNotMatch(live.node('#view').innerHTML,/data-cut=/);
  live.route('#commissioner');assert.doesNotMatch(live.node('#view').innerHTML,/data-export|data-reset/);
  if(testSnapshot.seasons.length>1){live.route('#overview');live.changeYear(testSnapshot.seasons[1].year);assert.ok(live.node('#view').innerHTML.includes(testSnapshot.seasons[1].year+' league overview'));}
  const failure=screen({fetchError:true});await tick();assert.match(failure.node('#view').innerHTML,/HTTP 503/);assert.doesNotMatch(failure.node('#view').innerHTML,/Fourth &amp; Long/);
  const demo=screen({mode:'demo',hash:'#my-team'});assert.equal(demo.requests.length,0);assert.match(demo.node('#view').innerHTML,/data-cut=/);
  demo.click({cut:demo.window.demoFixtures.contracts[0].id});assert.equal(demo.node('#cut-dialog').open,true);
  demo.node('#cut-dialog').returnValue='confirm';demo.node('#cut-dialog').events.close();assert.match(demo.node('#toast').textContent,/Simulated cut recorded/);
  console.log('PASS: database projection, guarded routes, season navigation, HTTP request shape, explicit failure, offline cut');
})().catch(error=>{console.error(error);process.exitCode=1;});
