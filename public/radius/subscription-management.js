/* Network subscription administration. The existing RPCs remain authoritative for
 * effective status, permission checks, activation and payment recording. */
(function(root){
  'use strict';
  const states={
    pending:['p-y','قيد المراجعة'],approved:['p-g','تمت الموافقة'],
    rejected:['p-r','مرفوض'],cancelled:['p-x','ملغى'],active:['p-g','نشط'],
    trialing:['p-b','تجريبي'],expired:['p-r','منتهي'],suspended:['p-v','موقوف'],
    paid:['p-g','مدفوع'],waived:['p-b','معفى'],failed:['p-r','فشل الدفع'],refunded:['p-v','مسترد']
  };
  const subStates=['active','trialing','expired','suspended','cancelled'];
  const requestStates=['pending','approved','rejected','cancelled'];
  const pageSize=50;
  const text=v=>String(v??'').trim();
  const validReason=v=>text(v).length>=3&&text(v).length<=300;
  const amount=v=>text(v)===''?null:Number(v);
  const validAmount=(v,minimum)=>amount(v)!==null&&Number.isFinite(amount(v))&&amount(v)>0&&Number.isFinite(amount(minimum))&&amount(minimum)!==null&&amount(v)>=amount(minimum);
  const canTrialExtend=r=>r.billing==='trial'&&['trialing','active','expired'].includes(r.status);
  const canSuspend=r=>['active','trialing'].includes(r.status);
  const validTrialDays=v=>Number.isInteger(Number(v))&&Number(v)>=1&&Number(v)<=30;
  function pageArgs(tab,status,q,offset){
    const args={p_status:status||null,p_limit:pageSize+1,p_offset:offset};
    if(tab==='sub')args.p_q=text(q)||null;
    return args;
  }
  function validateList(rows,status){
    if(!Array.isArray(rows))throw new Error('استجابة القائمة غير صالحة');
    if(status&&rows.some(row=>row.status!==status))throw new Error('لم تتطابق نتائج الخادم مع الحالة المطلوبة. أعد المحاولة.');
    return rows;
  }
  function renewalArgs(row,plan,payment,idem){
    // The production renewal RPC does not accept p_pay_ref. Rejection and
    // waiver reasons are never replaced with invented defaults.
    return {p_owner:row.owner,p_plan_code:plan,p_pay_status:payment.status,
      p_pay_method:payment.status==='paid'?(text(payment.method)||null):null,
      p_pay_amount:payment.status==='paid'?amount(payment.amount):0,
      p_waive_reason:payment.status==='waived'?text(payment.reason):null,p_idem:idem};
  }
  function filterPayments(rows,status,query){
    const q=text(query).toLowerCase();
    return rows.filter(row=>(!status||row.status===status)&&(!q||[row.email,row.reference,row.method,row.waive_reason].some(v=>text(v).toLowerCase().includes(q))));
  }
  function latestOnly(){
    let seq=0;
    return {start:()=>++seq,current:id=>id===seq};
  }
  root.registerRadiusSubscriptionManagement=function(ctx){
    const {R,view,rpc,esc,fmt,dt,day,hero,table,btn,pill,tile,tabs,$,toast,modal,close,hasPerm,signedIn,storage}=ctx;
    const sp=s=>pill(...(states[s]||['p-x',s||'غير معروف']));
    const money=v=>v==null||!Number.isFinite(Number(v))?'—':Number(v).toLocaleString('en-US',{maximumFractionDigits:2})+' ر.س';
    const read=(k,fallback)=>{try{return storage.getItem(k)??fallback}catch{return fallback}};
    const write=(k,v)=>{try{storage.setItem(k,v)}catch{}};
    const statusOptions=(keys,selected)=>[['','كل الحالات'],...keys.map(k=>[k,states[k][1]])].map(([k,v])=>'<option value="'+k+'"'+(selected===k?' selected':'')+'>'+v+'</option>').join('');
    const network=(r,key)=>'<b>'+esc(r[key]||'—')+'</b><div class="ltr" style="color:var(--faint);font-size:12px">'+esc(r.email||'—')+'</div>';
    const action=(key,i,label,cls='')=>'<button type="button" class="btn sm '+cls+'" data-rsub-action="'+key+'" data-rsub-i="'+i+'">'+label+'</button>';
    const permFor={req:'subscription_requests.view',sub:'subscriptions.view_all',pay:'payments.view'};
    R.reqs=async alive=>{
      const V=view(),active=()=>alive()&&signedIn();
      const allowedTabs=[['req','الطلبات'],['sub','الاشتراكات'],['pay','المدفوعات']].filter(([k])=>hasPerm(permFor[k]));
      if(!active())return;
      if(!allowedTabs.length){V.innerHTML=hero('طلبات الاشتراك','','clip')+'<div class="note bad">لا تملك صلاحية عرض الاشتراكات.</div>';return}
      let tab=read('ms_rt','req');if(!allowedTabs.some(([k])=>k===tab))tab=allowedTabs[0][0];
      let status=read('ms_rsub_status_'+tab,tab==='req'?'pending':'');
      const keys=tab==='req'?requestStates:tab==='sub'?subStates:['paid','waived','pending','failed','refunded'];
      if(!keys.includes(status))status='';
      let query='',offset=0,busy=false,paymentRows=null,modalPending=false;
      const latest=latestOnly(),statsLatest=latestOnly();
      V.innerHTML=hero('طلبات الاشتراك','إدارة ومتابعة طلبات الاشتراك الجديدة والتجديد والترقية، واشتراكات الشبكات','clip')+
        '<div id="rsubStats" class="tiles" aria-live="polite"></div><div id="rsubStatsError"></div>'+
        tabs('rT',allowedTabs,tab)+
        '<div class="panel"><div class="bar rsub-filters">'+
        (tab!=='req'?'<input id="rsubQuery" placeholder="'+(tab==='sub'?'بحث باسم الشبكة أو البريد…':'بحث بالبريد أو مرجع الدفع…')+'" aria-label="البحث" style="flex:1">':'')+
        '<select id="rsubStatus" aria-label="حالة '+(tab==='req'?'الطلب':tab==='sub'?'الاشتراك':'الدفع')+'">'+statusOptions(keys,status)+'</select>'+
        (tab!=='req'?btn('rsubSearch','بحث','','log'):'')+btn('rsubRefresh','تحديث','','refresh')+
        '</div><div id="rsubRows" aria-live="polite"></div><div id="rsubPager" class="bar" style="justify-content:center"></div></div>';
      const node=id=>$('#'+id,V),rowsNode=node('rsubRows'),pager=node('rsubPager'),select=node('rsubStatus'),search=node('rsubQuery'),refresh=node('rsubRefresh');
      const pick=(t,s)=>{write('ms_rt',t);write('ms_rsub_status_'+t,s);ctx.route()};
      V.querySelectorAll('#rT button').forEach(b=>b.onclick=()=>{if(!modalPending){write('ms_rt',b.dataset.t);ctx.route()}});
      async function stats(){
        const seq=statsLatest.start(),area=node('rsubStats'),error=node('rsubStatsError');
        if(!hasPerm('subscriptions.view_all'))return;
        try{
          const s=await rpc('rsub_stats');if(!active()||!statsLatest.current(seq))return;
          if(!s||typeof s!=='object'||Array.isArray(s))throw new Error('استجابة الإحصائيات غير صالحة');
          const metrics=[['req','pending','t-gold','clock',s.pending_requests,'قيد المراجعة'],['sub','active','t-green','check',s.active,'اشتراكات نشطة'],['sub','trialing','t-blue','play',s.trialing,'تجريبية'],['sub','expired','t-red','x',s.expired,'منتهية'],['sub','suspended','t-violet','pause',s.suspended,'موقوفة'],['sub','cancelled','t-red','ban',s.cancelled,'ملغاة'],['pay','','t-cyan','card',s.revenue_30d_sar,'إيراد 30 يوم']];
          area.innerHTML=metrics.map(([t,k,c,icon,n,label])=>{
            const html=tile(c,icon,t==='pay'?money(n):fmt(n),label);
            return hasPerm(permFor[t])?html.replace('<div class="tile ','<button type="button" data-rsub-tab="'+t+'" data-rsub-status="'+k+'" aria-pressed="'+String(t===tab&&k===status)+'" class="tile ').replace(/<\/div>$/,'</button>'):html;
          }).join('');
          V.querySelectorAll('[data-rsub-tab]').forEach(b=>b.onclick=()=>{if(!modalPending)pick(b.dataset.rsubTab,b.dataset.rsubStatus)});
          error.innerHTML='';
        }catch(e){if(active()&&statsLatest.current(seq)){area.innerHTML='';error.innerHTML='<div class="note bad">تعذر تحديث الإحصائيات: '+esc(e.message)+'</div>'}}
      }
      function reflectStatus(){
        V.querySelectorAll('[data-rsub-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.rsubTab===tab&&b.dataset.rsubStatus===status)));
      }
      function requestCols(){return [
        ['التاريخ',x=>dt(x.created_at)],['الشبكة',x=>network(x,'network_name')],
        ['النوع',x=>pill(x.kind==='new'?'p-g':x.kind==='upgrade'?'p-v':'p-b',{new:'اشتراك جديد',renew:'تجديد',upgrade:'ترقية',downgrade:'تخفيض'}[x.kind]||x.kind||'—')],
        ['الباقة',x=>esc(x.plan_name||x.plan_code||'—')],['السعر',x=>money(x.price_sar)],['الحالة',x=>sp(x.status)],
        ['ملاحظة',x=>esc(x.status==='rejected'?(x.reject_reason||x.note||'—'):(x.note||'—'))],
        ['الإجراءات',(x,i)=>{
          if(!hasPerm('subscription_requests.review'))return '—';
          const a=[];
          if(x.status==='pending'){
            if(hasPerm('subscription_requests.approve'))a.push(action('approve',i,'قبول','b-em'));
            if(hasPerm('subscription_requests.reject'))a.push(action('reject',i,'رفض','b-red'));
          }else if(x.status==='rejected')a.push(action('delete',i,'حذف','b-red'));
          return a.length?'<div class="acts">'+a.join('')+'</div>':'—';
        }]
      ]}
      function subscriptionCols(){return [
        ['الشبكة',x=>network(x,'network')],['الباقة',x=>esc(x.plan_name||x.plan_code||'—')],
        ['الحالة',x=>sp(x.status)],['من',x=>day(x.starts_at)],['حتى',x=>day(x.ends_at)],
        ['المتبقي',x=>x.days_left==null?'—':pill(x.status==='suspended'?'p-v':x.status==='cancelled'?'p-x':Number(x.days_left)<7?'p-r':'p-g',fmt(x.days_left)+' يوم')],
        ['الاستخدام',x=>x.usage?fmt(x.usage.cards)+'/'+fmt(x.max_cards)+' كرت • '+fmt(x.usage.nas)+'/'+fmt(x.max_nas)+' راوتر':'—'],
        ['الإجراءات',(x,i)=>{
          const a=[];
          if(hasPerm('subscriptions.renew')&&hasPerm('payments.record'))a.push(action('renew',i,'تجديد','b-em'));
          if(canSuspend(x)&&hasPerm('subscriptions.suspend'))a.push(action('suspend',i,'إيقاف','b-gold'));
          if(x.status==='suspended'&&hasPerm('subscriptions.resume'))a.push(action('resume',i,'استئناف','b-em'));
          if(canTrialExtend(x)&&hasPerm('subscriptions.create'))a.push(action('extend',i,'تمديد تجريبي'));
          return a.length?'<div class="acts">'+a.join('')+'</div>':'—';
        }]
      ]}
      const paymentCols=[['التاريخ',x=>dt(x.recorded_at)],['البريد',x=>'<span class="ltr">'+esc(x.email||'—')+'</span>'],['المبلغ',x=>money(x.amount_sar)],['الحالة',x=>sp(x.status)],['الطريقة',x=>esc(x.method||'—')],['المرجع / سبب الإعفاء',x=>esc(x.reference||x.waive_reason||'—')]];
      async function load({reloadPayments=false}={}){
        if(!active()||modalPending)return;
        const seq=latest.start(),filter=status,q=query,at=offset;
        busy=true;refresh.disabled=true;rowsNode.innerHTML='<div class="note">جارٍ تحميل البيانات…</div>';pager.innerHTML='';
        try{
          let list,hasMore,shown,notice='';
          if(tab==='pay'){
            if(paymentRows===null||reloadPayments){
              const fresh=await rpc('rsub_payments_list',{p_owner:null,p_limit:500});
              if(!active()||!latest.current(seq))return;
              paymentRows=validateList(fresh,'');
            }
            list=filterPayments(paymentRows,filter,q);
            hasMore=list.length>at+pageSize;shown=list.slice(at,at+pageSize);
            if(paymentRows.length===500)notice='<div class="note">البحث في آخر 500 عملية دفع؛ قد توجد سجلات أقدم.</div>';
          }else{
            list=validateList(await rpc(tab==='sub'?'rsub_subscriptions_list':'rsub_requests_list',pageArgs(tab,filter,q,at)),filter);
            hasMore=list.length>pageSize;shown=list.slice(0,pageSize);
          }
          if(!active()||!latest.current(seq))return;
          if(!shown.length&&at>0){offset=Math.max(0,at-pageSize);busy=false;return load()}
          const count=shown.length?fmt(at+1)+'–'+fmt(at+shown.length):'0';
          rowsNode.innerHTML=notice+'<div class="note">النتائج المعروضة: '+count+(tab==='pay'?' من '+fmt(list.length):'')+'</div>'+
            table(tab==='req'?requestCols():tab==='sub'?subscriptionCols():paymentCols,shown,'لا توجد نتائج مطابقة');
          rowsNode.querySelectorAll('[data-rsub-action]').forEach(b=>b.onclick=()=>open(b.dataset.rsubAction,shown[Number(b.dataset.rsubI)]));
          pager.innerHTML='<button type="button" class="btn sm" id="rsubPrev" '+(at===0?'disabled':'')+'>السابق</button><span>صفحة '+fmt(Math.floor(at/pageSize)+1)+'</span><button type="button" class="btn sm" id="rsubNext" '+(!hasMore?'disabled':'')+'>التالي</button>';
          node('rsubPrev').onclick=()=>{if(!busy&&at>0){offset=at-pageSize;load()}};
          node('rsubNext').onclick=()=>{if(!busy&&hasMore){offset=at+pageSize;load()}};
        }catch(e){if(active()&&latest.current(seq)){rowsNode.innerHTML='<div class="note bad" role="alert">تعذر التحميل: '+esc(e.message)+'</div>';pager.innerHTML=''}}
        finally{if(active()&&latest.current(seq)){busy=false;refresh.disabled=false}}
      }
      function reset(){
        if(modalPending)return;
        status=select.value;query=search?search.value.trim():'';offset=0;
        write('ms_rsub_status_'+tab,status);reflectStatus();return load();
      }
      select.onchange=reset;
      if(search){node('rsubSearch').onclick=reset;search.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();reset()}}}
      refresh.onclick=()=>Promise.all([stats(),load({reloadPayments:true})]);

      function form(title,body,label,onSave,danger=false){
        if(!active())return;
        modal('<h3>'+esc(title)+'</h3><form id="rsubActionForm">'+body+'<div id="rsubActionError" class="note bad hide" role="alert"></div><div class="mact"><button type="submit" id="rsubSave" class="btn '+(danger?'b-red':'b-em')+'">'+label+'</button><button type="button" id="rsubCancel" class="btn">إلغاء</button></div></form>');
        const formNode=$('#rsubActionForm'),save=$('#rsubSave'),cancel=$('#rsubCancel'),error=$('#rsubActionError');
        cancel.onclick=()=>{if(!modalPending)close()};
        formNode.onsubmit=async e=>{
          e.preventDefault();if(!active()||modalPending)return;
          modalPending=true;save.disabled=cancel.disabled=true;error.classList.add('hide');
          try{
            const result=await onSave();
            if(!result||result.ok!==true)throw new Error('لم يؤكد الخادم نجاح العملية');
            if(active()){
              if(save.isConnected)close();
              toast('تمت العملية بنجاح');
              modalPending=false;await Promise.all([stats(),load({reloadPayments:true})]);
            }
          }catch(e){
            if(active()){
              if(error.isConnected){error.textContent=e.message;error.classList.remove('hide')}
              else toast(e.message,true);
            }
          }finally{modalPending=false;save.disabled=cancel.disabled=false}
        };
      }
      const val=id=>$('#'+id).value.trim();
      const reasonField='<label>السبب (3 أحرف على الأقل)</label><input id="rsubReason" minlength="3" maxlength="300" required>';
      function reason(){const r=val('rsubReason');if(!validReason(r))throw new Error('أدخل سببًا من 3 إلى 300 حرف.');return r}
      function paymentFields(price,reference,allowWaiver){
        return '<label>حالة الدفع</label><select id="rsubPay"><option value="paid">مدفوع</option>'+(allowWaiver?'<option value="waived">معفى</option>':'')+'</select>'+
          '<div id="rsubPaid"><label>المبلغ (ر.س)</label><input id="rsubAmount" type="number" min="0" step="0.01" value="'+esc(price??'')+'"><label>طريقة الدفع</label><input id="rsubMethod" placeholder="تحويل / نقدي">'+(reference?'<label>مرجع الدفع</label><input id="rsubReference" maxlength="120">':'')+'</div>'+
          '<div id="rsubWaive" class="hide"><label>سبب الإعفاء</label><input id="rsubWaiver" minlength="3" maxlength="300"></div>';
      }
      function bindPayment(){
        const pay=$('#rsubPay');if(!pay)return;
        const update=()=>{const waived=pay.value==='waived';$('#rsubPaid').classList.toggle('hide',waived);$('#rsubWaive').classList.toggle('hide',!waived);$('#rsubAmount').disabled=waived;$('#rsubWaiver').disabled=!waived;};
        pay.onchange=update;update();
      }
      function payment(price){
        const status=val('rsubPay');
        if(status==='waived'){
          const reason=val('rsubWaiver');if(!validReason(reason))throw new Error('سبب الإعفاء مطلوب (3 أحرف على الأقل).');
          return {status,reason,amount:0};
        }
        const paid=val('rsubAmount');
        if(!validAmount(paid,price))throw new Error('أدخل مبلغًا موجبًا لا يقل عن سعر الباقة.');
        return {status:'paid',amount:amount(paid),method:val('rsubMethod')};
      }
      async function open(which,row){
        if(!active()||busy||modalPending||!row)return;
        const name=row.network||row.network_name||row.email||'الشبكة';
        if(which==='approve'){
          if(row.status!=='pending')return;
          const trial=row.billing==='trial';
          if(!trial&&!hasPerm('payments.record')){toast('تسجيل الدفع يتطلب صلاحية المدفوعات.',true);return}
          form('قبول طلب — '+name,'<div class="kv"><span>الباقة</span><b>'+esc(row.plan_name||row.plan_code)+'</b><span>السعر</span><b>'+money(row.price_sar)+'</b></div>'+
            (trial?'<div class="note">تجربة مجانية دون رسوم.</div>':paymentFields(row.price_sar,true,hasPerm('subscriptions.create'))),
            'قبول',()=>{
              const p=trial?{status:null,amount:0}:payment(row.price_sar);
              return rpc('rsub_request_review',{p_id:row.id,p_approve:true,p_pay_status:p.status,p_pay_amount:p.amount,p_pay_method:p.method||null,p_pay_ref:trial||p.status==='waived'?null:(val('rsubReference')||null),p_waive_reason:p.reason||null});
            });if(!trial)bindPayment();
        }else if(which==='reject'){
          form('رفض الطلب — '+name,reasonField,'رفض',()=>rpc('rsub_request_review',{p_id:row.id,p_approve:false,p_reason:reason()}),true);
        }else if(which==='delete'){
          form('حذف الطلب المرفوض — '+name,'<div class="note">سيُحذف هذا الطلب فقط. لا يمكن التراجع.</div>','حذف',()=>rpc('rsub_request_delete_rejected',{p_id:row.id}),true);
        }else if(which==='renew'){
          // Load valid paid plans and prices instead of sending a free-text code or
          // using the previous price for a new plan.
          const seq=latest.start();
          busy=true;
          let plans;
          try{plans=validateList(await rpc('rsub_plans_list',{p_all:false}),'').filter(p=>p.active&&p.billing!=='trial')}
          catch(e){if(active()&&latest.current(seq))toast(e.message,true);return}
          finally{if(latest.current(seq))busy=false}
          if(!active()||!latest.current(seq))return;
          if(!plans.length){toast('لا توجد باقات مدفوعة متاحة للتجديد.',true);return}
          const current=plans.find(p=>p.code===row.plan_code),selected=current?.code||plans[0].code,idem=crypto.randomUUID();
          form('تجديد اشتراك — '+name,'<label>الباقة</label><select id="rsubPlan">'+plans.map(p=>'<option value="'+esc(p.code)+'"'+(p.code===selected?' selected':'')+'>'+esc(p.name_ar||p.code)+' — '+money(p.price_sar)+'</option>').join('')+'</select>'+
            paymentFields(plans.find(p=>p.code===selected).price_sar,false,hasPerm('subscriptions.create')),'تجديد',()=>{
              const plan=plans.find(p=>p.code===val('rsubPlan'));if(!plan)throw new Error('اختر باقة متاحة.');
              return rpc('rsub_subscription_renew',renewalArgs(row,plan.code,payment(plan.price_sar),idem));
            });
          bindPayment();$('#rsubPlan').onchange=()=>{$('#rsubAmount').value=plans.find(p=>p.code===val('rsubPlan'))?.price_sar??''};
        }else if(which==='suspend'&&canSuspend(row)){
          form('إيقاف الاشتراك — '+name,'<div class="note">سيتوقف الدخول الجديد لكروت هذه الشبكة.</div>'+reasonField,'إيقاف',()=>rpc('rsub_subscription_suspend',{p_owner:row.owner,p_reason:reason()}),true);
        }else if(which==='resume'&&row.status==='suspended'){
          form('استئناف الاشتراك — '+name,'<div class="note">استئناف الاشتراك لا يمدد تاريخ انتهائه.</div>','استئناف',()=>rpc('rsub_subscription_resume',{p_owner:row.owner}));
        }else if(which==='extend'&&canTrialExtend(row)){
          form('تمديد التجربة — '+name,'<label>عدد الأيام (1–30)</label><input id="rsubDays" type="number" min="1" max="30" step="1" value="7" required>'+reasonField,'تمديد',()=>{
            const days=val('rsubDays');if(!validTrialDays(days))throw new Error('المدة من يوم إلى 30 يومًا.');
            return rpc('rsub_subscription_extend_trial',{p_owner:row.owner,p_days:Number(days),p_reason:reason()});
          });
        }
      }
      await Promise.all([stats(),load()]);
    };
  };
  if(typeof module==='object')module.exports={pageArgs,validateList,renewalArgs,filterPayments,latestOnly,validAmount,validReason,canTrialExtend,canSuspend,validTrialDays,pageSize};
})(typeof window==='object'?window:globalThis);
