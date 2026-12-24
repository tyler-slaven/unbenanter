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
        const context=await browser.newContext({viewport:{width,height:900}});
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
        const selected=async(button)=>{assert.equal(await button.getAttribute('aria-pressed'),'true');assert.equal(await group.locator('[aria-pressed=true]').count(),1)};
        const layout=async()=>{
          const dimensions=await group.evaluate(g=>({width:g.getBoundingClientRect().width,scroll:g.scrollWidth,client:g.clientWidth,boxes:[...g.querySelectorAll('button')].map(b=>{const r=b.getBoundingClientRect();return [r.x,r.y,r.width,r.height]}),viewport:document.documentElement.clientWidth,page:document.documentElement.scrollWidth}));
          assert.ok(dimensions.scroll<=dimensions.client+2,'position strip must not overflow');
          assert.ok(dimensions.page<=dimensions.viewport+2,'page must not horizontally overflow');
          assert.ok(dimensions.boxes.every(b=>Math.abs(b[1]-dimensions.boxes[0][1])<1&&b[2]>=24&&b[3]>=36),'all positions on one row with usable targets');
        };
        await selected(all);const initial=await rows.count();assert.ok(initial>0);
        for(const theme of ['light','dark']){
          if(theme==='dark')await page.getByRole('button',{name:'Switch to dark mode'}).click();
          assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
          await layout();
          await rb.click();await selected(rb);
          const rbRows=await rows.allTextContents();assert.ok(rbRows.length>0);assert.ok(rbRows.every(r=>/RB/.test(r)));
          assert.ok(await rows.count()<initial);
          await page.getByRole('searchbox',{name:'Search players'}).fill('Ashton Carter');
          assert.equal(await rows.count(),1);assert.match(await rows.first().innerText(),/Ashton Carter/);
          await wr.focus();await wr.press('Space');await selected(wr);
          assert.equal(await rows.count(),0);
          assert.match(await page.locator('#pool-results').innerText(),/No players match/);
          await page.getByRole('button',{name:'Clear filters'}).click();
          await selected(all);assert.equal(await rows.count(),initial);
          await group.getByRole('button',{name:'K',exact:true}).click();await selected(group.getByRole('button',{name:'K',exact:true}));
          await group.getByRole('button',{name:'DEF',exact:true}).click();await selected(group.getByRole('button',{name:'DEF',exact:true}));
          await all.click();await selected(all);
          await page.getByRole('combobox',{name:'Sort players'}).selectOption('name');
          await page.getByRole('button',{name:/Retained/}).click();assert.ok(await rows.count()>0);
          await page.getByRole('button',{name:'Clear filters'}).click();
          await selected(all);
        }
        // Check core routes, dialog opening/cancellation and theme persistence.
        await page.getByRole('link',{name:'My team',exact:true}).click();
        await page.locator('.roster-table').waitFor();
        await page.locator('[data-cut]').first().click();
        await page.locator('#cut-dialog[open]').waitFor();
        await page.getByRole('button',{name:'Cancel',exact:true}).click();
        assert.equal(await page.locator('#cut-dialog[open]').count(),0);
        await page.getByRole('link',{name:'Auction pool',exact:true}).click();
        await page.getByRole('heading',{name:'2027 auction pool'}).waitFor();
        await page.reload();
        await page.getByRole('heading',{name:'2027 auction pool'}).waitFor();
        assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
        await layout();assert.deepEqual(errors,[]);
        // Production entry point, with no remote requests and a simulated signed-in session.
        await page.addInitScript(()=>{
          window.supabase={createClient(url,key){
            if(!url.includes('vsjundbwlwzibezvgtdh')||!key.startsWith('sb_publishable_'))throw Error('Wrong production configuration');
            return {auth:{onAuthStateChange(fn){fn('INITIAL_SESSION',{user:{email:'qa@example.invalid'}});}},
              async rpc(name){if(name!=='spike_account_state')throw Error('Unexpected prelaunch RPC '+name);
                return {data:{production:true,dataReady:false,launchOpen:false,canReadLeague:false,teamId:null,isCommissioner:false,teams:[],availableTeams:[]},error:null};}};
          }};
        });
        await page.goto(origin+'/unbenanter/?mode=demo#pool');
        await page.getByRole('heading',{name:'Prelaunch access'}).waitFor();
        assert.equal(await page.locator('.pool-row').count(),0);
        assert.equal(await page.locator('#mode-link').isVisible(),false);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2),'production prelaunch must not overflow');
        await page.getByRole('link',{name:'Auction pool',exact:true}).click();
        await page.getByRole('heading',{name:'Prelaunch access'}).waitFor();
        assert.deepEqual(errors,[]);
        await context.close();
        console.log('PASS '+name+' '+width+'px: light/dark, position strip, search, sort, status, keyboard, reset, My Team, cut cancellation, theme persistence');
      }
    }finally{await browser.close();}
  }
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
