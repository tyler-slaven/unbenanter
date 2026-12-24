/* Public development configuration: this is a publishable key, never a secret. */
(() => {
  const url = "https://raserfohfszawcrdbthg.supabase.co";
  const key = "sb_publishable_UCGdAfupRNgOEv9CnEfypg_hp36MzRg";
  async function load() {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const production=window.leagueEnvironment?.production===true;
      let snapshot;
      if(production){
        snapshot=await window.leagueAuth.rpc('spike_league_snapshot');
        if(snapshot?.production!==true)throw new Error('Unexpected database environment.');
      }else{
      const response = await fetch(url + '/rest/v1/rpc/spike_league_snapshot', {
        method: 'POST', headers: {apikey: key, 'Content-Type': 'application/json'},
        body: '{}', cache: 'no-store', signal: controller.signal
      });
      if (!response.ok) throw new Error('Database request failed (HTTP ' + response.status + ').');
      snapshot = await response.json();
      }
      if (!snapshot || !Number.isInteger(snapshot.openYear) ||
          !Array.isArray(snapshot.teams) || !snapshot.teams.length ||
          !['directory','contracts','obligations','summaries','seasons','activity'].every(k => Array.isArray(snapshot[k]))) {
        throw new Error('The database returned an incomplete snapshot.');
      }
      const players = new Map(snapshot.directory.map(p => [p.id,p]));
      return {...snapshot, demoTeamId:null,
        charges:snapshot.obligations.filter(o => o.kind === 'dead_cap').map(o => ({
          id:o.contractId + '-' + o.year, teamId:o.teamId, year:o.year, cents:o.cents,
          player:players.get(o.playerId)?.name ?? 'Prior release', reason:'Dead cap'
        })),
        activity:snapshot.activity.map(a => ({...a,date:new Date(a.date).toLocaleDateString('en-US',{timeZone:'America/New_York'})}))
      };
    } finally { clearTimeout(timeout); }
  }
  window.leagueBackend = {load};
})();
