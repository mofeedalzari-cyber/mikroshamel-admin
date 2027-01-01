const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {uniqueBy}=require('../public/radius/operations-core.js');
const html=fs.readFileSync(path.join(__dirname,'../public/radius/index.html'),'utf8');
function extract(start,end) {
  const from=html.indexOf(start),to=html.indexOf(end,from);
  assert(from>=0 && to>from);
  return html.slice(from,to);
}

test('deduplicate equal identities without hiding distinct NAS address conflicts',()=>{
  const one={id:'a',nas_ip:'192.0.2.5'};
  const other={id:'b',nas_ip:'192.0.2.5',dup:true};
  const unidentified={nas_ip:'192.0.2.5'};
  assert.deepEqual(uniqueBy([one,{...one},other,unidentified,unidentified],'id'),[one,other,unidentified,unidentified]);
  assert.throws(()=>uniqueBy({},'id'));
});
test('deduplicate equal owner identities without merging equal network names',()=>{
  const a={owner:'a',name:'test'}, b={owner:'b',name:'test'};
  assert.deepEqual(uniqueBy([a,{...a},b],'owner'),[a,b]);
});

function router(role,hash) {
  const calls=[], view={innerHTML:''};
  const R={nets:async alive=>{assert(alive());calls.push('nets');},net:async alive=>{assert(alive());calls.push('net');},dash:async()=>calls.push('dash'),shares:async()=>calls.push('shares'),activations:async()=>calls.push('activations'),app:async()=>calls.push('app')};
  const ctx=vm.createContext({
    R,location:{hash},PAGES:[['shares','','','super_admin'],['activations','','','super_admin'],['app','','','super_admin']],
    S:{},ME:{role},tok:0,close(){},$(){return view;},$$(){return[];},esc:String,
    document:{body:{classList:{remove(){}}}},window:{scrollTo(){}},setTimeout,clearTimeout
  });
  vm.runInContext(extract('async function route() {','const R = {};')+'\nthis.go=route;',ctx);
  return {ctx,calls,R};
}
test('legacy cards opens unified networks page for super admin only',async()=>{
  let env=router('super_admin','#/cards');
  await env.ctx.go();
  assert.deepEqual(env.calls,['nets']);
  assert.equal(env.R.legacyCards,true);
  env=router('operator','#/cards');
  await env.ctx.go();
  assert.equal(env.ctx.location.hash,'#/dash');
  assert.deepEqual(env.calls,[]);
});
test('network deep link decodes owner ID and preserves the chosen tab',async()=>{
  const {ctx,R,calls}=router('super_admin','#/net/network%20test/plans');
  await ctx.go();
  assert.deepEqual(calls,['net']);
  assert.equal(R.arg,'network test');
  assert.equal(R.tab,'plans');
});
test('production-only pages remain restricted',async()=>{
  for(const page of ['shares','activations','app']){
    const {ctx,calls}=router('operator','#/'+page);
    await ctx.go();
    assert.equal(ctx.location.hash,'#/dash');
    assert.deepEqual(calls,[]);
  }
});
test('identical concurrent read calls coalesce; writes never coalesce',async()=>{
  const calls=[];
  const ctx=vm.createContext({sessionEpoch:1,tok:1,req:(url,opt)=>{calls.push([url,opt.body]);return Promise.resolve({ok:true});}});
  vm.runInContext(extract('const reads = new Map();','const rest = ')+ '\nthis.rpc=rpc;',ctx);
  await Promise.all([ctx.rpc('cc_overview'),ctx.rpc('cc_overview'),ctx.rpc('cc_nas_dashboard_v1'),ctx.rpc('cc_nas_dashboard_v1')]);
  assert.equal(calls.length,2);
  await Promise.all([ctx.rpc('radius_super_set_backup',{p_on:true}),ctx.rpc('radius_super_set_backup',{p_on:true})]);
  assert.equal(calls.length,4);
});
test('failed switch save restores the displayed control without pretending success',async()=>{
  const calls=[],input={checked:true,disabled:false};
  const ctx=vm.createContext({$:()=>input,sessionEpoch:1,tok:1,toast:(message,bad)=>calls.push([message,bad]),route:()=>assert.fail('failed save must not reload')});
  vm.runInContext(extract('function bindSwitch(','let actionBusy=false;')+'\nthis.bind=bindSwitch;',ctx);
  ctx.bind('#backup',async()=>{throw Error('failed');});
  await input.onchange();
  assert.equal(input.checked,false);
  assert.equal(input.disabled,false);
  assert.deepEqual(calls,[['failed',true]]);
});
test('production service worker and manifest icons are present, and print stylesheet exists',()=>{
  const root=path.join(__dirname,'../public');
  const manifest=JSON.parse(fs.readFileSync(path.join(root,'radius/manifest.webmanifest'),'utf8'));
  for(const icon of manifest.icons)assert(fs.existsSync(path.join(root,icon.src)));
  assert(fs.existsSync(path.join(root,'radius/service-worker.js')));
  assert(fs.existsSync(path.join(root,'radius/operations-print.css')));
  for(const f of ['activation-review.js','subscription-management.js','app-subscriptions.js','transport.js'])assert(html.includes('/radius/'+f));
});

test('removed IP groups and FreeRADIUS sessions routes redirect without invoking their handlers',async()=>{
 for(const role of ['super_admin','operator'])for(const page of ['ip','sessions']){
  const {ctx,calls,R}=router(role,'#/'+page);
  R[page]=async()=>calls.push(page);
  await ctx.go();
  assert.equal(ctx.location.hash,'#/dash');
  assert.deepEqual(calls,[]);
 }
 assert.doesNotMatch(html,/\['ip', 'مجموعات عناوين IP'/);
 assert.doesNotMatch(html,/\['sessions', 'جلسات FreeRADIUS'/);
 assert.doesNotMatch(html,/href="#\/(ip|sessions)"/);
 assert.doesNotMatch(html,/R\.ip\s*=/);
 const ops=fs.readFileSync(path.join(__dirname,'../public/radius/operations.js'),'utf8');
 assert.doesNotMatch(ops,/R\.sessions\s*=/);
 assert.match(ops,/R\.reports\s*=/);
});
