// Generate the production entry point from the shared application shell.
// Run after prototype/index.html changes; production never loads demo-data.js.
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const file=path.join(root,'index.html');
let html=fs.readFileSync(path.join(root,'prototype/index.html'),'utf8').replace(/\r\n/g,'\n');
html=html.replace(/ - interface prototype| – interface prototype| — interface prototype/,'')
 .replace('https://raserfohfszawcrdbthg.supabase.co','https://vsjundbwlwzibezvgtdh.supabase.co')
 .replace('src="demo-data.js"','src="production-config.js?v=20261225-otp-prod"')
 .replace(/(src|href)="((?:styles\.css|theme\.js|backend\.js|auth\.js|auction-import\.js|app\.js)[^"]*)"/g,'$1="prototype/$2"')
 .replace('Demo manager','League visitor').replace('id="profile-avatar">D','id="profile-avatar">U').replace('Sample data only','Sign in')
 .replace('Interactive prototype','League prelaunch').replace('2027 offseason','Prelaunch')
 .replace('Demo league data · No accounts, live records, or persistent changes','Unbenannter contract league')
 .replace('id="reset-demo"','id="reset-demo" hidden').replace('id="mode-link"','id="mode-link" hidden').replace('id="footer-mode-link"','id="footer-mode-link" hidden')
 .replace('id="season"','id="season" disabled').replace('Confirm demo cut','Confirm cut');
if(process.argv.includes('--check')){if(fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n')!==html)throw Error('Production HTML out of date; run node scripts/build-production.cjs.');}
else fs.writeFileSync(file,html);
