(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const base = window.demoFixtures;
  const params=new URLSearchParams(location.search),mode=params.get('mode');
  const hostedReview=mode==='review';
  const reviewOnly=base.reviewOnly===true||hostedReview;
  const connected = !reviewOnly&&(mode === 'database' || (mode !== 'demo' && location.protocol !== 'file:'));
  const state = {year:connected?null:2027,team:reviewOnly?base.demoTeamId:1,sort:'team',ascending:true,poolStatus:'available',position:'all',poolSort:'bid',query:'',page:1,preview:null};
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
  let data = demoCopy(), toastTimer, loadState=connected||hostedReview?'loading':'ready', loadError='', loadSequence=0;
  let authStatus=connected?'loading':'signed-out', authError='', account=null, accountEmail='', claims=[], adminEvents=[], authSequence=0, authBusy=false, cutBusy=false;
  const auth=window.leagueAuth;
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
  const playerIdentity = p => `<div class="player-identity"><span class="player-portrait" aria-hidden="true">${p.headshot&&/^\d+$/.test(p.id)?`<img loading="lazy" decoding="async" alt="" src="https://sleepercdn.com/content/nfl/players/thumb/${p.id}.jpg">`:''}<span>${esc(p.position)}</span></span><span><strong class="player-name">${esc(p.name)}</strong><small class="player-meta"><span class="position-pill pos-${esc(p.position)}">${esc(p.position)}</span>${p.nflTeam?' · '+esc(p.nflTeam):''}</small></span></div>`;
  const reviewNotice = () => reviewOnly?`<div class="notice review-notice"><span><strong>Private offseason preview.</strong> Real records reconciled through ${esc(data.sourceDate)}. The 2026 season is still active. No changes can be saved here.</span></div>`:'';
  function poolCompare(a,b){
    if(state.poolSort==='name')return a.name.localeCompare(b.name);
    if(state.poolSort==='name-desc')return b.name.localeCompare(a.name);
    if(state.poolSort==='salary')return (b.contract?.salaryCents??-1)-(a.contract?.salaryCents??-1)||a.name.localeCompare(b.name);
    return (b.priorBidCents??-1)-(a.priorBidCents??-1)||(a.searchRank??999999)-(b.searchRank??999999)||a.name.localeCompare(b.name);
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
    return heading(title,`${data.teams.length} teams · ${fmt(seasonCap())} salary cap · ${state.year===data.openYear?(season?.phase==='draft_locked'?'Roster locked':season?.phase==='active'?'Active season':'Offseason planning'):'Future projection'}`,state.year===data.openYear?`<div class="deadline"><small>Offseason roster lock</small><strong>${esc(lockLabel)}</strong></div>`:'')+
      `<section class="league-hero"><div><span class="hero-kicker">THE UNBENANNTER INVITATIONAL</span><h2>${state.year} offseason outlook</h2><p>${all.reduce((sum,s)=>sum+s.count,0)} continuing contracts across ${all.length} franchises.</p></div><a href="#pool" class="hero-link">Explore the auction pool <span aria-hidden="true">→</span></a></section><div class="metric-grid">${metric(active?'Cap compliance':'Auction readiness',`${ready} / ${all.length}`,`${all.length-ready} teams need to address a shortfall`,ready===all.length?'emphasis':'')}${metric('Average cap space',fmt(avg),`Across all ${all.length} franchises`,'emphasis')}${metric(active?'Locked auction inventory':'Auction inventory',`${pool}`,active?'Snapshot at roster lock':'Projected available players')}${metric('League dead cap',fmt(dead),`${active?'Committed':'Projected'} ${state.year} charges`)}</div>
      <section class="card"><div class="section-heading"><div><h2>League cap table</h2><p>${active?'Committed salary and remaining cap':'Retained contracts and projected auction budgets'}</p></div><div class="bar-explainer"><span><i class="swatch"></i>Salary</span><span><i class="swatch dead"></i>Dead cap</span></div></div>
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
  function teamPage(id,my=false){
    const t=team(id),s=stats(id),rows=(seasonInfo()?.archive?.contracts??data.contracts).filter(c=>isSalary(c,state.year,id)).sort((a,b)=>b.salaryCents-a.salaryCents);
    const isManager=!reviewOnly&&my&&state.year===data.openYear&&id===myTeamId();
    const archive=seasonInfo()?.archive;
    const deadRows=archive?archive.obligations.filter(o=>o.teamId===id&&o.kind==='dead_cap').map(o=>({...o,player:player(o.playerId)?.name??'Prior release',reason:'Dead cap'})):data.charges.filter(c=>c.teamId===id&&c.year===state.year);
    const options=(archive?.contracts??data.contracts).filter(c=>c.teamId===id&&canExercise(c,state.year));
    const futureRights=connected&&state.year===data.openYear?tradeCandidates(id).filter(c=>!isSalary(c,state.year,id)):[];
    const yearCols=archive?[state.year]:[state.year,state.year+1,state.year+2];
    const teamSelect=my?'':`<label class="team-picker">Select team <select class="select" id="team-picker">${data.teams.map(item=>`<option value="${item.id}" ${item.id===id?'selected':''}>${esc(item.name)}</option>`).join('')}</select></label>`;
    return `<div class="page-heading"><div class="heading-with-avatar">${avatar(t)}<div><h1>${esc(t.name)}</h1><p>${state.year} ${my?(reviewOnly?'· Manager preview':connected?'· Manager view':'· Demo manager view'):'· Contract roster'}</p></div></div>${teamSelect}</div>`+
      (my&&!reviewOnly?connected?`<div class="notice"><span><strong>Fictional development league.</strong> ${isManager?'Cuts are saved to the development database; no real Sleeper roster is changed.':'Select the working season to manage contracts.'}</span></div><div class="account-actions"><button class="button secondary" data-auth="signout">Sign out</button></div>`:`<div class="notice"><span><strong>Demo manager view.</strong> ${termsRehearsal?'Try assigning and revising new contracts. No persistent changes.':isManager?'Try a cut to preview the effect on next-season cap obligations. Changes reset when the page reloads.':'Select 2027 to simulate a contract decision.'}</span></div>`:'')+
      (isManager&&(connected||termsRehearsal)?termsPanel(id):'')+
      `<div class="metric-grid">${metric('Available cap',fmt(s.space),`${fmt(s.minimum)} required for open spots`,s.space<0?'negative':'emphasis')}${metric('Retained salary',fmt(s.salary),`${s.count} contracted players`)}${metric('Dead cap',fmt(s.dead),'Prior contract releases')}${metric('Open auction spots',String(s.slots),s.ready?'Auction ready':`${fmt(-s.discretionary)} below required minimum`,s.ready?'':'negative')}</div>
      <section class="card"><div class="section-heading"><div><h2>Contract roster</h2><p>${s.count} retained players · ${s.slots} open auction spots</p></div>${formatStatus(s)}</div>
      <div class="table-wrap" tabindex="0" role="region" aria-label="Scrollable team contract roster"><table aria-label="Team contract roster"><thead><tr><th>Player</th><th class="number">Annual salary</th><th>Through</th>${yearCols.map((y,i)=>`<th class="number ${i===0?'column-year':''}">${y}</th>`).join('')}<th>Option</th>${isManager?'<th>Action</th>':''}</tr></thead><tbody>
      ${rows.length?rows.map(c=>{const p=player(c.playerId);return `<tr><td>${playerIdentity(p)}</td><td class="number">${fmt(c.salaryCents)}</td><td>${c.termPending?'<span class="quiet">Term pending</span>':c.endYear+(c.termEditable?' <small class="quiet">(editable)</small>':`<small class="player-meta">${Math.max(0,c.endYear-state.year+1)} yr${c.endYear===state.year?'':'s'} remaining</small>`)}</td>${yearCols.map((y,i)=>`<td class="number ${i===0?'row-year':''}">${isSalary(c,y,id)?fmt(connected?salaryObligation(c,y).cents:c.salaryCents):'<span class="quiet">—</span>'}</td>`).join('')}<td class="tag-option">${c.optionYear?`${c.optionYear} option`:'—'}</td>${isManager?`<td>${connected&&c.teamId!==id?'<span class="quiet">Rights transferred</span>':`<button type="button" class="button ghost small" data-cut="${c.id}" ${termsRehearsal||connected&&(c.releaseYear||c.termPending||c.termEditable&&contractTerm(c)===1)?'disabled':''}>Cut</button>`}</td>`:''}</tr>`}).join(''):`<tr><td colspan="${yearCols.length+4+(isManager?1:0)}" class="empty">No guaranteed contracts for ${state.year}.</td></tr>`}
      </tbody></table></div><div class="legend-row"><span>Salary rows represent contractual obligations, not live Sleeper rosters.</span></div></section>`+
      (futureRights.length?`<section class="card"><div class="section-heading"><div><h2>Future contract rights</h2><p>These rights belong to this franchise but are not part of its retained salary roster in ${state.year}.</p></div></div><div class="summary-content"><ul class="mini-list">${futureRights.map(c=>`<li><div><strong>${esc(player(c.playerId).name)}</strong><div class="quiet">${fmt(c.salaryCents)} · through ${c.endYear}${c.optionYear?` · ${c.optionYear} option`:''}</div></div>${isManager?`<button type="button" class="button ghost small" data-cut="${esc(c.id)}">Cut</button>`:''}</li>`).join('')}</ul></div></section>`:'')+
      (options.length?`<section class="card"><div class="section-heading"><h2>Conditional rookie options</h2></div><div class="summary-content"><ul class="mini-list">${options.map(c=>`<li><span><strong>${esc(player(c.playerId).name)}</strong> <span class="position-tag">${esc(player(c.playerId).position)}</span></span><span class="detail">${fmt(c.salaryCents)} if exercised</span></li>`).join('')}</ul></div></section>`:'')+
      `<section class="card"><div class="section-heading"><div><h2>Dead cap detail</h2><p>Charges stay with the team responsible for the release.</p></div></div><div class="table-wrap" tabindex="0" role="region" aria-label="Scrollable dead cap detail"><table><thead><tr><th>Player / source</th><th>Charge</th><th class="number">${state.year}</th></tr></thead><tbody>${deadRows.length?deadRows.map(r=>`<tr><td>${esc(r.player)}</td><td class="quiet">${esc(r.reason)}</td><td class="number">${fmt(r.cents)}</td></tr>`).join(''):'<tr><td colspan="3" class="empty">No dead cap this season.</td></tr>'}</tbody></table></div></section>`;
  }
  function poolPage(){
    const pool=allPool(), count=type=>pool.filter(p=>p.availability===type).length;
    const previous=pool.some(p=>p.priorBidCents!=null),featured=pool.filter(p=>p.availability==='available'&&p.priorBidCents>0).sort((a,b)=>b.priorBidCents-a.priorBidCents).slice(0,4);
    return heading(`${state.year} auction pool`,seasonInfo()?.lockedInventory?'Inventory frozen at the roster deadline.':'Projected availability. As owners release future rights, players enter the pool.')+
      `<div class="auction-hero"><div><p class="auction-hero-label">Projected available players</p><strong>${count('available').toLocaleString('en-US')}</strong><p>${count('retained')} retained · ${count('conditional')} conditional</p></div><div class="auction-hero-budget"><p class="auction-hero-label">League auction budget</p><strong>${fmt(data.teams.reduce((a,t)=>a+stats(t.id).space,0))}</strong><p>Across ${data.teams.length} franchises</p></div></div>`+
      (featured.length?`<section class="featured-section"><div class="featured-title"><h2>Top returning auction players</h2><span>By 2026 winning bid, not a 2027 ranking</span></div><div class="featured-grid">${featured.map(p=>`<article class="featured-player">${playerIdentity(p)}<div><strong>${fmt(p.priorBidCents)}</strong><small>2026 bid</small></div></article>`).join('')}</div></section>`:'')+
      `<section class="card pool-card"><div class="section-heading"><div><h2>Player inventory</h2><p>${previous?'2026 auction prices and projected contract rights. Incoming rookies will be added when available.':'Search by position and contract status.'}</p></div></div><div class="search-toolbar"><input id="pool-search" class="search" type="search" placeholder="Search player or NFL team" aria-label="Search players" value="${esc(state.query)}"><div class="filters"><select id="position-filter" class="select" aria-label="Filter position">${[['all','All positions'],['QB','QB'],['RB','RB'],['WR','WR'],['TE','TE'],['K','K'],['DEF','DEF']].map(([v,l])=>`<option value="${v}" ${state.position===v?'selected':''}>${l}</option>`).join('')}</select><select id="pool-sort" class="select" aria-label="Sort players">${[['bid',previous?'2026 bid: high to low':'Default order'],['name','Name: A–Z'],['name-desc','Name: Z–A'],['salary','Contract salary: high to low']].map(([v,l])=>`<option value="${v}" ${state.poolSort===v?'selected':''}>${l}</option>`).join('')}</select></div><div class="tabs" role="group" aria-label="Availability">${[['available','Available'],['retained','Retained'],['conditional','Conditional'],['all','All']].map(([v,l])=>`<button type="button" aria-pressed="${state.poolStatus===v}" class="tab ${state.poolStatus===v?'active':''}" data-pool-status="${v}">${l} <small>${v==='all'?pool.length:count(v)}</small></button>`).join('')}</div></div><div id="pool-results"></div></section>`;
  }
  function renderPoolList(){
    const holder=$('#pool-results');if(!holder)return;
    const q=state.query.toLowerCase().trim(),inventory=allPool(),previous=inventory.some(p=>p.priorBidCents!=null);
    const pool=inventory.filter(p=>(state.poolStatus==='all'||p.availability===state.poolStatus)&&(state.position==='all'||p.position===state.position)&&(!q||`${p.name} ${p.nflTeam||''}`.toLowerCase().includes(q))).sort(poolCompare);
    const size=16,pages=Math.max(1,Math.ceil(pool.length/size));state.page=Math.min(pages,state.page);
    const items=pool.slice((state.page-1)*size,state.page*size),label={available:'Available',conditional:'Conditional',retained:'Retained'};
    holder.innerHTML=`<div class="table-wrap" tabindex="0" role="region" aria-label="Scrollable auction inventory"><table class="inventory-table" aria-label="Auction inventory"><thead><tr><th>Player</th><th>Availability</th>${previous?'<th class="number">2026 bid</th>':''}<th>Contract holder</th><th class="number">Salary</th></tr></thead><tbody>${items.length?items.map(p=>`<tr><td>${playerIdentity(p)}</td><td>${badge(label[p.availability],p.availability)}<small class="player-meta">${esc(p.reason)}</small></td>${previous?`<td class="number">${p.priorBidCents==null?'–':fmt(p.priorBidCents)}</td>`:''}<td>${p.contract?`<a class="table-link" href="#teams/${p.contract.teamId}">${esc(team(p.contract.teamId).name)}</a>`:'–'}</td><td class="number">${p.contract?fmt(p.contract.salaryCents):'–'}</td></tr>`).join(''):`<tr><td colspan="${previous?5:4}" class="empty">No players match these filters.</td></tr>`}</tbody></table></div><div class="legend-row"><span class="pagination-info">${pool.length?`${(state.page-1)*size+1}-${Math.min(state.page*size,pool.length)} of ${pool.length}`:'0 players'}</span><div class="page-controls"><button class="button secondary small" type="button" data-page="prev" ${state.page===1?'disabled':''}>Previous</button><button class="button secondary small" type="button" data-page="next" ${state.page>=pages?'disabled':''}>Next</button></div></div>`;
  }

  function activityPage(){
    return heading('League activity',connected?'Public contract decisions from the fictional development ledger.':'Contract trades and releases.')+
      `<section class="card"><div class="section-heading"><h2>Transactions and actions</h2></div><div class="table-wrap" tabindex="0" role="region" aria-label="Scrollable transactions and actions"><table><thead><tr><th>Date</th><th>Team</th><th>Player / action</th><th>Type</th><th>Detail</th></tr></thead><tbody>${data.activity.map(a=>`<tr><td class="quiet">${esc(a.date)}</td><td>${teamLink(team(a.teamId))}</td><td class="player-name">${esc(a.player)}</td><td><span class="badge">${esc(a.action)}</span></td><td>${esc(a.detail)}</td></tr>`).join('')}</tbody></table></div></section>`;
  }
  function accountPage(){
    if(authStatus==='loading')return heading('My team','Checking your sign-in…');
    if(authStatus==='error')return heading('My team','Sign-in unavailable')+
      `<section class="card account-card"><div class="summary-content"><p role="alert">${esc(authError)}</p><div class="account-actions"><button class="button secondary" data-auth="refresh">Retry account check</button>${accountEmail?'<button class="button secondary" data-auth="signout">Sign out</button>':''}</div></div></section>`;
    if(authStatus==='signed-out')return heading('My team','Sign in to request your franchise.')+
      `<section class="card account-card"><div class="section-heading"><h2>Sign in</h2></div><div class="summary-content"><button type="button" class="button discord-button" data-auth="discord" ${authBusy?'disabled':''}>Continue with Discord</button><form class="account-form" id="email-signin"><label>Email address<input class="search" type="email" name="email" required autocomplete="email" placeholder="you@example.com"></label><button type="submit" class="button secondary" ${authBusy?'disabled':''}>Send sign-in link</button></form><p>Use the same browser to open your email link. Email delivery must be configured before league invitations. Discord is ready for the first development test.</p>${authError?`<p class="bad" role="alert">${esc(authError)}</p>`:''}<p>Signing in does not grant roster permissions. The commissioner approves franchise claims separately.</p></div></section>`;
    if(account?.teamId&&team(account.teamId))return teamPage(account.teamId,true);
    const claim=account?.claim,available=data.teams.filter(t=>account?.availableTeams?.includes(t.id));
    return heading('My team','Request a franchise in the fictional development league.')+
      `<section class="card account-card"><div class="section-heading"><h2>Franchise access</h2><button class="button secondary" data-auth="signout">Sign out</button></div><div class="summary-content"><p class="account-status">Signed in as ${esc(accountEmail||'verified account')}</p>${claim?.status==='pending'?`<div class="notice"><strong>Pending: ${esc(team(claim.teamId)?.name||'Franchise')}</strong><span>Commissioner approval required.</span></div>`:claim?.status==='rejected'?'<div class="notice warning">Your last request was declined. You may request an available franchise.</div>':''}${claim?.status!=='pending'&&available.length?`<form class="account-form" id="claim-form"><label>Choose franchise<select class="select" name="team" required><option value="">Select a franchise</option>${available.map(t=>`<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></label><button class="button" type="submit" ${authBusy?'disabled':''}>Request access</button></form>`:''}${!available.length&&!claim?'<p>No unassigned franchises are available. Contact the commissioner.</p>':''}<div class="account-actions"><button type="button" class="button secondary" data-auth="refresh">Refresh access</button>${account?.isCommissioner?'<a class="button secondary" href="#commissioner">Commissioner dashboard</a>':''}</div>${authError?`<p class="bad" role="alert">${esc(authError)}</p>`:''}</div></section>`;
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
      <div class="account-actions"><button type="button" class="button ghost small" data-auction-sample>Load fictional rehearsal</button></div>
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
      $('#cut-preview').innerHTML=`<p class="dialog-description">Effective ${esc(p.effective_year)}. Committed salary and locked roster obligations remain unchanged.</p>${action==='correction'?`<p><strong>Reason:</strong> ${esc(input.reason)}</p>`:''}<div class="dialog-table" tabindex="0" role="region" aria-label="Contract changes"><table><thead><tr><th>Player</th><th>Rights</th><th>Season charges</th></tr></thead><tbody>${p.contracts.map(c=>`<tr><td>${esc(name(c.contract_id))}</td><td>${c.from_team===c.to_team?(c.release_before?'Restore to ':'')+esc(teamName(c.to_team)):esc(teamName(c.from_team))+' → '+esc(teamName(c.to_team))}${c.option_after==='available'?'<small class="quiet">Rookie option retained</small>':''}</td><td>${c.rows.length?c.rows.map(r=>`<div>${r.year}: ${fmt(r.before_cents)} ${esc(r.before_kind.replace('_',' '))} → ${fmt(r.after_cents)} ${esc(r.after_kind.replace('_',' '))}</div>`).join(''):'No guaranteed salary changes'}</td></tr>`).join('')}</tbody></table></div>${p.budgets.length?`<h3>Auction budget impact</h3><div class="dialog-table" tabindex="0" role="region" aria-label="Auction budget changes"><table><thead><tr><th>Year / team</th><th>Before</th><th>After</th><th>Open spots</th></tr></thead><tbody>${p.budgets.map(b=>`<tr><td>${b.year} · ${esc(teamName(b.team_id))}</td><td class="number">${fmt(b.before_budget)}</td><td class="number ${b.ready?'':'bad'}">${fmt(b.after_budget)}${b.ready?'':`<small>${fmt(b.after_slots*100-b.after_budget)} short</small>`}</td><td class="number">${b.before_slots} → ${b.after_slots}</td></tr>`).join('')}</tbody></table></div>`:''}<p class="dialog-description">This records a new audited action in the fictional development ledger. It does not update Sleeper. ${action==='trade'&&p.contracts.some(x=>data.contracts.find(c=>c.id===x.contract_id)?.termEditable)?'A transferred auction contract’s selected term becomes final.':''}</p>`;
      dialog.returnValue='';dialog.showModal();
    }catch(error){toast(error.message||'Could not preview the action.');}
    finally{authBusy=false;if(submit)submit.disabled=false;}
  }
  function commissionClaims(){
    if(authStatus!=='signed-in'||!account?.isCommissioner)return heading('Commissioner','Commissioner access requires a verified account and an explicit role assignment.')+
      '<section class="card account-card"><div class="summary-content"><p>Sign in to manage franchise access. No account can promote itself.</p><a class="button" href="#my-team">Go to sign in</a></div></section>';
    return heading('Commissioner','Manage season dates, franchise claims, trades and corrections in the fictional development league.',`<div class="account-actions"><a class="button" href="?mode=review#overview">Review real league</a><button class="button secondary" data-auth="signout">Sign out</button></div>`)+
      `<section class="card account-card"><div class="section-heading"><h2>Pending claims</h2><button class="button secondary" data-auth="refresh">Refresh</button></div><div class="summary-content">${claims.length?claims.map(c=>`<div class="claim-row"><div><strong>${esc(team(c.teamId)?.name||'Franchise')}</strong><small>${esc(c.email||'Verified account')}</small></div><div class="account-actions"><button class="button" data-review="approve" data-user="${esc(c.userId)}" ${authBusy?'disabled':''}>Approve</button><button class="button secondary" data-review="reject" data-user="${esc(c.userId)}" ${authBusy?'disabled':''}>Decline</button></div></div>`).join(''):'<p>No pending claims.</p>'}${authError?`<p class="bad" role="alert">${esc(authError)}</p>`:''}</div></section>`+seasonControls()+auctionControls()+termProgress()+commissionerForms();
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
  function route(){let hash=location.hash.slice(1)||'overview';let [name,id]=hash.split('/');if(!['overview','teams','pool','activity','my-team','commissioner','rules'].includes(name))name='overview';if(name==='teams'&&team(id))state.team=Number(id);return name;}
  function render(){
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
    const phase=seasonInfo()?.phase;
    $('#phase-label').textContent=state.year+' '+(phase==='draft_locked'?'roster locked':phase==='active'?'active':phase==='closed'?'closed':state.year===data.openYear?'offseason':'projection');
    view.innerHTML=reviewNotice()+(page==='overview'?(phase==='closed'?historyPage():overview()):page==='teams'?teamPage(state.team):page==='my-team'?(connected?accountPage():teamPage(data.demoTeamId,true)):page==='pool'?poolPage():page==='activity'?activityPage():page==='rules'?rulesPage():commissionerPage());
    if(page==='pool')renderPoolList();
  }
  async function loadDatabase(){
    if(reviewOnly)return;
    const seq=++loadSequence;
    loadState='loading';$('#source-label').textContent='Connecting…';$('#season').disabled=true;$('#reset-demo').disabled=true;render();
    try {
      const snapshot=await window.leagueBackend.load();
      if(seq!==loadSequence)return;
      const summaries=new Map([...snapshot.summaries,...snapshot.seasons.flatMap(s=>s.archive?.summaries??[])].map(s=>[`${s.teamId}:${s.year}`,s]));
      if(!snapshot.seasons.length||!snapshot.seasons.every(s=>snapshot.teams.every(t=>summaries.has(`${t.id}:${s.year}`))))throw Error('Incomplete team-season totals.');
      data=snapshot;summaryIndex=summaries;playerIndex=new Map(data.directory.map(p=>[p.id,p]));
      obligationIndex=new Map(data.obligations.map(o=>[`${o.contractId}:${o.year}`,o]));
      if(!data.seasons.some(s=>s.year===state.year))state.year=data.openYear;
      if(!team(state.team))state.team=data.teams[0].id;
      $('#season').innerHTML=data.seasons.map(s=>`<option value="${s.year}">${s.year}</option>`).join('');$('#season').value=String(state.year);
      $('#source-label').textContent='Development database';
      $('#source-footer').textContent='Connected to Supabase · Fictional league records · Updated '+new Date(data.snapshotAt).toLocaleString('en-US');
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
    const seq=++authSequence;authStatus='loading';account=null;claims=[];adminEvents=[];authError='';render();
    try{
      const next=await auth.rpc('spike_account_state');
      const queue=next.isCommissioner?await auth.rpc('spike_list_franchise_claims'):[];
      const events=next.isCommissioner?await auth.rpc('spike_admin_events'):[];
      if(seq!==authSequence)return;
      account=next;claims=queue;adminEvents=events;authStatus='signed-in';
      $('#profile-title').textContent=next.isCommissioner?'Development commissioner':next.teamId?'Development manager':'Verified account';
      $('#profile-detail').textContent=next.teamId?'Franchise assigned':'Fictional league';
    }catch(error){if(seq!==authSequence)return;authStatus='error';authError=error.message||'Account access could not be checked.';}
    finally{if(seq===authSequence)render();}
  }
  function startAuth(){
    if(authStarted){refreshAccount();return;}
    try{
      if(!auth)throw Error('Authentication is not available. Reload the current development page.');
      auth.start(async session=>{
        ++authSequence;account=null;claims=[];adminEvents=[];authError='';authBusy=false;signedIn=Boolean(session?.user);accountEmail=session?.user?.email||'';
        if(!signedIn){authStatus='signed-out';$('#profile-title').textContent='Development viewer';$('#profile-detail').textContent='Fictional records · Sign in';if(dialog.open){state.preview=null;dialog.close();}render();return;}
        await refreshAccount();
        try{if(sessionStorage.getItem('unbenannter-return')==='my-team'){sessionStorage.removeItem('unbenannter-return');location.hash='my-team';render();}}catch(_){/* sign-in remains usable */}
      });authStarted=true;
    }catch(error){authStatus='error';authError=error.message;render();}
  }
  async function accountAction(action,button){
    if(reviewOnly||authBusy)return;
    if(action==='refresh'){startAuth();return;}
    authBusy=true;authError='';if(button)button.disabled=true;
    try{
      if(action==='discord'){await auth.discord();return;}
      if(action==='signout'){await auth.signOut();signedIn=false;accountEmail='';account=null;claims=[];adminEvents=[];authStatus='signed-out';++authSequence;location.hash='my-team';render();}
    }catch(error){authError=error.message;toast(authError);}
    finally{authBusy=false;render();}
  }
  async function accountForm(event){
    const form=event.target;if(!['email-signin','claim-form'].includes(form.id))return;
    event.preventDefault();if(reviewOnly||authBusy)return;
    authBusy=true;authError='';const fields=new FormData(form);const submit=form.querySelector('button[type=submit]');if(submit)submit.disabled=true;
    try{
      if(form.id==='email-signin'){await auth.email(String(fields.get('email')).trim());toast('Check your email for a sign-in link. Open it in this browser.');}
      else{if(!signedIn||authStatus!=='signed-in')throw Error('Sign in before requesting access.');account=await auth.rpc('spike_request_franchise',{p_team:Number(fields.get('team'))});toast('Franchise request sent for commissioner approval.');}
    }catch(error){authError=error.message;toast(authError);}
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
    if(reviewOnly||termsRehearsal||cutBusy||state.year!==data.openYear||route()!=='my-team')return;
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
        $('#confirm-cut').textContent='Confirm development cut';
        $('#cut-preview').innerHTML=`<p class="dialog-description">Effective ${esc(p.effective_year)}. Any committed-year salary and locked roster obligations remain unchanged.</p>${p.changes.length?`<div class="dialog-table" tabindex="0" role="region" aria-label="Scrollable cut charges"><table><thead><tr><th>Season</th><th class="number">Before</th><th class="number">After</th><th class="number">Cap freed</th></tr></thead><tbody>${p.changes.map(r=>`<tr><td>${r.year}</td><td class="number">${fmt(r.before_cents)}</td><td class="number">${fmt(r.after_cents)}</td><td class="number good">${fmt(r.before_cents-r.after_cents)}</td></tr>`).join('')}</tbody></table></div>`:'<p>No guaranteed salary changes.</p>'}${p.relinquishes_option?'<p class="dialog-description">The unexercised rookie option will also be relinquished.</p>':''}<div class="preview-summary"><div><span>${esc(p.budget_year)} cap before cut</span><strong>${fmt(before.available_cents)}</strong></div><div><span>${esc(p.budget_year)} cap after cut</span><strong>${fmt(after.available_cents)}</strong></div><div><span>Required open slots</span><strong>${before.vacancies} → ${after.vacancies}</strong></div><div><span>Auction status</span><strong class="${after.ready?'good':'bad'}">${after.ready?'Ready':`${fmt(-after.discretionary_cents)} short`}</strong></div></div><p class="dialog-description">This permanently records a cut in the fictional development ledger only. No real Sleeper roster changes. ${current.termEditable?'This also locks the selected contract term.':''}</p>`;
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
  function reset(){if(reviewOnly)return;if(connected){loadDatabase();return;}data=demoCopy();playerIndex=new Map(data.directory.map(p=>[p.id,p]));state.preview=null;state.page=1;state.year=2027;$('#season').value='2027';render();toast('Demo data reset.');}
  function exportCsv(){if(reviewOnly)return;
    const csvLine=row=>row.map(v=>`"${String(v).replaceAll('"','""')}"`).join(',');
    const csv=[['Team','Season','Retained salary cents','Dead cap cents','Available budget cents','Required open slots','Ready'],...data.teams.map(t=>{const s=stats(t.id);return [t.name,state.year,s.salary,s.dead,s.space,s.slots,s.ready?'yes':'no'];})].map(csvLine).join('\r\n');
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=`unbenannter-demo-${state.year}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  window.addEventListener('hashchange',()=>{render();window.scrollTo({top:0,behavior:'instant'});});
  $('#season').addEventListener('change',e=>{state.year=Number(e.target.value);state.page=1;render();});
  $('#reset-demo').addEventListener('click',reset);
  view.addEventListener('click',event=>{
    const button=event.target.closest('button');if(!button||button.disabled)return;
    if(button.hasAttribute('data-retry')){loadDatabase();return;}
    if(button.dataset.auth){accountAction(button.dataset.auth,button);return;}
    if(button.dataset.review){reviewClaim(button);return;}
    if(button.hasAttribute('data-auction-sample')){stageAuctionSample();return;}
    if(button.dataset.sort){const key=button.dataset.sort;if(state.sort===key)state.ascending=!state.ascending;else{state.sort=key;state.ascending=key==='team';}render();return;}
    if(button.dataset.poolStatus){state.poolStatus=button.dataset.poolStatus;state.page=1;render();return;}
    if(button.dataset.page){state.page+=button.dataset.page==='next'?1:-1;renderPoolList();return;}
    if(button.dataset.cut){openCut(button.dataset.cut);return;}
    if(button.hasAttribute('data-reset')){reset();return;}
    if(button.hasAttribute('data-export'))exportCsv();
  });
  view.addEventListener('submit',event=>{accountForm(event);adminForm(event);seasonForm(event);auctionForm(event);termForm(event);});
  view.addEventListener('input',e=>{if(e.target.id==='pool-search'){state.query=e.target.value;state.page=1;renderPoolList();}});
  view.addEventListener('change',e=>{
    if(e.target.dataset?.termId){updateTermPreview(e.target.closest('form'));return;}
    if(e.target.dataset?.tradeTeam){state[e.target.dataset.tradeTeam==='a'?'tradeA':'tradeB']=Number(e.target.value);render();return;}
    if(e.target.id==='position-filter'){state.position=e.target.value;state.page=1;renderPoolList();}
    if(e.target.id==='pool-sort'){state.poolSort=e.target.value;state.page=1;renderPoolList();}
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
        await loadDatabase();await refreshAccount();toast(action==='trade'?'Development trade recorded.':'Audited correction recorded.');
      }catch(error){await loadDatabase();await refreshAccount();toast('Action could not be confirmed: '+error.message);}
      finally{authBusy=false;render();}return;
    }
    if(connected&&dialog.returnValue==='confirm'&&state.preview?.server&&!cutBusy){
      const {contractId,server,requestId}=state.preview;state.preview=null;cutBusy=true;
      try{await auth.rpc('spike_confirm_cut',{p_contract:contractId,p_revision:server.revision,p_effective_year:server.effective_year,p_request:requestId});await loadDatabase();if(account?.isCommissioner)await refreshAccount();toast('Development cut recorded. No live Sleeper data changed.');}
      catch(error){await loadDatabase();toast('Cut could not be confirmed: '+error.message+' Review the refreshed roster before trying again.');}
      finally{cutBusy=false;}return;
    }
    if(!reviewOnly&&!connected&&dialog.returnValue==='confirm'&&state.preview){
      const {copy,result}=state.preview;data=copy;
      data.activity.unshift({date:'Demo session',teamId:result.c.teamId,player:player(result.c.playerId).name,action:'Cut',detail:`Released ${data.openYear}+ rights; ${fmt(result.changes.reduce((a,r)=>a+r.after,0))} total dead cap`});
      render();toast('Simulated cut recorded. No live data was changed.');
    }
    state.preview=null;
  });
  if(connected){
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
