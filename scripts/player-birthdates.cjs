// Owner-only metadata backfill. Reads the saved Sleeper catalog and the
// reconciled import directory; emits SQL only, never connects to a database.
const fs=require('node:fs'),path=require('node:path');
const dir=path.resolve(__dirname,'..','private');
const read=name=>JSON.parse(fs.readFileSync(path.join(dir,name),'utf8').replace(/^\uFEFF/,''));
function birthDate(p){
  const value=p?.birth_date;
  if(!p||p.position==='DEF'||typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const date=new Date(value+'T00:00:00Z');
  return Number.isFinite(+date)&&date.toISOString().slice(0,10)===value&&value>='1900-01-01'&&value<'2100-01-01'?value:null;
}
function sqlFor(catalog,directory){
  const rows=directory.filter(p=>p.position!=='DEF').map(p=>({id:p.id,birthDate:birthDate(catalog[p.id])})).filter(p=>p.birthDate);
  if(!rows.length||new Set(rows.map(p=>p.id)).size!==rows.length)throw Error('Empty or duplicate birth-date mapping');
  // Only update an existing exact player ID; never add or overwrite contracts.
  const escaped=JSON.stringify(rows).replaceAll("'","''");
  return `with dates as (select * from jsonb_to_recordset('${escaped}'::jsonb) as x(id text,"birthDate" date)), updated as (
    update ledger_spike.player p set birth_date=d."birthDate" from dates d
    where p.id=d.id and p.position is distinct from 'DEF' and p.birth_date is distinct from d."birthDate" returning p.id
  ) select (select count(*) from dates) as source_dates,(select count(*) from dates d join ledger_spike.player p on p.id=d.id) as matched_ids,(select count(*) from updated) as updated_dates;`;
}
if(require.main===module)process.stdout.write(sqlFor(read('sleeper-player-catalog.json'),read('production-import-input.json').directory));
module.exports={birthDate,sqlFor};
