const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../public/radius/activation-review.js'),'utf8');
const {validDays,validReason,isPending}=require('../public/radius/activation-review.js');
test('approval requires explicit positive integer duration',()=>{
 for(const value of ['',0,-1,1.5,Infinity,'3651','abc'])assert.equal(validDays(value),false);
 for(const value of ['1','30','3650'])assert.equal(validDays(value),true);
});
test('rejection must include meaningful reason',()=>{
 assert.equal(validReason('  '),false);assert.equal(validReason('x'.repeat(301)),false);
 assert.equal(validReason('راجع بيانات الشبكة'),true);
});
test('review snapshot rejects changed or already decided requests',()=>{
 const row={owner:'one',status:'pending',requested_at:'t1'};
 assert.equal(isPending(row,row),true);
 assert.equal(isPending({...row,status:'approved'},row),false);
 assert.equal(isPending({...row,requested_at:'t2'},row),false);
});
function fixture({isSuper=true,change=false,fail=false,loseAck=false,holdDecision=null}={}){
 let pending={owner:'net-one',requested_at:'2026-12-20T00:00:00Z',network:'network',email:'fixture@example.invalid',status:'pending'};
 const nodes=new Map(),buttons=[],calls=[],messages=[];
 function node(id){
  if(nodes.has(id))return nodes.get(id);
  const n={id,value:'',disabled:false,required:false,innerHTML:'',classList:{add(){},remove(){},toggle(){}},replaceChildren(){this.innerHTML=''},querySelectorAll(selector){return selector.includes('data-ra-review')?buttons:[];}};
  nodes.set(id,n);return n;
 }
 const button={dataset:{raReview:'0'},disabled:false};buttons.push(button);
 const R={},window={confirm:()=>true};
 const context={R,view:()=>node('view'),rpc:async(name,args)=>{
   calls.push([name,args]);
   if(name==='radius_access_list'){
    if(change&&calls.filter(x=>x[0]===name).length===2)return [];
    return !args.p_status||pending.status===args.p_status?[pending]:[];
   }
   if(name==='radius_access_decide'){if(holdDecision)await holdDecision;if(fail)return 0;const decided_at='2026-12-20T01:00:00Z';pending={...pending,status:args.p_status,decided_at,expires_at:args.p_days?new Date(Date.parse(decided_at)+args.p_days*86400000).toISOString():null};if(loseAck)throw Error("timeout");return 1;}
   throw Error(name);
 },esc:v=>String(v??''),fmt:String,dt:String,hero:()=>'',table:()=>'',btn:()=>'',pill:(_c,t)=>t,$:selector=>node(selector.slice(1)),toast:(message,bad)=>messages.push([message,bad]),isSuper:()=>isSuper,signedIn:()=>true};
 vm.runInNewContext(source,{window,Date,Number,Math});
 window.registerRadiusActivationReview(context);
 node('raStatus').value='pending';node('raDecision').value='approved';node('raDays').value='30';
 return {R,nodes,node,button,calls,messages,get status(){return pending.status}};
}
test('system administrator can approve a pending request with verified expiry',async()=>{
 const f=fixture();await f.R.activations(()=>true);f.button.onclick();
 await f.node('raReviewForm').onsubmit({preventDefault(){}});
 const mutation=f.calls.find(([n])=>n==='radius_access_decide');
 assert.equal(mutation[1].p_status,'approved');assert.equal(mutation[1].p_days,30);
 assert.equal(f.status,'approved');assert.equal(f.messages[0][0],'تمت الموافقة على طلب التفعيل');
});
test('non-admin never retrieves or decides requests',async()=>{
 const f=fixture({isSuper:false});await f.R.activations(()=>true);assert.equal(f.calls.length,0);
});
test('changed request stops before write',async()=>{
 const f=fixture({change:true});await f.R.activations(()=>true);f.button.onclick();
 await f.node('raReviewForm').onsubmit({preventDefault(){}});
 assert.equal(f.calls.some(([n])=>n==='radius_access_decide'),false);
 assert.equal(f.status,'pending');assert.equal(f.messages[0][1],true);
});
test('reject sends reason and no approval duration',async()=>{
 const f=fixture();await f.R.activations(()=>true);f.button.onclick();
 f.node('raDecision').value='rejected';f.node('raReason').value='البيانات غير مكتملة';
 await f.node('raReviewForm').onsubmit({preventDefault(){}});
 const mutation=f.calls.find(([n])=>n==='radius_access_decide');
 assert.equal(mutation[1].p_status,'rejected');assert.equal(mutation[1].p_reason,'البيانات غير مكتملة');assert.equal(mutation[1].p_days,null);
});

test('lost approval acknowledgement refreshes status without replaying the write',async()=>{
 const f=fixture({loseAck:true});await f.R.activations(()=>true);f.button.onclick();
 await f.node('raReviewForm').onsubmit({preventDefault(){}});
 assert.equal(f.calls.filter(([name])=>name==='radius_access_decide').length,1);
 assert.equal(f.status,'approved');
 assert.match(f.messages[0][0],/تعذر تأكيد القرار/);
 assert.equal(f.calls.at(-1)[0],'radius_access_list');
});
test('opening the review route again cannot send a second decision from this tab',async()=>{
 let release;
 const holdDecision=new Promise(resolve=>{release=resolve;});
 const f=fixture({holdDecision});await f.R.activations(()=>true);f.button.onclick();
 const submit=f.node('raReviewForm').onsubmit;
 const first=submit({preventDefault(){}});
 await new Promise(resolve=>setImmediate(resolve));
 await f.R.activations(()=>true);f.button.onclick();
 await f.node('raReviewForm').onsubmit({preventDefault(){}});
 assert.equal(f.calls.filter(([name])=>name==='radius_access_decide').length,1);
 release();await first;
});