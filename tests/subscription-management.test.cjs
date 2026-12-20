const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../public/radius/subscription-management.js'),'utf8');
const {pageArgs,validateList,renewalArgs,filterPayments,latestOnly,validAmount,validReason,canTrialExtend,canSuspend,validTrialDays,pageSize}=require('../public/radius/subscription-management.js');
const makeRow=(status,i=1,billing='monthly')=>({id:'id'+i,owner:'owner'+i,network:'network '+i,email:'net'+i+'@example.invalid',status,billing,price_sar:45.5,plan_code:'monthly',plan_name:'Monthly',days_left:status==='expired'?0:15});
test('all subscription filters use exact effective-status RPC contract',()=>{
  for(const s of ['','active','trialing','expired','suspended','cancelled']){
    assert.deepEqual(pageArgs('sub',s,' network ',50),{p_status:s||null,p_q:'network',p_limit:51,p_offset:50});
  }
  assert.deepEqual(pageArgs('req','pending','ignored',0),{p_status:'pending',p_limit:51,p_offset:0});
});
test('reject inconsistent and malformed responses rather than display mismatched status',()=>{
  assert.throws(()=>validateList([makeRow('active')],'expired'),/لم تتطابق/);
  assert.throws(()=>validateList({},''),/غير صالحة/);
  assert.equal(validateList([makeRow('expired')],'expired').length,1);
});
test('renewal uses exact production argument names, immutable idempotency key and no unsupported reference',()=>{
  const r=renewalArgs(makeRow('expired'),'yearly',{status:'paid',method:'cash',amount:'45.50'},'stable-uuid');
  assert.deepEqual(r,{p_owner:'owner1',p_plan_code:'yearly',p_pay_status:'paid',p_pay_method:'cash',p_pay_amount:45.5,p_waive_reason:null,p_idem:'stable-uuid'});
  assert.equal('p_pay_ref' in r,false);
  assert.equal(renewalArgs(makeRow('expired'),'yearly',{status:'waived',reason:'موثق'},'stable-uuid').p_pay_amount,0);
});
test('payment validation rejects blanks, zero, negative, nonnumeric and underpayment',()=>{
  for(const v of ['','0','-2','1.3','NaN','Infinity'])assert.equal(validAmount(v,45.5),false);
  assert.equal(validAmount('45.50',45.5),true);
  assert.equal(validAmount('100',null),false);
  assert.equal(validAmount('0',0),false);
});
test('status-specific actions and trial validation follow database rules',()=>{
  assert.equal(canSuspend(makeRow('active')),true);
  assert.equal(canSuspend(makeRow('expired')),false);
  assert.equal(canSuspend(makeRow('suspended')),false);
  for(const s of ['trialing','expired','active'])assert.equal(canTrialExtend(makeRow(s,1,'trial')),true);
  for(const s of ['suspended','cancelled'])assert.equal(canTrialExtend(makeRow(s,1,'trial')),false);
  assert.equal(canTrialExtend(makeRow('expired')),false);
  for(const v of [0,31,-1,2.5,''])assert.equal(validTrialDays(v),false);
  assert.equal(validTrialDays('30'),true);
  assert.equal(validReason(' x '),false);assert.equal(validReason('سبب واضح'),true);
});
test('payment statuses, email, reference and waiver reason filter consistently',()=>{
  const rows=[{status:'paid',email:'A@EXAMPLE.invalid',reference:'x01'},{status:'refunded',email:'a@example.invalid',waive_reason:'test'}];
  assert.equal(filterPayments(rows,'paid','a@example').length,1);
  assert.equal(filterPayments(rows,'refunded','test').length,1);
  assert.equal(filterPayments(rows,'failed','').length,0);
});
test('latest request generation invalidates stale list responses',()=>{
  const seq=latestOnly(),a=seq.start(),b=seq.start();assert.equal(seq.current(a),false);assert.equal(seq.current(b),true);
});
function fixture({tab='sub',status='',rows=[],rpcOverride,perms=null}={}){
  const mem=new Map([['ms_rt',tab],['ms_rsub_status_'+tab,status]]),nodes=new Map(),calls=[],messages=[],R={};
  let current=true,nav=0;
  const node=id=>{
    if(!nodes.has(id))nodes.set(id,{id,value:'',innerHTML:'',textContent:'',disabled:false,isConnected:true,
      classList:{add(){},remove(){},toggle(){}},setAttribute(k,v){this[k]=v},
      querySelectorAll(selector){
        const html=this.innerHTML,pattern=selector.includes('data-rsub-action')?/data-rsub-action="([^"]+)" data-rsub-i="(\d+)"/g:selector.includes('data-rsub-tab')?/data-rsub-tab="([^"]+)" data-rsub-status="([^"]*)"/g:null;
        if(!pattern)return [];
        return [...html.matchAll(pattern)].map(m=>({dataset:selector.includes('data-rsub-action')?{rsubAction:m[1],rsubI:m[2]}:{rsubTab:m[1],rsubStatus:m[2]},setAttribute(){}}));
      }});
    return nodes.get(id);
  };
  const table=(columns,rows,empty)=>rows.length?rows.map((x,i)=>columns.map(c=>c[1](x,i)).join('|')).join('\n'):empty;
  const V=node('view');
  const select=node('rsubStatus');select.value=status;
  const context={R,view:()=>V,$:id=>node(id.slice(1)),esc:v=>String(v??''),fmt:v=>String(v??'—'),dt:v=>String(v??'—'),day:v=>String(v??'—'),hero:()=>'',table,btn:(id,label)=>'<button id="'+id+'">'+label+'</button>',pill:(_c,t)=>t,tile:(c,_i,v,l)=>'<div class="tile '+c+'">'+v+' '+l+'</div>',tabs:()=>'',toast:(...a)=>messages.push(a),modal:h=>{node('modal').innerHTML=h},close:()=>{node('modal').innerHTML=''},hasPerm:p=>!perms||perms.includes(p),signedIn:()=>current,route:()=>{nav++},storage:{getItem:k=>mem.get(k),setItem:(k,v)=>mem.set(k,v)},rpc:async(n,a)=>{
    calls.push({n,a});
    if(rpcOverride){const result=rpcOverride(n,a);if(result!==undefined)return result}
    if(n==='rsub_stats')return {active:7,expired:17,trialing:1,suspended:0,cancelled:0,pending_requests:3,revenue_30d_sar:0};
    if(n==='rsub_subscriptions_list'||n==='rsub_requests_list')return rows.filter(x=>(!a.p_status||x.status===a.p_status)&&(!a.p_q||x.network.includes(a.p_q))).slice(a.p_offset,a.p_offset+a.p_limit);
    if(n==='rsub_payments_list')return rows;
    if(n==='rsub_plans_list')return [{code:'monthly',name_ar:'Monthly',billing:'monthly',active:true,price_sar:45.5}];
    if(n.startsWith('rsub_'))return {ok:true};
    throw Error(n);
  }};
  const window={};vm.runInNewContext(src,{window,crypto:{randomUUID:()=>'fixture-idem-uuid'}});
  window.registerRadiusSubscriptionManagement(context);
  return {R,node,mem,calls,messages,select,start:()=>R.reqs(()=>current),leave:()=>{current=false},nav:()=>nav};
}
test('select change loads immediately, including all five statuses and all',async()=>{
  const f=fixture({rows:['active','trialing','expired','suspended','cancelled'].map((s,i)=>makeRow(s,i))});
  await f.start();
  for(const status of ['expired','active','suspended','trialing','cancelled','']){
    f.select.value=status;await f.select.onchange();
    assert.equal(f.calls.filter(c=>c.n==='rsub_subscriptions_list').at(-1).a.p_status,status||null);
    if(status)assert.equal((f.node('rsubRows').innerHTML.match(/@example.invalid/g)||[]).length,1);
    else assert.equal((f.node('rsubRows').innerHTML.match(/@example.invalid/g)||[]).length,5);
    assert.equal(f.mem.get('ms_rsub_status_sub'),status);
  }
});
test('search and pagination combine with current filter, then reset page',async()=>{
  const f=fixture({status:'expired',rows:Array.from({length:70},(_,i)=>makeRow('expired',i+1))});
  await f.start();
  assert.equal((f.node('rsubRows').innerHTML.match(/@example.invalid/g)||[]).length,pageSize);
  f.node('rsubNext').onclick();await new Promise(r=>setImmediate(r));
  assert.equal(f.calls.filter(c=>c.n==='rsub_subscriptions_list').at(-1).a.p_offset,50);
  f.node('rsubQuery').value='network 70';await f.node('rsubSearch').onclick();
  const a=f.calls.filter(c=>c.n==='rsub_subscriptions_list').at(-1).a;
  assert.equal(a.p_offset,0);assert.equal(a.p_status,'expired');assert.equal(a.p_q,'network 70');
  assert.match(f.node('rsubRows').innerHTML,/network 70/);
});
test('slow previous selection cannot replace latest fast result',async()=>{
  let release;const f=fixture({rows:[makeRow('active')],rpcOverride:(n,a)=>n==='rsub_subscriptions_list'&&a.p_status==='expired'?new Promise(r=>release=r):undefined});
  await f.start();
  f.select.value='expired';const slow=f.select.onchange();
  f.select.value='active';await f.select.onchange();release([makeRow('expired',99)]);await slow;
  assert.match(f.node('rsubRows').innerHTML,/net1@example/);
  assert.doesNotMatch(f.node('rsubRows').innerHTML,/net99@example/);
});
test('server errors show error, not misleading empty results',async()=>{
  const f=fixture({rpcOverride:n=>n==='rsub_subscriptions_list'?Promise.reject(Error('Network unavailable')):undefined});
  await f.start();assert.match(f.node('rsubRows').innerHTML,/تعذر التحميل.*Network unavailable/);
  assert.equal(f.node('rsubRefresh').disabled,false);
});
test('status-specific action buttons only appear where applicable',async()=>{
  const f=fixture({rows:[makeRow('expired',1),makeRow('active',2),makeRow('suspended',3),makeRow('trialing',4,'trial')]});
  await f.start();const html=f.node('rsubRows').innerHTML;
  assert.doesNotMatch(html,/data-rsub-action="suspend" data-rsub-i="0"/);
  assert.match(html,/data-rsub-action="suspend" data-rsub-i="1"/);
  assert.match(html,/data-rsub-action="resume" data-rsub-i="2"/);
  assert.match(html,/data-rsub-action="extend" data-rsub-i="3"/);
  assert.doesNotMatch(html,/data-rsub-action="extend" data-rsub-i="1"/);
});
test('role without mutation permissions has read-only list',async()=>{
  const f=fixture({perms:['subscriptions.view_all'],rows:[makeRow('active')]});
  await f.start();assert.doesNotMatch(f.node('rsubRows').innerHTML,/data-rsub-action/);
});
test('payments filter supports failed and refunded statuses without another fetch',async()=>{
  const f=fixture({tab:'pay',rows:[{status:'refunded',email:'ref@example.invalid'},{status:'failed',email:'fail@example.invalid'}]});
  await f.start();f.select.value='refunded';await f.select.onchange();
  assert.match(f.node('rsubRows').innerHTML,/ref@example/);assert.doesNotMatch(f.node('rsubRows').innerHTML,/fail@example/);
  assert.equal(f.calls.filter(c=>c.n==='rsub_payments_list').length,1);
});
