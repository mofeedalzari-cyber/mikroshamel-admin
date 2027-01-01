/* Central application subscription management; the original mobile and RADIUS APIs remain unchanged. */
(function(root){
'use strict';
const PAGE=50;
const STATES={ACTIVE:['p-g','نشط'],TRIAL:['p-b','تجريبي'],EXPIRED:['p-r','منتهي'],SUSPENDED:['p-v','موقوف'],EXPIRING:['p-y','ينتهي خلال 7 أيام'],NONE:['p-x','بلا اشتراك']};
const status=v=>{const s=String(v??'').toUpperCase();return s==='TRIALING'?'TRIAL':s};
const trim=v=>String(v??'').trim();
const num=(v,min,max)=>{if(trim(v)==='')throw Error('القيمة مطلوبة');const n=Number(v);if(!Number.isInteger(n)||n<min||n>max)throw Error('القيمة من '+min+' إلى '+max+' (عدد صحيح)');return n};
const optionalLimit=v=>trim(v)===''?null:num(v,0,1000);
const planLimit=v=>trim(v)===''?null:num(v,1,1000);
const futurePaid=(r,now=Date.parse(r.server_time))=>{if(!r.subscription_ends_at)return false;const end=Date.parse(r.subscription_ends_at);return !Number.isFinite(end)||!Number.isFinite(now)||end>now};
const validResult=(result,check)=>{if(result===false||result==null||result.ok===false||(check&&!check(result)))throw Error('لم يؤكد الخادم نجاح العملية');return result};
function pageArgs(query,mode,order,page){return {p_query:trim(query),p_status:mode||null,p_order:order,p_limit:PAGE,p_offset:(page-1)*PAGE}}
function parsePage(data,mode){
 if(!data||!Array.isArray(data.rows)||!data.counts||!Number.isInteger(data.matched)||data.matched<0||data.rows.length>PAGE)throw Error('استجابة الاشتراكات غير صالحة');
 for(const k of ['all','ACTIVE','TRIAL','EXPIRED','SUSPENDED','EXPIRING'])if(!Number.isInteger(data.counts[k])||data.counts[k]<0)throw Error('إحصائيات الاشتراكات غير صالحة');
 if(mode&&data.rows.some(r=>mode==='EXPIRING'?!['ACTIVE','TRIAL'].includes(status(r.status)):status(r.status)!==mode))throw Error('نتائج لا تطابق الحالة المختارة');
 return data;
}
const isTrial=p=>p.code==='TRIAL';
const trialRouterLimit=p=>p.max_routers??4; // matches the existing server-side default for TRIAL
const duration=p=>String(p.months??'—')+(isTrial(p)?' يوم':' شهر')+(!isTrial(p)&&Number(p.bonus_days)>0?' + '+p.bonus_days+' يوم':'');
const activePaidPlans=plans=>plans.filter(p=>p.active===true&&!isTrial(p));
function planPayload(fields,existing){
 const trial=existing&&isTrial(existing),name=trim(fields.name),code=trim(fields.code),features=trim(fields.features);
 if(!name||name.length>40)throw Error('اسم الباقة من حرف إلى 40 حرفًا');
 if(features.length>2000)throw Error('المزايا بحد أقصى 2000 حرف');
 if(!existing&&code==='TRIAL')throw Error('عدّل باقة التجربة الموجودة بدلاً من إنشائها');
 const months=num(fields.months,1,trial?90:36),price=trial?1:num(fields.price,1,100000);
 return {p_code:existing?existing.code:code||null,p_name:name,p_months:months,p_price:price,p_active:trial?false:!!fields.active,p_max_routers:trial?num(fields.limit,1,1000):planLimit(fields.limit),p_features:features||null};
}
function latestRequest(){let n=0;return {start:()=>++n,valid:i=>n===i}}
root.registerAppSubscriptions=function(ctx){
 const {rpc,$,esc,fmt,dt,day,ago,secs,hero,table,btn,pill,tile,modal,close,toast,storage,canAdmin,signedIn}=ctx;
 const money=v=>v==null||!Number.isFinite(Number(v))?'—':Number(v).toLocaleString('en-US',{maximumFractionDigits:2})+' ر.س';
 const sp=v=>pill(...(STATES[status(v)]||['p-x',v||'غير معروف']));
 const read=(k,d)=>{try{return storage.getItem(k)??d}catch{return d}};
 const write=(k,v)=>{try{storage.setItem(k,v)}catch{}};
 const opts=(arr,value)=>arr.map(([k,l])=>'<option value="'+esc(k)+'"'+(k===value?' selected':'')+'>'+esc(l)+'</option>').join('');
 const action=(type,i,label,cls='')=>'<button type="button" class="btn sm '+cls+'" data-app-action="'+type+'" data-app-i="'+i+'">'+label+'</button>';
 const rowsOf=(data,name)=>{if(!Array.isArray(data))throw Error('استجابة '+name+' غير صالحة');return data};
 const val=id=>$('#'+id).value;
 const fieldsError=e=>e?.message||'تعذر تنفيذ العملية';
 function session(B,alive,refresh){
  const active=()=>alive()&&signedIn()&&canAdmin();
  let saving=false,modalGeneration=0;
  function form(title,body,label,submit,{danger=false,check,success='تمت العملية بنجاح',back,after}={}){
   if(!active()||saving)return;
   modalGeneration++;
   modal('<h3>'+esc(title)+'</h3><form id="appActionForm">'+body+'<div id="appFormError" class="note bad hide" role="alert"></div><div class="mact"><button type="submit" id="appSave" class="btn '+(danger?'b-red':'b-em')+'">'+label+'</button><button type="button" id="appCancel" class="btn">'+(back?'رجوع':'إلغاء')+'</button></div></form>',true);
   const f=$('#appActionForm'),save=$('#appSave'),cancel=$('#appCancel'),error=$('#appFormError');
   cancel.onclick=()=>{if(!saving){modalGeneration++;close();if(back)back()}};
   f.onsubmit=async e=>{
    e.preventDefault();if(!active()||saving||!f.isConnected)return;
    saving=true;save.disabled=cancel.disabled=true;error.classList.add('hide');
    try{
     const result=validResult(await submit(),check);
     if(active()){
      modalGeneration++;if(f.isConnected)close();
      toast(typeof success==='function'?success(result):success);
      saving=false;await refresh();
      if(after&&active())await after();
     }
    }catch(e){
     if(active()){if(error.isConnected){error.textContent=fieldsError(e);error.classList.remove('hide')}else toast(fieldsError(e),true)}
    }finally{saving=false;save.disabled=cancel.disabled=false}
   };
  }
  function confirm(title,body,label,submit,{typed,check,success,after,back,danger=true}={}){
   const input=typed!==undefined?'<label>اكتب للتأكيد: <bdi>'+esc(typed)+'</bdi></label><input id="appConfirm" required autocomplete="off">':'';
   form(title,'<div class="note '+(danger?'warn':'')+'">'+esc(body)+'</div>'+input,label,()=>{
    if(typed!==undefined&&val('appConfirm').trim()!==typed)throw Error('قيمة التأكيد غير مطابقة');
    return submit();
   },{danger,check,success,after,back});
  }
  function pending(title){
   const generation=++modalGeneration;
   modal('<h3>'+esc(title)+'</h3><div id="appPending" class="note">جارٍ التحميل…</div><div class="mact"><button class="btn" id="appPendingCancel">إلغاء</button></div>');
   const marker=$('#appPending');$('#appPendingCancel').onclick=()=>{modalGeneration++;close()};
   return ()=>active()&&generation===modalGeneration&&marker.isConnected;
  }
  return {active,form,confirm,pending,isSaving:()=>saving};
 }
 async function subscribers(B,alive){
  let mode=read('ms_app_filter',''),order=read('ms_app_order','updated'),page=1,query='',busy=false;
  if(!['','ACTIVE','TRIAL','EXPIRED','SUSPENDED','EXPIRING'].includes(mode))mode='';
  if(!['updated','expiry','email','last_seen'].includes(order))order='updated';
  const seq=latestRequest(),ui=session(B,alive,()=>load());
  const active=ui.active;
  B.innerHTML='<div id="appStats" class="tiles" aria-live="polite"></div><div class="panel"><div class="bar app-subscriptions-search">'+
   '<input type="search" id="appQuery" maxlength="200" aria-label="البحث" placeholder="البريد أو المعرّف أو اسم الجهاز…" style="flex:1">'+
   '<select id="appFilter" aria-label="حالة الاشتراك">'+opts([['','كل الحالات'],...['ACTIVE','TRIAL','EXPIRED','SUSPENDED','EXPIRING'].map(k=>[k,STATES[k][1]])],mode)+'</select>'+
   '<select id="appOrder" aria-label="ترتيب الاشتراكات">'+opts([['updated','آخر تحديث'],['expiry','الأقرب انتهاءً'],['email','البريد'],['last_seen','آخر ظهور']],order)+'</select>'+
   btn('appSearch','بحث','b-em','log')+btn('appRefresh','تحديث','','refresh')+'</div><div id="appRows" aria-live="polite"></div><div id="appPager" class="bar" style="justify-content:center"></div></div>';
  const node=id=>$('#'+id,B),rowsNode=node('appRows'),stats=node('appStats'),pager=node('appPager'),search=node('appQuery'),filter=node('appFilter'),orderEl=node('appOrder'),refresh=node('appRefresh');
  function choose(){
   if(ui.isSaving())return;
   query=trim(search.value);mode=filter.value;order=orderEl.value;page=1;write('ms_app_filter',mode);write('ms_app_order',order);return load();
  }
  function drawStats(counts){
   const metrics=[['','t-blue','users',counts.all,'المشتركون'],['ACTIVE','t-green','check',counts.ACTIVE,'نشط'],['TRIAL','t-cyan','play',counts.TRIAL,'تجريبي'],['EXPIRED','t-red','x',counts.EXPIRED,'منتهي'],['SUSPENDED','t-violet','pause',counts.SUSPENDED,'موقوف'],['EXPIRING','t-gold','clock',counts.EXPIRING,'ينتهي خلال 7 أيام']];
   stats.innerHTML=metrics.map(([k,c,i,n,l])=>tile(c,i,fmt(n),l).replace('<div class="tile ','<button type="button" data-app-filter="'+k+'" aria-pressed="'+String(k===mode)+'" class="tile ').replace(/<\/div>$/,'</button>')).join('');
   stats.querySelectorAll('[data-app-filter]').forEach(b=>b.onclick=()=>{filter.value=b.dataset.appFilter;choose()});
  }
  const cols=[
   ['المشترك',x=>'<b class="ltr">'+esc(x.email||'—')+'</b><div class="ltr" style="color:var(--faint);font-size:12px">'+esc(x.public_id)+'</div>'],
   ['الحالة',x=>sp(x.status)],['الباقة',x=>esc(x.plan_name||x.plan||(status(x.status)==='TRIAL'?'تجربة مجانية':'—'))],
   ['ينتهي',x=>x.ends_at?dt(x.ends_at):'—'],
   ['المتبقي',x=>status(x.status)==='SUSPENDED'?'موقوف':x.seconds_left==null?'—':Number(x.seconds_left)>0?secs(Number(x.seconds_left)):'0 يوم'],
   ['الجهاز',x=>esc(x.device_name||(x.device_locked?'جهاز مرتبط':'—'))+(x.device_locked?' '+pill('p-y','مقفل'):'')],
   ['الراوترات',x=>x.rt_n==null?'—':fmt(x.rt_n)+' / '+(x.rt_max==null?'غير محدود':fmt(x.rt_max))],
   ['آخر ظهور',x=>x.last_seen_at?dt(x.last_seen_at):'—'],
   ['الإجراءات',(x,i)=>'<div class="acts">'+action('activate',i,'تفعيل باقة','b-em')+action('days',i,'تعديل المدة')+action('details',i,'التفاصيل','b-blue')+'</div>']
  ];
  async function load(){
   if(!active()||ui.isSaving())return;
   const token=seq.start(),requestedPage=page,requestedMode=mode;
   busy=true;refresh.disabled=true;stats.setAttribute('aria-busy','true');rowsNode.innerHTML='<div class="note">جارٍ تحميل الاشتراكات…</div>';pager.innerHTML='';
   try{
    const data=parsePage(await rpc('admin_app_subscriptions_page_v1',pageArgs(query,mode,order,page)),requestedMode);
    if(!active()||!seq.valid(token))return;
    const pages=Math.max(1,Math.ceil(data.matched/PAGE));
    if(requestedPage>pages){page=pages;return load()}
    drawStats(data.counts);
    const start=(page-1)*PAGE,display=data.rows;
    rowsNode.innerHTML='<div class="note">عرض '+fmt(data.matched)+' من '+fmt(data.counts.all)+(query?' (نتيجة البحث)':'')+(display.length?' • '+fmt(start+1)+'–'+fmt(start+display.length):'')+'</div>'+table(cols,display,'لا توجد اشتراكات مطابقة');
    rowsNode.querySelectorAll('[data-app-action]').forEach(b=>b.onclick=()=>{if(!busy&&!ui.isSaving())open(b.dataset.appAction,display[Number(b.dataset.appI)])});
    pager.innerHTML='<button type="button" id="appPrev" class="btn sm" '+(page<=1?'disabled':'')+'>السابق</button><span>صفحة '+fmt(page)+' من '+fmt(pages)+'</span><button type="button" id="appNext" class="btn sm" '+(page>=pages?'disabled':'')+'>التالي</button>';
    node('appPrev').onclick=()=>{if(!busy&&page>1){page--;load()}};node('appNext').onclick=()=>{if(!busy&&page<pages){page++;load()}};
   }catch(e){if(active()&&seq.valid(token)){stats.innerHTML='';rowsNode.innerHTML='<div class="note bad" role="alert">تعذر تحميل الاشتراكات: '+esc(fieldsError(e))+'</div>'}}
   finally{if(active()&&seq.valid(token)){busy=false;refresh.disabled=false;stats.removeAttribute('aria-busy')}}
  }
  filter.onchange=orderEl.onchange=choose;node('appSearch').onclick=choose;refresh.onclick=choose;
  search.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();choose()}};
  search.onsearch=()=>{if(!search.value)choose()};
  const label=x=>x.email||x.public_id||'المشترك';
  const verifiedFor=x=>r=>r.public_id===x.public_id;
  const dayInput=(id,n,min=0,max=3650)=>'<input id="'+id+'" type="number" min="'+min+'" max="'+max+'" step="1" required value="'+n+'">';
  async function open(which,x){
   if(!active()||ui.isSaving()||!x?.public_id)return;
   if(which==='activate'){
    const current=ui.pending('تفعيل باقة — '+label(x));
    let plans;try{plans=activePaidPlans(rowsOf(await rpc('admin_list_plans'),'الباقات'))}catch(e){if(current()){$('#appPending').textContent=fieldsError(e)}return}
    if(!current())return;
    if(!plans.length){$('#appPending').textContent='لا توجد باقات مدفوعة نشطة';return}
    const selected=plans.find(p=>p.code===x.plan)?.code||plans[0].code;
    ui.form('تفعيل باقة — '+label(x),'<label>الباقة</label><select id="appPlan">'+opts(plans.map(p=>[p.code,(p.name_ar||p.code)+' — '+duration(p)+' — '+money(p.price_sar)]),selected)+'</select><div class="note">تُضاف المدة إلى الاشتراك المدفوع الساري، أو تبدأ من اليوم إن انتهى.'+(status(x.status)==='SUSPENDED'?' يبقى الحساب موقوفًا حتى رفع الإيقاف.':'')+'</div>','تفعيل',()=>{
     const p=plans.find(p=>p.code===val('appPlan'));if(!p)throw Error('اختر باقة متاحة');
     return rpc('admin_activate_subscription',{p_public_id:x.public_id,p_plan:p.code});
    },{check:r=>verifiedFor(x)(r)&&typeof r.plan==='string'&&['ACTIVE','SUSPENDED'].includes(status(r.status))});
   }else if(which==='days'){
    ui.form('تعديل مدة الاشتراك — '+label(x),'<label>عدد الأيام</label>'+dayInput('appDays',30)+'<label>الطريقة</label><select id="appExtend"><option value="1">إضافة إلى المدة الحالية</option><option value="0">تعيين المدة من اليوم</option></select><div class="note warn">تعيين 0 يوم من اليوم ينهي الاشتراك. تعديل الأيام لا يرفع إيقاف الحساب.</div>','حفظ',()=>{
     const extend=val('appExtend')==='1',days=num(val('appDays'),extend?1:0,3650);
     return rpc('admin_set_subscription_days',{p_public_id:x.public_id,p_days:days,p_extend:extend});
    },{check:verifiedFor(x)});
   }else if(which==='details')await details(x);
  }
  async function details(x){
   const pending=ui.pending('تفاصيل — '+label(x));
   const [rtResult,txResult]=await Promise.allSettled([rpc('admin_user_routers',{p_public_id:x.public_id}),rpc('admin_list_transactions',{p_public_id:x.public_id})]);
   if(!pending())return;
   const rt=rtResult.status==='fulfilled'&&Array.isArray(rtResult.value)?rtResult.value:null;
   const tx=txResult.status==='fulfilled'&&Array.isArray(txResult.value)?txResult.value:null;
   const suspended=status(x.status)==='SUSPENDED',back=()=>details(x);
   const safeTrial= !futurePaid(x);
   const routerTable=rt?table([['الاسم',r=>esc(r.name||'—')],['العنوان',r=>'<span class="ltr">'+esc(r.host||'—')+':'+esc(r.port??'')+'</span>'],['النفق',r=>esc(r.tunnel_ip||'—')],['NAS',r=>esc(r.nas_ip||'—')],['الإجراءات',(r,i)=>'<div class="acts">'+action('rename',i,'تسمية')+action('remove',i,'حذف','b-red')+'</div>']],rt,'لا توجد راوترات'):'<div class="note bad">تعذر تحميل الراوترات.</div>';
   const txTable=tx?table([['التاريخ',r=>dt(r.created_at)],['العملية',r=>esc(({ACTIVATE:'تفعيل',EXTEND:'تجديد',ADMIN_EXTEND:'تمديد',ADMIN_SET:'تعديل المدة',TRIAL_SET:'تجربة',SUSPEND:'إيقاف',REACTIVATE:'رفع الإيقاف',PASSWORD_RESET:'تغيير كلمة المرور',DELETE_USER:'حذف الحساب'})[r.action]||r.action||'—')],['الباقة',r=>esc(r.plan||'—')],['السعر',r=>money(r.price_sar)],['الانتهاء الجديد',r=>dt(r.new_expiry)]],tx.slice(0,20),'لا توجد معاملات'):'<div class="note bad">تعذر تحميل المعاملات.</div>';
   modal('<h3><bdi>'+esc(label(x))+'</bdi> '+sp(x.status)+'</h3><div class="kv"><span>المعرّف</span><b>'+esc(x.public_id)+'</b><span>الجهاز</span><b>'+esc(x.device_name||(x.device_locked?'مرتبط':'—'))+'</b><span>التجربة</span><b>'+dt(x.trial_started_at)+' → '+dt(x.trial_ends_at)+'</b><span>الاشتراك</span><b>'+dt(x.subscription_started_at)+' → '+dt(x.subscription_ends_at)+'</b><span>آخر ظهور</span><b>'+dt(x.last_seen_at)+'</b></div>'+
    '<div class="acts" style="flex-wrap:wrap;margin-top:12px">'+
    (safeTrial?btn('appTrial','تجربة مجانية','sm','play'):'')+
    btn('appSuspend',suspended?'إلغاء الإيقاف':'إيقاف الحساب',suspended?'b-em sm':'b-gold sm','pause')+
    (x.device_locked?btn('appRelease','تحرير الجهاز','sm','key'):'')+
    (x.user_id?btn('appLimit','حد الراوترات','sm','router'):'')+
    (x.email?btn('appPassword','كلمة المرور','sm','key'):'')+
    (x.user_id&&!x.is_self?btn('appDelete','حذف المشترك','b-red sm','trash'):'')+
    '</div><div class="sec">الراوترات ('+(rt?fmt(rt.length):'—')+' / '+(x.rt_n==null?'—':x.rt_max==null?'غير محدود':fmt(x.rt_max))+')</div>'+routerTable+
    '<div class="sec">آخر 20 معاملة</div>'+txTable+'<div class="mact"><button class="btn" id="appDetailClose">إغلاق</button></div>',true);
   $('#appDetailClose').onclick=close;
   const on=(id,fn)=>{const b=$('#'+id);if(b)b.onclick=()=>{if(active()&&!ui.isSaving())fn()}};
   on('appTrial',()=>ui.form('تجربة مجانية — '+label(x),'<label>عدد الأيام</label>'+dayInput('appDays',7)+'<div class="note warn">تعيين تجربة جديدة يستبدل بيانات الاشتراك الحالي. لا يرفع إيقاف الحساب.</div>','تطبيق',async()=>{
    const days=num(val('appDays'),0,3650);
    if(!safeTrial)throw Error('الحساب لديه اشتراك مدفوع ساري');
    const fresh=parsePage(await rpc('admin_app_subscriptions_page_v1',pageArgs(x.public_id,'','updated',1)),'').rows.find(r=>r.public_id===x.public_id);
    if(!active()||!fresh||futurePaid(fresh))throw Error('تغيّرت حالة الاشتراك؛ حدّث القائمة قبل تمديد التجربة.');
    return rpc('admin_set_trial',{p_public_id:x.public_id,p_days:days});
   },{check:verifiedFor(x),back}));
   on('appSuspend',()=>ui.confirm(suspended?'رفع الإيقاف':'إيقاف الحساب',suspended?'إلغاء الإيقاف لا يمدد الاشتراك؛ إن انتهى يبقى منتهيًا.':'سيُمنع المشترك من استخدام التطبيق حتى رفع الإيقاف.','تأكيد',()=>rpc('admin_set_suspended',{p_public_id:x.public_id,p_suspended:!suspended}),{check:verifiedFor(x),back,danger:!suspended}));
   on('appRelease',()=>ui.confirm('تحرير الجهاز','سيتمكن المشترك من ربط جهاز آخر.','تحرير',()=>rpc('admin_release_device',{p_public_id:x.public_id}),{check:r=>r===true,back}));
   on('appLimit',()=>ui.form('حد الراوترات — '+label(x),'<div class="note">الحد الحالي: '+(x.rt_max==null?'غير محدود':fmt(x.rt_max))+'؛ فارغ = إزالة الحد الخاص والرجوع لحد الباقة، 0 = منع إضافة راوترات.</div><label>الحد الخاص (0–1000)</label><input id="appLimitValue" type="number" min="0" max="1000" step="1" value="'+esc(x.rt_custom??'')+'"><label>ملاحظة</label><input id="appLimitNote" maxlength="200" value="'+esc(x.rt_note||'')+'">','حفظ',()=>rpc('admin_set_router_limit',{p_public_id:x.public_id,p_max:optionalLimit(val('appLimitValue')),p_note:trim(val('appLimitNote'))||null}),{check:r=>r.ok===true,back}));
   on('appPassword',()=>ui.form('تغيير كلمة المرور — '+label(x),'<label>كلمة المرور الجديدة (6 أحرف على الأقل)</label><input id="appNewPw" type="password" minlength="6" required autocomplete="new-password"><div class="note">تُنهى جلسات الحساب الحالية.</div>','حفظ',()=>{const p=val('appNewPw');if(p.length<6)throw Error('كلمة المرور 6 أحرف على الأقل');return rpc('admin_set_password',{p_email:x.email,p_password:p})},{check:r=>r.ok===true,back}));
   on('appDelete',()=>ui.confirm('حذف المشترك نهائيًا','سيُحذف حساب '+label(x)+' ويُخفى اشتراكه. لا يمكن التراجع.','حذف',()=>rpc('admin_delete_user',{p_public_id:x.public_id}),{typed:label(x),check:r=>r.deleted===true,back}));
   if(rt)$('#mbox').querySelectorAll('[data-app-action]').forEach(b=>b.onclick=()=>{
    const r=rt[Number(b.dataset.appI)];if(!r||!active()||ui.isSaving())return;
    if(b.dataset.appAction==='rename')ui.form('تسمية الراوتر','<label>الاسم</label><input id="appRouterName" maxlength="80" required value="'+esc(r.name||'')+'">','حفظ',()=>{const n=trim(val('appRouterName'));if(!n||n.length>80)throw Error('اسم الراوتر مطلوب');return rpc('admin_router_rename',{p_id:r.id,p_name:n})},{check:z=>z===true,back});
    if(b.dataset.appAction==='remove')ui.confirm('حذف الراوتر','سيُحذف الراوتر وتسجيله في الراديوس؛ قد تتوقف كروته عن الدخول.','حذف',()=>rpc('admin_router_remove',{p_id:r.id}),{typed:r.name||r.id,check:z=>z===true,back});
   });
  }
  await load();
 }
 async function plans(B,alive){
  let rows=[],busy=false,loaded=false;
  const ui=session(B,alive,load),active=ui.active,seq=latestRequest();
  B.innerHTML='<div class="panel"><div class="bar"><input id="appPlanQuery" type="search" placeholder="بحث بالاسم أو الرمز…" aria-label="البحث" style="flex:1"><select id="appPlanState" aria-label="حالة الباقة">'+opts([['','كل الباقات'],['active','نشطة'],['inactive','موقوفة'],['trial','تجربة مجانية']],'')+'</select>'+btn('appPlanAdd','إضافة باقة','b-em','plus')+btn('appPlanRefresh','تحديث','','refresh')+'</div><div id="appPlanRows" aria-live="polite"></div></div>';
  const node=id=>$('#'+id,B),out=node('appPlanRows'),refresh=node('appPlanRefresh');
  function draw(){
   if(!active()||busy||!loaded)return;
   const q=trim(node('appPlanQuery').value).toLowerCase(),f=node('appPlanState').value;
   const trial=rows.find(isTrial);
   // The free trial is a configuration record, not an inactive paid plan.
   // Keep it visible even while filtering paid plans.
   const paid=rows.filter(p=>!isTrial(p)&&(!q||[p.code,p.name_ar].some(v=>String(v??'').toLowerCase().includes(q)))&&(!f||f==='active'&&p.active||f==='inactive'&&!p.active));
   const shown=[...(trial?[trial]:[]),...paid];
   out.innerHTML=(trial?'<div class="note">التجربة المجانية مثبتة أعلى قائمة الباقات؛ مدتها '+esc(duration(trial))+'، والحد المسموح '+fmt(trialRouterLimit(trial))+' راوترات. اختر تعديل لتغيير العدد.</div>':'<div class="note warn">لم يعثر الخادم على إعداد التجربة المجانية.</div>')+'<div class="note">عرض '+fmt(shown.length)+' من '+fmt(rows.length)+'</div>'+table([
    ['الباقة',p=>'<b>'+esc(p.name_ar||p.code)+'</b><div class="ltr" style="color:var(--faint)">'+esc(p.code)+'</div>'],
    ['المدة',p=>esc(duration(p))],['السعر',p=>isTrial(p)?'مجانية':money(p.price_sar)],
    ['حد الراوترات',p=>isTrial(p)?fmt(trialRouterLimit(p))+(p.max_routers==null?' (افتراضي)':''):p.max_routers==null?'غير محدود':fmt(p.max_routers)],
    ['المزايا',p=>esc(String(p.features||'—').replace(/\n/g,' • '))],
    ['الحالة',p=>isTrial(p)?pill('p-b','إعداد التجربة'):p.active?pill('p-g','نشطة'):pill('p-r','موقوفة')],
    ['الإجراءات',(p,i)=>'<div class="acts">'+action('edit',i,'تعديل')+(isTrial(p)?'':action('delete',i,'حذف / إيقاف','b-red'))+'</div>']
   ],shown,'لا توجد باقات مطابقة');
   out.querySelectorAll('[data-app-action]').forEach(b=>b.onclick=()=>{
    if(!active()||ui.isSaving()||busy)return;
    const p=shown[Number(b.dataset.appI)];if(!p)return;
    if(b.dataset.appAction==='edit')edit(p);
    else if(!isTrial(p))ui.confirm('حذف / إيقاف الباقة','إذا كانت الباقة مرتبطة بمشترك أو سجل معاملات فسيتم إيقافها بدل حذفها.','تأكيد',()=>rpc('admin_delete_plan',{p_code:p.code}),{typed:p.code,check:r=>r.deleted===true||r.hidden===true,success:r=>r.deleted?'تم حذف الباقة':'تم إيقاف الباقة مع حفظ السجل'});
   });
  }
  async function load(){
   if(!active()||ui.isSaving())return;const token=seq.start();busy=true;loaded=false;refresh.disabled=true;node('appPlanAdd').disabled=true;out.innerHTML='<div class="note">جارٍ تحميل الباقات…</div>';
   try{const result=rowsOf(await rpc('admin_list_plans'),'الباقات');if(!active()||!seq.valid(token))return;rows=result;loaded=true;busy=false;draw()}
   catch(e){if(active()&&seq.valid(token))out.innerHTML='<div class="note bad" role="alert">'+esc(fieldsError(e))+'</div>'}
   finally{if(active()&&seq.valid(token)){busy=false;refresh.disabled=false;node('appPlanAdd').disabled=!loaded}}
  }
  function edit(p){
   const trial=!!p&&isTrial(p),initial=p||{months:1,price_sar:'',active:true};
   ui.form(p?'تعديل باقة':'إضافة باقة تطبيق','<div class="f2"><div><label>الرمز (فارغ = تلقائي)</label><input id="appCode" class="ltr" value="'+esc(initial.code||'')+'" '+(p?'readonly':'')+'></div><div><label>الاسم</label><input id="appPlanName" maxlength="40" required value="'+esc(initial.name_ar||'')+'"></div><div><label>المدة ('+(trial?'أيام':'أشهر')+')</label><input id="appMonths" type="number" min="1" max="'+(trial?90:36)+'" step="1" required value="'+esc(initial.months)+'"></div>'+
    (trial?'<div class="note">التجربة مجانية وليست باقة للبيع. تغيير الحد الافتراضي لا يغيّر تاريخ انتهاء التجارب الجارية أو الحدود الخاصة للحسابات.</div><div><label>عدد الراوترات المسموح بها</label><input id="appPlanLimit" type="number" min="1" max="1000" step="1" required value="'+esc(trialRouterLimit(initial))+'"></div>':'<div><label>السعر (ر.س)</label><input id="appPrice" type="number" min="1" max="100000" step="1" required value="'+esc(initial.price_sar)+'"></div><div><label>حد الراوترات (فارغ = غير محدود)</label><input id="appPlanLimit" type="number" min="1" max="1000" step="1" value="'+esc(initial.max_routers??'')+'"></div>')+'</div>'+
    (!trial&&Number(initial.bonus_days)>0?'<div class="note">الأيام الإضافية الحالية: '+fmt(initial.bonus_days)+' (تبقى كما هي).</div>':'')+
    '<label>المزايا</label><textarea id="appFeatures" maxlength="2000" rows="3">'+esc(initial.features||'')+'</textarea>'+
    (!trial?'<div class="sw"><span>نشطة</span><input id="appPlanActive" class="tg" type="checkbox" '+(initial.active?'checked':'')+'></div>':''),
    'حفظ',()=>{
     const code=trim(val('appCode'));
     if(!p&&code&&rows.some(x=>x.code===code))throw Error('رمز الباقة موجود. اختر تعديل الباقة بدلاً من إنشاء نسخة.');
     const data=planPayload({code,name:val('appPlanName'),months:val('appMonths'),price:trial?1:val('appPrice'),limit:val('appPlanLimit'),active:trial?false:$('#appPlanActive').checked,features:val('appFeatures')},p);
     return rpc('admin_save_plan_v2',data).then(r=>trial?validResult(r,v=>v.code==='TRIAL'&&Number(v.max_routers)===data.p_max_routers&&Number(v.months)===data.p_months&&v.active===false):r);
    },{check:r=>typeof r.code==='string'&&(!p||r.code===p.code)});
  }
  node('appPlanAdd').onclick=()=>{if(loaded&&!busy&&!ui.isSaving())edit(null)};refresh.onclick=load;node('appPlanState').onchange=draw;node('appPlanQuery').oninput=draw;
  await load();
 }
 return {subscribers,plans};
};
if(typeof module==='object')module.exports={PAGE,status,num,optionalLimit,planLimit,futurePaid,validResult,pageArgs,parsePage,duration,activePaidPlans,planPayload,latestRequest};
})(typeof window==='object'?window:globalThis);
