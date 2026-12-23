/* Read-only Sleeper adapter and spreadsheet-paste fallback. No credentials.
   Financial validation and all writes occur in the authenticated database RPC. */
(() => {
  'use strict';
  const positive = (value,label) => {
    const n=String(value??'').trim();
    if(!/^[1-9]\d{0,8}$/.test(n))throw Error(label+' must be a positive integer.');
    return Number(n);
  };
  const bidCents=(value,keeper,label)=>{
    const n=String(value??'').trim();
    if(keeper&&!n)return 0;
    if(!/^\d{1,7}$/.test(n)||(!keeper&&Number(n)<1))throw Error(label+' needs a whole-dollar winning bid of at least $1.');
    return Number(n)*100;
  };
  const bool=(v,label,optional=false)=>{
    if(v===true||v===1||/^(true|yes|1|rookie)$/i.test(String(v).trim()))return true;
    if(v===false||v===0||/^(false|no|0|veteran)$/i.test(String(v).trim()))return false;
    if(optional&&(v==null||String(v).trim()===''))return null;
    throw Error(label+' must be yes or no.');
  };
  const row=(p,idx)=>{
    const label='Row '+(idx+1),keeper=bool(p.keeper,label+' keeper');
    const player_id=String(p.player_id??'').trim(),name=String(p.name??'').trim(),position=String(p.position??'').trim();
    if(!/^[A-Za-z0-9_-]{1,64}$/.test(player_id))throw Error(label+' is missing a valid Sleeper player ID.');
    return {pick_no:positive(p.pick_no,label+' pick number'),player_id,roster_id:positive(p.roster_id,label+' roster ID'),
      name,position,amount_cents:bidCents(p.bid,keeper,label),keeper,rookie:keeper?false:bool(p.rookie,label+' rookie',true)};
  };
  function normalizeSleeper(picks,draftRef,slotMap={}){
    if(!Array.isArray(picks)||picks.length>400)throw Error('Sleeper did not return a valid list of picks.');
    return picks.map((p,i)=>{
      if(p.draft_id!=null&&String(p.draft_id)!==draftRef)throw Error('Sleeper returned a pick from another draft.');
      const m=p.metadata??{},keeper=p.is_keeper===true||p.is_keeper===1||p.is_keeper==='true'||p.is_keeper==='1';
      const exp=m.years_exp??m.years_of_experience;
      const rookie=exp==null||String(exp).trim()===''?null:/^\d+$/.test(String(exp))?Number(exp)===0:null;
      return row({pick_no:p.pick_no,player_id:p.player_id,roster_id:p.roster_id??slotMap[p.draft_slot],name:[m.first_name,m.last_name].filter(Boolean).join(' ')||m.full_name||'',position:m.position||'',bid:m.amount??p.amount,keeper,rookie},i);
    });
  }
  function manualRows(text){
    if(typeof text!=='string'||text.length>500000)throw Error('Paste or file is too large.');
    const lines=text.replace(/^\uFEFF/,'').replace(/^[\r\n]+|[\r\n]+$/g,'').split(/\r?\n/);
    const headers=lines.shift().split('\t').map(h=>h.trim().toLowerCase());
    const required=['pick_no','player_id','roster_id','bid','keeper','rookie'];
    if(required.some(h=>!headers.includes(h))||new Set(headers).size!==headers.length)
      throw Error('Use the tab-separated template headers (including pick_no, player_id, roster_id, bid, keeper, rookie).');
    if(lines.length>400)throw Error('Import is limited to 400 picks.');
    return lines.filter(l=>l.trim()).map((line,i)=>{
      const cells=line.split('\t');
      if(cells.length!==headers.length)throw Error('Row '+(i+1)+' has the wrong number of columns.');
      return row(Object.fromEntries(headers.map((h,j)=>[h,cells[j]])),i);
    });
  }
  const template='pick_no\tplayer_id\troster_id\tbid\tkeeper\trookie\tname\tposition';
  function draftId(value){
    const s=String(value??'').trim();
    if(/^\d{1,30}$/.test(s))return s;
    const m=s.match(/^https:\/\/(?:www\.)?sleeper\.(?:com|app)\/draft\/nfl\/(\d{1,30})(?:[/?#].*)?$/i);
    if(m)return m[1];
    throw Error('Enter the Sleeper draft ID or a Sleeper NFL draft URL.');
  }
  async function loadSleeper(value,year){
    const ref=draftId(value),base='https://api.sleeper.app/v1/draft/'+ref;
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),15000);
    try{
      const read=async url=>{const response=await fetch(url,{signal:controller.signal,cache:'no-store'});if(!response.ok)throw Error('Sleeper returned HTTP '+response.status+'.');return response.json();};
      const [draft,picks]=await Promise.all([read(base),read(base+'/picks')]);
      if(!draft||String(draft.draft_id)!==ref||String(draft.season)!==String(year)||draft.type!=='auction'||draft.sport!=='nfl')
        throw Error('This is not the NFL auction draft for the working season.');
      if(draft.status!=='complete')throw Error('Sleeper says this draft is not complete.');
      const normalized=normalizeSleeper(picks,ref,draft.slot_to_roster_id??{});
      const rosterIds=[...new Set([...normalized.map(p=>p.roster_id),...Object.values(draft.slot_to_roster_id??{}).map(v=>positive(v,'Sleeper roster ID'))])];
      return {source:'sleeper',draft_ref:ref,year,picks:normalized,rosterIds};
    }catch(error){
      if(error.name==='AbortError'||error instanceof TypeError)throw Error('Sleeper could not be reached from this browser. Use the manual fallback.');
      throw error;
    }finally{clearTimeout(timeout);}
  }
  function loadManual(ref,year,text){
    ref=String(ref??'').trim();
    if(!/^[A-Za-z0-9_-]{1,100}$/.test(ref))throw Error('Enter a draft reference using letters, numbers, hyphens or underscores.');
    const s=String(text??'').replace(/^\uFEFF/,'').replace(/^[\r\n]+|[\r\n]+$/g,'');
    if(s.length>500000)throw Error('Paste or file is too large.');
    if(!s.trim())throw Error('Paste or select the pick data first.');
    let picks;
    if(s.trimStart().startsWith('[')){
      const raw=JSON.parse(s);
      picks=normalizeSleeper(raw,ref);
    }else picks=manualRows(s);
    return {source:'manual',draft_ref:ref,year,picks};
  }
  window.leagueAuctionImport={loadSleeper,loadManual,normalizeSleeper,manualRows,template,draftId};
})();
