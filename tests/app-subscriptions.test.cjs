const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../public/radius/app-subscriptions.js'),'utf8');
const {PAGE,status,num,optionalLimit,planLimit,futurePaid,validResult,pageArgs,parsePage,duration,activePaidPlans,planPayload,latestRequest}=require('../public/radius/app-subscriptions.js');
const counts={all:563,ACTIVE:24,TRIAL:13,EXPIRED:524,SUSPENDED:2,EXPIRING:13};
const row=(s,i)=>({public_id:'ID-'+i,user_id:'user-'+i,email:'user'+i+'@example.invalid',device_name:'device '+i,status:s,server_time:'2026-12-20T00:00:00Z',subscription_ends_at:s==='ACTIVE'?'2026-12-30T00:00:00Z':null,ends_at:s==='ACTIVE'?'2026-12-30T00:00:00Z':null,seconds_left:s==='ACTIVE'?864000:0,rt_n:0,rt_max:5,rt_custom:null});
test('backend page arguments include search, status, sort and offset across all 563 users',()=>{
 assert.deepEqual(pageArgs(' device  ','EXPIRED','email',11),{p_query:'device',p_status:'EXPIRED',p_order:'email',p_limit:50,p_offset:500});
 assert.equal(pageArgs('','','updated',1).p_status,null);
});
test('effective aliases and result validation',()=>{
 assert.equal(status('trialing'),'TRIAL');
 assert.equal(parsePage({rows:[row('TRIALING',1)],matched:1,counts},'TRIAL').rows.length,1);
 assert.throws(()=>parsePage({rows:[row('ACTIVE',1)],matched:1,counts},'EXPIRED'));
 assert.throws(()=>parsePage({rows:[],matched:1,counts:{all:2}},''));
});
test('blank and invalid numbers never become zero; explicit zero router limit is allowed',()=>{
 for(const x of ['',-1,3651,1.5,'foo'])assert.throws(()=>num(x,0,3650));
 assert.equal(num('0',0,3650),0);assert.equal(optionalLimit(''),null);assert.equal(optionalLimit('0'),0);
 assert.equal(planLimit(''),null);assert.throws(()=>planLimit('0'));
});
test('a paid subscription is protected even when suspended or date is unknown',()=>{
 assert.equal(futurePaid({...row('SUSPENDED',1),subscription_ends_at:'2026-12-30T00:00:00Z'}),true);
 assert.equal(futurePaid({subscription_ends_at:'2026-12-30T00:00:00Z'}),true);
 assert.equal(futurePaid({subscription_ends_at:'unknown',server_time:'2026-12-20T00:00:00Z'}),true);
 assert.equal(futurePaid(row('EXPIRED',2)),false);
});
test('trial duration is days and trial cannot be sold',()=>{
 const trial={code:'TRIAL',months:7,active:true,price_sar:1};
 assert.equal(duration(trial),'7 يوم');
 assert.equal(duration({code:'PRO',months:12,bonus_days:3}),'12 شهر + 3 يوم');
 assert.deepEqual(activePaidPlans([trial,{code:'P',active:true},{code:'OLD',active:false}]),[{code:'P',active:true}]);
});
test('plan validation mirrors backend trial semantics and allows a deliberate limit change',()=>{
 const data={code:'TRIAL',name:'تجربة',months:'7',price:'0',limit:'6',features:'',active:true};
 const p=planPayload(data,{code:'TRIAL',max_routers:2});
 assert.equal(p.p_months,7);assert.equal(p.p_price,1);assert.equal(p.p_active,false);assert.equal(p.p_max_routers,6);assert.throws(()=>planPayload({...data,limit:''},{code:'TRIAL',max_routers:4}));assert.throws(()=>planPayload({...data,limit:'0'},{code:'TRIAL'}));
 assert.throws(()=>planPayload({...data,months:'91'},{code:'TRIAL'}));
 assert.throws(()=>planPayload(data,null));
 const paid={code:'X',name:'Plan',months:'12',price:'100',limit:'',features:'feature',active:true};
 assert.deepEqual(planPayload(paid,null),{p_code:'X',p_name:'Plan',p_months:12,p_price:100,p_active:true,p_max_routers:null,p_features:'feature'});
 for(const fields of [{...paid,price:'0'},{...paid,name:''},{...paid,months:'37'},{...paid,limit:'0'}])assert.throws(()=>planPayload(fields,null));
});
test('boolean false/failed RPC is not shown as success',()=>{
 for(const result of [false,null,{ok:false}])assert.throws(()=>validResult(result));
 assert.throws(()=>validResult({deleted:false,hidden:false},z=>z.deleted||z.hidden));
 assert.deepEqual(validResult({deleted:false,hidden:true},z=>z.deleted||z.hidden),{deleted:false,hidden:true});
});
test('stale requests are invalidated',()=>{const s=latestRequest(),a=s.start(),b=s.start();assert.equal(s.valid(a),false);assert.equal(s.valid(b),true)});
function fixture({mode='',apiOverride,tab='subs'}={}){
 const nodes=new Map(),mem=new Map([['ms_app_filter',mode]]),calls=[],messages=[];
 const V={innerHTML:''};let alive=true;
 function node(id){
  if(nodes.has(id))return nodes.get(id);
  const n={id,value:'',innerHTML:'',textContent:'',disabled:false,isConnected:true,checked:false,classList:{add(){},remove(){}},setAttribute(){},removeAttribute(){},querySelectorAll(sel){
   const regex=sel.includes('data-app-action')?/data-app-action="([^"]+)" data-app-i="(\d+)"/g:sel.includes('data-app-filter')?/data-app-filter="([^"]*)"/g:null;
   if(!regex)return [];
   this.buttons=[...this.innerHTML.matchAll(regex)].map(m=>({dataset:sel.includes('data-app-action')?{appAction:m[1],appI:m[2]}:{appFilter:m[1]}}));
   return this.buttons;
  }};
  nodes.set(id,n);return n;
 }
 node('appFilter').value=mode;node('appOrder').value='updated';
 const all=[...Array.from({length:524},(_,i)=>row('EXPIRED',i+1)),...Array.from({length:24},(_,i)=>row('ACTIVE',i+525)),...Array.from({length:13},(_,i)=>row('TRIAL',i+549)),...Array.from({length:2},(_,i)=>row('SUSPENDED',i+562))];
 const planSet=[{code:'TRIAL',months:7,price_sar:1,name_ar:'Trial',active:false,max_routers:4},{code:'P',months:12,price_sar:100,name_ar:'Paid',active:true}];
 const context={rpc:async(n,a)=>{
  calls.push({n,a});
  if(apiOverride){const result=apiOverride(n,a);if(result!==undefined)return result}
  if(n==='admin_app_subscriptions_page_v1'){
   const match=all.filter(r=>(!a.p_status||r.status===a.p_status)&&(!a.p_query||r.device_name.includes(a.p_query)||r.public_id===a.p_query));
   return {rows:match.slice(a.p_offset,a.p_offset+a.p_limit),matched:match.length,counts:{...counts}};
  }
  if(n==='admin_list_plans')return planSet;
  if(n==='admin_activate_subscription')return {...row('ACTIVE',1),public_id:a.p_public_id,plan:a.p_plan};
  if(n==='admin_set_subscription_days')return {...row('ACTIVE',1),public_id:a.p_public_id};
  if(n==='admin_user_routers'||n==='admin_list_transactions')return [];
  throw Error(n)
 },$:s=>node(s.slice(1)),esc:v=>String(v??''),fmt:v=>String(v??'—'),dt:v=>String(v??'—'),day:v=>String(v??'—'),ago:String,secs:String,hero:()=>'',table:(cols,rows,empty)=>rows.length?rows.map((r,i)=>cols.map(c=>c[1](r,i)).join('|')).join('\n'):empty,btn:(id,label)=>'<button id="'+id+'">'+label+'</button>',pill:(_c,t)=>t,tile:(c,_i,v,l)=>'<div class="tile '+c+'">'+v+' '+l+'</div>',modal:h=>{node('mbox').innerHTML=h},close:()=>{node('mbox').innerHTML=''},toast:(...a)=>messages.push(a),storage:{getItem:k=>mem.get(k),setItem:(k,v)=>mem.set(k,v)},canAdmin:()=>true,signedIn:()=>alive};
 const window={};vm.runInNewContext(source,{window});
 const manager=window.registerAppSubscriptions(context);
 return {node,calls,messages,mem,start:()=>tab==='subs'?manager.subscribers(V,()=>alive):manager.plans(V,()=>alive),leave:()=>{alive=false}};
}
const tick=()=>new Promise(r=>setImmediate(r));
test('filter and count shortcuts fetch server results including all expired rows',async()=>{
 const f=fixture();await f.start();
 assert.match(f.node('appStats').innerHTML,/563/);
 f.node('appFilter').value='EXPIRED';await f.node('appFilter').onchange();
 assert.equal(f.calls.at(-1).a.p_status,'EXPIRED');
 assert.match(f.node('appRows').innerHTML,/524/);
 assert.equal(f.mem.get('ms_app_filter'),'EXPIRED');
 for(let i=0;i<10;i++){f.node('appNext').onclick();await tick()}
 assert.equal(f.calls.at(-1).a.p_offset,500);
 assert.equal((f.node('appRows').innerHTML.match(/@example.invalid/g)||[]).length,24);
 f.node('appStats').buttons.find(b=>b.dataset.appFilter==='ACTIVE').onclick();await tick();
 assert.equal(f.calls.at(-1).a.p_status,'ACTIVE');assert.equal(f.calls.at(-1).a.p_offset,0);
});
test('device search and sorting are sent to server including status',async()=>{
 const f=fixture({mode:'EXPIRED'});await f.start();
 f.node('appQuery').value='device 524';f.node('appOrder').value='email';
 await f.node('appSearch').onclick();
 const a=f.calls.at(-1).a;assert.equal(a.p_query,'device 524');assert.equal(a.p_status,'EXPIRED');assert.equal(a.p_order,'email');
 assert.match(f.node('appRows').innerHTML,/user524@example/);
});
test('rapid changes never allow old response to overwrite newer state',async()=>{
 let release;const f=fixture({apiOverride:(n,a)=>n==='admin_app_subscriptions_page_v1'&&a.p_status==='EXPIRED'?new Promise(r=>release=r):undefined});
 await f.start();f.node('appFilter').value='EXPIRED';const first=f.node('appFilter').onchange();
 f.node('appFilter').value='ACTIVE';await f.node('appFilter').onchange();
 release({rows:[row('EXPIRED',9999)],matched:1,counts});await first;
 assert.doesNotMatch(f.node('appRows').innerHTML,/9999/);assert.match(f.node('appRows').innerHTML,/user525@example/);
});
test('load failure is displayed instead of fake empty or zero counts',async()=>{
 const f=fixture({apiOverride:n=>n==='admin_app_subscriptions_page_v1'?Promise.reject(Error('network unavailable')):undefined});
 await f.start();assert.match(f.node('appRows').innerHTML,/تعذر تحميل/);assert.equal(f.node('appStats').innerHTML,'');assert.equal(f.node('appRefresh').disabled,false);
});
test('activation form excludes trial plan, guards duplicate submit and sends exact contract',async()=>{
 let release;const f=fixture({apiOverride:(n,a)=>n==='admin_activate_subscription'?new Promise(r=>release=()=>r({public_id:a.p_public_id,plan:a.p_plan,status:'ACTIVE'})):undefined});
 await f.start();f.node('appRows').buttons.find(b=>b.dataset.appAction==='activate').onclick();await tick();
 assert.match(f.node('mbox').innerHTML,/Paid/);assert.doesNotMatch(f.node('mbox').innerHTML,/Trial/);
 f.node('appPlan').value='P';const first=f.node('appActionForm').onsubmit({preventDefault(){}});
 await f.node('appActionForm').onsubmit({preventDefault(){}});
 assert.equal(f.calls.filter(c=>c.n==='admin_activate_subscription').length,1);
 assert.equal(f.calls.find(c=>c.n==='admin_activate_subscription').a.p_plan,'P');
 release();await first;
 assert.equal(f.messages.length,1);
});
test('blank days cannot silently expire a subscriber',async()=>{
 const f=fixture();await f.start();f.node('appRows').buttons.find(b=>b.dataset.appAction==='days').onclick();
 f.node('appDays').value='';f.node('appExtend').value='0';await f.node('appActionForm').onsubmit({preventDefault(){}});
 assert.equal(f.calls.some(c=>c.n==='admin_set_subscription_days'),false);assert.match(f.node('appFormError').textContent,/مطلوبة/);
});
test('paid suspended subscriber never offers trial overwrite',async()=>{
 const f=fixture({mode:'SUSPENDED',apiOverride:(n,a)=>n==='admin_app_subscriptions_page_v1'?{rows:[{...row('SUSPENDED',3),subscription_ends_at:'2027-01-01T00:00:00Z'}],matched:1,counts}:undefined});
 await f.start();f.node('appRows').buttons.find(b=>b.dataset.appAction==='details').onclick();await tick();
 assert.doesNotMatch(f.node('mbox').innerHTML,/appTrial/);assert.match(f.node('mbox').innerHTML,/appSuspend/);
});
test('plans display free trial in days and do not offer delete action for trial',async()=>{
 const f=fixture({tab:'plans'});await f.start();const h=f.node('appPlanRows').innerHTML;
 assert.match(h,/7 يوم/);assert.match(h,/مجانية/);
 assert.doesNotMatch(h,/data-app-action="delete" data-app-i="0"/);assert.match(h,/data-app-action="delete" data-app-i="1"/);
});
test('failed plan read disables add action to prevent unintentional upsert',async()=>{
 const f=fixture({tab:'plans',apiOverride:n=>n==='admin_list_plans'?Promise.reject(Error('fail')):undefined});
 await f.start();assert.equal(f.node('appPlanAdd').disabled,true);
});

test('trial remains visible under paid filters and saves the edited router limit only through the approved admin RPC',async()=>{
 let returned={code:'TRIAL',months:7,price_sar:1,name_ar:'Trial',active:false,max_routers:4};
 const f=fixture({tab:'plans',apiOverride:(n,a)=>{
  if(n==='admin_list_plans')return [returned,{code:'P',months:12,name_ar:'Paid',active:true,price_sar:100}];
  if(n==='admin_save_plan_v2'){returned={...returned,max_routers:a.p_max_routers,months:a.p_months};return returned}
 }});
 await f.start();
 f.node('appPlanState').value='active';f.node('appPlanQuery').value='Paid';f.node('appPlanState').onchange();
 assert.match(f.node('appPlanRows').innerHTML,/التجربة المجانية مثبتة/);
 assert.match(f.node('appPlanRows').innerHTML,/4 راوترات/);
 assert.match(f.node('appPlanRows').innerHTML,/Paid/);
 f.node('appPlanRows').buttons.find(b=>b.dataset.appAction==='edit'&&b.dataset.appI==='0').onclick();
 const dialog=f.node('mbox').innerHTML;
 assert.match(dialog,/عدد الراوترات المسموح بها/);
 assert.match(dialog,/id="appPlanLimit"[^>]*value="4"/);
 f.node('appCode').value='TRIAL';f.node('appPlanName').value='Trial';f.node('appMonths').value='7';f.node('appPlanLimit').value='6';f.node('appFeatures').value='';
 await f.node('appActionForm').onsubmit({preventDefault(){}});
 const save=f.calls.find(x=>x.n==='admin_save_plan_v2');
 assert.equal(save.a.p_code,'TRIAL');assert.equal(save.a.p_months,7);assert.equal(save.a.p_active,false);assert.equal(save.a.p_max_routers,6);
 assert.match(f.node('appPlanRows').innerHTML,/6 راوترات/);assert.equal(f.messages.length,1);
});
