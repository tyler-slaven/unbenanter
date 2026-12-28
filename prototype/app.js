(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const production=window.leagueEnvironment?.production===true;
  const emailEnabled=window.leagueEnvironment?.emailEnabled===true;
  const base = production?{openYear:2027,seasonCapCents:20000,requiredSlots:19,teams:[],directory:[],contracts:[],charges:[],obligations:[],summaries:[],activity:[],seasons:[],demoTeamId:null}:window.demoFixtures;
  const returnKey=production?'unbenannter-prod-return':'unbenannter-return';
  const params=new URLSearchParams(location.search),mode=params.get('mode');
  const hostedReview=!production&&mode==='review';
  const reviewOnly=!production&&(base.reviewOnly===true||hostedReview);
  const connected = production||!reviewOnly&&(mode === 'database' || (mode !== 'demo' && location.protocol !== 'file:'));
  const state = {year:connected?null:2027,team:reviewOnly?base.demoTeamId:1,sort:'team',ascending:true,poolStatus:'available',rosterSort:'position',position:'all',poolSort:'auto',nflOnly:false,query:'',page:1,preview:null};
  const positions=['QB','RB','WR','TE','K','DEF'];
  const positionRank=p=>positions.includes(p)?positions.indexOf(p):positions.length;
  const termsRehearsal=!reviewOnly&&!connected&&params.get('terms')==='1';
  function demoCopy(){
    const copy=structuredClone(base);
    if(termsRehearsal){
      copy.seasons=[{year:copy.openYear,phase:'active',capCents:copy.seasonCapCents,requiredSlots:copy.requiredSlots,auctionFinalizedAt:'2027-08-29T23:00:00Z',assignmentCutoffAt:'2027-09-06T04:00:00Z'}];
      const available=copy.directory.filter(p=>!copy.contracts.some(c=>c.playerId===p.id));
      available.slice(0,7).forEach((p,i)=>copy.contracts.push({id:'term-demo-'+i,playerId:p.id,teamId:copy.demoTeamId,startYear:copy.openYear,endYear:copy.openYear,salaryCents:[1200,900,600,400,300,200,100][i],auctionAward:true,rookie:i%2===0,termEditable:true,termPending:true,optionYear:null,releaseYear:null}));
    }
    return copy;
  }
  let data = demoCopy(), toastTimer, loadState=production?'waiting':connected||hostedReview?'loading':'ready', loadError='', loadSequence=0;
  let authStatus=connected?'loading':'signed-out', authError='', account=null, accountEmail='', claims=[], adminEvents=[], authSequence=0, authBusy=false, cutBusy=false;
  const auth=window.leagueAuth;
  let emailInput='', emailSent='', claimDraft=null, moreOpen=false;
  let callbackError=readCallbackError();
  function readCallbackError(){
    const hashParams=new URLSearchParams(location.hash.slice(1));
    const code=params.get('error_code')||hashParams.get('error_code');
    const description=params.get('error_description')||hashParams.get('error_description')||'';
    if(!code&&!params.has('error')&&!hashParams.has('error'))return '';
    if(code==='email_address_not_provided'||description.toLowerCase().includes('error getting user email from external provider'))return 'Discord did not provide your email address. Start a new Discord sign-in in this same browser. If the problem persists, contact the commissioner.'+(emailEnabled?' Alternatively, sign in using your email address below.':'');
    if(code==='email_provider_disabled')return 'Email sign-in is not available yet. Continue with Discord instead.';
    if(code==='signup_disabled')return 'New accounts are currently disabled. Contact the commissioner if you need access.';
    if(code==='bad_oauth_state'||code==='otp_expired')return 'That sign-in link or authorization has expired. Start a new sign-in below and complete it in the same browser tab.';
    if(code==='access_denied'||params.get('error')==='access_denied')return emailEnabled?'Sign-in was canceled or denied. Try again, or use email.':'Sign-in was canceled or denied. Try Discord again.';
    return 'Sign-in could not be completed. Start a new sign-in below, or contact the commissioner.';
  }
  function dismissCallbackError(){
    callbackError='';
    // Remove only error parameters. Never remove the PKCE callback code.
    if(typeof history!=='undefined'&&typeof location.href==='string'){
      const url=new URL(location.href);for(const key of ['error','error_code','error_description'])url.searchParams.delete(key);
      if(url.hash.startsWith('#error='))url.hash='my-team';
      history.replaceState(null,'',url);
    }
  }
  const myTeamId=()=>connected?account?.teamId:data.demoTeamId;
  let playerIndex = new Map(data.directory.map(p=>[p.id,p]));
  let obligationIndex = new Map(), summaryIndex = new Map();
  const view = $('#view'), dialog=$('#cut-dialog');
  const fmt = cents => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:Math.abs(cents)%100===0?0:2,maximumFractionDigits:2}).format(cents/100);
  const esc = value => String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const player = id => seasonInfo()?.archive?.directory.find(p=>p.id===id)??playerIndex.get(id);
  const team = id => data.teams.find(t=>t.id===Number(id));
  const salaryObligation = (c,year) => seasonInfo(year)?.archive?.obligations.find(o=>o.contractId===c.id)??obligationIndex.get(`${c.id}:${year}`);
  const isSalary = (c,year,payer) => {
    if(connected){const o=salaryObligation(c,year);return o?.kind==='salary'&&(payer===undefined||o.teamId===payer);}
    return (payer===undefined||c.teamId===payer)&&year>=c.startYear&&year<=c.endYear&&(!c.releaseYear||year<c.releaseYear);
  };
  const seasonInfo = (year=state.year) => data.seasons?.find(s=>s.year===year);
  const seasonCap = () => seasonInfo()?.capCents??data.seasonCapCents;
  const canExercise = (c,year) => c.optionYear===year && !c.releaseYear;
  const money = (value,cls='') => `<span class="money ${cls}">${fmt(value)}</span>`;
  const avatar = t => `<span class="team-avatar" style="--avatar:${/^#[0-9a-f]{6}$/i.test(t.color)?t.color:'#4678a5'}">${esc(t.initials)}</span>`;
  const teamLink = t => `<a href="#teams/${t.id}" class="team-link">${avatar(t)}<span class="team-name">${esc(t.name)}${t.id===myTeamId()?`<small class="team-subtitle">Your ${connected||reviewOnly?'':'demo '}team</small>`:''}</span></a>`;
  const metric = (label,value,detail='',cls='')=>`<article class="metric"><p class="metric-label">${esc(label)}</p><p class="metric-value ${cls}">${esc(value)}</p><p class="metric-detail">${esc(detail)}</p></article>`;
  const badge = (text,type)=>`<span class="table-status status-${type}"><span class="status-dot"></span>${esc(text)}</span>`;
  const heading = (title,subtitle,extra='')=>`<div class="page-heading"><div><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></div>${extra}</div>`;
  // Football age is measured on September 1 of the selected league year.
  // Date-only arithmetic avoids timezone and birthday-boundary inconsistencies.
  function playerAge(p,year=state.year){
    const birth=p?.birthDate??playerIndex.get(p?.id)?.birthDate;
    if(!p||p.position==='DEF'||!Number.isInteger(year)||typeof birth!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(birth))return null;
    const date=new Date(birth+'T00:00:00Z');
    if(!Number.isFinite(+date)||date.toISOString().slice(0,10)!==birth)return null;
    const age=year-Number(birth.slice(0,4))-(birth.slice(5)>'09-01'?1:0);
    return age>=0&&age<=100?age:null;
  }
  function ageLabel(p){
    const age=playerAge(p);
    return age===null?'':' &middot; <span class="player-age" title="Age on September 1, '+state.year+'" aria-label="Age '+age+' on September 1, '+state.year+'">Age '+age+'</span>';
  }
  const compareAge=(a,b)=>(playerAge(a)??Infinity)-(playerAge(b)??Infinity)||a.name.localeCompare(b.name);
  const playerIdentity = p => `<div class="player-identity"><span class="player-portrait" aria-hidden="true">${p.headshot&&/^\d+$/.test(p.id)?`<img loading="lazy" decoding="async" alt="" src="https://sleepercdn.com/content/nfl/players/thumb/${p.id}.jpg">`:''}<span>${esc(p.position)}</span></span><span><strong class="player-name">${esc(p.name)}</strong><small class="player-meta"><span class="position-pill pos-${esc(p.position)}">${esc(p.position)}</span>${p.nflTeam?' · '+esc(p.nflTeam):''}${ageLabel(p)}</small></span></div>`;
  const reviewNotice = () => reviewOnly?`<div class="notice review-notice"><span><strong>Private offseason preview.</strong> Real records reconciled through ${esc(data.sourceDate)}. The 2026 season is still active. No changes can be saved here.</span></div>`:'';
  // External, season-specific benchmarks never change contract or cap calculations.
  const fantasyProsUrl='https://www.fantasypros.com/nfl/auction-values/calculator.php';
  const validValue=value=>Number.isInteger(value)&&value>=0&&value<=20000;
  function auctionValueSet(year=state.year){
    const set=data.auctionValues?.[year];
    if(!set||set.source!=='FantasyPros'||set.season!==year||set.scoring!=='HALF'||set.budgetCents!==20000||set.teamCount!==12||!/^\d{4}-\d{2}-\d{2}$/.test(set.asOf)||!set.valuesCents||typeof set.valuesCents!=='object'||Array.isArray(set.valuesCents)||!Object.values(set.valuesCents).some(validValue))return null;
    return set;
  }
  function projectionCents(p,set){
    if(!set||!Object.prototype.hasOwnProperty.call(set.valuesCents,p.id))return null;
    const value=set.valuesCents[p.id];return validValue(value)?value:null;
  }
  // Actual season-to-date, provider-standard half-PPR scoring. Never treat
  // missing players as zero or carry the same stats into a different season.
  function previousStats(year=state.year){
    const set=data.seasonStats?.[year-1]??data.previousSeasonStats;
    return set?.season===year-1&&set.scoring==='HALF'&&set.players?set:null;
  }
  function playerProduction(p,set=previousStats()){
    const row=set?.players?.[p.id];
    if(!Array.isArray(row)||!Number.isInteger(row[0])||row[0]<1||row[0]>17||!Number.isFinite(row[1]))return null;
    return {games:row[0],points:row[1],ppg:row[1]/row[0]};
  }
  const numericCompare=(a,b,ascending=false)=>a==null?b==null?0:1:b==null?-1:ascending?a-b:b-a;
  const poolSortKey=sort=>sort.replace(/-(asc|desc)$/,'');
  const poolSortAscending=sort=>['age','name'].includes(sort)||sort.endsWith('-asc');
  const poolSortValue=(key,asc)=>['age','name'].includes(key)?key+(asc?'':'-desc'):key+(asc?'-asc':'');
  const poolDefaultAscending=key=>['age','name'].includes(key);
  function poolSortMetrics(projection,history,previous){
    return [
      {key:'projection',label:state.year+' projected value',short:state.year+' value',disabled:!projection,note:'Pending'},
      {key:'bid',label:'2026 auction bid',short:'2026 bid',disabled:!previous,note:'Unavailable'},
      ...(history?[{key:'ppg',label:history.season+' points per game',short:history.season+' PPG'},{key:'points',label:history.season+' total points',short:history.season+' points'},{key:'games',label:history.season+' games played',short:history.season+' GP'}]:[]),
      {key:'age',label:'Age',short:'Age'},
      {key:'name',label:'Player name',short:'Name'},
      {key:'salary',label:'Annual salary',short:'Salary',disabled:state.poolStatus==='available',note:'Contracted players only'}
    ];
  }
  function effectivePoolSort(set,history,previous){
    const metric=poolSortMetrics(set,history,previous).find(m=>m.key===poolSortKey(state.poolSort));
    return metric&&!metric.disabled?state.poolSort:set?'projection':previous?'bid':'name';
  }
  function poolCompare(a,b,set,history,sort){
    const key=poolSortKey(sort),asc=poolSortAscending(sort);
    if(key==='projection')return numericCompare(projectionCents(a,set),projectionCents(b,set),asc)||a.name.localeCompare(b.name);
    if(['ppg','games','points'].includes(key))return numericCompare(playerProduction(a,history)?.[key],playerProduction(b,history)?.[key],asc)||a.name.localeCompare(b.name);
    if(key==='age')return numericCompare(playerAge(a),playerAge(b),asc)||a.name.localeCompare(b.name);
    if(key==='name')return asc?a.name.localeCompare(b.name):b.name.localeCompare(a.name);
    if(key==='salary')return numericCompare(a.contract?.salaryCents,b.contract?.salaryCents,asc)||a.name.localeCompare(b.name);
    return numericCompare(a.priorBidCents,b.priorBidCents,asc)||(a.searchRank??999999)-(b.searchRank??999999)||a.name.localeCompare(b.name);
  }

  function stats(id,year=state.year,source=data){
    if(connected)return summaryIndex.get(`${id}:${year}`);
    const rows=source.contracts.filter(c=>c.teamId===id&&isSalary(c,year));
    const salary=rows.reduce((a,c)=>a+c.salaryCents,0);
    const dead=source.charges.filter(c=>c.teamId===id&&c.year===year).reduce((a,c)=>a+c.cents,0);
    const total=salary+dead,space=source.seasonCapCents-total,slots=Math.max(0,source.requiredSlots-rows.length),minimum=slots*100;
    return {salary,dead,total,space,slots,minimum,discretionary:space-minimum,count:rows.length,ready:space>=minimum};
  }
  function poolRecord(p,year=state.year){
    const list=(seasonInfo(year)?.archive?.contracts??data.contracts).filter(c=>c.playerId===p.id);
    const retained=list.find(c=>isSalary(c,year));
    const pending=list.find(c=>canExercise(c,year));
    const released=list.find(c=>c.releaseYear&&c.releaseYear<=year);
    const expired=list.find(c=>c.endYear<year);
    if(retained)return {...p,availability:'retained',contract:connected?{...retained,teamId:salaryObligation(retained,year).teamId}:retained,reason:'Continuing contract'};
    if(pending)return {...p,availability:'conditional',contract:pending,reason:'Fourth-year option'};
    return {...p,availability:'available',contract:null,reason:released?'Released':expired?'Expired contract':p.priorStatus||'Uncontracted'};
  }
  function allPool(year=state.year){return seasonInfo(year)?.lockedInventory??(seasonInfo(year)?.archive?.directory??data.directory).map(p=>poolRecord(p,year));}
  function formatStatus(s){return s.ready?badge('Ready','ready'):badge(`${fmt(-s.discretionary)} short`,'shortfall');}
  function capBar(s){
    const cap=seasonCap(),sal=Math.min(100,s.salary/cap*100),dead=Math.min(100-sal,s.dead/cap*100);
    return `<div class="used-line"><span>${fmt(s.total)}</span><span class="quiet">${Math.round(s.total/cap*100)}%</span></div><div class="cap-bar ${s.total>cap?'over':''}" aria-label="Salary ${fmt(s.salary)}, dead cap ${fmt(s.dead)}"><span class="salary" style="width:${sal}%"></span><span class="dead" style="width:${dead}%"></span></div>`;
  }
  function sortButton(key,label){
    return `<button type="button" class="sort ${state.sort===key?'active':''}" data-sort="${key}">${esc(label)}${state.sort===key?` ${state.ascending?'↑':'↓'}`:''}</button>`;
  }
  function sortedTeams(){
    const list=data.teams.map(t=>({t,s:stats(t.id)}));
    const key=state.sort;
    return list.sort((a,b)=>{
      const delta=key==='team'?a.t.name.localeCompare(b.t.name):(a.s[key]-b.s[key]);
      return state.ascending?delta:-delta;
    });
  }
  const calendarDate = (value,deadline=false) => value ? new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',...(deadline?{year:'numeric',hour:'numeric',minute:'2-digit'}:{})}).format(new Date(new Date(value).getTime()-(deadline?1:0)))+(deadline?' ET':'') : 'Not scheduled';
  function overview(){
    const all=data.teams.map(t=>stats(t.id)), ready=all.filter(s=>s.ready).length;
    const avg=Math.round(all.reduce((a,s)=>a+s.space,0)/all.length);
    const pool=allPool().filter(p=>p.availability==='available').length;
    const dead=all.reduce((a,s)=>a+s.dead,0);
    const title=`${state.year} league overview`;
    const season=seasonInfo(),active=season?.phase==='active',lockLabel=(connected||reviewOnly)?calendarDate(season?.cutoffAt,true):'Aug 15, 2027 · 11:59 PM ET';
    const calendar=(connected||reviewOnly)?[calendarDate(season?.cutoffAt?new Date(new Date(season.cutoffAt).getTime()-1):null),calendarDate(season?.auctionAt),calendarDate(season?.assignmentCutoffAt?new Date(new Date(season.assignmentCutoffAt).getTime()-1):null)]:['Aug 15','Aug 29','Sep 5'];
    return heading(title,`${data.teams.length} teams · ${fmt(seasonCap())} salary cap · ${state.year===data.openYear?(season?.phase==='draft_locked'?'Roster locked':season?.phase==='active'?'Active season':'Offseason planning'):'Future projection'}`,state.year===data.openYear?`<div class="deadline"><small>Offseason roster lock</small><strong>${esc(lockLabel)}</strong></div>`:'').replace('page-heading','page-heading overview-heading')+
      `<div class="metric-grid overview-metrics">${metric(active?'Cap compliance':'Auction readiness',`${ready} / ${all.length}`,`${all.length-ready} teams need to address a shortfall`,ready===all.length?'emphasis':'')}${metric('Average cap space',fmt(avg),`Across all ${all.length} franchises`,'emphasis')}${metric(active?'Locked auction inventory':'Auction inventory',`${pool}`,active?'Snapshot at roster lock':'Projected available players')}${metric('League dead cap',fmt(dead),`${active?'Committed':'Projected'} ${state.year} charges`)}</div>
      <section class="card overview-cap"><div class="section-heading"><div><h2>League cap table</h2><p>${active?'Committed salary and remaining cap':'Retained contracts and projected auction budgets'}</p></div><div class="bar-explainer"><span><i class="swatch"></i>Salary</span><span><i class="swatch dead"></i>Dead cap</span></div></div>
      <div class="table-wrap" tabindex="0" role="region" aria-label="Scrollable league cap table"><table aria-label="League cap table"><thead><tr><th>${sortButton('team','Team')}</th><th class="number">${sortButton('count','Retained')}</th><th>${sortButton('total','Cap used')}</th><th class="number">${sortButton('space','Cap space')}</th><th class="number">${sortButton('slots','Open spots')}</th><th>${active?'Cap status':'Draft ready'}</th></tr></thead><tbody>
      ${sortedTeams().map(({t,s})=>`<tr class="${t.id===myTeamId()?'my-team-row':''}"><td>${teamLink(t)}</td><td class="number">${s.count}</td><td class="used-cell">${capBar(s)}</td><td class="number ${s.space<0?'bad':'good'}">${fmt(s.space)}</td><td class="number">${s.slots}</td><td>${formatStatus(s)}</td></tr>`).join('')}
      </tbody></table></div><div class="legend-row"><span>Draft readiness requires at least $1 per open auction spot.</span><a class="table-link" href="#pool">View auction pool →</a></div></section>
      <div class="two-columns"><section class="card"><div class="section-heading"><div><h2>Recent league activity</h2></div><a href="#activity" class="table-link">All activity →</a></div><div class="summary-content"><ul class="mini-list timeline">${data.activity.slice(0,3).map(a=>`<li><div><div class="event-title">${esc(team(a.teamId).name)} · ${esc(a.player)}</div><div class="event-time">${esc(a.date)} · ${esc(a.detail)}</div></div><span class="badge">${esc(a.action)}</span></li>`).join('')}</ul></div></section>
      <section class="card"><div class="section-heading"><h2>Offseason calendar</h2></div><div class="summary-content"><ul class="mini-list"><li><strong>Roster lock</strong><span class="detail">${esc(calendar[0])}</span></li><li><strong>Auction</strong><span class="detail">${esc(calendar[1])}</span></li><li><strong>Term assignments due</strong><span class="detail">${esc(calendar[2])}</span></li></ul></div></section></div>`;
  }
  function auctionAwards(id){
    return data.contracts.filter(c=>c.auctionAward&&c.startYear===data.openYear&&(id===undefined||(connected?salaryObligation(c,data.openYear)?.teamId:c.teamId)===id));
  }
  function contractTerm(c){return c.endYear-c.startYear+1;}
  function termsPanel(id){
    const rows=auctionAwards(id).sort((a,b)=>b.salaryCents-a.salaryCents);
    if(!rows.length)return '';
    const editable=rows.filter(c=>c.termEditable),pending=rows.filter(c=>c.termPending).length,defaults=rows.filter(c=>c.termDefaulted).length;
    const deadline=calendarDate(seasonInfo(data.openYear)?.assignmentCutoffAt,true),year=data.openYear;
    const status=c=>c.termPending?'Not assigned':c.termDefaulted?'Defaulted to 1 year':c.termEditable?'Saved · editable':'Locked';
    return '<section class="card term-card"><div class="section-heading"><div><h2>Assign new contracts</h2><p>'+esc(editable.length?'Due '+deadline:'Assignments locked')+'</p></div><span class="badge">'+(pending?pending+' unassigned':defaults?defaults+' defaulted':rows.length+' / '+rows.length+' assigned')+'</span></div>'+
      '<form id="term-form"><div class="summary-content"><p>Choose 1, 2 or 3 years for each auction acquisition. Three-year rookie contracts include a conditional fourth-year option. Unassigned players default to one year. '+(editable.length?'Save and revise terms until the deadline, unless a cut or transfer of future rights has already been recorded.':'Your last saved choices are final.')+'</p>'+
      (termsRehearsal?'<p class="quiet">Fictional rehearsal: selections are not saved to the database.</p>':'')+'</div>'+
      '<div class="table-wrap" tabindex="0" role="region" aria-label="Contract term selections"><table><thead><tr><th>Player</th><th class="number">Annual salary</th><th>Contract term</th><th class="number">'+(year+1)+'</th><th class="number">'+(year+2)+'</th><th>Option</th></tr></thead><tbody>'+
      rows.map(c=>{const p=player(c.playerId),term=contractTerm(c),key=esc(c.id);return '<tr><td><strong>'+esc(p.name)+'</strong><span class="position-tag">'+esc(p.position)+'</span><small class="term-status quiet">'+(c.rookie?'Rookie':'Veteran')+' · '+status(c)+'</small></td><td class="number">'+fmt(c.salaryCents)+'</td><td>'+
        (c.termEditable?'<select class="select term-select" name="term-'+key+'" aria-label="Contract term: '+esc(p.name)+'" data-term-id="'+key+'">'+(c.termPending?'<option value="">Not assigned</option>':'')+[1,2,3].map(n=>'<option value="'+n+'" '+(!c.termPending&&term===n?'selected':'')+'>'+n+' year'+(n===1?'':'s')+'</option>').join('')+'</select>':term+' year'+(term===1?'':'s'))+
        '</td>'+[1,2].map(offset=>'<td class="number" data-term-preview="'+key+'-'+offset+'">'+((c.termEditable?term>offset:isSalary(c,year+offset,id))?fmt(c.salaryCents):'–')+'</td>').join('')+'<td data-term-preview="'+key+'-option">'+((c.termEditable?c.rookie&&term===3:c.teamId===id&&c.optionYear)?String(year+3):'–')+'</td></tr>';}).join('')+
      '</tbody></table></div>'+(editable.length?'<div class="summary-content term-actions"><div id="term-projection" class="term-projection" aria-live="polite">'+termProjections(id,[])+'</div><div class="term-save"><span id="term-unsaved" class="quiet" role="status">No unsaved changes.</span><button type="submit" class="button" '+(authBusy?'disabled':'')+'>Save contract terms</button></div></div>':'')+'</form></section>';
  }
  function termChanges(form){
    const fields=new FormData(form);
    return auctionAwards(myTeamId()).filter(c=>c.termEditable).flatMap(c=>{
      const term=Number(fields.get('term-'+c.id));
      return [1,2,3].includes(term)&&(c.termPending||term!==contractTerm(c))?[{contract_id:c.id,term}]:[];
    });
  }
  function termProjections(id,changes){
    const y=data.openYear,rows=auctionAwards(id),choices=new Map(changes.map(c=>[c.contract_id,c.term]));
    return [1,2].map(offset=>{
      let space=stats(id,y+offset)?.space??seasonCap();
      for(const c of rows)if(choices.has(c.id))space+=c.salaryCents*((contractTerm(c)>offset?1:0)-(choices.get(c.id)>offset?1:0));
      return '<div><span class="quiet">'+(y+offset)+' projected cap space</span><strong class="'+(space<0?'bad':'')+'">'+fmt(space)+'</strong></div>';
    }).join('');
  }
  function updateTermPreview(form){
    const choices=termChanges(form),byId=new Map(choices.map(c=>[c.contract_id,c.term]));
    for(const c of auctionAwards(myTeamId()).filter(c=>c.termEditable)){
      const term=byId.get(c.id)??contractTerm(c);
      for(const offset of [1,2])form.querySelector('[data-term-preview="'+c.id+'-'+offset+'"]').textContent=term>offset?fmt(c.salaryCents):'–';
      form.querySelector('[data-term-preview="'+c.id+'-option"]').textContent=c.rookie&&term===3?String(data.openYear+3):'–';
    }
    $('#term-projection').innerHTML=termProjections(myTeamId(),choices);
    $('#term-unsaved').textContent=choices.length?choices.length+' unsaved change'+(choices.length===1?'':'s'):'No unsaved changes.';
  }
  async function termForm(event){
    const form=event.target;if(form.id!=='term-form')return;
    event.preventDefault();
    if(authBusy||cutBusy||route()!=='my-team'||state.year!==data.openYear||!myTeamId()||connected&&authStatus!=='signed-in')return;
    const choices=termChanges(form);
    if(!choices.length){toast('No changed contract terms to save.');return;}
    if(!connected){
      if(!termsRehearsal)return;
      for(const choice of choices){const c=data.contracts.find(c=>c.id===choice.contract_id);c.endYear=c.startYear+choice.term-1;c.termPending=false;c.optionYear=c.rookie&&choice.term===3?c.startYear+3:null;}
      render();toast('Rehearsal terms saved for this browser session.');return;
    }
    authBusy=true;const button=form.querySelector('button[type=submit]');button.disabled=true;
    try{
      await auth.rpc('spike_save_terms',{p_choices:choices,p_revision:data.revision,p_request:crypto.randomUUID()});
      await loadDatabase();toast('Contract terms saved. Your choices remain editable until the deadline.');
    }catch(error){toast('Terms could not be saved: '+error.message);if(/refresh|closed|not authorized/i.test(error.message))await loadDatabase();}
    finally{authBusy=false;button.disabled=false;if(!form.isConnected)render();}
  }
  function termProgress(){
    if(seasonInfo(data.openYear)?.phase!=='active'||!auctionAwards().length)return '';
    const rows=auctionAwards(),pending=rows.filter(c=>c.termPending).length,defaults=rows.filter(c=>c.termDefaulted).length;
    return '<section class="card"><div class="section-heading"><div><h2>Contract assignment progress</h2><p>Due '+esc(calendarDate(seasonInfo(data.openYear)?.assignmentCutoffAt,true))+'</p></div><span class="badge">'+pending+' unassigned</span></div><div class="summary-content"><p>'+ (rows.length-pending-defaults)+' elected · '+pending+' pending · '+defaults+' defaulted</p><ul class="mini-list">'+data.teams.map(t=>{const awards=auctionAwards(t.id),left=awards.filter(c=>c.termPending).length,defaulted=awards.filter(c=>c.termDefaulted).length;return '<li><strong>'+esc(t.name)+'</strong><span class="detail">'+(awards.length-left-defaulted)+' / '+awards.length+' elected'+(left?' · '+left+' pending':'')+(defaulted?' · '+defaulted+' defaulted':'')+'</span></li>';}).join('')+'</ul></div></section>';
  }
  function budgetHeader(s,phase){
    const label=phase==='draft_locked'?'Locked auction budget':phase==='active'||phase==='closed'?'Cap remaining':'Projected auction budget';
    return `<section class="team-budget" aria-label="Franchise budget"><div class="budget-primary"><div><span class="budget-label">${label}</span><strong class="budget-number ${s.space<0?'negative':''}">${fmt(s.space)}</strong><span class="budget-caption">${state.year} · ${fmt(seasonCap())} starting cap</span></div><div class="budget-slots"><span class="budget-label">Open auction spots</span><strong class="budget-number">${s.slots}</strong><span class="budget-caption">${s.count} under contract</span></div></div><div class="budget-breakdown"><div><span>Retained salary</span><strong>${fmt(s.salary)}</strong></div><div><span>Dead cap</span><strong>${fmt(s.dead)}</strong></div><div class="budget-readiness">${formatStatus(s)}<span>${s.ready?`${fmt(s.minimum)} required for open spots`:`${fmt(-s.discretionary)} below the required minimum`}</span></div></div></section>`;
  }
  function canManageYear(){return state.year===data.openYear||connected&&seasonInfo(data.openYear)?.phase==='active'&&state.year===data.openYear+1;}
  function teamPage(id,my=false){
    const t=team(id),s=stats(id),phase=seasonInfo()?.phase;
    const rows=(seasonInfo()?.archive?.contracts??data.contracts).filter(c=>isSalary(c,state.year,id)).sort((a,b)=>{
      const pa=player(a.playerId),pb=player(b.playerId),name=pa.name.localeCompare(pb.name);
      if(state.rosterSort==='age')return compareAge(pa,pb);
      if(state.rosterSort==='name')return name;
      if(state.rosterSort==='end')return a.endYear-b.endYear||b.salaryCents-a.salaryCents||name;
      if(state.rosterSort==='salary')return b.salaryCents-a.salaryCents||name;
      return positionRank(pa.position)-positionRank(pb.position)||b.salaryCents-a.salaryCents||name;
    });
    const isManager=!reviewOnly&&(!production||account?.launchOpen)&&my&&canManageYear()&&id===myTeamId();
    const archive=seasonInfo()?.archive;
    const deadRows=archive?archive.obligations.filter(o=>o.teamId===id&&o.kind==='dead_cap').map(o=>({...o,player:player(o.playerId)?.name??'Prior release',reason:'Dead cap'})):data.charges.filter(c=>c.teamId===id&&c.year===state.year);
    const options=(archive?.contracts??data.contracts).filter(c=>c.teamId===id&&canExercise(c,state.year));
    const futureRights=connected&&canManageYear()?tradeCandidates(id).filter(c=>!isSalary(c,state.year,id)):[];
    const yearCols=archive?[state.year]:[state.year,state.year+1,state.year+2];
    const teamSelect=my?'':`<label class="team-picker">Select team <select class="select" id="team-picker">${data.teams.map(item=>`<option value="${item.id}" ${item.id===id?'selected':''}>${esc(item.name)}</option>`).join('')}</select></label>`;
    const action=connected&&my&&!reviewOnly?'<button class="button secondary account-signout" data-auth="signout" type="button">Sign out</button>':teamSelect;
    const outcome=state.cutOutcome&&my&&state.cutOutcome.teamId===id?`<div class="notice cut-outcome ${state.cutOutcome.error?'warning':''}" role="status"><span>${esc(state.cutOutcome.message)}</span><button class="text-button" type="button" data-dismiss-cut>Dismiss</button></div>`:'';
    return `<div class="page-heading team-heading"><div class="heading-with-avatar">${avatar(t)}<div><h1>${esc(t.name)}</h1><p>${state.year} · ${my?(reviewOnly?'Manager preview':connected?'Manager view':'Demo manager view'):'Contract roster'}</p></div></div>${action}</div>`+
      (my&&!reviewOnly?`<div class="mode-note">${connected?(production?'Contract league. Cuts do not change Sleeper.':'Fictional development league. Cuts do not change Sleeper.'):termsRehearsal?'Demo rehearsal · Selections are not saved.':'Demo manager view · Changes reset when reloaded.'}</div>`:'')+outcome+budgetHeader(s,phase)+
      (isManager&&state.year===data.openYear&&(connected||termsRehearsal)?termsPanel(id):'')+
      `<section class="card roster-card"><div class="section-heading"><div><h2>Contract roster</h2><p>${s.count} retained players &middot; Age on Sep 1, ${state.year}</p></div><label class="roster-sort"><span>Sort</span><select id="roster-sort" class="select" aria-label="Sort contracts">${[['position','Position'],['salary','Salary'],['end','Contract end'],['age','Age: youngest'],['name','Name']].map(([v,label])=>`<option value="${v}" ${state.rosterSort===v?'selected':''}>${label}</option>`).join('')}</select></label></div>
      <div class="table-wrap roster-wrap" tabindex="0" role="region" aria-label="Team contract roster"><table class="roster-table responsive-table" role="table" aria-label="Team contract roster"><thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Player</th><th scope="col" role="columnheader" class="number">Annual salary</th><th scope="col" role="columnheader" class="number">Under contract through</th>${isManager?'<th scope="col" role="columnheader"><span class="sr-only">Action</span></th>':''}</tr></thead><tbody role="rowgroup">
      ${rows.length?rows.map((c,i)=>{const p=player(c.playerId),group=state.rosterSort==='position'&&(i===0||player(rows[i-1].playerId).position!==p.position)?rows.filter(r=>player(r.playerId).position===p.position):null,remaining=Math.max(0,c.endYear-state.year+1);return (group?`<tr class="roster-group" role="row"><th colspan="${3+(isManager?1:0)}" role="rowheader"><span class="position-pill pos-${esc(p.position)}">${esc(p.position)}</span><span>${group.length} player${group.length===1?'':'s'} &middot; ${fmt(group.reduce((sum,r)=>sum+r.salaryCents,0))}</span></th></tr>`:'')+`<tr class="contract-row ${isManager?'manager-row':'view-row'}" role="row"><td class="contract-player" role="cell">${playerIdentity(p)}</td><td class="number contract-salary" role="cell"><span class="mobile-label">Salary</span>${fmt(c.salaryCents)}</td><td class="number contract-through" role="cell"><span class="mobile-label">Through </span>${c.termPending?'<span class="quiet">Term pending</span>':c.endYear+(c.termEditable?' <small class="quiet">(editable)</small>':`<small class="player-meta remaining-years">${remaining} yr${remaining===1?'':'s'} remaining</small>`)}${c.optionYear?`<small class="tag-option player-meta">${c.optionYear} option</small>`:''}</td>${isManager?`<td role="cell" class="contract-action">${connected&&c.teamId!==id?'<span class="quiet">Rights transferred</span>':`<button type="button" class="button ghost small" data-cut="${esc(c.id)}" aria-label="Review cut: ${esc(p.name)}" ${termsRehearsal||connected&&(c.releaseYear||c.termPending||c.termEditable&&contractTerm(c)===1||!c.termEditable&&seasonInfo(data.openYear)?.phase==='active'&&c.endYear<=data.openYear&&!c.optionYear)?'disabled':''}>Review cut</button>`}</td>`:''}</tr>`}).join(''):`<tr role="row"><td role="cell" colspan="${3+(isManager?1:0)}" class="empty">No guaranteed contracts for ${state.year}. <a class="table-link" href="#pool">Explore the auction pool</a></td></tr>`}
      </tbody></table></div><div class="legend-row"><span>Contract rights only. In-season rentals and expired deals are not retained.</span><a class="table-link" href="#pool">Auction pool &rarr;</a></div></section>`+
      capForecast(id,rows,yearCols)+
      (futureRights.length?`<section class="card"><div class="section-heading"><div><h2>Future contract rights</h2><p>These rights belong to this franchise but are not part of its retained salary roster in ${state.year}.</p></div></div><div class="summary-content"><ul class="mini-list">${futureRights.map(c=>`<li><div><strong>${esc(player(c.playerId).name)}</strong><div class="quiet">${fmt(c.salaryCents)} · through ${c.endYear}${c.optionYear?` · ${c.optionYear} option`:''}</div></div>${isManager?`<button type="button" class="button ghost small" data-cut="${esc(c.id)}">Review cut</button>`:''}</li>`).join('')}</ul></div></section>`:'')+
      (options.length?`<section class="card"><div class="section-heading"><h2>Conditional rookie options</h2></div><div class="summary-content"><ul class="mini-list">${options.map(c=>`<li><span><strong>${esc(player(c.playerId).name)}</strong> <span class="position-tag">${esc(player(c.playerId).position)}</span></span><span class="detail">${fmt(c.salaryCents)} if exercised</span></li>`).join('')}</ul></div></section>`:'')+
      `<section class="card dead-cap-card"><div class="section-heading"><div><h2>Dead cap detail</h2><p>Charges stay with the team responsible for the release.</p></div><strong>${fmt(s.dead)}</strong></div><div class="table-wrap" tabindex="0" role="region" aria-label="Dead cap detail"><table><thead><tr><th>Player / source</th><th>Charge</th><th class="number">${state.year}</th></tr></thead><tbody>${deadRows.length?deadRows.map(r=>`<tr><td>${esc(r.player)}</td><td class="quiet">${esc(r.reason)}</td><td class="number">${fmt(r.cents)}</td></tr>`).join(''):'<tr><td colspan="3" class="empty">No dead cap this season.</td></tr>'}</tbody></table></div></section>`;
  }
  function capForecast(id,rows,years){
    const totals=years.map(year=>({year,s:stats(id,year)})).filter(x=>x.s);
    return `<details class="card cap-forecast"><summary>Cap forecast <span class="quiet">Year-by-year obligations</span></summary>
      ${totals.length?`<div class="table-wrap" tabindex="0" role="region" aria-label="Franchise cap forecast"><table class="forecast-totals"><thead><tr><th scope="col">Season</th><th scope="col" class="number">Salary</th><th scope="col" class="number">Dead cap</th><th scope="col" class="number">Budget left</th></tr></thead><tbody>${totals.map(({year,s})=>`<tr><th scope="row">${year}</th><td class="number">${fmt(s.salary)}</td><td class="number">${fmt(s.dead)}</td><td class="number ${s.space<0?'bad':'good'}">${fmt(s.space)}</td></tr>`).join('')}</tbody></table></div>`:''}
      <div class="table-wrap" tabindex="0" role="region" aria-label="Retained contract obligations by year"><table class="forecast-table"><thead><tr><th scope="col">Current retained players</th>${years.map(y=>`<th scope="col" class="number">${y}</th>`).join('')}</tr></thead><tbody>${rows.length?rows.map(c=>`<tr><th scope="row">${esc(player(c.playerId).name)}</th>${years.map(y=>`<td class="number">${isSalary(c,y,id)?fmt(connected?salaryObligation(c,y).cents:c.salaryCents):'<span class="quiet">-</span>'}</td>`).join('')}</tr>`).join(''):`<tr><td class="empty" colspan="${years.length+1}">No retained player obligations.</td></tr>`}</tbody></table></div></details>`;
  }
  function poolPage(){
    const pool=allPool(),count=type=>pool.filter(p=>p.availability===type).length;
    const previous=pool.some(p=>p.priorBidCents!=null);
    const locked=Boolean(seasonInfo()?.lockedInventory),personal=myTeamId()&&stats(myTeamId()),projection=auctionValueSet(),history=previousStats();
    const statuses=[['available','Available'],['retained','Retained'],['conditional','Conditional'],['all','All']];
    return `<div class="page-heading pool-heading"><div><h1>${state.year} auction pool</h1><div class="pool-outlook" aria-label="Auction outlook"><span><strong>${count('available').toLocaleString('en-US')}</strong> ${locked?'available at lock':'available'}</span><span><strong>${fmt(personal?personal.space:data.teams.reduce((a,t)=>a+stats(t.id).space,0))}</strong> ${personal?'your auction budget':'league auction budget'}${personal?` &middot; <a class="table-link" href="#my-team">${personal.slots} open spots</a>`:''}</span></div></div></div>
      <section class="card pool-card"><div class="pool-sticky"><div class="search-toolbar"><div class="pool-search-tools"><label class="pool-search-label"><span class="sr-only">Find a player</span><input id="pool-search" class="search" type="search" placeholder="Search player or NFL team" aria-label="Search players" value="${esc(state.query)}"></label><label class="pool-nfl-filter"><input id="pool-nfl-only" type="checkbox" ${state.nflOnly?'checked':''}> NFL teams</label></div><div class="position-control"><div class="position-pills" role="group" aria-label="Filter position">${[['all','ALL'],...positions.map(p=>[p,p])].map(([v,l])=>`<button type="button" data-pool-position="${v}" aria-pressed="${state.position===v}"${v==='all'?' aria-label="All positions"':''}>${l}</button>`).join('')}</div></div><div class="pool-refinements"><div class="tabs pool-status-tabs" role="group" aria-label="Availability">${statuses.map(([v,l])=>`<button type="button" aria-pressed="${state.poolStatus===v}" class="tab ${state.poolStatus===v?'active':''}" data-pool-status="${v}">${l} <small>${(v==='all'?pool.length:count(v)).toLocaleString('en-US')}</small></button>`).join('')}</div><label class="pool-status-label"><span class="sr-only">Availability</span><select id="pool-availability" class="select" aria-label="Availability">${statuses.map(([v,l])=>`<option value="${v}" ${state.poolStatus===v?'selected':''}>${l}</option>`).join('')}</select></label><button type="button" id="pool-sort" class="pool-sort-trigger" aria-label="Sort players" aria-haspopup="dialog" aria-describedby="pool-sort-current"><span class="pool-sort-icon" aria-hidden="true">&#8645;</span><span id="pool-sort-current" class="pool-sort-current">${poolSortButtonLabel(projection,history,previous)}</span><span class="pool-sort-chevron" aria-hidden="true">&#8964;</span></button></div></div></div>
      <div id="pool-results" tabindex="-1"></div></section><dialog id="pool-sort-dialog" class="pool-sort-dialog" aria-labelledby="pool-sort-title"></dialog>`;
  }
  function poolDataInfo(projection,history,previous){
    return `<details class="pool-data-info"><summary>Data info</summary><div class="pool-data-panel"><p class="pool-context"><strong>${state.year} projected values:</strong> ${projection?`Updated ${esc(projection.asOf)}. Baseline, not keeper-adjusted.`:'Awaiting '+state.year+' values.'} <a class="table-link" href="${fantasyProsUrl}" target="_blank" rel="noopener noreferrer">FantasyPros</a> (12 teams, 0.5 PPR, $200). ${previous?'2026 bids are historical. ':''}${projection?'':'Incoming rookies will be added when available.'}${history?`<br><strong>${history.season} production:</strong> ${history.source==='FantasyPros'?'<a class="table-link" href="https://www.fantasypros.com/nfl/stats/" target="_blank" rel="noopener noreferrer">FantasyPros</a>':'Illustrative data'} &middot; standard half-PPR (not custom league scoring) ${history.seasonComplete?'season totals':'through '+esc(history.asOf)+' (season in progress)'}. PPG = points per game; GP = games played. Missing data is shown as &ndash;.`:''} <br><strong>Age:</strong> on September 1, ${state.year}.</p></div></details>`;
  }
  function poolSortButtonLabel(projection,history,previous){
    const sort=effectivePoolSort(projection,history,previous),metric=poolSortMetrics(projection,history,previous).find(m=>m.key===poolSortKey(sort));
    const direction=poolSortKey(sort)==='name'?(poolSortAscending(sort)?'A-Z':'Z-A'):(poolSortAscending(sort)?'&uarr;':'&darr;');
    return esc(metric.short)+' '+direction;
  }
  function openPoolSort(){
    const sheet=$('#pool-sort-dialog'),projection=auctionValueSet(),history=previousStats(),previous=allPool().some(p=>p.priorBidCents!=null);
    const sort=effectivePoolSort(projection,history,previous),key=poolSortKey(sort);
    sheet.innerHTML='<div class="pool-sort-sheet"><div class="pool-sort-heading"><h2 id="pool-sort-title">Sort by</h2><button type="button" class="pool-sort-close" data-pool-sort-close aria-label="Close sorting">&times;</button></div><div class="pool-sort-choices" role="group" aria-label="Sort metric">'+poolSortMetrics(projection,history,previous).map(m=>'<button type="button" class="pool-sort-choice" data-pool-metric="'+m.key+'" aria-pressed="'+(m.key===key)+'" '+(m.disabled?'disabled':'')+'><span class="pool-sort-radio" aria-hidden="true"></span><span>'+esc(m.label)+'</span>'+(m.disabled?'<small>'+esc(m.note)+'</small>':'')+'</button>').join('')+'</div><div class="pool-sort-directions" role="group" aria-label="Sort direction"><button type="button" data-pool-direction="asc"></button><button type="button" data-pool-direction="desc"></button></div><button type="button" class="button primary pool-sort-apply" data-pool-sort-apply>Apply sort</button></div>';
    updatePoolSortSheet(key,poolSortAscending(sort));
    sheet.showModal();
    sheet.querySelector('[data-pool-metric][aria-pressed="true"]')?.focus();
  }
  function updatePoolSortSheet(key,asc){
    const sheet=$('#pool-sort-dialog');
    sheet.dataset.sort=poolSortValue(key,asc);
    sheet.querySelectorAll('[data-pool-metric]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.poolMetric===key)));
    const labels=key==='name'?['A to Z','Z to A']:key==='age'?['Youngest first','Oldest first']:['Low to high','High to low'];
    const first=sheet.querySelector('[data-pool-direction="asc"]'),second=sheet.querySelector('[data-pool-direction="desc"]');
    first.textContent='\u2191 '+labels[0];second.textContent='\u2193 '+labels[1];
    first.setAttribute('aria-pressed',String(asc));second.setAttribute('aria-pressed',String(!asc));
  }
  function poolColumnSort(key,label,sort){
    const selected=poolSortKey(sort)===key,asc=poolSortAscending(sort);
    return '<th role="columnheader" scope="col"'+(key==='name'?'':' class="number"')+(selected?' aria-sort="'+(asc?'ascending':'descending')+'"':'')+'><button type="button" class="sort '+(selected?'active':'')+'" data-pool-sort="'+key+'" aria-label="Sort by '+esc(label)+'">'+esc(label)+(selected?(asc?' &uarr;':' &darr;'):'')+'</button></th>';
  }
  function poolMobileMetric(p,perf,projection,history,previous,sort,showContract){
    const active=poolSortKey(sort),values={
      projection:[state.year+' value',projectionCents(p,projection)==null?null:fmt(projectionCents(p,projection))],
      bid:['2026 bid',p.priorBidCents==null?null:fmt(p.priorBidCents)],
      ppg:[(history?.season??state.year-1)+' PPG',perf?.ppg.toFixed(1)],
      points:[(history?.season??state.year-1)+' points',perf?.points.toFixed(1)],
      games:['Games played',perf?.games],
      age:['Age',playerAge(p)],
      salary:['Annual salary',p.contract?fmt(p.contract.salaryCents):null]
    };
    // For alphabetical ordering the player name is already prominent.
    const primary=active==='name'?(projection?'projection':previous?'bid':history?'ppg':'age'):active;
    const [label,value]=values[primary];
    const secondary=[...(projection?['projection']:[]),...(previous?['bid']:[]),...(showContract&&p.contract?['salary']:[])].filter(key=>key!==primary&&values[key][1]!=null);
    return '<td role="cell" class="pool-mobile-metric"><span class="pool-metric-label">'+esc(label)+'</span><strong class="pool-metric-value">'+(value==null?'&ndash;':esc(String(value)))+'</strong>'+secondary.map(key=>'<small class="pool-metric-secondary">'+esc(values[key][0])+' <b>'+esc(String(values[key][1]))+'</b></small>').join('')+'</td>';
  }
  function renderPoolList(){
    const holder=$('#pool-results');if(!holder)return;
    const q=state.query.toLowerCase().trim(),inventory=allPool(),previous=inventory.some(p=>p.priorBidCents!=null),projection=auctionValueSet(),history=previousStats();
    const searched=inventory.filter(p=>!q||`${p.name} ${p.nflTeam||''}`.toLowerCase().includes(q));
    const matching=searched.filter(p=>(!state.nflOnly||Boolean(p.nflTeam))&&(state.position==='all'||p.position===state.position));
    const within=matching.filter(p=>state.poolStatus==='all'||p.availability===state.poolStatus);
    // Preserve the active filters: explicitly disclose matches beyond them.
    const extras=matching.length-within.length,otherFilters=searched.length-matching.length;
    const crossStatus=Boolean(q&&!within.length&&extras),effective=crossStatus?'all':state.poolStatus;
    const sort=effectivePoolSort(projection,history,previous),activeMetric=poolSortKey(sort),pool=(crossStatus?matching:within).sort((a,b)=>poolCompare(a,b,projection,history,sort)),showContract=effective!=='available';
    const sortLabel=$('.pool-sort-current');if(sortLabel)sortLabel.innerHTML=poolSortButtonLabel(projection,history,previous);
    const size=50,pages=Math.max(1,Math.ceil(pool.length/size));state.page=Math.max(1,Math.min(pages,state.page));
    const items=pool.slice(0,state.page*size),label={available:'Available',conditional:'Conditional',retained:'Retained'};
    const outside=q?(crossStatus?otherFilters:extras+otherFilters):0;
    const note=crossStatus?`No ${esc(label[state.poolStatus].toLowerCase())} matches. Showing matching players with other statuses.`:'';
    const other=note||outside?`<div class="pool-match-note" role="status"><span>${note}${note&&outside?' ':''}${outside?outside+' match'+(outside===1?'':'es')+' outside '+(otherFilters?'your current filters.':'this availability filter.'):''}</span>${outside?'<button type="button" class="text-button" data-pool-broaden>Show all matches</button>':''}</div>`:'';
    holder.innerHTML=`<div class="pool-result-heading"><strong role="status" aria-live="polite">${pool.length.toLocaleString('en-US')} player${pool.length===1?'':'s'}${q?' found':''}</strong>${poolDataInfo(projection,history,previous)}${state.query||state.nflOnly||state.position!=='all'||state.poolStatus!=='available'||state.poolSort!=='auto'?'<button type="button" class="text-button" data-pool-reset>Clear filters</button>':''}</div>${other}<div class="table-wrap pool-wrap" tabindex="0" role="region" aria-label="Auction inventory"><table class="inventory-table responsive-table" role="table" aria-label="Auction inventory"><thead role="rowgroup"><tr role="row">${poolColumnSort('name','Player',sort)}${poolColumnSort('age','Age',sort)}<th role="columnheader" scope="col">${showContract?'Availability':'Status'}</th>${history?poolColumnSort('ppg',history.season+' PPG',sort)+poolColumnSort('points','PTS',sort)+poolColumnSort('games','GP',sort):''}${projection?poolColumnSort('projection',state.year+' value',sort):''}${previous?poolColumnSort('bid','2026 bid',sort):''}${showContract?'<th role="columnheader" scope="col">Contract holder</th>'+poolColumnSort('salary','Salary',sort):''}<th class="pool-mobile-metric" scope="col">Sort value</th></tr></thead><tbody role="rowgroup">${items.length?items.map(p=>{
      const perf=playerProduction(p,history),missing='<span class="quiet" aria-label="Not available">&ndash;</span>';
      return `<tr role="row" class="pool-row ${p.contract?'has-contract':'no-contract'}${projection?' with-projection':''}${previous?' with-bid':''}"><td role="cell" class="pool-player">${playerIdentity(p)}${history?`<small class="pool-mobile-production">${[activeMetric!=='ppg'?(perf?perf.ppg.toFixed(1)+' PPG':'PPG &ndash;'):'',activeMetric!=='games'?(perf?perf.games+' GP':'GP &ndash;'):''].filter(Boolean).join(' &middot; ')}</small>`:''}</td><td role="cell" class="number pool-age">${playerAge(p)??missing}</td><td role="cell" class="pool-availability">${showContract?badge(label[p.availability],p.availability):''}<small class="player-meta">${esc(p.reason)}</small></td>${history?`<td role="cell" class="number pool-ppg">${perf?perf.ppg.toFixed(1):missing}</td><td role="cell" class="number pool-points">${perf?perf.points.toFixed(1):missing}</td><td role="cell" class="number pool-games">${perf?perf.games:missing}</td>`:''}${projection?`<td role="cell" class="number pool-projection"><span class="mobile-label">${state.year} value</span>${projectionCents(p,projection)==null?'<span class="quiet">Not rated</span>':fmt(projectionCents(p,projection))}</td>`:''}${previous?`<td role="cell" class="number pool-bid"><span class="mobile-label">2026 bid</span>${p.priorBidCents==null?'<span class="quiet">No bid</span>':fmt(p.priorBidCents)}</td>`:''}${showContract?`<td role="cell" class="pool-owner"><span class="mobile-label">Contract holder</span>${p.contract?`<a class="table-link" href="#teams/${p.contract.teamId}">${esc(team(p.contract.teamId).name)}</a><small class="player-meta">Through ${p.contract.endYear}${p.contract.optionYear?` &middot; ${p.contract.optionYear} option`:''}</small>`:'-'}</td><td role="cell" class="number pool-salary"><span class="mobile-label">Annual salary</span>${p.contract?fmt(p.contract.salaryCents):'-'}</td>`:''}${poolMobileMetric(p,perf,projection,history,previous,sort,showContract)}</tr>`;
    }).join(''):`<tr role="row"><td role="cell" colspan="${3+(history?3:0)+(previous?1:0)+(projection?1:0)+(showContract?2:0)}" class="empty">No players match these filters. Try another name or position.</td></tr>`}</tbody></table></div><div class="legend-row pool-pagination"><span class="pagination-info">Showing ${items.length.toLocaleString('en-US')} of ${pool.length.toLocaleString('en-US')} players</span>${items.length<pool.length?`<button class="button secondary" type="button" data-page="more">Load ${Math.min(size,pool.length-items.length)} more</button>`:''}</div>`;
  }
  function refreshPoolFilters(){
    document.querySelectorAll('[data-pool-position]').forEach(p=>p.setAttribute('aria-pressed',String(p.dataset.poolPosition===state.position)));
    document.querySelectorAll('[data-pool-status]').forEach(p=>{const selected=p.dataset.poolStatus===state.poolStatus;p.setAttribute('aria-pressed',String(selected));p.classList.toggle('active',selected);});
    const status=$('#pool-availability'),nfl=$('#pool-nfl-only');
    if(status)status.value=state.poolStatus;
    if(nfl)nfl.checked=state.nflOnly;
    renderPoolList();
    // Switching filters while scrolled down should start at the first match.
    const toolbar=$('.pool-sticky'),results=$('#pool-results');
    if(toolbar?.getBoundingClientRect&&results?.getBoundingClientRect){
      const offset=results.getBoundingClientRect().top-toolbar.getBoundingClientRect().bottom;
      if(offset<0)window.scrollBy?.({top:offset,behavior:'auto'});
    }
  }

  function activityPage(){
    return heading('League activity',connected?(production?'League contract decisions.':'Public contract decisions from the fictional development ledger.'):'Contract trades and releases.')+
      `<section class="card"><div class="section-heading"><h2>Transactions and actions</h2></div><div class="table-wrap" tabindex="0" role="region" aria-label="Scrollable transactions and actions"><table><thead><tr><th>Date</th><th>Team</th><th>Player / action</th><th>Type</th><th>Detail</th></tr></thead><tbody>${data.activity.map(a=>`<tr><td class="quiet">${esc(a.date)}</td><td>${teamLink(team(a.teamId))}</td><td class="player-name">${esc(a.player)}</td><td><span class="badge">${esc(a.action)}</span></td><td>${esc(a.detail)}</td></tr>`).join('')}</tbody></table></div></section>`;
  }
  function onboarding(step,title,description,body){
    const steps=['Sign in','Choose franchise','Approval'];
    return `<section class="onboarding"><div class="onboarding-intro"><span class="brand-mark" aria-hidden="true">U</span><h1>${esc(title)}</h1><p>${esc(description)}</p><ul class="onboard-benefits"><li>Know your contracts</li><li>Plan your auction</li><li>Manage your franchise</li></ul></div><div class="onboarding-card"><ol class="onboarding-steps" aria-label="Account setup progress">${steps.map((label,i)=>`<li ${i===step?'aria-current="step"':''} class="${i<step?'complete':i===step?'current':''}"><span>${i<step?'✓':i+1}</span>${esc(label)}</li>`).join('')}</ol>${body}</div></section>`;
  }
  function accountPage(){
    const error=authError||callbackError;
    const errorBox=error?`<p class="account-feedback error" role="alert">${esc(error)}</p>`:'';
    const accountLine=`<div class="account-line"><span>Signed in as <strong>${esc(account?.discordId?'Discord: '+(account.discordName||account.discordId):accountEmail||'verified account')}</strong></span><button type="button" class="text-button" data-auth="signout">Sign out</button></div>`;
    if(authStatus==='loading')return onboarding(0,'Welcome to Unbenannter','Your offseason starts here.','<h2>Checking your account</h2><p role="status">One moment while we check your sign-in and franchise access.</p>');
    if(authStatus==='error')return onboarding(0,'Welcome to Unbenannter','Your offseason starts here.',`<h2>Account unavailable</h2>${errorBox}<button class="button" data-auth="refresh">Retry account check</button>${accountEmail||signedIn?accountLine:''}`);
    if(authStatus==='signed-out'){
      if(!emailEnabled)return onboarding(0,'Welcome to Unbenannter','See your roster, make contract decisions and prepare for the next auction.',`<h2>Sign in to your league</h2><p>Use your Discord account. ${production?"Choose your franchise after signing in.":"You will choose your test franchise next."}</p>${errorBox}<button type="button" class="button discord-button" data-auth="discord" ${authBusy?'disabled':''}>Continue with Discord</button><p class="onboarding-note">On mobile, use Safari or Chrome for sign-in. The commissioner verifies franchise access separately. <a href="#rules">League rules</a></p>`);
      const signin=emailSent?`<h2>Check your email</h2><p role="status">Enter the six-digit code we sent to <strong>${esc(emailSent)}</strong>.</p>${errorBox}<form class="onboarding-form" id="email-verify"><label>Verification code<input class="search" type="text" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required placeholder="000000" ${authBusy?'disabled':''}></label><button type="submit" class="button" ${authBusy?'disabled':''}>Verify and sign in</button></form><p class="onboarding-note">Check your spam folder if you do not see the email. Wait at least a minute before requesting another code.</p><div class="onboarding-actions"><button type="button" class="button secondary" data-auth="email-resend" ${authBusy?'disabled':''}>Resend code</button><button type="button" class="text-button" data-auth="email-change" ${authBusy?'disabled':''}>Change email or sign-in method</button></div>`:
        `<h2>Sign in to your league</h2><p>Use Discord or verify your email address. ${production?"Choose your franchise after signing in.":"You will choose your franchise next."}</p>${errorBox}<button type="button" class="button discord-button" data-auth="discord" ${authBusy?'disabled':''}>Continue with Discord</button><div class="signin-divider"><span>or sign in with email</span></div><form class="onboarding-form" id="email-signin"><label>Email address<input class="search" type="email" name="email" value="${esc(emailInput)}" required autocomplete="email" placeholder="you@example.com"></label><button type="submit" class="button secondary" ${authBusy?'disabled':''}>Send verification code</button></form><p class="onboarding-note">No password needed. The commissioner verifies franchise access separately. <a href="#rules">League rules</a></p>`;
      return onboarding(0,'Welcome to Unbenannter','See your roster, make contract decisions and prepare for the next auction.',signin);
    }
    if(production&&!account?.launchOpen){
      if(account?.canReadLeague)return onboarding(1,'Commissioner preview','The league is not open to managers yet.',accountLine+'<h2>Read-only preview</h2><p>Review the staged records before launch.</p><a class="button" href="#overview">League overview</a>');
      return onboarding(1,'Your account is ready','The 2027 league is not open yet.',accountLine+'<h2>Prelaunch access</h2><p>You are signed in. Franchise selection and league records will be available after the commissioner opens the offseason.</p><button class="button secondary" data-auth="refresh">Check launch status</button>');
    }
    if(account?.teamId&&team(account.teamId))return teamPage(account.teamId,true);
    const claim=account?.claim,available=data.teams.filter(t=>account?.availableTeams?.includes(t.id));
    const adminLink=account?.isCommissioner?'<a class="button secondary" href="#commissioner">Commissioner dashboard</a>':'';
    if(claim?.status==='pending'){
      const requested=team(claim.teamId);
      return onboarding(2,'Your franchise request','One last step before your team is ready.',`${accountLine}<h2>Awaiting commissioner approval</h2><div class="chosen-franchise" role="status">${requested?avatar(requested):''}<div><strong>${esc(requested?.name||'Franchise')}</strong><span>Pending: access requested</span></div></div><p>No further signup is required. You can return here to check your status; contact the commissioner in the league Discord if you need help.</p>${errorBox}<div class="onboarding-actions"><button class="button" data-auth="refresh">Check approval status</button>${adminLink}</div>`);
    }
    const chosen=available.find(t=>t.id===claimDraft);
    const disabled=authBusy?'disabled':'';
    const selection=chosen?`<h2>Confirm your franchise</h2><div class="chosen-franchise">${avatar(chosen)}<strong>${esc(chosen.name)}</strong></div><p>The commissioner will verify that this is your team before granting editing access.</p><form id="claim-confirm" class="onboarding-form"><button type="submit" class="button" ${disabled}>Request access</button><button type="button" class="button secondary" data-auth="claim-back">Choose another franchise</button></form>`:
      available.length?`<h2>Choose your franchise</h2><p>Select the team you manage in Sleeper. Assigned franchises cannot be claimed again.</p><form class="onboarding-form" id="claim-form"><label>Franchise<select class="select" name="team" required><option value="">Choose a franchise</option>${data.teams.map(t=>`<option value="${t.id}" ${available.some(a=>a.id===t.id)?'':'disabled'}>${esc(t.name)}${available.some(a=>a.id===t.id)?'':' (assigned or unavailable)'}</option>`).join('')}</select></label><button type="submit" class="button" ${disabled}>Continue</button></form>`:'<h2>No franchise available</h2><p>Contact the commissioner to resolve access to your existing team.</p>';
    return onboarding(1,'Find your franchise','Connect your verified account to the team you manage.',`${accountLine}${claim?.status==='rejected'?'<p class="account-feedback error" role="status">Your last request was declined. Choose the correct franchise or contact the commissioner.</p>':''}${errorBox}${selection}<div class="onboarding-actions"><button class="text-button" data-auth="refresh">Refresh access</button>${adminLink}</div>`);
  }
  function tradeCandidates(teamId){
    const current=seasonInfo(data.openYear);
    const open=data.openYear+(current?.phase==='offseason_open'&&current.cutoffAt&&new Date(data.snapshotAt)>=new Date(current.cutoffAt)?1:current?.phase==='draft_locked'||current?.phase==='active'?1:0);
    return data.contracts.filter(c=>c.teamId===teamId&&!c.releaseYear&&(
      data.obligations.some(o=>o.contractId===c.id&&o.kind==='salary'&&!o.committed&&o.year>=open)||
      (c.optionYear&&c.optionYear>=open))).sort((a,b)=>player(a.playerId).name.localeCompare(player(b.playerId).name));
  }
  function tradeSide(key,id,other){
    const candidates=tradeCandidates(id);
    return `<fieldset class="trade-side"><legend>Team ${key.toUpperCase()}</legend><label class="admin-label">Franchise<select class="select" name="team-${key}" data-trade-team="${key}">${data.teams.map(t=>`<option value="${t.id}" ${t.id===id?'selected':''} ${t.id===other?'disabled':''}>${esc(t.name)}</option>`).join('')}</select></label><div class="trade-list">${candidates.length?candidates.map(c=>`<label class="trade-player"><input type="checkbox" name="send-${key}" value="${esc(c.id)}"><span><strong>${esc(player(c.playerId).name)}</strong><small>${fmt(c.salaryCents)} · through ${c.endYear}${c.optionYear?` · ${c.optionYear} option`:''}</small></span></label>`).join(''):'<p class="quiet">No future contract rights.</p>'}</div></fieldset>`;
  }
  const dateInput = value => {
    if(!value)return '';
    const parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(value));
    const part=type=>parts.find(p=>p.type===type).value;
    return part('year')+'-'+part('month')+'-'+part('day');
  };
  function historyPage(){
    const s=seasonInfo(),rows=sortedTeams();
    return heading(state.year+' league overview','Closed season. Read-only contract ledger archive; not final Sleeper standings.')+
      `<section class="card"><div class="section-heading"><h2>Final cap ledger</h2><span class="badge">Archived</span></div><div class="table-wrap" tabindex="0" role="region" aria-label="Historical cap table"><table><thead><tr><th>Franchise</th><th class="number">Paid salary</th><th class="number">Dead cap</th><th class="number">Cap remaining</th></tr></thead><tbody>${rows.map(({t,s})=>`<tr><td>${teamLink(t)}</td><td class="number">${fmt(s.salary)}</td><td class="number">${fmt(s.dead)}</td><td class="number">${fmt(s.space)}</td></tr>`).join('')}</tbody></table></div><div class="legend-row">Archived ${esc(calendarDate(s.closedAt))} · Select a team to view its historical obligations.</div></section>`;
  }
  function seasonControls(){
    const s=seasonInfo(data.openYear);if(!s)return '';
    const phase=s.phase,shortfalls=data.teams.map(t=>({t,s:stats(t.id,data.openYear)})).filter(x=>!x.s.ready);
    const locked=phase==='draft_locked';
    return `<section class="card"><div class="section-heading"><div><h2>Season controls · ${s.year}</h2><p>${esc(phase==='offseason_open'?'Offseason open':locked?'Roster locked':phase==='active'?'Active season':phase)}</p></div></div><div class="summary-content">
      <ul class="mini-list"><li><strong>Auction date</strong><span class="detail">${esc(calendarDate(s.auctionAt))}</span></li><li><strong>Roster lock (14 days before)</strong><span class="detail">${esc(calendarDate(s.cutoffAt,true))}</span></li><li><strong>Term assignments due</strong><span class="detail">${esc(calendarDate(s.assignmentCutoffAt,true))}</span></li></ul>
      ${phase==='offseason_open'?`<form id="schedule-form" class="admin-form"><label class="admin-label">Auction date (Eastern)<input class="select" type="date" name="auction-date" min="${s.year}-01-01" max="${s.year}-12-31" value="${esc(dateInput(s.auctionAt))}" required></label><button class="button secondary" type="submit" ${authBusy?'disabled':''}>Preview calendar</button></form>`:''}
      ${locked?`<div class="notice"><span><strong>Roster, budget and auction inventory are frozen.</strong> Late cuts only affect future seasons. Trade entry resumes after auction completion.</span></div>${s.lockPending?`<form id="lock-form"><button type="submit" class="button" ${authBusy?'disabled':''}>Record due roster lock</button></form>`:'<p class="quiet">Roster lock recorded.</p>'}`:''}
      ${shortfalls.length?`<div class="notice warning"><span><strong>${shortfalls.length} franchise(s) below minimum budget.</strong> The deadline applies to everyone; resolve these shortfalls before auction finalization.</span></div><ul class="mini-list">${shortfalls.map(({t,s})=>`<li><strong>${esc(t.name)}</strong><span class="bad">${fmt(s.minimum-s.space)} short</span></li>`).join('')}</ul>`:''}
      ${phase==='active'&&s.assignmentCutoffAt&&new Date(data.snapshotAt)<new Date(s.assignmentCutoffAt)?'<p class="quiet">Season closeout is unavailable until the contract assignment deadline.</p>':phase==='active'?`<form id="close-season-form" class="admin-form"><label class="trade-player"><input type="checkbox" name="confirmed-end" required><span>The league season is over and final records are complete.</span></label><button class="button secondary" type="submit" ${authBusy?'disabled':''}>Preview season closeout</button></form>`:'<p class="quiet">Season closeout becomes available after the auction is finalized and the season is active.</p>'}
      </div></section>`;
  }
  async function seasonForm(event){
    const form=event.target,action=({'schedule-form':'schedule','lock-form':'lock','close-season-form':'season_close'})[form.id];
    if(!action)return;
    event.preventDefault();if(authBusy||cutBusy||!account?.isCommissioner||route()!=='commissioner')return;
    const fields=new FormData(form),input=action==='schedule'?{auction_date:String(fields.get('auction-date'))}:action==='season_close'?{confirmed_end:!!fields.get('confirmed-end')}:{};
    authBusy=true;const submit=form.querySelector('button[type=submit]');if(submit)submit.disabled=true;
    try{
      const p=await auth.rpc('spike_preview_season',{p_action:action,p_input:input});
      if(!account?.isCommissioner||route()!=='commissioner')return;
      state.preview={season:true,action,input,server:p,requestId:crypto.randomUUID()};
      $('#dialog-title').textContent=action==='schedule'?'Confirm auction calendar?':action==='lock'?'Record roster lock?':'Close season '+p.year+'?';
      $('#confirm-cut').textContent=action==='schedule'?'Save calendar':action==='lock'?'Record lock':'Close and roll over';
      $('#cut-preview').innerHTML=action==='schedule'?`<p>Dates are Eastern time. The hard deadline is 14 calendar days before the auction.</p><ul class="mini-list"><li><strong>Auction</strong><span>${esc(calendarDate(p.after.auction_at))}</span></li><li><strong>Roster lock</strong><span>${esc(calendarDate(p.after.cutoff_at,true))}</span></li><li><strong>Terms due</strong><span>${esc(calendarDate(p.after.assignment_cutoff_at,true))}</span></li></ul>`:action==='lock'?`<p>All franchises lock at ${esc(calendarDate(p.cutoff_at,true))}, even if short of their required auction reserve.</p>${p.shortfalls.length?`<div class="notice warning"><strong>Commissioner resolution required</strong></div><ul class="mini-list">${p.shortfalls.map(x=>`<li><strong>${esc(team(x.team_id)?.name)}</strong><span class="bad">${fmt(x.shortfall_cents)} short</span></li>`).join('')}</ul>`:'<p>All franchises meet the minimum budget.</p>'}<p>Committed charges and the auction inventory cannot be changed by late cuts.</p>`:`<p>Archive the ${p.year} contract ledger and open the ${p.next_year} offseason. The previous year becomes read-only; future obligations carry forward.</p><p>Next cap: ${fmt(p.next_cap_cents)} · ${p.next_required_slots} required roster spots. ${p.next_auction_at?'Calendar already configured.':'Set the auction date when known.'}</p>`;
      dialog.returnValue='';dialog.showModal();
    }catch(error){toast(error.message||'Could not preview season action.');}
    finally{authBusy=false;if(submit)submit.disabled=false;}
  }
  function auctionControls(){
    const s=seasonInfo(data.openYear);
    if(!s)return '';
    if(s.phase==='active')return `<section class="card"><div class="section-heading"><div><h2>Auction import</h2><p>Finalized ${esc(calendarDate(s.auctionFinalizedAt))}. New purchases and paid charges are recorded.</p></div></div></section>`;
    if(!['offseason_open','draft_locked'].includes(s.phase))return '';
    const stage=state.auctionStage?.year===s.year?state.auctionStage:null;
    const importer=window.leagueAuctionImport;
    const rosterIds=stage?[...new Set(stage.rosterIds??stage.picks.map(p=>p.roster_id))].sort((a,b)=>a-b):[];
    return `<section class="card"><div class="section-heading"><div><h2>Auction import · ${s.year}</h2><p>Read-only Sleeper draft results or a reviewed manual export. No changes until final confirmation.</p></div></div><div class="summary-content">
      <form id="sleeper-import-form" class="admin-form"><label class="admin-label">Sleeper draft ID or URL<input name="draft-id" class="search" type="text" required placeholder="Paste completed auction draft ID"></label><button type="submit" class="button secondary" ${authBusy?'disabled':''}>Fetch Sleeper results</button></form>
      <details class="import-fallback"><summary>Manual file or spreadsheet paste</summary><form id="manual-import-form" class="admin-form"><label class="admin-label">Draft reference<input class="search" name="draft-ref" value="manual-${s.year}" required></label><label class="admin-label">Upload TSV or raw Sleeper picks JSON<input type="file" name="manual-file" accept=".tsv,.txt,.json,text/tab-separated-values,application/json,text/plain"></label><label class="admin-label">Or paste tab-separated picks<textarea name="manual-text" rows="5" placeholder="${esc(importer.template)}"></textarea></label><p class="quiet">Required headers: pick_no, player_id, roster_id, bid (whole dollars), keeper (yes/no), rookie (yes/no). Optional: name, position. Separate columns with tabs. For raw Sleeper JSON, use its actual draft ID as reference.</p><button type="submit" class="button secondary" ${authBusy?'disabled':''}>Load manual results</button></form></details>
      ${production?"":'<div class="account-actions"><button type="button" class="button ghost small" data-auction-sample>Load fictional rehearsal</button></div>'}
      ${stage?`<div class="notice"><span><strong>${stage.picks.length} source rows loaded.</strong> ${esc(stage.rehearsal?'Fictional rehearsal only.':stage.source==='sleeper'?'Completed Sleeper draft.':'Manual source; verify against the completed draft.')} Match each source roster to a franchise, then review every winning bid and rookie designation.</span></div>
      <form id="auction-review-form" class="admin-form" data-import-review>
        <h3>Franchise mapping</h3><div class="trade-grid">${rosterIds.map(id=>`<label class="admin-label">Sleeper roster ${id}<select class="select" name="roster-${id}" required><option value="">Select franchise</option>${data.teams.map(t=>`<option value="${t.id}" ${stage.rehearsal&&t.id===id?'selected':''}>${esc(t.name)}</option>`).join('')}</select></label>`).join('')}</div>
        <h3>Review awards</h3><p class="quiet">Retained players are reconciled but never charged again. Rookie checkboxes may be prefilled from Sleeper experience metadata; verify them yourself. Unchecked awards are veterans.</p>
        <div class="table-wrap" tabindex="0" role="region" aria-label="Review imported auction picks"><table><thead><tr><th>Pick / player ID</th><th>Player</th><th>Roster</th><th class="number">Bid</th><th>Type</th><th>Rookie</th></tr></thead><tbody>${stage.picks.map((p,i)=>`<tr><td>${p.pick_no}<small class="quiet"> ${esc(p.player_id)}</small></td><td>${esc(playerIndex.get(p.player_id)?.name||p.name||'Unknown player')}${!playerIndex.has(p.player_id)?'<small class="bad"> Missing catalog player</small>':''}</td><td>${p.roster_id}</td><td class="number">${fmt(p.amount_cents)}</td><td>${p.keeper?'Retained':'Award'}</td><td>${p.keeper?'—':`<label><input type="checkbox" name="rookie-${i}" ${p.rookie?'checked':''} aria-label="Rookie: ${esc(playerIndex.get(p.player_id)?.name||p.name||p.player_id)}">${p.rookie===null?'<small class="quiet"> Verify</small>':''}</label>`}</td></tr>`).join('')}</tbody></table></div>
        ${stage.rehearsal?'<p class="quiet">The sample never enables finalization.</p>':`<label class="trade-player"><input type="checkbox" name="auction-reviewed"><span>I verified the completed auction, franchise mappings, retained rosters, awarded players, bid amounts, and rookie classifications.</span></label>`}
        <button type="submit" class="button" ${authBusy?'disabled':''}>Preview import</button>
      </form>`:''}</div></section>`;
  }
  function stageAuctionSample(){
    if(!account?.isCommissioner||authBusy||route()!=='commissioner')return;
    const available=allPool(data.openYear).filter(p=>p.availability==='available'),picks=available.slice(0,Math.min(3,data.teams.length)).map((p,i)=>({pick_no:i+1,player_id:p.id,roster_id:data.teams[i].id,amount_cents:100,keeper:false,rookie:false,name:p.name,position:p.position}));
    state.auctionStage={source:'manual',draft_ref:'fictional-rehearsal-'+data.openYear,year:data.openYear,picks,rehearsal:true};
    render();toast('Fictional partial auction loaded. Preview to see missing awards and budget discrepancies.');
  }
  async function auctionForm(event){
    const form=event.target;
    if(!['sleeper-import-form','manual-import-form','auction-review-form'].includes(form.id))return;
    event.preventDefault();if(authBusy||cutBusy||!account?.isCommissioner||route()!=='commissioner')return;
    const fields=new FormData(form),submit=form.querySelector('button[type=submit]');authBusy=true;if(submit)submit.disabled=true;
    try{
      if(form.id==='sleeper-import-form'||form.id==='manual-import-form'){
        let next;
        if(form.id==='sleeper-import-form')next=await window.leagueAuctionImport.loadSleeper(fields.get('draft-id'),data.openYear);
        else {const file=fields.get('manual-file');if(file?.size>500000)throw Error('Import file is too large.');const source=file?.size?await file.text():String(fields.get('manual-text')||'');next=window.leagueAuctionImport.loadManual(fields.get('draft-ref'),data.openYear,source);}
        if(!account?.isCommissioner||route()!=='commissioner')return;
        state.auctionStage=next;toast('Results loaded for review. Nothing has been saved.');
        return;
      }
      const stage=state.auctionStage;if(!stage||stage.year!==data.openYear)throw Error('Load the draft results again.');
      const map={};
      for(const id of new Set(stage.rosterIds??stage.picks.map(p=>p.roster_id))){const value=Number(fields.get('roster-'+id));if(!team(value))throw Error('Map every source roster to a franchise.');map[id]=value;}
      if(new Set(Object.values(map)).size!==Object.keys(map).length)throw Error('Each source roster must map to a different franchise.');
      const input={source:stage.source,draft_ref:stage.draft_ref,year:stage.year,roster_map:map,confirmed_complete:!stage.rehearsal&&!!fields.get('auction-reviewed'),
        picks:stage.picks.map((p,i)=>({...p,rookie:p.keeper?false:!!fields.get('rookie-'+i)}))};
      const p=await auth.rpc('spike_preview_auction',{p_input:input});
      if(!account?.isCommissioner||route()!=='commissioner')return;
      state.preview={auction:true,input,server:p,requestId:crypto.randomUUID()};
      $('#dialog-title').textContent='Review auction import';
      $('#confirm-cut').textContent='Finalize auction';
      $('#confirm-cut').disabled=!p.can_finalize;
      $('#cut-preview').innerHTML=`<p><strong>${p.new_count} new awards · ${p.keeper_count} retained rows</strong></p>
        ${p.rehearsal?'<div class="notice">Rehearsal only. Finalization is unavailable before the roster lock and auction date.</div>':''}
        ${p.issues.length?`<div class="notice warning"><strong>${p.issues.length} blocking discrepancies</strong></div><ul class="import-issues">${p.issues.map(i=>`<li>${esc(i)}</li>`).join('')}</ul>`:'<div class="notice">All roster and budget checks passed.</div>'}
        ${!p.confirmed_complete?'<p class="quiet">The completed draft and rookie classifications must be reviewed before finalizing.</p>':''}
        <div class="dialog-table" tabindex="0" role="region" aria-label="Import franchise reconciliation"><table><thead><tr><th>Franchise</th><th>Slots / awards</th><th class="number">Budget</th><th class="number">Spend</th><th class="number">Left</th></tr></thead><tbody>${p.teams.map(t=>`<tr><td>${esc(team(t.team_id)?.name||'Franchise')}</td><td class="${t.vacancies===t.awards?'':'bad'}">${t.vacancies} / ${t.awards}</td><td class="number">${fmt(t.budget_cents)}</td><td class="number">${fmt(t.spent_cents)}</td><td class="number ${t.remaining_cents<0?'bad':''}">${fmt(t.remaining_cents)}</td></tr>`).join('')}</tbody></table></div>
        <p>${p.terms_pending?'New awards commit their winning bid immediately; term elections remain pending.':'The term deadline has passed or is missing; new awards would receive one-year terms.'} Finalizing opens the active season and unfreezes trade entry. It does not change Sleeper.</p>`;
      dialog.returnValue='';dialog.showModal();
    }catch(error){toast(error.message||'Could not prepare import.');}
    finally{authBusy=false;if(submit)submit.disabled=false;if(form.id!=='auction-review-form')render();}
  }
  function commissionerForms(){
    if(data.teams.length<2)return '';
    if(!team(state.tradeA))state.tradeA=data.teams[0].id;
    if(!team(state.tradeB)||state.tradeB===state.tradeA)state.tradeB=data.teams.find(t=>t.id!==state.tradeA).id;
    return (seasonInfo(data.openYear)?.phase==='draft_locked'?`<div class="notice"><strong>Trade entry is frozen until the auction is complete.</strong></div>`:`<section class="card"><div class="section-heading"><div><h2>Record trade</h2><p>Record an agreed trade of future contract rights. No Sleeper changes.</p></div></div><div class="summary-content"><form id="trade-form"><p class="quiet">Choose both franchises, then select the contracts each sends to the other. One-way transfers are allowed.</p><div class="trade-grid">${tradeSide('a',state.tradeA,state.tradeB)}${tradeSide('b',state.tradeB,state.tradeA)}</div><button type="submit" class="button" ${authBusy?'disabled':''}>Preview trade</button></form></div></section>`)+`
      <section class="card"><div class="section-heading"><div><h2>Correct a recorded action</h2><p>Reverse a cut or trade without deleting its history. Committed charges and later changes are protected.</p></div></div><div class="summary-content">${adminEvents.length?`<form id="correction-form" class="admin-form"><label class="admin-label">Action to reverse<select class="select" name="event" required><option value="">Choose recorded action</option>${adminEvents.map(e=>`<option value="${esc(e.id)}">${esc(e.action==='cut'?'Cut':'Trade')} · ${esc(e.players||'Contract')} · ${esc(calendarDate(e.date))}</option>`).join('')}</select></label><label class="admin-label">Reason (private audit log)<textarea name="reason" required maxlength="500" rows="3" placeholder="Explain what was recorded incorrectly"></textarea></label><button type="submit" class="button secondary" ${authBusy?'disabled':''}>Preview correction</button></form>`:'<p>No recorded cuts or trades are available to reverse.</p>'}</div></section>`;
  }
  async function adminForm(event){
    const form=event.target;
    if(!['trade-form','correction-form'].includes(form.id))return;
    event.preventDefault();if(authBusy||cutBusy||!account?.isCommissioner||route()!=='commissioner')return;
    const fields=new FormData(form),action=form.id==='trade-form'?'trade':'correction';
    const input=action==='trade'?{moves:[
      ...fields.getAll('send-a').map(id=>({contract_id:id,to_team_id:Number(fields.get('team-b'))})),
      ...fields.getAll('send-b').map(id=>({contract_id:id,to_team_id:Number(fields.get('team-a'))}))
    ]}:{event_id:String(fields.get('event')),reason:String(fields.get('reason')).trim()};
    if(action==='trade'&&!input.moves.length){toast('Select at least one contract to transfer.');return;}
    if(action==='correction'&&!input.reason){toast('Enter a correction reason.');return;}
    authBusy=true;const submit=form.querySelector('button[type=submit]');if(submit)submit.disabled=true;
    try{
      const p=await auth.rpc('spike_preview_admin',{p_action:action,p_input:input});
      if(!account?.isCommissioner||route()!=='commissioner')return;
      const name=id=>player(data.contracts.find(c=>c.id===id)?.playerId)?.name||'Contract';
      const teamName=id=>team(id)?.name||'Franchise';
      state.preview={admin:true,action,input,server:p,requestId:crypto.randomUUID()};
      $('#dialog-title').textContent=action==='trade'?'Confirm recorded trade?':'Confirm correction?';
      $('#confirm-cut').textContent=action==='trade'?'Record trade':'Apply correction';
      $('#cut-preview').innerHTML=`<p class="dialog-description">Effective ${esc(p.effective_year)}. Committed salary and locked roster obligations remain unchanged.</p>${action==='correction'?`<p><strong>Reason:</strong> ${esc(input.reason)}</p>`:''}<div class="dialog-table" tabindex="0" role="region" aria-label="Contract changes"><table><thead><tr><th>Player</th><th>Rights</th><th>Season charges</th></tr></thead><tbody>${p.contracts.map(c=>`<tr><td>${esc(name(c.contract_id))}</td><td>${c.from_team===c.to_team?(c.release_before?'Restore to ':'')+esc(teamName(c.to_team)):esc(teamName(c.from_team))+' → '+esc(teamName(c.to_team))}${c.option_after==='available'?'<small class="quiet">Rookie option retained</small>':''}</td><td>${c.rows.length?c.rows.map(r=>`<div>${r.year}: ${fmt(r.before_cents)} ${esc(r.before_kind.replace('_',' '))} → ${fmt(r.after_cents)} ${esc(r.after_kind.replace('_',' '))}</div>`).join(''):'No guaranteed salary changes'}</td></tr>`).join('')}</tbody></table></div>${p.budgets.length?`<h3>Auction budget impact</h3><div class="dialog-table" tabindex="0" role="region" aria-label="Auction budget changes"><table><thead><tr><th>Year / team</th><th>Before</th><th>After</th><th>Open spots</th></tr></thead><tbody>${p.budgets.map(b=>`<tr><td>${b.year} · ${esc(teamName(b.team_id))}</td><td class="number">${fmt(b.before_budget)}</td><td class="number ${b.ready?'':'bad'}">${fmt(b.after_budget)}${b.ready?'':`<small>${fmt(b.after_slots*100-b.after_budget)} short</small>`}</td><td class="number">${b.before_slots} → ${b.after_slots}</td></tr>`).join('')}</tbody></table></div>`:''}<p class="dialog-description">This records a new audited action in the ${production?'league':'fictional development'} ledger. It does not update Sleeper. ${action==='trade'&&p.contracts.some(x=>data.contracts.find(c=>c.id===x.contract_id)?.termEditable)?'A transferred auction contract’s selected term becomes final.':''}</p>`;
      dialog.returnValue='';dialog.showModal();
    }catch(error){toast(error.message||'Could not preview the action.');}
    finally{authBusy=false;if(submit)submit.disabled=false;}
  }
  function commissionClaims(){
    if(authStatus!=='signed-in'||!account?.isCommissioner)return heading('Commissioner','Commissioner access requires a verified account and an explicit role assignment.')+
      '<section class="card account-card"><div class="summary-content"><p>Sign in to manage franchise access. No account can promote itself.</p><a class="button" href="#my-team">Go to sign in</a></div></section>';
    if(production&&!account.launchOpen)return heading('Commissioner preview','League records are read-only until launch.')+'<section class="card account-card"><div class="summary-content"><a class="button" href="#overview">Review league</a> <button class="button secondary" data-auth="signout">Sign out</button></div></section>';
    return heading('Commissioner',production?'Manage season dates, franchise claims, trades and corrections.':'Manage season dates, franchise claims, trades and corrections in the fictional development league.',`<div class="account-actions">${production?"":'<a class="button" href="?mode=review#overview">Review real league</a>'}<button class="button secondary" data-auth="signout">Sign out</button></div>`)+
      `<section class="card account-card"><div class="section-heading"><h2>Pending claims</h2><button class="button secondary" data-auth="refresh">Refresh</button></div><div class="summary-content">${claims.length?claims.map(c=>`<div class="claim-row"><div><strong>${esc(team(c.teamId)?.name||'Franchise')}</strong><small>${c.discordId?esc('Discord: '+(c.discordName||'Discord account')+' · ID '+c.discordId):esc(c.email||'Verified account')}</small>${c.discordId&&c.email?'<small>'+esc(c.email)+'</small>':''}</div><div class="account-actions"><button class="button" data-review="approve" data-user="${esc(c.userId)}" ${authBusy?'disabled':''}>Approve</button><button class="button secondary" data-review="reject" data-user="${esc(c.userId)}" ${authBusy?'disabled':''}>Decline</button></div></div>`).join(''):'<p>No pending claims.</p>'}${authError?`<p class="bad" role="alert">${esc(authError)}</p>`:''}</div></section>`+seasonControls()+auctionControls()+termProgress()+commissionerForms();
  }
  function commissionerPage(){
    if(reviewOnly)return heading('Commissioner','Private review only. No administration is available.');
    if(connected)return commissionClaims();
    const rows=data.teams.map(t=>({t,s:stats(t.id)}));
    const fail=rows.filter(({s})=>!s.ready);
    return heading('Commissioner','Review projected auction readiness before roster lock. This view is illustrative and not an authenticated admin area.',`<button type="button" class="button secondary" data-export>Export demo CSV</button>`)+
      `<div class="notice ${fail.length?'warning':''}"><span><strong>${fail.length?`${fail.length} teams are not auction ready.`:'All twelve teams are auction ready.'}</strong> ${fail.length?'Review remaining cap and required roster spots before locking the auction.':'All teams meet the minimum projected draft budget.'}</span></div>
      <section class="card"><div class="section-heading"><h2>${state.year} auction preparation</h2><span class="badge">Projected</span></div><div class="table-wrap" tabindex="0" role="region" aria-label="Scrollable auction preparation"><table><thead><tr><th>Team</th><th class="number">Retained players</th><th class="number">Budget</th><th class="number">Required reserve</th><th>Readiness</th></tr></thead><tbody>${rows.map(({t,s})=>`<tr><td>${teamLink(t)}</td><td class="number">${s.count}</td><td class="number">${fmt(s.space)}</td><td class="number">${fmt(s.minimum)}</td><td>${formatStatus(s)}</td></tr>`).join('')}</tbody></table></div></section>
      <section class="card"><div class="section-heading"><div><h2>Demo controls</h2><p>The connected MVP will add secure commissioner workflows.</p></div><button data-reset type="button" class="button secondary small">Reset demo</button></div><div class="summary-content"><p>Trade recording, contract imports, account assignments, roster lock and season closeout will require the authoritative backend. The static version cannot safely perform these actions.</p></div></section>`;
  }
  function rulesPage(){
    const rules=[['Auction budget','Each franchise has a $200 auction budget. Retained salary and dead cap reduce that amount. Enter the draft with at least $1 for each open roster spot.'],['Contract terms','Auctioned players may receive a 1-, 2-, or 3-year contract. A rookie on a 3-year contract has a fourth-year option. If no term is elected by the assignment deadline, the contract defaults to one year.'],['Releases and dead cap','Cuts are permitted at any time. Already committed salary does not return to the auction budget. Before the roster lock, the first uncommitted contract year is charged 50% of salary and the second 25%, never beyond the original guaranteed term. After the lock, only following-year rights and budgets change.'],['Trades','The acquiring team assumes the remaining future contract, including salary, term, dead-cap risk and any rookie option. The commissioner records trades. Trade entry freezes at the roster lock until the auction is completed.'],['Waivers and free agents','In-season pickups are rentals. Expired one-year deals and rentals return to the auction pool with no retention rights and no future salary or dead cap.'],['Roster lock','Rosters and auction budgets lock 14 days before the auction. Any shortfall is flagged for commissioner resolution. Auction dates will be announced once scheduled.']];
    return heading('League rules','Contract and auction rules at a glance.')+'<div class="rules-grid">'+rules.map(([title,body])=>'<section class="card rule-card"><h2>'+esc(title)+'</h2><p>'+esc(body)+'</p></section>').join('')+'</div>';
  }
  function route(){let hash=location.hash.slice(1)||(connected?'my-team':'overview');let [name,id]=hash.split('/');if(!['overview','teams','pool','activity','my-team','commissioner','rules'].includes(name))name='overview';if(name==='teams'&&team(id))state.team=Number(id);return name;}
  function render(){
    // Navigation is presentation only; RPC authorization is still server-side.
    $('#commissioner-nav').hidden=reviewOnly||(connected&&!(authStatus==='signed-in'&&account?.isCommissioner));
    $('#nav-account-label').textContent=connected&&!signedIn?'Sign in':'My Team';
    if(production){
      const readable=authStatus==='signed-in'&&account?.canReadLeague;
      $('#season').disabled=!readable||loadState!=='ready';
      $('#reset-demo').hidden=!readable;
      $('#commissioner-nav').hidden=!readable||!account?.isCommissioner;
      if(!readable){$('#phase-label').textContent=account?.launchOpen?'Franchise access':signedIn&&account?'Prelaunch':'League access';$('#source-label').textContent=signedIn?'Verified account':'Sign in';$('#source-footer').textContent='Unbenannter contract league';view.innerHTML=route()==='rules'?rulesPage()+'<a class="button" href="#my-team">Back to sign in</a>':accountPage();return;}
      if(loadState!=='ready'){
        view.innerHTML=heading('League records',loadState==='error'?'Could not load the league records.':'Loading your league…')+(loadState==='error'?'<section class="card"><div class="summary-content"><button class="button" data-retry>Retry connection</button> <button class="button secondary" data-auth="signout">Sign out</button></div></section>':'');return;
      }
    }
    if(hostedReview&&loadState!=='ready'){
      view.innerHTML=heading('Private offseason preview',loadState==='loading'?'Checking commissioner access…':'Commissioner sign-in required.')+
        (loadState==='error'?`<section class="card account-card"><div class="summary-content"><p role="alert">${esc(loadError)}</p><a class="button" href="?mode=database#my-team">Sign in to the development site</a> <a class="button secondary" href="?mode=review#overview">Retry preview</a></div></section>`:'');
      return;
    }
    if(connected&&loadState!=='ready'){
      view.innerHTML=heading('Development database',loadState==='loading'?'Loading the fictional league ledger…':'Could not connect to Supabase.')+
        (loadState==='error'?`<section class="card"><div class="summary-content"><p>${esc(loadError)} No demo records are being shown as database data.</p><button class="button secondary" data-retry type="button">Retry connection</button> <a href="?mode=demo" class="table-link">Open offline demo</a></div></section>`:'');
      return;
    }
    const page=route();document.querySelectorAll('#nav a').forEach(a=>{const active=a.dataset.route===page;a.classList.toggle('active',active);active?a.setAttribute('aria-current','page'):a.removeAttribute('aria-current');});
    $('#more-nav').classList?.toggle('active',['teams','activity','rules','commissioner'].includes(page));
    const phase=seasonInfo()?.phase;
    $('#phase-label').textContent=state.year+' '+(phase==='draft_locked'?'roster locked':phase==='active'?'active':phase==='closed'?'closed':state.year===data.openYear?'offseason':'projection');
    view.innerHTML=reviewNotice()+(page==='overview'?(phase==='closed'?historyPage():overview()):page==='teams'?teamPage(state.team):page==='my-team'?(connected?accountPage():teamPage(data.demoTeamId,true)):page==='pool'?poolPage():page==='activity'?activityPage():page==='rules'?rulesPage():commissionerPage());
    if(page==='pool')renderPoolList();
  }
  async function loadDatabase(){
    if(reviewOnly||(production&&(!signedIn||!account?.canReadLeague)))return;
    const seq=++loadSequence;
    loadState='loading';$('#source-label').textContent='Connecting…';$('#season').disabled=true;$('#reset-demo').disabled=true;render();
    try {
      const snapshot=await window.leagueBackend.load();
      if(seq!==loadSequence)return;
      const summaries=new Map([...snapshot.summaries,...snapshot.seasons.flatMap(s=>s.archive?.summaries??[])].map(s=>[`${s.teamId}:${s.year}`,s]));
      if(!snapshot.seasons.length||!snapshot.seasons.every(s=>snapshot.teams.every(t=>summaries.has(`${t.id}:${s.year}`))))throw Error('Incomplete team-season totals.');
      data=snapshot;summaryIndex=summaries;playerIndex=new Map(data.directory.map(p=>[p.id,p]));
      obligationIndex=new Map(data.obligations.map(o=>[`${o.contractId}:${o.year}`,o]));
      if(!data.seasons.some(s=>s.year===state.year)){const current=seasonInfo(data.openYear);state.year=production&&current?.phase==='active'&&!current.assignmentCutoffAt&&data.seasons.some(s=>s.year===data.openYear+1)?data.openYear+1:data.openYear;}
      if(!team(state.team))state.team=data.teams[0].id;
      $('#season').innerHTML=data.seasons.map(s=>`<option value="${s.year}">${s.year}</option>`).join('');$('#season').value=String(state.year);
      $('#source-label').textContent=production?'League records':'Development database';
      $('#source-footer').textContent=(production?'League records · Updated ':'Connected to Supabase · Fictional league records · Updated ')+new Date(data.snapshotAt).toLocaleString('en-US');
      loadState='ready';
    }catch(error){if(seq!==loadSequence)return;loadState='error';loadError=error.message||'Connection failed.';$('#source-label').textContent='Database unavailable';$('#source-footer').textContent='No database records loaded.';}
    finally{if(seq===loadSequence){$('#reset-demo').disabled=false;$('#season').disabled=loadState!=='ready';render();}}
  }
  // The review is an isolated, commissioner-only snapshot. No writable ledger
  // or fake team membership is used to authorize access to real records.
  function startHostedReview(){
    $('#season').disabled=true;$('#source-footer').textContent='Checking commissioner access. No demo records are displayed.';
    render();
    try{auth.start(async session=>{
      const seq=++loadSequence;loadState='loading';data=demoCopy();playerIndex=new Map();$('#season').disabled=true;render();
      try{
        if(!session?.user)throw Error('Sign in with your existing commissioner account, then reopen this link.');
        const snapshot=await auth.rpc('spike_offseason_review');
        if(seq!==loadSequence)return;
        if(snapshot?.reviewOnly!==true||!Number.isInteger(snapshot.openYear)||!['teams','directory','contracts','charges','activity','seasons'].every(k=>Array.isArray(snapshot[k]))||!snapshot.teams.length)throw Error('The commissioner snapshot is incomplete.');
        data=snapshot;playerIndex=new Map(data.directory.map(p=>[p.id,p]));
        if(!team(state.team)||!location.hash.startsWith('#teams/'))state.team=data.demoTeamId;
        if(!data.seasons.some(s=>s.year===state.year))state.year=data.openYear;
        $('#season').innerHTML=data.seasons.map(s=>`<option value="${s.year}">${s.year}</option>`).join('');$('#season').value=String(state.year);$('#season').disabled=false;
        $('#source-footer').textContent='Commissioner-only snapshot · As of '+data.sourceDate+' · Read only';
        loadState='ready';
      }catch(error){if(seq!==loadSequence)return;loadState='error';loadError=error.message||'Preview unavailable.';$('#source-footer').textContent='No real records loaded.';}
      finally{if(seq===loadSequence)render();}
    });}catch(error){loadState='error';loadError=error.message;render();}
  }
  let authStarted=false, signedIn=false;
  async function refreshAccount(){
    if(!signedIn)return;
    if(production){++loadSequence;loadState='waiting';}
    const seq=++authSequence;authStatus='loading';account=null;claims=[];adminEvents=[];authError='';render();
    try{
      const next=await auth.rpc('spike_account_state');
      if(production&&next.production!==true)throw Error('Unexpected account environment.');
      const queue=next.isCommissioner&&(!production||next.launchOpen)?await auth.rpc('spike_list_franchise_claims'):[];
      const events=next.isCommissioner&&(!production||next.launchOpen)?await auth.rpc('spike_admin_events'):[];
      if(seq!==authSequence)return;
      account=next;claims=queue;adminEvents=events;authStatus='signed-in';claimDraft=null;
      $('#profile-title').textContent=next.isCommissioner?(production?'Commissioner':'Development commissioner'):next.teamId?(production?'Manager':'Development manager'):'Verified account';
      $('#profile-detail').textContent=next.teamId?'Franchise assigned':production?'League access':'Fictional league';
      if(production){
        if(next.canReadLeague)await loadDatabase();
        else {data=demoCopy();data.teams=next.teams??[];playerIndex=new Map();obligationIndex=new Map();summaryIndex=new Map();loadState='waiting';}
      }
    }catch(error){if(seq!==authSequence)return;authStatus='error';authError=error.message||'Account access could not be checked.';}
    finally{if(seq===authSequence)render();}
  }
  function startAuth(){
    if(authStarted){refreshAccount();return;}
    try{
      if(!auth)throw Error('Authentication is not available. Reload this page.');
      auth.start(async session=>{
        if(production){++loadSequence;data=demoCopy();playerIndex=new Map();obligationIndex=new Map();summaryIndex=new Map();loadState='waiting';}
        ++authSequence;account=null;claims=[];adminEvents=[];authError='';authBusy=false;signedIn=Boolean(session?.user);accountEmail=session?.user?.email||'';
        if(!signedIn){authStatus='signed-out';claimDraft=null;state.cutOutcome=null;if(callbackError&&location.hash!=='#my-team')location.hash='#my-team';$('#profile-title').textContent=production?'League visitor':'Development viewer';$('#profile-detail').textContent=production?'Sign in':'Fictional records · Sign in';if(dialog.open){state.preview=null;dialog.close();}render();return;}
        emailSent='';emailInput='';dismissCallbackError();
        await refreshAccount();
        try{if(sessionStorage.getItem(returnKey)==='my-team'){sessionStorage.removeItem(returnKey);location.hash='my-team';render();}}catch(_){/* sign-in remains usable */}
      });authStarted=true;
    }catch(error){authStatus='error';authError=error.message;render();}
  }
  async function accountAction(action,button){
    if(reviewOnly||authBusy)return;
    if(action==='refresh'){startAuth();return;}
    if(action==='email-change'){emailInput=emailSent||emailInput;emailSent='';authError='';dismissCallbackError();render();return;}
    if(action==='claim-back'){claimDraft=null;authError='';render();view.focus?.({preventScroll:true});return;}
    authBusy=true;authError='';dismissCallbackError();if(button)button.disabled=true;
    try{
      if(action==='discord'){await auth.discord();return;}
      if(action==='email-resend'&&emailEnabled&&!signedIn&&emailSent){await auth.email(emailSent);toast('A new verification code was requested.');}
      if(action==='signout'){await auth.signOut();if(production){++loadSequence;data=demoCopy();playerIndex=new Map();obligationIndex=new Map();summaryIndex=new Map();loadState='waiting';}signedIn=false;accountEmail='';account=null;claims=[];adminEvents=[];emailSent='';emailInput='';claimDraft=null;state.cutOutcome=null;authStatus='signed-out';++authSequence;location.hash='my-team';render();}
    }catch(error){authError=error.message||'The account action failed. Try again.';}
    finally{authBusy=false;render();}
  }
  async function accountForm(event){
    const form=event.target;if(!['email-signin','email-verify','claim-form','claim-confirm'].includes(form.id))return;
    event.preventDefault();if(reviewOnly||authBusy)return;
    const fields=new FormData(form);authError='';dismissCallbackError();
    if(['email-signin','email-verify'].includes(form.id)&&(!emailEnabled||signedIn||authStatus!=='signed-out'))return;
    if(form.id==='claim-form'){
      const id=Number(fields.get('team'));
      if(!signedIn||authStatus!=='signed-in'||account?.claim?.status==='pending'||!account?.availableTeams?.includes(id)){authError='This franchise is not available. Refresh access and try again.';render();return;}
      claimDraft=id;render();view.focus?.({preventScroll:true});return;
    }
    authBusy=true;const submit=form.querySelector('button[type=submit]');if(submit)submit.disabled=true;
    try{
      if(form.id==='email-signin'){
        emailInput=String(fields.get('email')||'').trim();await auth.email(emailInput);emailSent=emailInput;
      }else if(form.id==='email-verify'){
        if(!emailSent)throw Error('Request a verification code first.');
        await auth.verifyEmail(emailSent,String(fields.get('code')||'').trim());
      }else{
        if(!signedIn||authStatus!=='signed-in'||account?.teamId||account?.claim?.status==='pending'||!account?.availableTeams?.includes(claimDraft))throw Error('Franchise access changed. Refresh access before requesting a team.');
        account=await auth.rpc('spike_request_franchise',{p_team:claimDraft});if(production)await refreshAccount();claimDraft=null;toast('Franchise request sent for commissioner approval.');
      }
    }catch(error){authError=error.message||'The request failed. Try again.';}
    finally{authBusy=false;render();}
  }
  async function reviewClaim(button){
    if(authBusy||!account?.isCommissioner)return;
    authBusy=true;authError='';button.disabled=true;
    try{claims=await auth.rpc('spike_review_franchise_claim',{p_user:button.dataset.user,p_approve:button.dataset.review==='approve'});toast('Franchise claim reviewed.');}
    catch(error){authError=error.message;toast(authError);}
    finally{authBusy=false;render();}
  }
  function simulateCut(source,contractId){
    const c=source.contracts.find(c=>c.id===contractId);
    if(!c||c.teamId!==source.demoTeamId||c.releaseYear||c.endYear<source.openYear)throw new Error('This contract has no future rights to release.');
    const year=source.openYear,changes=[];
    for(let y=year;y<=c.endYear&&y<year+2;y++){
      const cents=Math.round(c.salaryCents*(y===year?.5:.25));
      source.charges.push({id:`cut-${c.id}-${y}`,teamId:c.teamId,year:y,cents,player:player(c.playerId).name,reason:'Contract cut'});
      changes.push({year:y,before:c.salaryCents,after:cents});
    }
    c.releaseYear=year;c.optionYear=null;
    return {c,changes};
  }
  async function openCut(contractId){
    if(reviewOnly||termsRehearsal||cutBusy||!canManageYear()||route()!=='my-team')return;
    const current=data.contracts.find(c=>c.id===contractId);if(!current)return;
    if(connected){
      if(!account?.teamId||current.teamId!==account.teamId||authStatus!=='signed-in')return;
      cutBusy=true;
      try{
        const p=await auth.rpc('spike_preview_cut',{p_contract:contractId});
        if(!account?.teamId||current.teamId!==account.teamId||route()!=='my-team')return;
        const before=p.budget_before,after=p.budget_after;
        state.preview={contractId,server:p,requestId:crypto.randomUUID()};
        $('#dialog-title').textContent='Cut '+player(current.playerId).name+'?';
        $('#confirm-cut').textContent=production?'Confirm cut':'Confirm development cut';
        $('#cut-preview').innerHTML=`<p class="dialog-description">Releases contract rights beginning ${esc(p.effective_year)}. ${p.effective_year>p.budget_year?'The upcoming auction roster and budget do not change.':'The player enters the upcoming auction pool.'} Any committed-year salary remains unchanged.</p>${p.changes.length?`<div class="dialog-table" tabindex="0" role="region" aria-label="Scrollable cut charges"><table><thead><tr><th>Season</th><th class="number">Before</th><th class="number">Dead cap after</th><th class="number">Cap freed</th></tr></thead><tbody>${p.changes.map(r=>`<tr><td>${r.year}</td><td class="number">${fmt(r.before_cents)}</td><td class="number">${fmt(r.after_cents)}</td><td class="number good">${fmt(r.before_cents-r.after_cents)}</td></tr>`).join('')}</tbody></table></div>`:'<p>No guaranteed salary changes.</p>'}${p.relinquishes_option?'<p class="dialog-description">The unexercised rookie option will also be relinquished.</p>':''}<div class="preview-summary"><div><span>${esc(p.budget_year)} cap before cut</span><strong>${fmt(before.available_cents)}</strong></div><div><span>${esc(p.budget_year)} cap after cut</span><strong>${fmt(after.available_cents)}</strong></div><div><span>Required open slots</span><strong>${before.vacancies} → ${after.vacancies}</strong></div><div><span>Auction status</span><strong class="${after.ready?'good':'bad'}">${after.ready?'Ready':`${fmt(-after.discretionary_cents)} short`}</strong></div></div><p class="dialog-description">This is a final release in the ${production?'league':'fictional development'} ledger (commissioner correction only). No real Sleeper roster changes. ${current.termEditable?'This also locks the selected contract term.':''}</p>`;
        dialog.returnValue='';dialog.showModal();
      }catch(error){toast(error.message||'Could not preview the cut.');}
      finally{cutBusy=false;}
      return;
    }
    const p=player(current.playerId),copy=structuredClone(data),result=simulateCut(copy,contractId),before=stats(current.teamId,state.year),after=stats(current.teamId,state.year,copy);
    state.preview={contractId,copy,result};
    $('#dialog-title').textContent=`Cut ${p.name}?`;
    $('#cut-preview').innerHTML=`<p class="dialog-description">Effective in ${data.openYear}, this releases future rights and creates the dead-cap amounts below. Already paid 2026 charges are unchanged. This is only a simulation.</p><div class="dialog-table" tabindex="0" role="region" aria-label="Scrollable cut charges"><table><thead><tr><th>Season</th><th class="number">Before</th><th class="number">After</th><th class="number">Cap freed</th></tr></thead><tbody>${result.changes.map(r=>`<tr><td>${r.year}</td><td class="number">${fmt(r.before)} salary</td><td class="number">${fmt(r.after)} dead cap</td><td class="number good">${fmt(r.before-r.after)}</td></tr>`).join('')}</tbody></table></div><div class="preview-summary"><div><span>Available cap before cut</span><strong>${fmt(before.space)}</strong></div><div><span>Available cap after cut</span><strong>${fmt(after.space)}</strong></div><div><span>Required open slots</span><strong>${before.slots} → ${after.slots}</strong></div><div><span>Auction status</span><strong class="${after.ready?'good':'bad'}">${after.ready?'Ready':`${fmt(-after.discretionary)} short`}</strong></div></div><p class="dialog-description">Real contract cuts would be final. This demo does not drop anyone from Sleeper or change a live record.</p>`;
    dialog.returnValue='';dialog.showModal();
  }
  function toast(message){const node=$('#toast');node.textContent=message;node.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>{node.hidden=true},3900);}
  function reset(){if(reviewOnly)return;if(connected){loadDatabase();return;}data=demoCopy();playerIndex=new Map(data.directory.map(p=>[p.id,p]));state.preview=null;state.cutOutcome=null;state.page=1;state.year=2027;$('#season').value='2027';render();toast('Demo data reset.');}
  function exportCsv(){if(reviewOnly)return;
    const csvLine=row=>row.map(v=>`"${String(v).replaceAll('"','""')}"`).join(',');
    const csv=[['Team','Season','Retained salary cents','Dead cap cents','Available budget cents','Required open slots','Ready'],...data.teams.map(t=>{const s=stats(t.id);return [t.name,state.year,s.salary,s.dead,s.space,s.slots,s.ready?'yes':'no'];})].map(csvLine).join('\r\n');
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=`unbenannter-demo-${state.year}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function setMore(open){moreOpen=open;$('#nav').classList?.toggle('more-open',open);$('#more-nav').setAttribute?.('aria-expanded',String(open));}
  $('#more-nav').addEventListener('click',()=>setMore(!moreOpen));
  $('#nav').addEventListener('click',event=>{if(event.target.closest('a'))setMore(false);});
  $('#nav').addEventListener('keydown',event=>{if(event.key==='Escape'&&moreOpen){setMore(false);$('#more-nav').focus?.();}});
  window.addEventListener('hashchange',()=>{setMore(false);render();window.scrollTo({top:0,behavior:'instant'});view.focus?.({preventScroll:true});});
  $('#season').addEventListener('change',e=>{state.year=Number(e.target.value);state.page=1;render();});
  $('#reset-demo').addEventListener('click',reset);
  view.addEventListener('keydown',event=>{
    if(event.key==='Escape'){const info=$('.pool-data-info[open]');if(info?.open){info.open=false;info.querySelector('summary')?.focus();event.preventDefault();}}
  });
  view.addEventListener('click',event=>{
    const info=$('.pool-data-info[open]');if(info?.open&&!info.contains(event.target))info.open=false;
    if(event.target.id==='pool-sort-dialog'){event.target.close();return;}
    const button=event.target.closest('button');if(!button||button.disabled)return;
    if(button.hasAttribute('data-retry')){loadDatabase();return;}
    if(button.dataset.auth){accountAction(button.dataset.auth,button);return;}
    if(button.dataset.review){reviewClaim(button);return;}
    if(button.hasAttribute('data-auction-sample')){stageAuctionSample();return;}
    if(button.dataset.sort){const key=button.dataset.sort;if(state.sort===key)state.ascending=!state.ascending;else{state.sort=key;state.ascending=key==='team';}render();return;}
    if(button.hasAttribute('data-dismiss-cut')){state.cutOutcome=null;render();return;}
    if(button.hasAttribute('data-pool-reset')){state.query='';state.position='all';state.poolStatus='available';state.poolSort='auto';state.nflOnly=false;state.page=1;render();$('#pool-search').focus?.();return;}
    if(button.hasAttribute('data-pool-broaden')){state.position='all';state.poolStatus='all';state.nflOnly=false;state.page=1;refreshPoolFilters();$('#pool-search').focus?.({preventScroll:true});return;}
    if(button.id==='pool-sort'){openPoolSort();return;}
    if(button.hasAttribute('data-pool-sort-close')){$('#pool-sort-dialog').close();return;}
    if(button.dataset.poolMetric){const sheet=$('#pool-sort-dialog'),key=button.dataset.poolMetric;updatePoolSortSheet(key,poolSortKey(sheet.dataset.sort)===key?poolSortAscending(sheet.dataset.sort):poolDefaultAscending(key));return;}
    if(button.dataset.poolDirection){updatePoolSortSheet(poolSortKey($('#pool-sort-dialog').dataset.sort),button.dataset.poolDirection==='asc');return;}
    if(button.hasAttribute('data-pool-sort-apply')){const sheet=$('#pool-sort-dialog');state.poolSort=sheet.dataset.sort;sheet.close();state.page=1;refreshPoolFilters();$('#pool-sort')?.focus?.({preventScroll:true});return;}
    if(button.dataset.poolSort){const key=button.dataset.poolSort,active=effectivePoolSort(auctionValueSet(),previousStats(),allPool().some(p=>p.priorBidCents!=null));state.poolSort=poolSortValue(key,poolSortKey(active)===key?!poolSortAscending(active):poolDefaultAscending(key));state.page=1;refreshPoolFilters();$('#pool-results [data-pool-sort="'+key+'"]')?.focus?.({preventScroll:true});return;}
    if(button.dataset.poolPosition){state.position=button.dataset.poolPosition;state.page=1;refreshPoolFilters();return;}
    if(button.dataset.poolStatus){state.poolStatus=button.dataset.poolStatus;state.page=1;refreshPoolFilters();return;}
    if(button.dataset.page==='more'){const first=state.page*50+1;state.page++;renderPoolList();const row=$('#pool-results tbody .pool-row:nth-child('+first+')');if(row){row.tabIndex=-1;row.focus?.({preventScroll:true});}return;}
    if(button.dataset.cut){openCut(button.dataset.cut);return;}
    if(button.hasAttribute('data-reset')){reset();return;}
    if(button.hasAttribute('data-export'))exportCsv();
  });
  view.addEventListener('submit',event=>{accountForm(event);adminForm(event);seasonForm(event);auctionForm(event);termForm(event);});
  view.addEventListener('input',e=>{if(e.target.id==='pool-search'){state.query=e.target.value;state.page=1;refreshPoolFilters();}});
  view.addEventListener('change',e=>{
    if(e.target.dataset?.termId){updateTermPreview(e.target.closest('form'));return;}
    if(e.target.dataset?.tradeTeam){state[e.target.dataset.tradeTeam==='a'?'tradeA':'tradeB']=Number(e.target.value);render();return;}
    if(e.target.id==='roster-sort'){state.rosterSort=e.target.value;render();$('#roster-sort').focus?.();return;}
    if(e.target.id==='pool-nfl-only'){state.nflOnly=e.target.checked;state.page=1;refreshPoolFilters();return;}
    if(e.target.id==='pool-availability'){state.poolStatus=e.target.value;state.page=1;refreshPoolFilters();return;}
    if(e.target.id==='team-picker'){state.team=Number(e.target.value);location.hash=`teams/${state.team}`;}
  });
  dialog.addEventListener('close',async()=>{
    $('#confirm-cut').disabled=false;
    if(connected&&state.preview?.auction){
      const {input,server,requestId}=state.preview;state.preview=null;
      if(dialog.returnValue!=='confirm'||!server.can_finalize||authBusy||!account?.isCommissioner)return;
      authBusy=true;
      try{
        await auth.rpc('spike_confirm_auction',{p_input:input,p_revision:server.revision,p_request:requestId});
        state.auctionStage=null;
        await loadDatabase();await refreshAccount();toast('Auction finalized. New salaries are committed; contract terms are pending where applicable.');
      }catch(error){await loadDatabase();await refreshAccount();toast('Auction could not be finalized: '+error.message);}
      finally{authBusy=false;render();}return;
    }
    if(connected&&state.preview?.season){
      const {action,input,server,requestId}=state.preview;state.preview=null;
      if(dialog.returnValue!=='confirm'||authBusy||!account?.isCommissioner)return;
      authBusy=true;
      try{
        await auth.rpc('spike_confirm_season',{p_action:action,p_input:input,p_revision:server.revision,p_request:requestId});
        if(action==='season_close')state.year=server.next_year;
        await loadDatabase();await refreshAccount();
        toast(action==='schedule'?'Auction calendar saved.':action==='lock'?'Roster lock recorded.':'Season archived; next offseason opened.');
      }catch(error){await loadDatabase();await refreshAccount();toast('Season action could not be confirmed: '+error.message);}
      finally{authBusy=false;render();}return;
    }
    if(connected&&state.preview?.admin){
      const {action,input,server,requestId}=state.preview;state.preview=null;
      if(dialog.returnValue!=='confirm'||authBusy||!account?.isCommissioner)return;
      authBusy=true;
      try{
        await auth.rpc('spike_confirm_admin',{p_action:action,p_input:input,p_revision:server.revision,p_first_open:server.first_open,p_request:requestId});
        await loadDatabase();await refreshAccount();toast(action==='trade'?production?'Trade recorded.':'Development trade recorded.':'Audited correction recorded.');
      }catch(error){await loadDatabase();await refreshAccount();toast('Action could not be confirmed: '+error.message);}
      finally{authBusy=false;render();}return;
    }
    if(connected&&dialog.returnValue==='confirm'&&state.preview?.server&&!cutBusy){
      const {contractId,server,requestId}=state.preview;state.preview=null;cutBusy=true;
      try{const c=data.contracts.find(x=>x.id===contractId),name=player(c.playerId).name;await auth.rpc('spike_confirm_cut',{p_contract:contractId,p_revision:server.revision,p_effective_year:server.effective_year,p_request:requestId});state.cutOutcome={teamId:c.teamId,message:`${name} cut recorded. ${server.budget_year} budget: ${fmt(server.budget_after.available_cents)}; ${server.budget_after.vacancies} open spots. No live Sleeper data changed.`};await loadDatabase();if(account?.isCommissioner)await refreshAccount();toast(production?'Cut recorded. No live Sleeper data changed.':'Development cut recorded. No live Sleeper data changed.');}
      catch(error){state.cutOutcome={teamId:account?.teamId,error:true,message:'Cut could not be confirmed: '+error.message+' Review the refreshed roster before trying again.'};await loadDatabase();toast(state.cutOutcome.message);}
      finally{cutBusy=false;}return;
    }
    if(!reviewOnly&&!connected&&dialog.returnValue==='confirm'&&state.preview){
      const {copy,result}=state.preview;data=copy;
      data.activity.unshift({date:'Demo session',teamId:result.c.teamId,player:player(result.c.playerId).name,action:'Cut',detail:`Released ${data.openYear}+ rights; ${fmt(result.changes.reduce((a,r)=>a+r.after,0))} total dead cap`});
      state.cutOutcome={teamId:result.c.teamId,message:`${player(result.c.playerId).name} cut simulated. New auction budget ${fmt(stats(result.c.teamId,state.year).space)}. No live data changed.`};render();toast('Simulated cut recorded. No live data was changed.');
    }
    state.preview=null;
  });
  if(production){
    $('#profile-avatar').textContent='U';$('#profile-title').textContent='League visitor';$('#profile-detail').textContent='Sign in';
    $('#reset-demo').textContent='Refresh league';$('#reset-demo').hidden=true;$('#mode-link').hidden=true;$('#footer-mode-link').hidden=true;
    $('#source-label').textContent='Sign in';$('#source-footer').textContent='Unbenannter contract league';render();startAuth();
  }else if(connected){
    $('#profile-avatar').textContent='V';$('#profile-title').textContent='Development viewer';$('#profile-detail').textContent='Fictional records · Sign in';
    $('#reset-demo').textContent='Refresh database';$('#mode-link').href='?mode=demo';$('#mode-link').textContent='Offline demo';
    $('#footer-mode-link').href='?mode=demo';$('#footer-mode-link').textContent='Offline demo';
    $('#source-footer').textContent='Connecting to the development database…';loadDatabase();startAuth();
   }else if(reviewOnly){
    $('#profile-title').textContent='Private review';$('#profile-detail').textContent='Real records · Read only';$('#profile-avatar').textContent='R';$('#reset-demo').hidden=true;$('#mode-link').hidden=true;$('#footer-mode-link').hidden=true;$('#source-label').textContent='Private review';$('#source-footer').textContent='Local private review · As of '+data.sourceDate+' · Not connected to Supabase';
    document.querySelectorAll('#nav a').forEach(a=>{if(a.dataset.route==='commissioner')a.hidden=true;});
    if(hostedReview)startHostedReview();else render();
  }else{$('#mode-link').href='?mode=database';$('#mode-link').textContent='Development database';render();}
})();
