/* Fictional sample data. No live league records or credentials. */
(() => {
  const teams = [
    ['Fourth & Long','FL','#4678a5',12,151,425],
    ['The Rebuilders','TR','#8c6fb2',8,88,750],
    ['End Zone Authority','EZ','#b67b44',11,174,250],
    ['Cap Casualties','CC','#a45a65',10,191,750],
    ['Sunday Syndicate','SS','#477b6a',9,116,1250],
    ['Gridiron Guild','GG','#815d40',13,161,350],
    ['Pocket Presence','PP','#527e9c',7,63,225],
    ['No Punt Intended','NP','#a075ad',10,143,500],
    ['Dead Cap Society','DC','#a35b49',11,187,1525],
    ['Field Position','FP','#557c71',8,98,0],
    ['Bye Week Bandits','BW','#8c8250',12,169,575],
    ['Two Minute Drill','TM','#6d749f',6,72,0],
  ].map(([name,initials,color,count,salary,dead],i) => ({id:i+1,name,initials,color,count,salary,dead}));
  const named = [
    ['Eli Bennett','QB'],['Darius Cole','RB'],['Marcus Hayes','WR'],['Caleb Brooks','WR'],['Jalen Foster','TE'],['Tyler Reed','RB'],['Noah Walker','WR'],['Isaiah Porter','RB'],['Miles Griffin','WR'],['Landon Ellis','QB'],['Cameron Ward','WR'],['Devin Parker','TE']
  ];
  const first = ['Adrian','Blake','Cody','Dante','Emmett','Felix','Grant','Henry','Isaac','Jace','Kendrick','Leo','Mason','Nolan','Owen','Parker','Quincy','Ronan','Silas','Tanner','Victor','Wesley','Zane','Aaron','Bryce'];
  const last = ['Reynolds','Pierce','Morgan','Holland','Finch','Haywood','Steele','Merritt','Sutton','Fletcher','Bishop','West','Avery','Ross','Bell','Morris','Cross','Knox','Clarke','Dawson','Ford','Shaw','Cooper','Rivers','Mills'];
  const positions = ['QB','RB','WR','WR','TE','RB','WR','RB','WR','QB','WR','TE','RB'];
  const contracts = [], directory = [], charges = [];
  let next = 0;
  for (const team of teams) {
    // Whole-dollar salaries add to the illustrative team target exactly.
    const weights = Array.from({length:team.count},(_,i) => i < 3 ? 4 - i : i < 7 ? 1.5 : 0.7);
    const sum = weights.reduce((a,b)=>a+b,0);
    const salaries = weights.map(w=>Math.max(1,Math.floor(team.salary*w/sum)));
    for (let i=0,rem=team.salary-salaries.reduce((a,b)=>a+b,0);rem>0;rem--,i++) salaries[i%salaries.length]++;
    for (let i=0;i<team.count;i++) {
      const id = `p${++next}`;
      const name = team.id===1 ? named[i][0] : `${first[(next*7)%first.length]} ${last[Math.floor(next/first.length)%last.length]}`;
      const position = team.id===1 ? named[i][1] : positions[i%positions.length];
      const end = i%3===0 || i%5===0 ? 2028 : 2027;
      const option = end===2028 && (i%5===0);
      directory.push({id,name,position,birthDate:`${2004-next%11}-${next%2?'03':'10'}-15`});
      contracts.push({id:`c${next}`,playerId:id,teamId:team.id,startYear:2026,endYear:end,salaryCents:salaries[i]*100,optionYear:option?2029:null,releaseYear:null});
    }
    if(team.dead) charges.push({id:`seed-${team.id}`,teamId:team.id,year:2027,cents:team.dead,player:'Prior release',reason:'Dead cap'});
    if(team.dead>400) charges.push({id:`seed-${team.id}-28`,teamId:team.id,year:2028,cents:Math.floor(team.dead/2),player:'Prior release',reason:'Dead cap'});
  }
  const free = [
    ['Ashton Carter','RB'],['Jeremiah Stone','WR'],['Cole Henderson','QB'],['Zachary Moore','TE'],['Micah Wright','WR'],['Drew Lawson','RB'],['Logan Scott','QB'],['Riley Daniels','WR'],['Jackson King','RB'],['Bryson Lee','TE'],['Andre Green','WR'],['Casey Mitchell','RB'],['Julian Price','WR'],['Victor Lane','QB'],['Trevon Martin','RB'],['Dylan Young','TE'],['Oscar Lewis','WR'],['Emerson Jones','RB'],['Gavin Sanders','WR'],['Raymond Hughes','QB'],['Anthony Hill','TE'],['Nick Graham','RB'],['Tariq Adams','WR'],['Damian Brown','WR']
  ];
  for(let i=0;i<free.length;i++) {
    const [name,position]=free[i], id=`p${++next}`;
    directory.push({id,name,position,nflTeam:i%4===0?'':i%2?'ATL':'DET',birthDate:i===0?'2002-09-02':i===free.length-1?null:`${2004-i%11}-${i%2?'03':'10'}-15`});
    // Some players were on one-year deals; the rest have no contractual acquisition.
    if(i<8) contracts.push({id:`c${next}`,playerId:id,teamId:(i%12)+1,startYear:2026,endYear:2026,salaryCents:(i+1)*100,optionYear:null,releaseYear:null});
  }
  window.demoFixtures = {
    teams, directory, contracts, charges,
    previousSeasonStats:{source:'Demo',season:2026,scoring:'HALF',asOf:'2026-12-27',seasonComplete:false,players:Object.fromEntries(directory.filter((p,i)=>i%5!==0).map((p,i)=>[p.id,[1+i%15,12+i*1.5]]))},
    activity:[
      {date:'2027-01-12',teamId:9,player:'Prior release',action:'Cut',detail:'Future obligations released; dead cap recorded'},
      {date:'2027-01-10',teamId:5,player:'Prior release',action:'Cut',detail:'Future obligations released; dead cap recorded'},
      {date:'2027-01-08',teamId:2,player:'Season rollover',action:'Season closed',detail:'2026 record archived; 2027 planning opened'},
    ],
    seasonCapCents:20000, requiredSlots:19, openYear:2027, demoTeamId:1,
  };
})();
