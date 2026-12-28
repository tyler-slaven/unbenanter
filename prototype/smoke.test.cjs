// Dependency-free UI/transport smoke test; optional JSON from the real dev RPC.
// This verifies rendering and the browser request shape, not actual HTTP/CORS.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const {birthDate,sqlFor}=require('../scripts/player-birthdates.cjs');
assert.equal(birthDate({birth_date:'2000-02-29',position:'QB'}),'2000-02-29');assert.equal(birthDate({birth_date:'2001-02-29',position:'QB'}),null);assert.equal(birthDate({birth_date:'2000-01-01',position:'DEF'}),null);assert.equal(birthDate({age:24}),null);
assert.match(sqlFor({p:{birth_date:'2000-02-29',position:'QB'}},[{id:'p',position:'QB'}]),/p.birth_date is distinct from/);
const files=['demo-data.js','backend.js','auth.js','auction-import.js','app.js'].map(f=>fs.readFileSync(path.join(__dirname,f),'utf8'));
const sampleSnapshot={
  openYear:2027,revision:0,snapshotAt:'2026-12-21T18:00:00Z',seasonCapCents:20000,requiredSlots:19,
  seasons:[{year:2027,phase:'offseason_open',capCents:20000,requiredSlots:19,cutoffAt:'2027-08-16T04:00:00Z'}],
  teams:[{id:1,name:'Database Example',initials:'DE',color:'#4678a5'},{id:2,name:'Other Team',initials:'OT',color:'#4678a5'}],directory:[{id:'p',name:'Database Player',position:'QB'}],
  contracts:[{id:'c',playerId:'p',teamId:1,startYear:2026,endYear:2028,salaryCents:1700,releaseYear:2028,optionYear:null}],
  obligations:[{contractId:'c',playerId:'p',teamId:1,year:2027,kind:'salary',cents:1700,committed:true}],
  summaries:[{teamId:1,year:2027,salary:1700,dead:0,total:1700,count:1,space:18300,slots:18,minimum:1800,discretionary:16500,ready:true},{teamId:2,year:2027,salary:0,dead:0,total:0,count:0,space:20000,slots:19,minimum:1900,discretionary:18100,ready:true}],activity:[]
};
const testSnapshot=process.argv[2]?JSON.parse(fs.readFileSync(process.argv[2],'utf8')):sampleSnapshot;
function screen({production=false,emailEnabled,mode='',hash='#overview',query='',fetchError=false,session=null,account={teamId:null,isCommissioner:false,claim:null,availableTeams:[1]},claimList=[],adminEventList=[],adminPlan=null,seasonPlan=null,auctionPlan=null,snapshot=testSnapshot,reviewData=null,reviewSnapshot=null,emailError=null,cutPlan=null,cutError=null}={}){
  const elements=new Map(),winEvents={},requests=[],rpcCalls=[],authCalls=[];
  const node=id=>{if(!elements.has(id))elements.set(id,{innerHTML:'',textContent:'',value:'',events:{},
    addEventListener(name,fn){this.events[name]=fn;},showModal(){this.open=true;}});return elements.get(id);};
  const location={protocol:'https:',search:mode?'?mode='+mode+(query?'&'+query:''):query?'?'+query:'',hash};
  const window={addEventListener:(name,fn)=>{winEvents[name]=fn;},scrollTo(){},supabase:{createClient(url,key,options){
    assert.equal(options.auth.flowType,'pkce');assert.equal(options.auth.persistSession,true);assert.equal(options.auth.autoRefreshToken,true);assert.match(key,/^sb_publishable_/);if(production)assert.equal(url,'https://production.example.invalid');
    let listener;
    return {auth:{onAuthStateChange(fn){listener=fn;fn('INITIAL_SESSION',session);},async signInWithOAuth(args){authCalls.push(args);return {data:{},error:null};},async signInWithOtp(args){authCalls.push(args);return {data:{user:null,session:null},error:emailError?{message:emailError}:null};},async verifyOtp(args){authCalls.push(args);if(args.token!=='012345')return {data:null,error:{message:'Invalid or expired verification code'}};const next={user:{id:'email-qa',email:args.email}};listener('SIGNED_IN',next);return {data:{session:next,user:next.user},error:null};},async signOut(){return {data:{},error:null};}},
      async rpc(name,params){rpcCalls.push({name,params});if(name==='spike_offseason_review'&&reviewSnapshot)return {data:reviewSnapshot,error:null};if(name==='spike_account_state')return {data:account,error:null};if(name==='spike_league_snapshot')return {data:snapshot,error:null};if(name==='spike_request_franchise')return {data:{...account,claim:{teamId:params.p_team,status:'pending'}},error:null};if(name==='spike_preview_cut'&&cutPlan)return {data:cutPlan,error:null};if(name==='spike_confirm_cut')return {data:{committed:!cutError},error:cutError?{message:cutError}:null};if(name==='spike_list_franchise_claims')return {data:claimList,error:null};if(name==='spike_admin_events')return {data:adminEventList,error:null};if(name==='spike_preview_admin')return {data:adminPlan,error:null};if(name==='spike_confirm_admin'||name==='spike_confirm_season')return {data:{committed:true},error:null};if(name==='spike_preview_season')return {data:seasonPlan,error:null};if(name==='spike_preview_auction')return {data:auctionPlan,error:null};if(name==='spike_save_terms'||name==='spike_confirm_auction')return {data:{committed:true},error:null};
      return {data:null,error:{message:'Mock rejected unauthorized RPC'}};}};
  }}};
  if(production)window.leagueEnvironment={production:true,emailEnabled:emailEnabled===true,url:'https://production.example.invalid',key:'sb_publishable_mock',redirectTo:'https://tyler-slaven.github.io/unbenanter/'};
  else if(typeof emailEnabled==='boolean')window.leagueEnvironment={emailEnabled};
  const context=vm.createContext({window,document:{querySelector:node,querySelectorAll:()=>[]},location,URLSearchParams,structuredClone,
    AbortController,setTimeout:(fn,ms)=>setTimeout(fn,ms).unref(),clearTimeout,console,sessionStorage:{getItem:()=>null,setItem(){},removeItem(){}},crypto:require('node:crypto').webcrypto,
    FormData:class {constructor(form){this.fields=form.fields;}get(key){const v=this.fields[key];return Array.isArray(v)?v[0]??null:v??null;}getAll(key){return this.fields[key]??[];}},
    fetch:async(url,options)=>{requests.push({url,options});return fetchError?{ok:false,status:503}:{ok:true,json:async()=>structuredClone(snapshot)};}});
  files.forEach((code,i)=>{if(production&&i===0)return;vm.runInContext(code,context);if(i===0&&reviewData)window.demoFixtures=structuredClone(reviewData);});
  return {node,window,requests,rpcCalls,authCalls,route(hash){location.hash=hash;winEvents.hashchange();},
    changeYear(y){node('#season').events.change({target:{value:String(y)}});},
    submit(id,fields){node('#view').events.submit({target:{id,fields,querySelector:()=>({disabled:false})},preventDefault(){}});},
    search(value){node('#view').events.input({target:{id:'pool-search',value}});},
    click(dataset,attrs=[]){node('#view').events.click({target:{closest:()=>({dataset,disabled:false,hasAttribute:name=>attrs.includes(name)})}});}};
}
const tick=()=>new Promise(resolve=>setTimeout(resolve,20));
(async()=>{
  const prodSession={user:{email:'manager@example.invalid'}};
  const signedOutProd=screen({production:true,mode:'demo',hash:'#pool'});await tick();
  assert.equal(signedOutProd.requests.length,0);assert.equal(signedOutProd.rpcCalls.length,0);assert.match(signedOutProd.node('#view').innerHTML,/Continue with Discord/);assert.doesNotMatch(signedOutProd.node('#view').innerHTML,/email-signin|Send verification code/);await assert.rejects(signedOutProd.window.leagueAuth.verifyEmail('test@example.invalid','012345'),/not enabled/);
  signedOutProd.click({auth:'discord'});await tick();assert.equal(signedOutProd.authCalls[0].options.redirectTo,'https://tyler-slaven.github.io/unbenanter/');
  const lockedAccount={production:true,launchOpen:false,dataReady:false,canReadLeague:false,teamId:null,isCommissioner:false,claim:null,availableTeams:[],teams:[]};
  const emailProd=screen({production:true,emailEnabled:true,account:lockedAccount,hash:'#my-team'});await tick();emailProd.submit('email-signin',{email:'test@example.invalid'});await tick();assert.equal(emailProd.rpcCalls.length,0);emailProd.submit('email-verify',{code:'012345'});await tick();assert.match(emailProd.node('#view').innerHTML,/Prelaunch access/);assert.deepEqual(emailProd.rpcCalls.map(c=>c.name),['spike_account_state']);
  for(const mode of ['demo','review','database','']){
    const locked=screen({production:true,mode,session:prodSession,hash:'#teams/2',account:lockedAccount});await tick();
    assert.match(locked.node('#view').innerHTML,/Prelaunch access/);assert.equal(locked.requests.length,0);assert.deepEqual(locked.rpcCalls.map(c=>c.name),['spike_account_state']);
    locked.route('#pool');assert.match(locked.node('#view').innerHTML,/Prelaunch access/);
    locked.route('#commissioner');assert.match(locked.node('#view').innerHTML,/Prelaunch access/);
    assert.ok(locked.node('#commissioner-nav').hidden);
  }
  const prodSnapshot={...sampleSnapshot,production:true,launchOpen:false};
  const preview=screen({production:true,session:prodSession,hash:'#overview',account:{...lockedAccount,isCommissioner:true,canReadLeague:true,dataReady:true},snapshot:prodSnapshot});await tick();
  assert.match(preview.node('#view').innerHTML,/2027 league overview/);assert.deepEqual(preview.rpcCalls.map(c=>c.name),['spike_account_state','spike_league_snapshot']);assert.equal(preview.requests.length,0);
  preview.route('#commissioner');assert.match(preview.node('#view').innerHTML,/read-only until launch/);assert.doesNotMatch(preview.node('#view').innerHTML,/Record trade/);
  preview.route('#my-team');assert.match(preview.node('#view').innerHTML,/Read-only preview/);
  preview.click({auth:'signout'});await tick();preview.route('#pool');assert.match(preview.node('#view').innerHTML,/Continue with Discord/);assert.doesNotMatch(preview.node('#view').innerHTML,/Database Player/);
  const invalid=screen({production:true,session:prodSession,account:{...lockedAccount,isCommissioner:true,dataReady:true,canReadLeague:true},snapshot:sampleSnapshot});await tick();assert.match(invalid.node('#view').innerHTML,/Could not load the league records/);
  const approved=screen({production:true,session:prodSession,hash:'#my-team',account:{...lockedAccount,launchOpen:true,dataReady:true,canReadLeague:true,teamId:1},snapshot:{...prodSnapshot,launchOpen:true}});await tick();assert.match(approved.node('#view').innerHTML,/Database Player/);
  const activeSnapshot={...prodSnapshot,openYear:2026,launchOpen:true,seasons:[{year:2026,phase:'active',capCents:20000,requiredSlots:19},{year:2027,phase:'planned',capCents:20000,requiredSlots:19}],summaries:[...sampleSnapshot.summaries,...sampleSnapshot.summaries.map(s=>({...s,year:2026}))],contracts:sampleSnapshot.contracts.map(c=>({...c,releaseYear:null})),obligations:sampleSnapshot.obligations.map(o=>({...o,committed:false}))};
  const activeProd=screen({production:true,session:prodSession,hash:'#my-team',account:{...lockedAccount,launchOpen:true,dataReady:true,canReadLeague:true,teamId:1},snapshot:activeSnapshot,cutPlan:{revision:0,effective_year:2027,budget_year:2027,budget_before:{available_cents:18300,vacancies:18},budget_after:{available_cents:19150,vacancies:19,ready:true},changes:[{year:2027,before_cents:1700,after_cents:850}]}});
  await tick();assert.equal(activeProd.node('#season').value,'2027');assert.match(activeProd.node('#view').innerHTML,/Review cut/);activeProd.click({cut:'c'});await tick();assert.match(activeProd.node('#cut-preview').innerHTML,/2027 cap after cut/);assert.doesNotMatch(activeProd.node('#cut-preview').innerHTML,/fictional/);
  const unapproved=screen({production:true,session:prodSession,hash:'#pool',account:{...lockedAccount,dataReady:true,launchOpen:true,availableTeams:[1],teams:sampleSnapshot.teams}});await tick();assert.match(unapproved.node('#view').innerHTML,/Choose your franchise/);assert.equal(unapproved.requests.length,0);assert.deepEqual(unapproved.rpcCalls.map(c=>c.name),['spike_account_state']);
  console.log('PASS: production has no demo fallback or anonymous requests; staged commissioner read-only, wrong environment rejected, signed-out state cleared, approved membership required.');
  const live=screen({emailEnabled:false});await tick();
  assert.equal(live.requests.length,1);
  assert.match(live.requests[0].url,/\.supabase\.co\/rest\/v1\/rpc\/spike_league_snapshot$/);
  assert.match(live.requests[0].options.headers.apikey,/^sb_publishable_/);
  assert.equal(live.requests[0].options.headers.Authorization,undefined);
  assert.match(live.node('#source-footer').textContent,/Connected to Supabase/);
  assert.ok(live.node('#view').innerHTML.includes(testSnapshot.teams[0].name.replaceAll('&','&amp;')));
  const summary=testSnapshot.summaries.find(s=>s.teamId===testSnapshot.teams[0].id&&s.year===testSnapshot.openYear);
  const money=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:summary.space%100===0?0:2,maximumFractionDigits:2}).format(summary.space/100);
  assert.ok(live.node('#view').innerHTML.includes(money),'server budget rendered');
  assert.doesNotMatch(live.node('#view').innerHTML,/Discretionary/);
  assert.match(live.node('#view').innerHTML,/Draft readiness requires at least \$1 per open auction spot/);
  live.route('#teams/'+testSnapshot.teams[0].id);assert.match(live.node('#view').innerHTML,/Contract roster/);assert.match(live.node('#view').innerHTML,/Open auction spots/);assert.doesNotMatch(live.node('#view').innerHTML,/Discretionary/);assert.doesNotMatch(live.node('#view').innerHTML,/data-cut=/);
  live.route('#pool');assert.match(live.node('#pool-results').innerHTML,/Auction inventory/);
  live.route('#my-team');assert.match(live.node('#view').innerHTML,/Continue with Discord/);assert.doesNotMatch(live.node('#view').innerHTML,/data-cut=|email-signin|Send verification code/);
  await assert.rejects(live.window.leagueAuth.email('manager@example.invalid'),/not enabled/);assert.equal(live.authCalls.length,0);
  live.click({auth:'discord'});await tick();assert.equal(live.authCalls[0].provider,'discord');assert.match(live.authCalls[0].options.redirectTo,/github\.io\/unbenanter\/prototype\/$/);
  live.route('#commissioner');assert.doesNotMatch(live.node('#view').innerHTML,/data-export|data-reset/);
  const session={user:{id:'test',email:'test@example.invalid'}};
  const invited=screen({hash:''});await tick();assert.match(invited.node('#view').innerHTML,/Sign in to your league/);assert.match(invited.node('#view').innerHTML,/Send verification code/);assert.equal(invited.node('#commissioner-nav').hidden,true);
  invited.submit('email-signin',{email:'manager@example.invalid'});await tick();assert.match(invited.node('#view').innerHTML,/Check your email/);assert.match(invited.node('#view').innerHTML,/manager@example.invalid/);assert.match(invited.node('#view').innerHTML,/autocomplete="one-time-code"/);assert.equal(invited.authCalls[0].email,'manager@example.invalid');assert.equal(invited.authCalls[0].options.shouldCreateUser,true);assert.equal(invited.rpcCalls.length,0);
  invited.route('#pool');invited.route('#my-team');assert.match(invited.node('#view').innerHTML,/Check your email/);invited.click({auth:'email-resend'});await tick();assert.equal(invited.authCalls.length,2);invited.click({auth:'email-change'});assert.match(invited.node('#view').innerHTML,/Sign in to your league/);
  invited.submit('email-verify',{code:'012345'});await tick();assert.match(invited.node('#view').innerHTML,/Request a verification code first/);assert.equal(invited.authCalls.length,2);
  invited.submit('email-signin',{email:'new-manager@example.invalid'});await tick();invited.submit('email-verify',{code:'123'});await tick();assert.match(invited.node('#view').innerHTML,/six-digit/);assert.equal(invited.authCalls.length,3);
  invited.submit('email-verify',{code:'999999'});await tick();assert.match(invited.node('#view').innerHTML,/Invalid or expired/);assert.match(invited.node('#view').innerHTML,/Check your email/);assert.equal(invited.rpcCalls.length,0);
  invited.submit('email-verify',{code:'012345'});await tick();assert.equal(invited.authCalls.at(-1).email,'new-manager@example.invalid');assert.equal(invited.authCalls.at(-1).token,'012345');assert.equal(invited.authCalls.at(-1).type,'email');assert.match(invited.node('#view').innerHTML,/Choose your franchise/);assert.ok(invited.rpcCalls.some(c=>c.name==='spike_account_state'));
  const emailFail=screen({hash:'#my-team',emailEnabled:true,emailError:'Email rate limit reached'});await tick();emailFail.submit('email-signin',{email:'manager@example.invalid'});await tick();assert.match(emailFail.node('#view').innerHTML,/Email rate limit reached/);assert.doesNotMatch(emailFail.node('#view').innerHTML,/Check your email/);
  const expired=screen({hash:'#my-team',query:'error=access_denied&error_code=otp_expired'});await tick();assert.match(expired.node('#view').innerHTML,/has expired/);
  for(const production of [false,true]){
    const missing=screen({production,emailEnabled:false,query:'error=server_error&error_code=unexpected_failure&error_description=Error+getting+user+email+from+external+provider'});await tick();assert.match(missing.node('#view').innerHTML,/Discord did not provide your email address/);assert.match(missing.node('#view').innerHTML,/Start a new Discord sign-in/);assert.doesNotMatch(missing.node('#view').innerHTML,/Discord account with a verified email address/);assert.doesNotMatch(missing.node('#view').innerHTML,/Send verification code|Alternatively, sign in using your email/);
    const fallback=screen({production,emailEnabled:true,query:'error=server_error&error_code=unexpected_failure&error_description=Error+getting+user+email+from+external+provider'});await tick();assert.match(fallback.node('#view').innerHTML,/Discord did not provide your email address/);assert.match(fallback.node('#view').innerHTML,/Alternatively, sign in using your email address below/);assert.match(fallback.node('#view').innerHTML,/Send verification code/);
    const fragment=screen({production,hash:'#error=server_error&error_code=email_address_not_provided'});await tick();assert.match(fragment.node('#view').innerHTML,/Discord did not provide your email address/);
    const unrelated=screen({production,query:'error=server_error&error_code=unexpected_failure&error_description=Other+failure'});await tick();assert.match(unrelated.node('#view').innerHTML,/Sign-in could not be completed/);assert.doesNotMatch(unrelated.node('#view').innerHTML,/Discord did not provide/);
  }
  const claimant=screen({session,hash:'#my-team',snapshot:sampleSnapshot});await tick();assert.match(claimant.node('#view').innerHTML,/Choose your franchise/);assert.match(claimant.node('#view').innerHTML,/Other Team \(assigned or unavailable\)/);claimant.submit('claim-form',{team:'1'});assert.match(claimant.node('#view').innerHTML,/Confirm your franchise/);assert.ok(!claimant.rpcCalls.some(r=>r.name==='spike_request_franchise'));claimant.click({auth:'claim-back'});assert.match(claimant.node('#view').innerHTML,/Choose your franchise/);claimant.submit('claim-form',{team:'1'});claimant.submit('claim-confirm',{});await tick();assert.match(claimant.node('#view').innerHTML,/Awaiting commissioner approval/);assert.equal(claimant.rpcCalls.find(r=>r.name==='spike_request_franchise').params.p_team,1);assert.doesNotMatch(claimant.node('#view').innerHTML,/data-cut=/);
  const rejected=screen({session,hash:'#my-team',account:{teamId:null,isCommissioner:false,claim:{teamId:1,status:'rejected'},availableTeams:[1]}});await tick();assert.match(rejected.node('#view').innerHTML,/last request was declined/);
  const pending=screen({session,hash:'#my-team',account:{teamId:null,isCommissioner:false,claim:{teamId:1,status:'pending'},availableTeams:[1]}});await tick();
  assert.match(pending.node('#view').innerHTML,/Pending:/);assert.doesNotMatch(pending.node('#view').innerHTML,/data-cut=/);
  assert.equal(pending.rpcCalls[0].name,'spike_account_state');pending.route('#commissioner');assert.doesNotMatch(pending.node('#view').innerHTML,/data-review=/);
  const manager=screen({session,hash:'#my-team',account:{teamId:1,isCommissioner:false,claim:{teamId:1,status:'approved'},availableTeams:[]}});await tick();
  const returning=screen({session,hash:'',account:{teamId:1,isCommissioner:false,claim:{teamId:1,status:'approved'},availableTeams:[]}});await tick();assert.match(returning.node('#view').innerHTML,/Projected auction budget/);assert.match(returning.node('#view').innerHTML,/class="roster-table responsive-table"/);assert.doesNotMatch(returning.node('#view').innerHTML,/Choose your franchise/);assert.equal(returning.node('#commissioner-nav').hidden,true);
  assert.match(manager.node('#view').innerHTML,/Manager view/);assert.match(manager.node('#view').innerHTML,/data-cut=/);manager.route('#teams/1');assert.doesNotMatch(manager.node('#view').innerHTML,/data-cut=/);
  const cutPlan={revision:0,effective_year:2027,budget_year:2027,budget_before:{available_cents:18300,vacancies:18,ready:true},budget_after:{available_cents:19150,vacancies:19,ready:true},changes:[{year:2027,before_cents:1700,after_cents:850}],relinquishes_option:false};
  const cutSnapshot={...sampleSnapshot,contracts:sampleSnapshot.contracts.map(c=>({...c,releaseYear:null}))};
  const cutOwner=screen({session,hash:'#my-team',account:{teamId:1,isCommissioner:false},snapshot:cutSnapshot,cutPlan});await tick();cutOwner.click({cut:'c'});await tick();assert.match(cutOwner.node('#cut-preview').innerHTML,/enters the upcoming auction pool/);assert.match(cutOwner.node('#cut-preview').innerHTML,/Dead cap after/);cutOwner.node('#cut-dialog').returnValue='cancel';cutOwner.node('#cut-dialog').events.close();await tick();assert.ok(!cutOwner.rpcCalls.some(r=>r.name==='spike_confirm_cut'));cutOwner.click({cut:'c'});await tick();cutOwner.node('#cut-dialog').returnValue='confirm';cutOwner.node('#cut-dialog').events.close();await tick();assert.match(cutOwner.node('#view').innerHTML,/Database Player cut recorded/);assert.match(cutOwner.node('#view').innerHTML,/\$191.50/);
  const stale=screen({session,hash:'#my-team',account:{teamId:1,isCommissioner:false},snapshot:cutSnapshot,cutPlan,cutError:'Preview is stale; refresh before confirming'});await tick();stale.click({cut:'c'});await tick();stale.node('#cut-dialog').returnValue='confirm';stale.node('#cut-dialog').events.close();await tick();assert.match(stale.node('#view').innerHTML,/Preview is stale/);assert.doesNotMatch(stale.node('#view').innerHTML,/Database Player cut recorded/);
  const afterTrade={openYear:2027,revision:3,snapshotAt:'2027-08-24T18:00:00Z',seasonCapCents:20000,requiredSlots:19,
    seasons:[{year:2027,phase:'draft_locked',capCents:20000,requiredSlots:19},{year:2028,phase:'planned',capCents:20000,requiredSlots:19}],
    teams:[{id:1,name:'Acquiring',initials:'AC',color:'#4678a5'},{id:2,name:'Previous owner',initials:'PO',color:'#4678a5'}],
    directory:[{id:'moved',name:'Traded Player',position:'WR'}],contracts:[{id:'moved-contract',playerId:'moved',teamId:1,startYear:2026,endYear:2028,salaryCents:1700,releaseYear:null,optionYear:null}],
    obligations:[{contractId:'moved-contract',playerId:'moved',teamId:2,year:2027,kind:'salary',cents:1700,committed:true},{contractId:'moved-contract',playerId:'moved',teamId:1,year:2028,kind:'salary',cents:1700,committed:false}],
    summaries:[...[1,2].flatMap(teamId=>[2027,2028].map(year=>({teamId,year,salary:0,dead:0,total:0,count:0,space:20000,slots:19,minimum:1900,discretionary:18100,ready:true})))],activity:[]};
  const acquirer=screen({snapshot:afterTrade,session,hash:'#my-team',account:{teamId:1,isCommissioner:false,claim:{teamId:1,status:'approved'},availableTeams:[]}});await tick();
  assert.match(acquirer.node('#view').innerHTML,/Future contract rights/);assert.match(acquirer.node('#view').innerHTML,/data-cut="moved-contract"/);
  const priorOwner=screen({snapshot:afterTrade,session,hash:'#my-team',account:{teamId:2,isCommissioner:false,claim:{teamId:2,status:'approved'},availableTeams:[]}});await tick();
  assert.match(priorOwner.node('#view').innerHTML,/Rights transferred/);assert.doesNotMatch(priorOwner.node('#view').innerHTML,/data-cut="moved-contract"/);
  const noEmail=screen({production:true,session:{user:{id:'discord-only'}},hash:'#my-team',account:{production:true,dataReady:true,launchOpen:true,canReadLeague:false,teamId:null,isCommissioner:false,availableTeams:[1],teams:sampleSnapshot.teams,discordId:'123456789012345678',discordName:'phone-only-fixture'}});await tick();
  assert.match(noEmail.node('#view').innerHTML,/Discord: phone-only-fixture/);assert.match(noEmail.node('#view').innerHTML,/Choose your franchise/);assert.doesNotMatch(noEmail.node('#view').innerHTML,/Account unavailable/);
  const comm=screen({session,hash:'#commissioner',account:{teamId:null,isCommissioner:true,claim:null,availableTeams:[1]},claimList:[{userId:'test',teamId:1,email:'claimant@example.invalid'},{userId:'discord',teamId:2,discordId:'123456789012345678',discordName:'<fixture>'}],adminEventList:[{id:'event',action:'cut',players:'Example',date:'2026-12-21T18:00:00Z'}],adminPlan:{effective_year:2027,revision:0,first_open:2027,contracts:[],budgets:[]}});await tick();
  assert.equal(comm.node('#commissioner-nav').hidden,false);
  assert.match(comm.node('#view').innerHTML,/data-review="approve"/);assert.match(comm.node('#view').innerHTML,/claimant@example.invalid/);assert.match(comm.node('#view').innerHTML,/Discord: &lt;fixture&gt; · ID 123456789012345678/);assert.equal(comm.rpcCalls[1].name,'spike_list_franchise_claims');
  assert.match(comm.node('#view').innerHTML,/Record trade/);assert.match(comm.node('#view').innerHTML,/Correct a recorded action/);
  comm.submit('trade-form',{'team-a':'1','team-b':'2','send-a':['c'],'send-b':[]});await tick();
  const trade=comm.rpcCalls.find(r=>r.name==='spike_preview_admin');assert.equal(trade.params.p_action,'trade');assert.equal(trade.params.p_input.moves[0].to_team_id,2);assert.equal(comm.node('#cut-dialog').open,true);
  comm.node('#cut-dialog').returnValue='confirm';comm.node('#cut-dialog').events.close();await tick();
  assert.ok(comm.rpcCalls.some(r=>r.name==='spike_confirm_admin'&&r.params.p_first_open===2027));
  comm.submit('correction-form',{event:'event',reason:'Incorrect cut'});await tick();
  assert.ok(comm.rpcCalls.some(r=>r.name==='spike_preview_admin'&&r.params.p_action==='correction'&&r.params.p_input.reason==='Incorrect cut'));
  comm.node('#cut-dialog').returnValue='cancel';comm.node('#cut-dialog').events.close();await tick();
  assert.equal(comm.rpcCalls.filter(r=>r.name==='spike_confirm_admin').length,1,'cancel does not write');
  const seasonAdmin=screen({session,hash:'#commissioner',account:{isCommissioner:true},seasonPlan:{year:2027,revision:0,after:{auction_at:'2027-08-30T03:59:00Z',cutoff_at:'2027-08-16T04:00:00Z',assignment_cutoff_at:'2027-09-06T04:00:00Z'}}});await tick();
  assert.match(seasonAdmin.node('#view').innerHTML,/Roster lock \(14 days before\)/);
  seasonAdmin.submit('schedule-form',{'auction-date':'2027-08-29'});await tick();
  assert.match(seasonAdmin.node('#cut-preview').innerHTML,/Aug 15, 2027/);
  assert.equal(seasonAdmin.rpcCalls.find(r=>r.name==='spike_preview_season').params.p_input.auction_date,'2027-08-29');
  seasonAdmin.node('#cut-dialog').returnValue='cancel';seasonAdmin.node('#cut-dialog').events.close();await tick();
  assert.ok(!seasonAdmin.rpcCalls.some(r=>r.name==='spike_confirm_season'));
  seasonAdmin.submit('schedule-form',{'auction-date':'2027-08-29'});await tick();
  seasonAdmin.node('#cut-dialog').returnValue='confirm';seasonAdmin.node('#cut-dialog').events.close();await tick();
  assert.ok(seasonAdmin.rpcCalls.some(r=>r.name==='spike_confirm_season'));
  const lockedAdmin=screen({session,hash:'#commissioner',account:{isCommissioner:true},snapshot:{...afterTrade,seasons:[{...afterTrade.seasons[0],lockPending:true},afterTrade.seasons[1]]}});await tick();
  assert.match(lockedAdmin.node('#view').innerHTML,/Trade entry is frozen/);
  assert.match(lockedAdmin.node('#view').innerHTML,/Record due roster lock/);
  assert.doesNotMatch(lockedAdmin.node('#view').innerHTML,/id="trade-form"/);
  const archive={directory:afterTrade.directory,contracts:afterTrade.contracts,obligations:afterTrade.obligations.filter(o=>o.year===2027),summaries:afterTrade.summaries.filter(o=>o.year===2027)};
  const rolled=screen({snapshot:{...afterTrade,openYear:2028,seasons:[{...afterTrade.seasons[0],phase:'closed',closedAt:'2028-01-01T05:00:00Z',archive}, {...afterTrade.seasons[1],phase:'offseason_open'}],summaries:afterTrade.summaries.filter(o=>o.year===2028),obligations:afterTrade.obligations.filter(o=>o.year===2028)}});await tick();
  assert.match(rolled.node('#view').innerHTML,/2028 league overview/);
  rolled.changeYear(2027);assert.match(rolled.node('#view').innerHTML,/Final cap ledger/);
  rolled.route('#teams/2');assert.match(rolled.node('#view').innerHTML,/Traded Player/);assert.doesNotMatch(rolled.node('#view').innerHTML,/data-cut=/);
  const pendingSnapshot={...testSnapshot,openYear:2027,revision:9,snapshotAt:'2027-08-30T10:00:00Z',
    seasons:[{year:2027,phase:'active',capCents:20000,requiredSlots:19,auctionFinalizedAt:'2027-08-29T23:00:00Z',assignmentCutoffAt:'2027-09-06T04:00:00Z'}],
    teams:[{id:1,name:'Database Example',initials:'DE',color:'#4678a5'},{id:2,name:'Other Team',initials:'OT',color:'#4678a5'}],
    directory:[{id:'rookie',name:'Rookie Example',position:'WR'},{id:'vet',name:'Veteran Example',position:'QB'},{id:'other',name:'Other Award',position:'RB'}],
    contracts:[{id:'rookie-contract',playerId:'rookie',teamId:1,startYear:2027,endYear:2027,salaryCents:1000,auctionAward:true,rookie:true,termPending:true,termEditable:true},
      {id:'vet-contract',playerId:'vet',teamId:1,startYear:2027,endYear:2028,salaryCents:2000,auctionAward:true,rookie:false,termPending:false,termEditable:true},
      {id:'other-contract',playerId:'other',teamId:2,startYear:2027,endYear:2027,salaryCents:1000,auctionAward:true,termPending:true,termEditable:true}],
    obligations:[{contractId:'rookie-contract',playerId:'rookie',teamId:1,year:2027,kind:'salary',cents:1000,committed:true},{contractId:'vet-contract',playerId:'vet',teamId:1,year:2027,kind:'salary',cents:2000,committed:true},
      {contractId:'other-contract',playerId:'other',teamId:2,year:2027,kind:'salary',cents:1000,committed:true}],
    summaries:[{teamId:1,year:2027,salary:3000,dead:0,total:3000,count:2,space:17000,slots:17,minimum:1700,discretionary:15300,ready:true},{teamId:2,year:2027,salary:1000,dead:0,total:1000,count:1,space:19000,slots:18,minimum:1800,discretionary:17200,ready:true}],
    activity:[]};
  const owner=screen({session,hash:'#my-team',snapshot:pendingSnapshot,account:{teamId:1,isCommissioner:false}});await tick();
  assert.match(owner.node('#view').innerHTML,/Assign new contracts/);
  assert.match(owner.node('#view').innerHTML,/Contract term: Rookie Example/);
  assert.match(owner.node('#view').innerHTML,/Contract term: Veteran Example/);
  assert.doesNotMatch(owner.node('#view').innerHTML,/Contract term: Other Award/);
  assert.match(owner.node('#view').innerHTML,/2028 projected cap space/);
  owner.submit('term-form',{'term-rookie-contract':'3','term-vet-contract':'1','term-other-contract':'3'});await tick();
  const saved=owner.rpcCalls.find(r=>r.name==='spike_save_terms');
  assert.ok(saved);assert.equal(saved.params.p_revision,9);assert.equal(JSON.stringify(saved.params.p_choices),JSON.stringify([{contract_id:'rookie-contract',term:3},{contract_id:'vet-contract',term:1}]));
  owner.route('#teams/1');assert.doesNotMatch(owner.node('#view').innerHTML,/id="term-form"/);
  const termAdmin=screen({session,hash:'#commissioner',snapshot:pendingSnapshot,account:{isCommissioner:true}});await tick();
  assert.match(termAdmin.node('#view').innerHTML,/Contract assignment progress/);
  assert.match(termAdmin.node('#view').innerHTML,/2 unassigned/);
  const lockedTerms=screen({session,hash:'#my-team',snapshot:{...pendingSnapshot,contracts:pendingSnapshot.contracts.map(c=>({...c,termEditable:false,termDefaulted:c.termPending,termPending:false}))},account:{teamId:1,isCommissioner:false}});await tick();
  assert.match(lockedTerms.node('#view').innerHTML,/Defaulted to 1 year/);assert.doesNotMatch(lockedTerms.node('#view').innerHTML,/Save contract terms/);
  const rehearsal=screen({mode:'demo&terms=1',hash:'#my-team'});await tick();
  assert.match(rehearsal.node('#view').innerHTML,/Assign new contracts/);assert.match(rehearsal.node('#view').innerHTML,/7 unassigned/);
  rehearsal.submit('term-form',{'term-term-demo-0':'3'});await tick();
  assert.match(rehearsal.node('#view').innerHTML,/6 unassigned/);
  assert.match(rehearsal.node('#view').innerHTML,/Saved.*editable/);assert.equal(rehearsal.rpcCalls.length,0);
  rehearsal.submit('term-form',{'term-term-demo-0':'1'});await tick();
  assert.match(rehearsal.node('#view').innerHTML,/6 unassigned/);
  const auctionAdmin=screen({session,hash:'#commissioner',account:{isCommissioner:true},auctionPlan:{year:2027,revision:0,new_count:1,keeper_count:0,issues:['Other Team: missing awards'],teams:[{team_id:1,vacancies:18,awards:1,budget_cents:18300,spent_cents:100,remaining_cents:18200}],can_finalize:false,rehearsal:true,terms_pending:true,confirmed_complete:false}});await tick();
  assert.match(auctionAdmin.node('#view').innerHTML,/Fetch Sleeper results/);
  auctionAdmin.submit('manual-import-form',{'draft-ref':'fixture','manual-text':'pick_no\tplayer_id\troster_id\tbid\tkeeper\trookie\n1\tp\t1\t1\tno\tyes'});await tick();
  assert.match(auctionAdmin.node('#view').innerHTML,/Review awards/);
  auctionAdmin.submit('auction-review-form',{'roster-1':'1','rookie-0':'on'});await tick();
  assert.equal(auctionAdmin.rpcCalls.find(r=>r.name==='spike_preview_auction').params.p_input.picks[0].amount_cents,100);
  assert.match(auctionAdmin.node('#cut-preview').innerHTML,/blocking discrepancies/);
  assert.equal(auctionAdmin.node('#confirm-cut').disabled,true);
  auctionAdmin.node('#cut-dialog').returnValue='confirm';auctionAdmin.node('#cut-dialog').events.close();await tick();
  assert.ok(!auctionAdmin.rpcCalls.some(r=>r.name==='spike_confirm_auction'),'blocked even if confirmation event is forged');
  const auctionCommit=screen({session,hash:'#commissioner',account:{isCommissioner:true},auctionPlan:{year:2027,revision:0,new_count:1,keeper_count:0,issues:[],teams:[],can_finalize:true,rehearsal:false,terms_pending:true,confirmed_complete:true}});await tick();
  auctionCommit.submit('manual-import-form',{'draft-ref':'fixture2','manual-text':'pick_no\tplayer_id\troster_id\tbid\tkeeper\trookie\n1\tp\t1\t1\tno\tyes'});await tick();
  auctionCommit.submit('auction-review-form',{'roster-1':'1','rookie-0':'on','auction-reviewed':'on'});await tick();
  auctionCommit.node('#cut-dialog').returnValue='confirm';auctionCommit.node('#cut-dialog').events.close();await tick();
  assert.ok(auctionCommit.rpcCalls.some(r=>r.name==='spike_confirm_auction'));
  manager.route('#commissioner');assert.doesNotMatch(manager.node('#view').innerHTML,/trade-form|correction-form/);
  if(testSnapshot.seasons.length>1){live.route('#overview');live.changeYear(testSnapshot.seasons[1].year);assert.ok(live.node('#view').innerHTML.includes(testSnapshot.seasons[1].year+' league overview'));}
  const failure=screen({fetchError:true});await tick();assert.match(failure.node('#view').innerHTML,/HTTP 503/);assert.doesNotMatch(failure.node('#view').innerHTML,/Fourth &amp; Long/);
  const demo=screen({mode:'demo',hash:'#my-team'});assert.equal(demo.requests.length,0);assert.match(demo.node('#view').innerHTML,/data-cut=/);
  demo.click({cut:demo.window.demoFixtures.contracts[0].id});assert.equal(demo.node('#cut-dialog').open,true);
  assert.match(demo.node('#cut-preview').innerHTML,/Available cap before cut/);assert.match(demo.node('#cut-preview').innerHTML,/Available cap after cut/);assert.doesNotMatch(demo.node('#cut-preview').innerHTML,/Discretionary/);
  demo.node('#cut-dialog').returnValue='confirm';demo.node('#cut-dialog').events.close();assert.match(demo.node('#toast').textContent,/Simulated cut recorded/);
  const reviewData=structuredClone(demo.window.demoFixtures);reviewData.reviewOnly=true;reviewData.sourceDate='2026-12-23';reviewData.directory[0].priorBidCents=5000;
  const review=screen({mode:'database',hash:'#my-team',reviewData});assert.equal(review.requests.length,0);assert.equal(review.rpcCalls.length,0);assert.match(review.node('#view').innerHTML,/Private offseason preview/);assert.doesNotMatch(review.node('#view').innerHTML,/data-cut=/);review.click({cut:reviewData.contracts[0].id});assert.ok(!review.node('#cut-dialog').open);review.route('#commissioner');assert.match(review.node('#view').innerHTML,/Private review only/);review.route('#rules');assert.match(review.node('#view').innerHTML,/14 days before the auction/);review.route('#pool');assert.match(review.node('#pool-results').innerHTML,/2026 bid/);assert.match(review.node('#view').innerHTML,/Sort players/);assert.equal(review.requests.length,0);
  const staged={reviewOnly:true,sourceDate:'2026-12-23',openYear:2027,seasonCapCents:20000,requiredSlots:19,demoTeamId:1,teams:[{id:1,name:'Review Franchise',initials:'RF',color:'#4678a5'}],seasons:[{year:2027,phase:'offseason_open'}],directory:[{id:'hold',name:'Continuing Player',position:'QB',birthDate:'2000-09-01'},{id:'exp',name:'Expired One Year',position:'RB',birthDate:'2002-09-02',priorStatus:'2026 deal expired',priorBidCents:4500},{id:'rent',name:'Waiver Rental',position:'WR',priorStatus:'2026 rental'}],contracts:[{id:'keep',playerId:'hold',teamId:1,startYear:2026,endYear:2027,salaryCents:2500,releaseYear:null,optionYear:null}],charges:[],activity:[]};
  const hosted=screen({mode:'review',session,reviewSnapshot:staged,hash:'#my-team'});await tick();assert.equal(hosted.requests.length,0);assert.deepEqual(hosted.rpcCalls.map(x=>x.name),['spike_offseason_review']);assert.match(hosted.node('#view').innerHTML,/Continuing Player/);assert.match(hosted.node('#view').innerHTML,/Age 27 on September 1, 2027/);assert.doesNotMatch(hosted.node('#view').innerHTML,/Expired One Year|Waiver Rental|data-cut=/);assert.match(hosted.node('#view').innerHTML,/\$175/);hosted.route('#pool');assert.match(hosted.node('#pool-results').innerHTML,/Expired One Year/);assert.match(hosted.node('#pool-results').innerHTML,/Waiver Rental/);assert.doesNotMatch(hosted.node('#pool-results').innerHTML,/Continuing Player|Review Franchise/);assert.match(hosted.node('#pool-results').innerHTML,/2026 deal expired|2026 rental/);
  assert.doesNotMatch(hosted.node('#pool-results').innerHTML,/Contract holder/,'available-only table omits meaningless contract fields');
  assert.match(hosted.node('#pool-results').innerHTML,/responsive-table/);
  hosted.search('Continuing Player');assert.match(hosted.node('#pool-results').innerHTML,/No available matches/);assert.match(hosted.node('#pool-results').innerHTML,/Continuing Player/);assert.match(hosted.node('#pool-results').innerHTML,/Review Franchise/);assert.match(hosted.node('#pool-results').innerHTML,/Through 2027/);assert.match(hosted.node('#pool-results').innerHTML,/\$25/);
  hosted.search('Waiver Rental');assert.match(hosted.node('#pool-results').innerHTML,/Waiver Rental/);assert.doesNotMatch(hosted.node('#pool-results').innerHTML,/class="player-age"/);assert.doesNotMatch(hosted.node('#pool-results').innerHTML,/Continuing Player/);hosted.click({},['data-pool-reset']);assert.match(hosted.node('#pool-results').innerHTML,/Expired One Year/);
  // Position pills filter the same inventory as the previous select, preserving search/status.
  assert.match(hosted.node('#view').innerHTML,/role="group" aria-label="Filter position"/);
  assert.match(hosted.node('#view').innerHTML,/data-pool-position="all" aria-pressed="true"/);
  assert.equal((hosted.node('#view').innerHTML.match(/data-pool-position=/g)||[]).length,7);
  hosted.click({poolPosition:'WR'});assert.match(hosted.node('#pool-results').innerHTML,/Waiver Rental/);assert.doesNotMatch(hosted.node('#pool-results').innerHTML,/Expired One Year/);
  hosted.click({poolPosition:'TE'});assert.match(hosted.node('#pool-results').innerHTML,/No players match/);
   hosted.search('Expired One Year');assert.match(hosted.node('#pool-results').innerHTML,/1 match outside your current filters/);assert.match(hosted.node('#pool-results').innerHTML,/Show all matches/);hosted.click({},['data-pool-broaden']);assert.match(hosted.node('#pool-results').innerHTML,/Expired One Year/);assert.match(hosted.node('#pool-results').innerHTML,/Age 24 on September 1, 2027/);hosted.click({},['data-pool-reset']);
  hosted.click({poolPosition:'all'});assert.match(hosted.node('#pool-results').innerHTML,/Expired One Year/);
  hosted.click({poolPosition:'WR'});hosted.click({},['data-pool-reset']);assert.match(hosted.node('#view').innerHTML,/data-pool-position="all" aria-pressed="true"/);
  assert.match(hosted.node('#pool-results').innerHTML,/Awaiting 2027 values/);
  assert.doesNotMatch(hosted.node('#pool-results').innerHTML,/data-pool-sort="projection"/);
  // Synthetic values deliberately differ from historical bids to verify sorting and zero/missing handling.
  const projected={...staged,directory:[...staged.directory,{id:'unrated',name:'Unrated Player',position:'TE'}],auctionValues:{2027:{source:'FantasyPros',season:2027,scoring:'HALF',budgetCents:20000,teamCount:12,asOf:'2027-05-01',valuesCents:{exp:0,rent:3000,hold:4200}}}};
  const valuePage=screen({mode:'review',session,reviewSnapshot:projected,hash:'#pool'});await tick();
  const valueTable=valuePage.node('#pool-results').innerHTML;
  assert.match(valuePage.node('#pool-results').innerHTML,/Updated 2027-05-01/);
  assert.match(valuePage.node('#view').innerHTML,/2027 value &darr;/);
  assert.match(valueTable,/data-pool-sort="projection"/);assert.match(valueTable,/2026 bid/);
  assert.ok(valueTable.indexOf('Waiver Rental')<valueTable.indexOf('Expired One Year')&&valueTable.indexOf('Expired One Year')<valueTable.indexOf('Unrated Player'),'default sort: projected value, including zero, then missing values');
  assert.match(valueTable,/\$30/);assert.match(valueTable,/\$0/);assert.match(valueTable,/Not rated/);
  valuePage.search('Continuing Player');assert.match(valuePage.node('#pool-results').innerHTML,/\$42/);assert.match(valuePage.node('#pool-results').innerHTML,/\$25/);
  const wrongYear={...projected,auctionValues:{2027:{...projected.auctionValues[2027],season:2026}}};
  const staleValues=screen({mode:'review',session,reviewSnapshot:wrongYear,hash:'#pool'});await tick();
  assert.match(staleValues.node('#pool-results').innerHTML,/Awaiting 2027 values/);assert.doesNotMatch(staleValues.node('#pool-results').innerHTML,/data-pool-sort="projection"/);
  assert.equal(hosted.node('#commissioner-nav').hidden,true);
  const denied=screen({mode:'review',session,hash:'#overview'});await tick();assert.match(denied.node('#view').innerHTML,/Commissioner sign-in required/);assert.doesNotMatch(denied.node('#view').innerHTML,/Review Franchise|Fourth &amp; Long/);assert.equal(denied.requests.length,0);
  const signedOut=screen({mode:'review',hash:'#overview'});await tick();assert.equal(signedOut.rpcCalls.length,0);assert.match(signedOut.node('#view').innerHTML,/Sign in with your existing commissioner/);
  console.log('PASS: database projection, guarded routes, season navigation, authenticated trade/correction previews and confirmation, future rights, cancellation, HTTP request shape, explicit failure, offline cut, owner term assignment and revision, deadline defaults, commissioner progress, offline term rehearsal, private read-only review, rules and auction sorting');
})().catch(error=>{console.error(error);process.exitCode=1;});
