/* Approval for RADIUS service access; existing super-admin RPCs enforce authorization. */
(function(root){
  'use strict';
  const states={pending:['p-y','قيد المراجعة'],approved:['p-g','مقبول'],rejected:['p-r','مرفوض'],suspended:['p-x','موقوف']};
  const decisionsInFlight=new Set();
  const isPending=(row,snapshot)=>row?.status==='pending'&&row.owner===snapshot.owner&&row.requested_at===snapshot.requested_at;
  const validDays=value=>{const n=Number(value);return Number.isInteger(n)&&n>=1&&n<=3650};
  const validReason=value=>typeof value==='string'&&value.trim().length>0&&value.trim().length<=300;
  root.registerRadiusActivationReview=function(ctx){
    const {R,view,rpc,esc,fmt,dt,hero,table,btn,pill,$,toast,isSuper,signedIn}=ctx;
    R.activations=async alive=>{
      const V=view(),active=()=>alive()&&signedIn()&&isSuper();
      const heading=hero('طلبات تفعيل الراديوس','مراجعة صلاحية استخدام الراديوس. يتابع صاحب الشبكة إعداد الراوتر من التطبيق بعد الموافقة.','shield');
      if(!active()){V.innerHTML=heading+'<div class="note bad">هذه الصفحة مخصصة لمدير النظام.</div>';return}
      V.innerHTML=heading+`<div class="panel"><div class="bar"><select id="raStatus" aria-label="حالة الطلب"><option value="pending">قيد المراجعة</option><option value="approved">المقبولة</option><option value="rejected">المرفوضة</option><option value="suspended">الموقوفة</option><option value="">كل الحالات</option></select><input id="raQuery" placeholder="بحث بالشبكة أو البريد أو رمز الحساب" aria-label="البحث" style="flex:1">${btn('raRefresh','تحديث','','refresh')}</div><div class="note">الموافقة تمنح صلاحية الراديوس لمدة محددة. لا تُنشئ باقة اشتراك مدفوعة أو تغيّر إعدادات الراوتر.</div><div id="raRows" aria-live="polite"></div></div><div id="raReview"></div>`;
      const status=$('#raStatus'),query=$('#raQuery'),refresh=$('#raRefresh'),rowsNode=$('#raRows'),review=$('#raReview');
      let rows=[],busy=false,loaded=false,seq=0;
      const selected=R.arg?String(R.arg):'';
      if(selected)query.value=selected;
      const toText=row=>[row.owner,row.network,row.email,row.code].map(v=>String(v??'')).join(' ').toLowerCase();
      const state=row=>row.status==='approved'&&row.expires_at&&Date.parse(row.expires_at)<=Date.now()?pill('p-r','منتهي'):pill(...(states[row.status]||['p-x','غير معروف']));
      function setBusy(value){
        busy=value;status.disabled=query.disabled=refresh.disabled=busy;
        V.querySelectorAll('[data-ra-review],#raSubmit,#raCancel').forEach(b=>b.disabled=busy);
      }
      function draw(){
        if(!active()||!loaded||busy)return;
        review.replaceChildren();
        const q=query.value.trim().toLowerCase(),shown=rows.filter(row=>!q||toText(row).includes(q));
        rowsNode.innerHTML='<div class="note">الطلبات المعروضة: '+fmt(shown.length)+'</div>'+table([
          ['الشبكة',row=>'<b>'+esc(row.network||'—')+'</b><div class="ltr">'+esc(row.email||'—')+'</div>'],
          ['رمز الحساب',row=>'<bdi dir="ltr">'+esc(row.code||'—')+'</bdi>'],
          ['الحالة',state],['تاريخ الطلب',row=>dt(row.requested_at)],
          ['ملاحظة صاحب الشبكة',row=>esc(row.note||'—')],['ملاحظة المدير',row=>esc(row.reason||'—')],
          ['الصلاحية حتى',row=>row.expires_at?dt(row.expires_at):'—'],
          ['الإجراء',(row,i)=>row.status==='pending'?'<button class="btn sm b-em" data-ra-review="'+i+'">مراجعة الطلب</button>':'—']
        ],shown,'لا توجد طلبات مطابقة');
        rowsNode.querySelectorAll('[data-ra-review]').forEach(b=>b.onclick=()=>openReview(shown[Number(b.dataset.raReview)]));
      }
      async function load(){
        if(!active()||busy)return;
        let request=++seq;loaded=false;rows=[];review.replaceChildren();refresh.disabled=true;
        rowsNode.innerHTML='<div class="note">جارٍ تحميل طلبات التفعيل…</div>';
        try{
          const result=await rpc('radius_access_list',{p_status:status.value||null});
          if(!active()||request!==seq)return;
          if(!Array.isArray(result))throw new Error('استجابة الطلبات غير صالحة');
          rows=result;loaded=true;draw();
        }catch(e){if(active()&&request===seq)rowsNode.innerHTML='<div class="note bad">'+esc(e.message)+'</div>';}
        finally{if(active()&&request===seq)refresh.disabled=false;}
      }
      function openReview(row){
        if(!active()||busy||row?.status!=='pending'||decisionsInFlight.has(row.owner))return;
        review.innerHTML=`<div class="panel"><h3>مراجعة الطلب — ${esc(row.network||row.email||'الشبكة')}</h3><div class="note">البريد: ${esc(row.email||'—')}</div><form id="raReviewForm"><label for="raDecision">القرار</label><select id="raDecision"><option value="approved">موافقة</option><option value="rejected">رفض</option></select><div id="raDaysField"><label for="raDays">مدة التفعيل بالأيام</label><input id="raDays" type="number" min="1" max="3650" step="1" value="30" required></div><label for="raReason">ملاحظة للمتقدم (إلزامية عند الرفض)</label><input id="raReason" maxlength="300"><div id="raError" class="note bad hide" role="alert"></div><div class="mact"><button type="submit" class="btn b-em" id="raSubmit">اعتماد القرار</button><button type="button" class="btn" id="raCancel">إلغاء</button></div></form></div>`;
        const decision=$('#raDecision'),days=$('#raDays'),reason=$('#raReason'),err=$('#raError');
        const update=()=>{const approve=decision.value==='approved';$('#raDaysField').classList.toggle('hide',!approve);days.required=approve;days.disabled=!approve;reason.required=!approve;};
        decision.onchange=update;update();
        $('#raCancel').onclick=()=>review.replaceChildren();
        $('#raReviewForm').onsubmit=async e=>{
          e.preventDefault();
          if(!active()||busy)return;
          const approve=decision.value==='approved',n=Number(days.value),note=reason.value.trim(),target=approve?'approved':'rejected';
          if((approve&&!validDays(days.value))||(!approve&&!validReason(note))||note.length>300){
            err.textContent=approve?'أدخل مدة صحيحة بين يوم و3650 يوماً.':'أدخل سبب الرفض.';err.classList.remove('hide');return;
          }
          if(!window.confirm(approve?'منح هذا الحساب صلاحية استخدام الراديوس لمدة '+n+' يوم؟':'رفض طلب التفعيل؟'))return;
          decisionsInFlight.add(row.owner);
          setBusy(true);err.classList.add('hide');
          let sent=false;
          try{
            const pending=await rpc('radius_access_list',{p_status:'pending'});
            if(!active())return;
            if(!Array.isArray(pending)||!pending.some(x=>isPending(x,row)))throw new Error('تغيّر الطلب أو تمت مراجعته بالفعل. حدّث القائمة.');
            sent=true;
            const result=await rpc('radius_access_decide',{p_owner:row.owner,p_status:target,p_reason:note||null,p_days:approve?n:null});
            if(result!==1)throw new Error('تعذر اعتماد القرار.');
            const fresh=await rpc('radius_access_list',{p_status:target});
            if(!active())return;
            if(!Array.isArray(fresh)||!fresh.some(x=>x.owner===row.owner&&x.status===target&&x.requested_at===row.requested_at&&(!approve||(Number.isFinite(Date.parse(x.expires_at))&&Number.isFinite(Date.parse(x.decided_at))&&Math.abs((Date.parse(x.expires_at)-Date.parse(x.decided_at))-n*86400000)<1000))))throw new Error('تعذر تأكيد حالة الطلب بعد القرار. حدّث القائمة قبل إعادة المحاولة.');
            toast(approve?'تمت الموافقة على طلب التفعيل':'تم رفض طلب التفعيل');
          }catch(e){if(active())toast(sent?'تعذر تأكيد القرار. راجع حالة الطلب بعد تحديث القائمة قبل إعادة المحاولة.':e.message,true);}
          finally{decisionsInFlight.delete(row.owner);if(active()){setBusy(false);await load();}}
        };
      }
      refresh.onclick=load;status.onchange=load;query.oninput=draw;await load();
    };
  };
  if(typeof module==='object')module.exports={validDays,validReason,isPending};
})(typeof window==='object'?window:globalThis);
