const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const html=fs.readFileSync('public/radius/index.html','utf8');
const start=html.indexOf('R.dash = async alive => {'),end=html.indexOf('\nconst ROLE =',start);
assert(start>=0&&end>start);
const block=html.slice(start,end);
function setup(){
  const R={},V={innerHTML:''},requests=[],timers=[],location={hash:'#/dash'};let active=true;
  const rpc=(name,args)=>new Promise((resolve,reject)=>requests.push({name,resolve,reject}));
  const str=x=>x==null?'—':String(x);
  new Function('R','V','rpc','esc','fmt','bytes','money','tile','panel','chart','table','srvBox','actName','ago','I','clearTimeout','setTimeout','location','toast',block)(R,V,rpc,str,str,str,str,(cls,ic,val,lbl,sub)=>lbl+'='+val+' '+(sub||''),(title,ic,body)=>title+':'+body,()=>'<chart>',()=>'<table>',()=>'<server>',str,str,str,()=>{},fn=>timers.push(fn),location,()=>{});
  return {R,V,requests,timers,alive:()=>active,cancel:()=>{active=false}};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('dashboard progressively loads independently and keeps unavailable metrics unknown',async()=>{
  const e=setup(),work=e.R.dash(e.alive);
  assert.equal(e.requests.length,5);
  assert.match(e.V.innerHTML,/جاري تحديث/);assert.match(e.V.innerHTML,/إضافة\/إدارة شبكة/);assert.match(e.V.innerHTML,/خوادم FreeRADIUS=—/);
  e.requests.find(r=>r.name==='rsub_live_dashboard_stats').resolve({active:37});await tick();
  assert.match(e.V.innerHTML,/نشطة<\/span><b>37/);
  assert.match(e.V.innerHTML,/خوادم FreeRADIUS=—/);
  e.requests.find(r=>r.name==='cc_overview').resolve({networks:{total:14},db:{bytes:200,limit:1000},online:88,servers:[]});
  e.requests.find(r=>r.name==='radius_super_dash').resolve({per_net:[],hours:[]});
  e.requests.find(r=>r.name==='rsub_audit_list').resolve([]);
  e.requests.find(r=>r.name==='cc_logs').reject(Error('unavailable'));await work;
  assert.match(e.V.innerHTML,/المتصلون الآن=88/);assert.match(e.V.innerHTML,/تعذر تحديث: حركة المصادقة/);assert.equal(e.timers.length,1);
  e.timers[0]();
  assert.match(e.V.innerHTML,/المتصلون الآن=88/);assert.match(e.V.innerHTML,/آخر بيانات متاحة/);assert.equal(e.requests.length,10);
  e.requests[5].reject(Error('overview unavailable'));await tick();
  assert.match(e.V.innerHTML,/المتصلون الآن=88/);assert.match(e.V.innerHTML,/ملخص الخوادم والشبكات \(آخر بيانات متاحة\)/);
  const previous=e.V.innerHTML;e.cancel();
  e.requests.slice(6).forEach(r=>r.resolve({}));await tick();
  assert.equal(e.V.innerHTML,previous);
});
test('generic route timeout cannot replace an already rendered dashboard',()=>{
  assert.match(html,/data-route-loading role="status"/);
  assert.match(html,/firstElementChild\?\.hasAttribute\('data-route-loading'\)/);
});
