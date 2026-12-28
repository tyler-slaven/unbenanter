// Browser smoke test against local fictional demo data only. No production database writes.
const {chromium,firefox,webkit}=require('playwright');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const path=require('node:path');
const assert=require('node:assert/strict');
const root=__dirname;
const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  const prod=url.pathname.startsWith('/unbenanter/');
  const name=prod?(url.pathname==='/unbenanter/'?'index.html':url.pathname.slice('/unbenanter/'.length)):url.pathname==='/'?'index.html':url.pathname.slice(1);
  if(!/^(?:prototype\/)?[a-z0-9-]+\.(html|css|js)$/i.test(name)){res.writeHead(404).end();return;}
  try{const data=await readFile(path.join(prod?path.dirname(root):root,name));res.writeHead(200,{'Content-Type':{'.html':'text/html','.css':'text/css','.js':'application/javascript'}[path.extname(name)]});res.end(data);}
  catch{res.writeHead(404).end();}
});
const port=0;
(async()=>{
  await new Promise(resolve=>server.listen(port,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const engines={chromium,firefox,webkit};
  const names=process.argv[2]?[process.argv[2]]:Object.keys(engines);
  for(const name of names){
    const browser=await engines[name].launch({headless:true});
    try{
      for(const width of [1280,390,320]){
        const context=await browser.newContext({viewport:{width,height:width<=900?667:900}});
        const page=await context.newPage();
        const errors=[];
        page.on('pageerror',e=>errors.push(e.message));
        await page.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());
        await page.goto(origin+'/?mode=demo#pool');
        await page.getByRole('heading',{name:'2027 auction pool'}).waitFor();
        const group=page.getByRole('group',{name:'Filter position'});
        assert.equal(await group.getByRole('button').count(),7);
        const all=group.getByRole('button',{name:'All positions'}),rb=group.getByRole('button',{name:'RB',exact:true}),wr=group.getByRole('button',{name:'WR',exact:true});
        const rows=page.locator('#pool-results tbody tr.pool-row');
        const chooseStatus=async status=>width<=900?page.getByRole('combobox',{name:'Availability',exact:true}).selectOption(status):page.locator('[data-pool-status="'+status+'"]').click();
        const sort=page.getByRole('button',{name:'Sort players'}),sheet=page.locator('#pool-sort-dialog');
        const defaultSort=await sort.innerText();
        const chooseSort=async(key,ascending)=>{
          await sort.click();await sheet.waitFor({state:'visible'});
          await sheet.locator('[data-pool-metric="'+key+'"]').click();
          if(ascending!==undefined)await sheet.locator('[data-pool-direction="'+(ascending?'asc':'desc')+'"]').click();
          await sheet.getByRole('button',{name:'Apply sort'}).click();
          assert.equal(await sheet.isVisible(),false);
        };

        const selected=async(button)=>{assert.equal(await button.getAttribute('aria-pressed'),'true');assert.equal(await group.locator('[aria-pressed=true]').count(),1)};
        const layout=async()=>{
          const dimensions=await group.evaluate(g=>({width:g.getBoundingClientRect().width,scroll:g.scrollWidth,client:g.clientWidth,boxes:[...g.querySelectorAll('button')].map(b=>{const r=b.getBoundingClientRect();return [r.x,r.y,r.width,r.height]}),viewport:document.documentElement.clientWidth,page:document.documentElement.scrollWidth}));
          assert.ok(dimensions.scroll<=dimensions.client+2,'position strip must not overflow');
          assert.ok(dimensions.page<=dimensions.viewport+2,'page must not horizontally overflow');
          assert.ok(dimensions.boxes.every(b=>Math.abs(b[1]-dimensions.boxes[0][1])<1&&b[2]>=24&&b[3]>=36),'all positions on one row with usable targets');
        };
        await selected(all);const initial=await rows.count();assert.ok(initial>0);
        const firstRow=await rows.first().boundingBox();assert.ok(firstRow&&firstRow.y+firstRow.height<(width<=900?600:900),'show a complete player row before scrolling');
        if(width<=900){const navigation=await page.locator('.sidebar').boundingBox();assert.ok(navigation&&navigation.y+navigation.height>=665,'mobile navigation stays at bottom');assert.ok(firstRow.height<=100,'compact mobile player row');}
        for(const theme of ['light','dark']){
          if(theme==='dark')await page.getByRole('button',{name:'Switch to dark mode'}).click();
          assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
          await layout();
          const dataInfo=page.locator('.pool-data-info'),dataPanel=dataInfo.locator('.pool-data-panel');
          assert.equal(await dataInfo.getAttribute('open'),null);
          assert.equal(await dataPanel.isVisible(),false,'data notes are collapsed initially');
          const beforeInfo=await rows.first().boundingBox();
          await dataInfo.locator('summary').click();
          assert.ok(await dataPanel.isVisible());
          assert.match(await dataPanel.innerText(),/Awaiting 2027 values/);
          assert.match(await dataPanel.innerText(),/Age: on September 1, 2027/);
          const infoBox=await dataPanel.boundingBox(),afterInfo=await rows.first().boundingBox();
          assert.ok(infoBox&&infoBox.x>=0&&infoBox.x+infoBox.width<=width+1,'notes stay inside viewport');
          assert.ok(beforeInfo&&afterInfo&&Math.abs(beforeInfo.y-afterInfo.y)<1,'opening notes does not push player rows down');
          await dataInfo.locator('summary').press('Escape');
          assert.equal(await dataPanel.isVisible(),false,'Escape closes data notes');
          await rb.click();await selected(rb);
          const rbRows=await rows.allTextContents();assert.ok(rbRows.length>0);assert.ok(rbRows.every(r=>/RB/.test(r)));
          assert.ok(await rows.count()<initial);
          await page.getByRole('searchbox',{name:'Search players'}).fill('Ashton Carter');
          assert.equal(await rows.count(),1);assert.match(await rows.first().innerText(),/Ashton Carter/);
          assert.equal(await rows.first().locator('.player-age').innerText(),'Age 24');
          await wr.focus();await wr.press('Space');await selected(wr);
          assert.equal(await rows.count(),0);
          assert.match(await page.locator('#pool-results').innerText(),/No players match/);
          await page.getByRole('button',{name:'Show all matches'}).click();
          await selected(all);assert.equal(await rows.count(),1);assert.match(await rows.first().innerText(),/Ashton Carter/);
          await page.getByRole('button',{name:'Clear filters'}).click();
          await selected(all);assert.equal(await rows.count(),initial);
          await group.getByRole('button',{name:'K',exact:true}).click();await selected(group.getByRole('button',{name:'K',exact:true}));
          await group.getByRole('button',{name:'DEF',exact:true}).click();await selected(group.getByRole('button',{name:'DEF',exact:true}));
          await all.click();await selected(all);
          await sort.click();
          assert.ok(await sheet.isVisible());
          assert.equal(await sheet.locator('[data-pool-metric=projection]').isEnabled(),false,'pending projections unavailable');
          assert.equal(await sheet.locator('[data-pool-metric=salary]').isEnabled(),false,'available players have no salary');
          const sheetBox=await sheet.boundingBox();
          assert.ok(sheetBox&&sheetBox.x>=-1&&sheetBox.x+sheetBox.width<=width+1,'sort dialog fits viewport');
          if(width<=900)assert.ok(Math.abs(sheetBox.y+sheetBox.height-667)<2,'mobile sort is a bottom sheet');
          await sheet.locator('[data-pool-metric=age]').click();
          await page.keyboard.press('Escape');
          assert.equal(await sheet.isVisible(),false);
          assert.equal(await sort.innerText(),defaultSort,'Escape does not apply selection');
          await chooseSort('name',true);
          assert.match(await sort.innerText(),/Name A-Z/);
          await chooseStatus('retained');assert.ok(await rows.count()>0);
          await page.getByRole('button',{name:'Clear filters'}).click();
          await selected(all);
        }
        // Historical production has a sortable value, games and a missing-data state.
        assert.ok(await rows.locator('.pool-ppg').count()>0);
        await chooseSort('ppg',false);
        const ppgValues=await rows.locator('.pool-ppg').allTextContents();
        const numeric=ppgValues.filter(v=>Number.isFinite(Number(v))).map(Number);
        assert.ok(numeric.length>1&&numeric.every((v,i)=>!i||v<=numeric[i-1]));
        if(width<=900){
          const metric=rows.first().locator('.pool-mobile-metric');
          assert.ok(await metric.isVisible());
          assert.match(await metric.innerText(),/2026 PPG/);
          assert.equal(await metric.locator('.pool-metric-value').innerText(),ppgValues[0]);
          assert.equal(await rows.first().locator('.pool-bid').isVisible(),false,'only active metric is prominent');
        }
        await chooseSort('ppg',true);
        const ascending=(await rows.locator('.pool-ppg').allTextContents()).filter(v=>Number.isFinite(Number(v))).map(Number);
        assert.ok(ascending.every((v,i)=>!i||v>=ascending[i-1]));
        if(width>900){
          await page.getByRole('button',{name:'Sort by 2026 PPG',exact:true}).click();
          assert.match(await sort.innerText(),/2026 PPG/);
          assert.equal(await page.getByRole('columnheader').filter({has:page.getByRole('button',{name:'Sort by 2026 PPG',exact:true})}).getAttribute('aria-sort'),'descending');
        }else{
          assert.ok(await rows.first().locator('.pool-mobile-production').isVisible());
          const toolbar=await page.locator('.pool-sticky').boundingBox();assert.ok(toolbar&&toolbar.height<180,'compact mobile filters');
        }
        await page.getByRole('checkbox',{name:'NFL teams'}).check();
        assert.ok(await rows.count()>0&&await rows.count()<initial);
        await page.getByRole('searchbox',{name:'Search players'}).fill('Ashton Carter');
        assert.equal(await rows.count(),0);
        await page.getByRole('button',{name:'Show all matches'}).click();
        assert.equal(await rows.count(),1);
        await page.getByRole('button',{name:'Clear filters'}).click();
        // Larger inventory: append more rows without pagination, then switch
        // position while scrolled deep in the list. The controls stay visible.
        await chooseStatus('all');
        assert.equal(await rows.count(),50);
        await page.getByRole('button',{name:'Load 50 more'}).click();assert.equal(await rows.count(),100);
        assert.match(await page.locator('.pagination-info').innerText(),/Showing 100 of/);
        await rows.nth(30).scrollIntoViewIfNeeded();
        const sticky=await page.locator('.pool-sticky').boundingBox();
        assert.ok(sticky&&sticky.y>=-1&&sticky.y<=70,'search and position controls remain sticky after scrolling');
        await wr.click();await selected(wr);
        const topResult=await rows.first().boundingBox();assert.ok(topResult&&topResult.y>=-1&&topResult.y<(width<=900?600:900),'position change returns to the start of results');
        await page.getByRole('button',{name:'Clear filters'}).click();
        await chooseSort('age',true);
        const ages=await rows.locator('.player-age').allTextContents();
        assert.ok(ages.length>1&&ages.every((a,i)=>!i||Number(a.slice(4))>=Number(ages[i-1].slice(4))),'youngest-first age sort');
        if(width<=900){assert.equal(await rows.first().locator('.pool-metric-label').innerText(),'Age');assert.equal(await rows.first().locator('.pool-metric-value').innerText(),ages[0].slice(4));}
        await chooseSort('age',false);
        const older=await rows.locator('.pool-age').allTextContents(),knownAges=older.filter(v=>Number.isFinite(Number(v))).map(Number);
        assert.ok(knownAges.every((a,i)=>!i||a<=knownAges[i-1]),'oldest-first age sort');
        await chooseSort('points',false);
        const pts=(await rows.locator('.pool-points').allTextContents()).filter(v=>Number.isFinite(Number(v))).map(Number);
        assert.ok(pts.length>1&&pts.every((v,i)=>!i||v<=pts[i-1]));
        if(width<=900)assert.equal(await rows.first().locator('.pool-metric-value').innerText(),await rows.first().locator('.pool-points').textContent());
        await chooseSort('games',false);
        if(width<=900)assert.equal(await rows.first().locator('.pool-metric-label').innerText(),'Games played');
        await chooseStatus('retained');await chooseSort('salary',false);
        if(width<=900)assert.equal(await rows.first().locator('.pool-metric-label').innerText(),'Annual salary');
        await chooseStatus('available');assert.equal(await sort.innerText(),defaultSort,'unavailable salary sort falls back');
        await chooseSort('age',true);
        await page.getByRole('combobox',{name:'View season'}).selectOption('2028');
        await page.getByRole('searchbox',{name:'Search players'}).fill('Ashton Carter');
        assert.equal(await rows.first().locator('.player-age').innerText(),'Age 25');
        assert.equal(await rows.locator('.pool-ppg').count(),0,'previous-season stats must not carry into subsequent seasons');
        await page.getByRole('combobox',{name:'View season'}).selectOption('2027');
        await page.getByRole('button',{name:'Clear filters'}).click();
        // Check core routes, dialog opening/cancellation and theme persistence.
        await page.getByRole('link',{name:'My Team',exact:true}).click();
        await page.locator('.roster-table').waitFor();
        assert.ok(await page.locator('.roster-table .player-age').count()>0,'roster shows player ages');
        assert.equal(await page.getByRole('combobox',{name:'Sort contracts'}).inputValue(),'position');
        const pos=await page.locator('.roster-table .contract-row .position-pill').allTextContents(),rank=['QB','RB','WR','TE','K','DEF'];
        assert.ok(pos.every((p,i)=>i===0||rank.indexOf(p)>=rank.indexOf(pos[i-1])),'roster sorted by position');
        assert.equal(await page.locator('.roster-table .contract-year').count(),0);
        const groups=page.locator('.roster-group');
        assert.equal(await groups.count(),new Set(pos).size);
        assert.match(await groups.first().innerText(),/player.*\$/);
        await page.getByRole('combobox',{name:'Sort contracts'}).selectOption('salary');
        assert.equal(await groups.count(),0);
        await page.getByRole('combobox',{name:'Sort contracts'}).selectOption('position');
        const forecast=page.locator('.cap-forecast');assert.equal(await forecast.getAttribute('open'),null);
        await forecast.locator('summary').click();assert.ok(await forecast.locator('.forecast-table').isVisible());
        await forecast.locator('summary').click();
        if(width<=900){const row=await page.locator('.contract-row').first().boundingBox();assert.ok(row&&row.height<=108,'compact manager roster row');}
        await page.locator('[data-cut]').first().click();
        await page.locator('#cut-dialog[open]').waitFor();
        await page.getByRole('button',{name:'Cancel',exact:true}).click();
        assert.equal(await page.locator('#cut-dialog[open]').count(),0);
        await page.getByRole('link',{name:'Auction Pool',exact:true}).click();
        await page.getByRole('heading',{name:'2027 auction pool'}).waitFor();
        await page.reload();
        await page.getByRole('heading',{name:'2027 auction pool'}).waitFor();
        assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
        await layout();assert.deepEqual(errors,[]);
        // Production entry point, with no remote requests, mocked OTP and session restoration.
        await page.addInitScript(()=>{
          window.supabase={createClient(url,key,options){
            if(!url.includes('vsjundbwlwzibezvgtdh')||!key.startsWith('sb_publishable_'))throw Error('Wrong production configuration');
            if(!options.auth.persistSession||!options.auth.autoRefreshToken)throw Error('Session persistence disabled');
            let listener,targetEmail;
            const session={user:{email:'qa@example.invalid'}};
            return {auth:{onAuthStateChange(fn){listener=fn;fn('INITIAL_SESSION',localStorage.getItem('qa-session')==='1'?session:null);},
              async signInWithOtp({email}){targetEmail=email;return {data:{user:null,session:null},error:null};},
              async verifyOtp({email,token,type}){
                if(type!=='email'||email!==targetEmail||token!=='012345')return {data:null,error:{message:'Invalid or expired verification code'}};
                localStorage.setItem('qa-session','1');listener('SIGNED_IN',session);return {data:{session},error:null};
              }},
              async rpc(name){if(name!=='spike_account_state')throw Error('Unexpected prelaunch RPC '+name);
                return {data:{production:true,dataReady:false,launchOpen:false,canReadLeague:false,teamId:null,isCommissioner:false,teams:[],availableTeams:[]},error:null};}};
          }};
        });
        // Simulate the disabled fallback without changing the deployed configuration.
        const configPattern='**/production-config.js?*';
        const disabledConfig=route=>route.fulfill({contentType:'application/javascript',body:`window.leagueEnvironment=Object.freeze({production:true,emailEnabled:false,url:'https://vsjundbwlwzibezvgtdh.supabase.co',key:'sb_publishable_test',redirectTo:'${origin}/unbenanter/'});`});
        await page.route(configPattern,disabledConfig);
        const missingEmailUrl=origin+'/unbenanter/?mode=demo&error=server_error&error_code=email_address_not_provided#pool';
        await page.goto(missingEmailUrl);
        await page.getByRole('button',{name:'Continue with Discord'}).waitFor();
        assert.equal(await page.getByLabel('Email address').count(),0);
        assert.match(await page.getByRole('alert').innerText(),/Discord did not provide your email address/);
        assert.doesNotMatch(await page.getByRole('alert').innerText(),/Alternatively, sign in using your email/);
        // Use the actual production config for the enabled flow; SDK calls remain mocked.
        await page.unroute(configPattern,disabledConfig);
        await page.reload();
        await page.getByRole('alert').filter({hasText:'Alternatively, sign in using your email address below'}).waitFor();
        await page.getByLabel('Email address').fill('qa@example.invalid');
        await page.getByRole('button',{name:'Send verification code'}).click();
        const code=page.getByLabel('Verification code');
        await code.waitFor();
        assert.equal(await code.getAttribute('inputmode'),'numeric');
        assert.equal(await code.getAttribute('autocomplete'),'one-time-code');
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2),'OTP screen must not overflow');
        await code.fill('999999');
        await page.getByRole('button',{name:'Verify and sign in'}).click();
        await page.getByRole('alert').filter({hasText:'Invalid or expired verification code'}).waitFor();
        await code.fill('012345');
        await page.getByRole('button',{name:'Verify and sign in'}).click();
        await page.getByRole('heading',{name:'Prelaunch access'}).waitFor();
        // Mocked SDK restores its session after reload; the actual SDK owns persistent tokens.
        await page.reload();
        await page.getByRole('heading',{name:'Prelaunch access'}).waitFor();
        assert.equal(await page.locator('.pool-row').count(),0);
        assert.equal(await page.locator('#mode-link').isVisible(),false);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2),'production prelaunch must not overflow');
        await page.getByRole('link',{name:'Auction Pool',exact:true}).click();
        await page.getByRole('heading',{name:'Prelaunch access'}).waitFor();
        assert.deepEqual(errors,[]);
        await context.close();
        console.log('PASS '+name+' '+width+'px: light/dark, position strip, search, sort, status, keyboard, reset, My Team, cut cancellation, theme persistence, OTP and session restoration');
      }
    }finally{await browser.close();}
  }
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
