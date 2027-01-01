(function(){
  'use strict';
  window.registerRadiusOperations=function(ctx){
    const {R,uniqueBy,view,rpc,esc,fmt,bytes,dt,ago,secs,hero,table,btn,pill,$,toast,run,confirmBox}=ctx;
    const core=window.RadiusOperationsCore;
    function download(name,columns,rows){
      const url=URL.createObjectURL(new Blob([core.csv(columns,rows)],{type:'text/csv;charset=utf-8'}));
      const link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }
    function names(rows){return [...new Set(rows.map(r=>r.network||r.network_name||r.email||'').filter(Boolean))].sort();}
    function networkOptions(rows){return '<option value="">كل الشبكات</option>'+names(rows).map(n=>`<option value="${esc(n)}">${esc(n)}</option>`).join('');}
    function updateNetworks(select,rows){
      const selected=select.value;
      select.innerHTML=networkOptions(rows);
      if(names(rows).includes(selected))select.value=selected;
    }
    function stateName(s){return {active:'نشط',trialing:'تجريبي',expired:'منتهي',suspended:'موقوف',cancelled:'ملغى',paid:'مدفوع',pending:'معلّق',waived:'معفى',new:'جديد',used:'مستخدم',disabled:'معطّل'}[s]||s||'—';}
    R.reports=async alive=>{
      const V=view();let rows=[],shown=[],kind='payments',sequence=0;
      V.innerHTML=hero('تقارير FreeRADIUS','المدفوعات واشتراكات الشبكات','log')+`<section class="ops-workspace"><div class="ops-toolbar"><select id="orKind" aria-label="نوع التقرير"><option value="payments">المدفوعات</option><option value="subscriptions">الاشتراكات والانتهاء</option></select><input id="orQ" type="search" placeholder="بحث بالشبكة أو البريد" aria-label="بحث التقرير"><select id="orNet" aria-label="شبكة التقرير"></select><select id="orStatus" aria-label="حالة التقرير"><option value="">كل الحالات</option></select></div><div class="ops-toolbar"><label>من <input id="orFrom" type="date"></label><label>إلى <input id="orTo" type="date"></label>${btn('orRefresh','تحديث','','refresh')}${btn('orExport','تصدير CSV','','down')}</div><div id="orSummary" class="ops-summary" aria-live="polite"></div><div id="orRows"></div></section>`;
      function exportColumns(){return kind==='payments'?[['التاريخ',r=>r.recorded_at],['البريد',r=>r.email],['الباقة',r=>r.plan_name||r.plan_code],['الحالة',r=>stateName(r.status)],['المبلغ بالريال السعودي',r=>r.amount_sar],['طريقة الدفع',r=>r.method]]:[['الشبكة',r=>r.network],['البريد',r=>r.email],['الباقة',r=>r.plan_name||r.plan_code],['الحالة',r=>stateName(r.status)],['بداية الاشتراك',r=>r.starts_at],['نهاية الاشتراك',r=>r.ends_at],['الأيام المتبقية',r=>r.days_left]];}
      function draw(){
        const from=$('#orFrom').value,to=$('#orTo').value;
        if(from&&to&&from>to){shown=[];$('#orSummary').replaceChildren();$('#orRows').innerHTML='<div class="note bad">تاريخ البداية يجب ألا يتجاوز تاريخ النهاية.</div>';$('#orExport').disabled=true;return;}
        shown=core.filterRows(rows,{q:$('#orQ').value,network:$('#orNet').value,status:$('#orStatus').value,from,to});
        $('#orSummary').innerHTML=`<div><strong>${fmt(shown.length)}</strong><span>سجلات في النتائج المستلمة</span></div>${kind==='payments'?`<div><strong>${fmt(shown.filter(r=>r.status==='paid').reduce((n,r)=>n+(+r.amount_sar||0),0))} ر.س</strong><span>المدفوع في النتائج المستلمة</span></div>`:''}<div><strong>${fmt(rows.length)}</strong><span>سجلات مستلمة — حد الطلب ${kind==='payments'?'200':'100'}</span></div>`;
        const cols=exportColumns().map(([name,get])=>[name,r=>esc(get(r)??'—')]);$('#orRows').innerHTML=table(cols,shown,'لا توجد نتائج مطابقة');$('#orExport').disabled=!shown.length;
      }
      async function load(){const seq=++sequence;kind=$('#orKind').value;$('#orRefresh').disabled=true;$('#orExport').disabled=true;$('#orRows').innerHTML='<div class="note">جارٍ تحميل التقرير…</div>';try{const result=await rpc(kind==='payments'?'rsub_payments_list':'rsub_subscriptions_list',kind==='payments'?{p_owner:null,p_limit:200}:{p_status:null,p_q:null,p_limit:100});if(!alive()||seq!==sequence)return;if(!Array.isArray(result))throw new Error('صيغة التقرير غير متوقعة');rows=uniqueBy(result,'id');updateNetworks($('#orNet'),rows);$('#orStatus').innerHTML='<option value="">كل الحالات</option>'+[...new Set(rows.map(r=>r.status).filter(Boolean))].map(s=>`<option value="${esc(s)}">${esc(stateName(s))}</option>`).join('');draw();}catch(e){if(alive()&&seq===sequence){rows=[];shown=[];$('#orSummary').innerHTML='';$('#orRows').innerHTML=`<div class="note bad">${esc(e.message)}</div>`;}}finally{if(alive()&&seq===sequence)$('#orRefresh').disabled=false;}}
      ['orQ','orNet','orStatus','orFrom','orTo'].forEach(id=>{$('#'+id).oninput=draw;});$('#orKind').onchange=$('#orRefresh').onclick=load;$('#orExport').onclick=()=>download('radius-'+kind+'.csv',exportColumns(),shown);await load();
    };
    return {exportCards(rows){if(!rows.length)return toast('حدد كروتًا من الصفحة الحالية أولًا',true);download('radius-cards.csv',core.publicCardColumns.map(([name,get])=>[name,r=>name==='الحالة'?stateName(get(r)):get(r)]),rows);},printCards(rows){
      if(!rows.length)return toast('حدد كروتًا من الصفحة الحالية أولًا',true);
      const frame=document.createElement('iframe');frame.className='ops-print-frame';frame.title='طباعة الكروت';document.body.appendChild(frame);
      const doc=frame.contentDocument;if(!doc){frame.remove();return;}
      doc.open();
      frame.onload=()=>{const win=frame.contentWindow;if(win){win.focus();win.print();}setTimeout(()=>frame.remove(),60000);};
      doc.write(`<!doctype html><html lang="ar" dir="rtl"><head><title>كروت FreeRADIUS</title><link rel="stylesheet" href="/radius/operations-print.css"></head><body><h1>كروت الاشتراك</h1><div class="print-grid">${rows.map(r=>`<article><h2>${esc(r.plan_name||'كرت اشتراك')}</h2><p>اسم المستخدم</p><strong dir="ltr">${esc(r.username)}</strong><p>كلمة المرور</p><strong dir="ltr">${esc(r.password||r.username)}</strong><p>السعر: ${esc(r.price??'—')}</p></article>`).join('')}</div></body></html>`);doc.close();
    }};
  };
})();
