(function(){
  'use strict';
  window.registerRadiusOperations=function(ctx){
    const {R,view,rpc,esc,fmt,bytes,dt,ago,secs,hero,table,btn,pill,$,toast,run,confirmBox}=ctx;
    const core=window.RadiusOperationsCore;
    function download(name,columns,rows){
      const url=URL.createObjectURL(new Blob([core.csv(columns,rows)],{type:'text/csv;charset=utf-8'}));
      const link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }
    function names(rows){return [...new Set(rows.map(r=>r.network||r.network_name||r.email||'').filter(Boolean))].sort();}
    function networkOptions(rows){return '<option value="">كل الشبكات</option>'+names(rows).map(n=>`<option value="${esc(n)}">${esc(n)}</option>`).join('');}
    function stateName(s){return {active:'نشط',trialing:'تجريبي',expired:'منتهي',suspended:'موقوف',cancelled:'ملغى',paid:'مدفوع',pending:'معلّق',waived:'معفى',new:'جديد',used:'مستخدم',disabled:'معطّل'}[s]||s||'—';}
    R.sessions=async alive=>{
      const V=view();let rows=[],shown=[],page=0,sequence=0,loading=false,loaded=false;
      V.innerHTML=hero('مركز جلسات FreeRADIUS','الجلسات النشطة والمعلّقة واستهلاك الاتصال — الفصل الفعلي يمر عبر وكيل RADIUS','wifi')+`<section class="ops-workspace"><div class="ops-toolbar"><select id="osKind" aria-label="نوع الجلسات"><option value="active">الجلسات النشطة</option><option value="stale">الجلسات المعلّقة</option></select><input id="osQ" type="search" placeholder="المشترك، الشبكة، الراوتر أو العنوان" aria-label="بحث الجلسات"><select id="osNet" aria-label="الشبكة"><option value="">كل الشبكات</option></select>${btn('osRefresh','تحديث','','refresh')}${btn('osExport','تصدير CSV','','down')}</div><div class="note">الفصل الفعلي يرسل Disconnect إلى NAS عبر وكيل الخادم؛ تأكد أن منفذ CoA/Disconnect في الراوتر مضبوط (الافتراضي في هذه اللوحة 1700).</div><div id="osSummary" class="ops-summary" aria-live="polite"></div><div id="osRows"></div><div class="ops-toolbar"><span id="osRange"></span><span class="grow"></span>${btn('osPrev','السابق')}${btn('osNext','التالي')}</div></section>`;
      const columns=[['المشترك',r=>`<b class="ltr">${esc(r.username)}</b>`],['الباقة',r=>esc(r.plan||'—')],['الشبكة',r=>esc(r.network||'—')],['عنوان الراوتر',r=>`<span class="ltr">${esc(r.nas_ip||'—')}</span>`],['عنوان المشترك',r=>`<span class="ltr">${esc(r.ip||'—')}</span>`],['الجهاز',r=>`<span class="ltr">${esc(r.mac||'—')}</span>`],['بدء الاتصال',r=>dt(r.started)],['المدة',r=>secs(r.seconds)],['الرفع',r=>bytes(r.bytes_in)],['التنزيل',r=>bytes(r.bytes_out)],['آخر تحديث',r=>ago(r.updated)],['الإجراء',r=>$('#osKind').value==='active'?`<div class="acts"><button class="btn sm b-red" data-os-action="disconnect" data-os-id="${esc(r.id)}">فصل فعلي</button><button class="btn sm b-blue" data-os-action="coa" data-os-id="${esc(r.id)}">CoA</button></div>`:'—']];
      function draw(){
        if(loading||!loaded||!alive())return;
        shown=core.filterRows(rows,{q:$('#osQ').value,network:$('#osNet').value});
        const slice=shown.slice(page*50,page*50+50);
        $('#osSummary').innerHTML=`<div><strong>${fmt(shown.length)}</strong><span>جلسات في النتائج المستلمة</span></div><div><strong>${bytes(shown.reduce((n,r)=>n+(+r.bytes_in||0),0))}</strong><span>استهلاك الرفع</span></div><div><strong>${bytes(shown.reduce((n,r)=>n+(+r.bytes_out||0),0))}</strong><span>استهلاك التنزيل</span></div>`;
        $('#osRows').innerHTML=table(columns,slice,'لا توجد جلسات مطابقة');
        V.querySelectorAll('[data-os-action]').forEach(b=>b.onclick=async()=>{
          const row=rows.find(x=>String(x.id)===String(b.dataset.osId)); if(!row)return;
          const action=b.dataset.osAction;
          const title=action==='disconnect'?'فصل المستخدم فعلياً':'إرسال CoA للجلسة';
          const body=action==='disconnect'?'سيُرسل Disconnect إلى الراوتر عبر الوكيل، وقد ينقطع اتصال المستخدم فوراً.':'سيُرسل طلب CoA إلى الراوتر؛ النتيجة تعتمد على دعم RouterOS وإعداد المنفذ.';
          if(!confirmBox||!await confirmBox(title,body,action==='disconnect'?'فصل':'إرسال',action==='disconnect'))return;
          if(!alive()||loading||!b.isConnected||$('#osKind').value!=='active')return;
          b.disabled=true; try{await run(()=>rpc('radius_admin_session_action',{p_id:+row.id,p_action:action}),action==='disconnect'?'أُرسل طلب الفصل':'أُرسل طلب CoA');}finally{if(b.isConnected)b.disabled=false;}
        });
        $('#osRange').textContent=shown.length?`${fmt(page*50+1)}–${fmt(page*50+slice.length)} من ${fmt(shown.length)}`:'0';
        $('#osPrev').disabled=page===0;$('#osNext').disabled=(page+1)*50>=shown.length;$('#osExport').disabled=!shown.length;
      }
      async function load(){
        const seq=++sequence;loading=true;loaded=false;rows=[];shown=[];page=0;$('#osSummary').textContent='';$('#osRange').textContent='';$('#osNext').disabled=true;$('#osPrev').disabled=true;$('#osRefresh').disabled=true;$('#osExport').disabled=true;$('#osRows').innerHTML='<div class="note">جارٍ تحميل الجلسات…</div>';
        try{const result=await rpc('radius_super_sessions',{p_q:null,p_stale:$('#osKind').value==='stale'});if(!alive()||seq!==sequence)return;if(!Array.isArray(result))throw new Error('صيغة بيانات الجلسات غير متوقعة');rows=result;page=0;$('#osNet').innerHTML=networkOptions(rows);loading=false;loaded=true;draw();}
        catch(e){if(alive()&&seq===sequence){rows=[];shown=[];$('#osSummary').innerHTML='';$('#osRange').textContent='';$('#osPrev').disabled=true;$('#osNext').disabled=true;$('#osRows').innerHTML=`<div class="note bad">${esc(e.message)}</div>`;}}
        finally{if(alive()&&seq===sequence){loading=false;$('#osRefresh').disabled=false;}}
      }
      $('#osQ').oninput=$('#osNet').onchange=()=>{page=0;draw();};$('#osKind').onchange=$('#osRefresh').onclick=load;
      $('#osPrev').onclick=()=>{page--;draw();};$('#osNext').onclick=()=>{page++;draw();};
      $('#osExport').onclick=()=>!loading&&shown.length&&download('radius-sessions.csv', [['المشترك',r=>r.username],['الشبكة',r=>r.network],['الباقة',r=>r.plan],['عنوان الراوتر',r=>r.nas_ip],['عنوان المشترك',r=>r.ip],['الجهاز',r=>r.mac],['بدء الاتصال',r=>r.started],['آخر تحديث',r=>r.updated],['المدة بالثواني',r=>r.seconds],['الرفع بالبايت',r=>r.bytes_in],['التنزيل بالبايت',r=>r.bytes_out]],shown);
      await load();
    };
    R.reports=async alive=>{
      const V=view();let rows=[],shown=[],kind='payments',sequence=0,loading=false,loaded=false;
      V.innerHTML=hero('تقارير FreeRADIUS','المدفوعات واشتراكات الشبكات','log')+`<section class="ops-workspace"><div class="ops-toolbar"><select id="orKind" aria-label="نوع التقرير"><option value="payments">المدفوعات</option><option value="subscriptions">الاشتراكات والانتهاء</option></select><input id="orQ" type="search" placeholder="بحث بالشبكة أو البريد" aria-label="بحث التقرير"><select id="orNet" aria-label="شبكة التقرير"></select><select id="orStatus" aria-label="حالة التقرير"><option value="">كل الحالات</option></select></div><div class="ops-toolbar"><label>من <input id="orFrom" type="date"></label><label>إلى <input id="orTo" type="date"></label>${btn('orRefresh','تحديث','','refresh')}${btn('orExport','تصدير CSV','','down')}</div><div id="orSummary" class="ops-summary" aria-live="polite"></div><div id="orRows"></div></section>`;
      function exportColumns(){return kind==='payments'?[['التاريخ',r=>r.recorded_at],['البريد',r=>r.email],['الباقة',r=>r.plan_name||r.plan_code],['الحالة',r=>stateName(r.status)],['المبلغ بالريال السعودي',r=>r.amount_sar],['طريقة الدفع',r=>r.method]]:[['الشبكة',r=>r.network],['البريد',r=>r.email],['الباقة',r=>r.plan_name||r.plan_code],['الحالة',r=>stateName(r.status)],['بداية الاشتراك',r=>r.starts_at],['نهاية الاشتراك',r=>r.ends_at],['الأيام المتبقية',r=>r.days_left]];}
      function draw(){
        if(loading||!loaded||!alive())return;
        const from=$('#orFrom').value,to=$('#orTo').value;
        if(from&&to&&from>to){shown=[];$('#orSummary').textContent='';$('#orRows').innerHTML='<div class="note bad">تاريخ البداية يجب ألا يتجاوز تاريخ النهاية.</div>';$('#orExport').disabled=true;return;}
        shown=core.filterRows(rows,{q:$('#orQ').value,network:$('#orNet').value,status:$('#orStatus').value,from,to});
        $('#orSummary').innerHTML=`<div><strong>${fmt(shown.length)}</strong><span>سجلات في النتائج المستلمة</span></div>${kind==='payments'?`<div><strong>${fmt(shown.filter(r=>r.status==='paid').reduce((n,r)=>n+(+r.amount_sar||0),0))} ر.س</strong><span>المدفوع في النتائج المستلمة</span></div>`:''}<div><strong>${fmt(rows.length)}</strong><span>سجلات مستلمة — حد الطلب ${kind==='payments'?'200':'100'}</span></div>`;
        const cols=exportColumns().map(([name,get])=>[name,r=>esc(get(r)??'—')]);$('#orRows').innerHTML=table(cols,shown,'لا توجد نتائج مطابقة');$('#orExport').disabled=!shown.length;
      }
      async function load(){const seq=++sequence;loading=true;loaded=false;rows=[];shown=[];kind=$('#orKind').value;$('#orSummary').textContent='';$('#orRefresh').disabled=true;$('#orExport').disabled=true;$('#orRows').innerHTML='<div class="note">جارٍ تحميل التقرير…</div>';try{const result=await rpc(kind==='payments'?'rsub_payments_list':'rsub_subscriptions_list',kind==='payments'?{p_owner:null,p_limit:200}:{p_status:null,p_q:null,p_limit:100});if(!alive()||seq!==sequence)return;if(!Array.isArray(result))throw new Error('صيغة التقرير غير متوقعة');rows=result;loading=false;loaded=true;$('#orNet').innerHTML=networkOptions(rows);$('#orStatus').innerHTML='<option value="">كل الحالات</option>'+[...new Set(rows.map(r=>r.status).filter(Boolean))].map(s=>`<option value="${esc(s)}">${esc(stateName(s))}</option>`).join('');draw();}catch(e){if(alive()&&seq===sequence){rows=[];shown=[];$('#orSummary').innerHTML='';$('#orRows').innerHTML=`<div class="note bad">${esc(e.message)}</div>`;}}finally{if(alive()&&seq===sequence){loading=false;$('#orRefresh').disabled=false;}}}
      ['orQ','orNet','orStatus','orFrom','orTo'].forEach(id=>{$('#'+id).oninput=draw;});$('#orKind').onchange=$('#orRefresh').onclick=load;$('#orExport').onclick=()=>!loading&&shown.length&&download('radius-'+kind+'.csv',exportColumns(),shown);await load();
    };
    return {exportCards(rows){if(!rows.length)return toast('حدد كروتًا من الصفحة الحالية أولًا',true);download('radius-cards.csv',core.publicCardColumns.map(([name,get])=>[name,r=>name==='الحالة'?stateName(get(r)):get(r)]),rows);},printCards(rows){
      if(!rows.length)return toast('حدد كروتًا من الصفحة الحالية أولًا',true);
      const frame=document.createElement('iframe');frame.className='ops-print-frame';frame.title='طباعة الكروت';
      const credential=r=>r.password==null?'غير متاحة':r.password===''?'بدون كلمة مرور':r.password;
      if(rows.some(r=>r.password==null))toast('بعض كلمات المرور غير متاحة في البيانات المستلمة؛ لن تُطبع كلمات مرور تخمينية.',true);
      const markup=`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>كروت FreeRADIUS</title><link rel="stylesheet" href="/radius/operations-print.css?v=20261220-audit"></head><body><h1>كروت الاشتراك</h1><div class="print-grid">${rows.map(r=>`<article><h2>${esc(r.plan_name||'كرت اشتراك')}</h2><p>اسم المستخدم</p><strong dir="ltr">${esc(r.username)}</strong><p>كلمة المرور</p><strong dir="ltr">${esc(credential(r))}</strong><p>السعر: ${esc(r.price??'—')}</p></article>`).join('')}</div></body></html>`;
      frame.onload=async()=>{
        const doc=frame.contentDocument,win=frame.contentWindow;
        if(!doc?.querySelector('.print-grid')||!win)return;
        frame.onload=null;
        try{if(doc.fonts)await doc.fonts.ready;if(!frame.isConnected)return;win.addEventListener('afterprint',()=>frame.remove(),{once:true});win.focus();win.print();}
        catch(e){toast('تعذرت طباعة الكروت',true);frame.remove();}
        finally{setTimeout(()=>frame.remove(),60000);}
      };
      frame.srcdoc=markup;document.body.appendChild(frame);
    }};
  };
})();
