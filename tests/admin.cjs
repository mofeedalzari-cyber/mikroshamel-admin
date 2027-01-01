// Run from the repository root. HTTP requests are intercepted before navigation.
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

async function check(browser, width) {
  const page = await browser.newPage({viewport:{width,height:850},serviceWorkers:'block'});
  page.setDefaultTimeout(4000);
  const errors = [], calls = [];
  let role = 'super_admin', tabs = 0;
  const owner = {owner:'a',network:'شبكة الاختبار',cards:1,status:'approved'};
  const nas = {id:'n1',owner:'a',network:owner.network,name:'راوتر',nas_ip:'192.0.2.1',paused:false};
  const plan = {id:'p1',name:'باقة',active:true};
  const card = {username:'00123',id:'c1',status:'new',plan_name:plan.name};
  const replies = {
    cc_overview:{nodes:[]}, cc_networks:[{owner:'a',name:owner.network}],
    radius_super_owners:[owner,owner,{...owner,owner:'b'}],
    cc_nas:[nas,nas,{...nas,id:'n2',owner:'b',dup:true}],
    cc_nas_dashboard_v1:[nas,nas,{...nas,id:'n2',owner:'b',dup:true}],
    radius_share_owner_status_v1:{production_ready:true,links:[]},
    rsub_stats:{},admin_app_subscriptions_page_v1:{rows:[],matched:0,counts:{all:0,ACTIVE:0,TRIAL:0,EXPIRED:0,SUSPENDED:0,EXPIRING:0}},
    rsub_owner_plans:[plan,plan], rsub_owner_cards2:{rows:[card,card],total:1},
    rsub_owner_radius:{cards:{}}, radius_backup_info:{enabled:false},
    dbm_tables:width===390?[]:[{t:'networks',cols:[{n:'name'}]}],dbm_rows:{rows:[{name:'sample'}],total:1,readonly:true}
  };
  page.on('pageerror', e=>errors.push(e.message));
  await page.route('**/*', async route=>{
    const url = new URL(route.request().url());
    if (url.host === 'admin.test') {
      const file = path.join('public',url.pathname.endsWith('/') ? url.pathname+'index.html' : url.pathname);
      if (fs.existsSync(file)) return route.fulfill({path:file});
      errors.push(url.pathname);
    } else if (url.pathname.startsWith('/rest/v1/')) {
      const key = url.pathname.split('/').pop();
      calls.push(key);
      if (key === 'rsub_my_perms') return route.fulfill({json:{role,central_perms:['test']}});
      if (key === 'radius_super_set_backup') return route.fulfill({status:400,json:{message:'تعذر الحفظ'}});
      return route.fulfill({json:replies[key] || []});
    }
    return route.abort();
  });
  await page.addInitScript(w=>{
    localStorage.setItem('ms_theme', w<500 ? 'dark':'light');
    sessionStorage.setItem('ms_session', JSON.stringify({exp:Date.now()+1e6,email:'test@example.invalid',at:'mock'}));
    sessionStorage.setItem('ms_nt','plans');
    sessionStorage.setItem('ms_pn','removed');
  },width);
  await page.goto('https://admin.test/radius/');
  const settle = async () => {
    await page.waitForFunction(()=>document.querySelector('#view')?.innerText.trim() && !document.querySelector('#view .skel,#view > [role=status]'));
    await page.waitForTimeout(100);
  };
  await settle();
  assert.equal(calls.filter(x=>x==='cc_overview').length,1);
  const pages = await page.locator('#side a').evaluateAll(a=>a.map(x=>x.dataset.k));
  assert.equal(pages.length,17);
  assert.equal(new Set(pages).size,17);
  assert(!pages.includes('ip')&&!pages.includes('sessions'));
  const go = async key=>{
    await page.evaluate(k=>{location.hash='#/'+k},key);
    await page.waitForTimeout(50);
    await settle();
  };
  const count = async (selector,n)=>assert.equal(await page.locator(selector).count(),n,selector);
  for(const removed of ['ip','sessions']){
    await go(removed);
    await page.waitForURL(/#\/dash$/);
    assert.equal(await page.locator('a[href="#/'+removed+'"]').count(),0);
  }
  for (const key of [...pages,'cards','net/a']) {
    await go(key);
    const buttons = await page.locator('#view .tabs button[data-t]').evaluateAll(a=>a.map(x=>x.dataset.t));
    for (const tab of ['', ...buttons.slice(1)]) {
      if (tab) {
        await page.locator('#view .tabs button[data-t="'+tab+'"]').click();
        await settle();
        tabs++;
      }
      const problems = await page.evaluate(()=>{
        const ids = [...document.querySelectorAll('[id]')].map(x=>x.id);
        return [ids.find((id,i)=>id && ids.indexOf(id)!==i),
          document.querySelector('#view .note.bad')?.innerText,
          document.documentElement.scrollWidth > innerWidth+2 && 'overflow'].filter(Boolean);
      });
      assert.deepEqual(problems,[],key+'/'+tab);
      if (key==='db' && tab==='tables') await count(width===390?'#dbB .empty':'#bo tbody tr',1);
      if (key==='nets'||key==='cards') await count('#nt tbody tr',2);
      if (key==='nas') await count('#xt tbody tr',2);
      if (key==='shares') await count('#shareA option',3);
      if (key==='plans' && tab==='net') await count('#planList tbody tr',1);
      if (key==='settings') await count('#fB,#fP,a[href="#/ip"],a[href="#/sessions"]',0);
    }
  }
  await go('cards');
  await page.locator('a[href="#/net/a/cards"]').click();
  await page.locator('[data-ck]').waitFor();
  await count('[data-ck]',1);
  assert.equal(await page.locator('.card-number-value').innerText(),'00123');
  await page.locator('[data-ck]').check();
  await page.locator('#cPrint').click();
  await page.waitForFunction(()=>document.querySelector('.ops-print-frame')?.contentDocument?.querySelector('strong')?.textContent==='00123');
  await page.locator('[data-s="used"]').click();
  await settle();
  assert.equal(await page.locator('#cDel').isDisabled(),true);
  await go('radius');
  await page.locator('#bkOn').click({force:true});
  await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('تعذر الحفظ'));
  assert.equal(await page.locator('#bkOn').isChecked(),false);
  role='operator';
  await page.goto('https://admin.test/radius/?test=role#/cards');
  await page.waitForURL(/#\/dash$/);
  await settle();
  assert.equal(new URL(page.url()).hash,'#/dash');
  await count('#side a[data-k="ip"],#side a[data-k="shares"]',0);
  await page.evaluate(()=>document.querySelector('#logout').click());
  await count('#view > *,#side a',0);
  assert.deepEqual(errors,[]);
  console.log('PASS',width,pages.length,'pages,',tabs,'additional tabs, cards, print, permissions and failed save');
  await page.close();
}

(async()=>{
  const executablePath=process.env.CHROME_PATH || (process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':chromium.executablePath());
  const browser = await chromium.launch({executablePath});
  try { for(const width of [390,1440]) await check(browser,width); }
  finally { await browser.close(); }
})();
