// Owner-only import; reads a verified private FantasyPros export, emits SQL.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..','private');
function toSql(set,directory){
  assert.equal(set.source,'FantasyPros');assert.equal(set.scoring,'HALF');
  assert.ok(Number.isInteger(set.season)&&set.season>=2000&&set.season<=2099);
  assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(set.asOf)&&new Date(set.asOf+'T00:00:00Z').toISOString().slice(0,10)===set.asOf);
  assert.equal(typeof set.seasonComplete,'boolean');
  assert.ok(set.players&&typeof set.players==='object'&&!Array.isArray(set.players));
  const ids=new Set(directory.map(p=>String(p.id))),entries=Object.entries(set.players);
  assert.ok(entries.length);
  for(const [id,row] of entries){
    assert.ok(ids.has(id),'Unmatched player ID '+id);
    assert.ok(Array.isArray(row)&&row.length===2&&Number.isInteger(row[0])&&row[0]>=1&&row[0]<=17&&Number.isFinite(row[1]),'Invalid production row '+id);
  }
  const payload=JSON.stringify(set).replaceAll("'","''");
  // Keep season metadata separate from salaries and immutable contract records.
  return `with source as (select '${payload}'::jsonb as payload), verified as (
    select payload from source where not exists (
      select 1 from jsonb_object_keys(payload->'players') as ids(id)
      where not exists (select 1 from ledger_spike.player p where p.id=ids.id)
    )
  ) insert into ledger_spike.season_production(season,payload)
    select (payload->>'season')::integer,payload from verified
    on conflict (season) do update set payload=excluded.payload
    returning season, (select count(*) from jsonb_object_keys(payload->'players')) as matched_players;`;
}
if(require.main===module){
  const year=Number(process.argv[2]||2026);
  const read=f=>JSON.parse(fs.readFileSync(path.join(root,f),'utf8').replace(/^\uFEFF/,''));
  process.stdout.write(toSql(read('fantasypros-season-stats-'+year+'.json'),read('production-import-input.json').directory));
}
module.exports={toSql};
