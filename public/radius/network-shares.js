/* Release-gated administrative UI; no production readiness implied. */
window.registerRadiusNetworkShares = function(ctx) {
  const {R, view, rpc, esc, hero, table, btn, pill, $, toast, confirmBox, isSuper} = ctx;
  R.shares = async alive => {
    const V = view();
    const heading = hero('مشاركة الكروت بين الشبكات', 'ربط شبكات RADIUS مع الحفاظ على ملكية الكروت والأرصدة', 'net');
    if (!isSuper()) { V.innerHTML = heading + '<div class="note bad">هذه الصفحة لمدير النظام فقط.</div>'; return; }
    const [nas, result, runtime] = await Promise.all([rpc('cc_nas'), rpc('radius_share_drafts_list').then(rows => ({rows})).catch(e => ({error:e.message})), rpc('radius_share_runtime_status_v1').then(data => ({data})).catch(e => ({error:e.message}))]);
    const ready = !runtime.error && runtime.data?.production_ready === true;
    const runtimeLinks = new Map((Array.isArray(runtime.data?.links) ? runtime.data.links : []).map(x => [x.id, x.enabled === true]));
    if (!alive()) return;
    const eligible = (Array.isArray(nas) ? nas : []).filter(n => !n.paused && !n.dup && !n.tunnel?.mismatch);
    // Keep NAS IDs for all RPCs; show the owner network name in the primary pickers.
    const groups = new Map();
    for (const n of eligible) {
      if (!n.owner) continue;
      const id = String(n.owner);
      if (!groups.has(id)) groups.set(id, {id, name:String(n.network || 'شبكة غير مسماة'), routers:[]});
      groups.get(id).routers.push(n);
    }
    const networkOptions = '<option value="">اختر الشبكة</option>' + Array.from(groups.values())
      .sort((x,y)=>x.name.localeCompare(y.name,'ar'))
      .map(g=>`<option value="${esc(g.id)}">${esc(g.name)}</option>`).join('');
    const networkName = (id,ip,owner) => {
      const n = (Array.isArray(nas) ? nas : []).find(n => (id && String(n.id) === String(id)) || (ip && n.nas_ip === ip));
      if (n?.network) return n.network;
      return groups.get(String(owner))?.name || 'شبكة غير متاحة';
    };
    V.innerHTML = heading + '<div class="note">' + (runtime.error ? 'تعذر التحقق من حالة الإصدار؛ التفعيل مغلق احترازيًا.' : ready ? 'يمكن للمدير المركزي إدارة تفعيل الروابط بعد فحص التعارضات.' : 'المشاركة قيد المراجعة.') + '</div>' +
      `<div class="panel shares-panel"><h3>إعداد رابط مشاركة</h3><div class="shares-fields"><div class="shares-field"><label for="shareNetworkA">الشبكة الأولى</label><select id="shareNetworkA">${networkOptions}</select><div id="shareRouterA" class="shares-router" hidden><label for="shareA">الراوتر داخل الشبكة</label><select id="shareA"></select></div></div><div class="shares-field"><label for="shareNetworkB">الشبكة الثانية</label><select id="shareNetworkB">${networkOptions}</select><div id="shareRouterB" class="shares-router" hidden><label for="shareB">الراوتر داخل الشبكة</label><select id="shareB"></select></div></div></div><p class="shares-description">المشاركة بالاتجاهين، مع بقاء كل كرت وبيانات مبيعاته لدى مالكه. اختيار الجميع يشمل الراوترات المؤهلة حاليًا، ويُحفظ كل زوج كرابط منفصل للمراجعة؛ التفعيل الجماعي غير متاح.</p><div class="acts shares-actions">${btn('shareCheck','فحص التعارضات','b-blue')}${btn('shareSave','حفظ طلب مراجعة','b-em')}${btn('shareActivate','تفعيل المشاركة مباشرة','b-em')}</div><div id="shareResult" role="status" aria-live="polite"></div></div>` +
      '<div class="panel shares-panel shares-list-panel"><h3>طلبات المشاركة</h3><div id="shareList"></div></div>';
    const a = $('#shareA'), b = $('#shareB'), status = $('#shareResult'), save = $('#shareSave'), check = $('#shareCheck'), activate = $('#shareActivate');
    const first = eligible.find(n => n.name === 'MikroTik6' && n.nas_ip === '10.99.2.100');
    const second = eligible.find(n => n.nas_ip === '10.99.2.178');
    const na = $('#shareNetworkA'), nb = $('#shareNetworkB');
    function chooseRouters(network, select, wrapper, preferred) {
      const routers = groups.get(network.value)?.routers || [];
      select.innerHTML = '<option value="">اختر الراوتر</option>' + (routers.length>1 ? '<option value="__all__">جميع راوترات الشبكة ('+routers.length+')</option>' : '') + routers.map((n,i)=>`<option value="${esc(n.id)}">${esc(n.name || 'راوتر ' + (i+1))}</option>`).join('');
      wrapper.hidden = routers.length < 2;
      select.value = preferred && routers.some(n=>String(n.id)===String(preferred)) ? String(preferred) : routers.length===1 ? String(routers[0].id) : '';
    }
    if (first) na.value = String(first.owner);
    if (second) nb.value = String(second.owner);
    chooseRouters(na,a,$('#shareRouterA'),first?.id);
    chooseRouters(nb,b,$('#shareRouterB'),second?.id);
    let busy = false, verified = null, conflictSnapshot=null;
    const selectedIds=(network,select)=>{
      const ids=(groups.get(network.value)?.routers||[]).map(n=>String(n.id));
      return select.value==='__all__'?ids:ids.includes(select.value)?[select.value]:[];
    };
    const selection = () => ({p_a:selectedIds(na,a),p_b:selectedIds(nb,b)});
    const key = () => JSON.stringify(selection());
    const pairCount = () => {const s=selection();return s.p_a.length*s.p_b.length};
    const valid = () => na.value && nb.value && na.value!==nb.value && pairCount()>0 && pairCount()<=100;
    const sync = () => { check.disabled = busy || !valid() || !!result.error; save.disabled = busy || !valid() || verified !== key() || !!result.error; activate.disabled = busy || !valid() || pairCount()!==1 || !ready || !!result.error || !!runtime.error; a.disabled = b.disabled = na.disabled = nb.disabled = busy; };
    const invalidate = () => { verified = null; conflictSnapshot=null; const count=pairCount(); status.textContent = count>100?'الحد الأقصى 100 رابط في الطلب الواحد.':valid()?'الروابط المحددة: '+count+' — يلزم الفحص قبل الحفظ.':''; sync(); };
    a.onchange = b.onchange = invalidate;
    na.onchange = () => { chooseRouters(na,a,$('#shareRouterA')); invalidate(); };
    nb.onchange = () => { chooseRouters(nb,b,$('#shareRouterB')); invalidate(); };
    const list = $('#shareList');
    if (result.error) {
      list.innerHTML = '<div class="note bad">خدمة إعداد المشاركة غير متاحة. لم يتم تفعيل أي مشاركة. ' + esc(result.error) + '</div>';
    } else {
      const rows = Array.isArray(result.rows) ? result.rows : [];
      const pilotRows = rows.filter(x => x.status === 'pending_review' && [x.ip_a,x.ip_b].includes('10.99.2.100') && [x.ip_a,x.ip_b].includes('10.99.2.178'));
      const pilotStates = new Map(await Promise.all(pilotRows.map(async x => [x.id, await rpc('radius_share_pilot_status_v1',{p_id:x.id}).catch(e=>({error:e.message}))])));
      if (!alive()) return;
      const deleteButton=x=>`<button class="btn sm b-red" data-share-delete="${esc(x.id)}" ${runtime.error||x.can_delete!==true?'disabled':''}>حذف الطلب</button>`;
      list.innerHTML = table([
        ['الشبكة الأولى',x => esc(networkName(x.nas_a,x.ip_a,x.owner_a))+'<br><small>'+esc(x.name_a||x.ip_a||'')+'</small>'],
        ['الشبكة الثانية',x => esc(networkName(x.nas_b,x.ip_b,x.owner_b))+'<br><small>'+esc(x.name_b||x.ip_b||'')+'</small>'],
        ['الحالة',x => x.status === 'cancelled' ? pill('p-r','ملغى') : runtime.error ? pill('p-y','تعذر التحقق من حالة التفعيل') : runtimeLinks.get(x.id) ? pill('p-y','مفعّل إداريًا') : pill('p-y','غير مفعّل')],
        ['اختبار كرت واحد',x => {
          const p = pilotStates.get(x.id); if (!p) return '—';
          if (p.error) return '<span class="note bad">تعذر قراءة حالة الاختبار</span>';
          if (!p.eligible && !p.enabled) return 'غير مؤهل';
          return `<span>${p.enabled ? 'الاختبار نشط للكرت' : 'اختبار محدود للكرت'} ${esc(p.test_username)}</span><br><button class="btn sm ${p.enabled ? 'b-red' : 'b-em'}" data-pilot-toggle="${esc(x.id)}" data-enabled="${p.enabled ? 'true' : 'false'}" ${!p.enabled && !p.pilot_ready ? 'disabled' : ''}>${p.enabled ? 'إيقاف اختبار الكرت' : 'بدء اختبار كرت واحد'}</button>`;
        }],
        ['الإجراء',x => x.status === 'pending_review' ? `<button class="btn sm ${runtimeLinks.get(x.id) ? 'b-red' : 'b-em'}" data-share-toggle="${esc(x.id)}" data-enabled="${runtimeLinks.get(x.id) ? 'true' : 'false'}" ${runtime.error || (!runtimeLinks.get(x.id) && !ready) ? 'disabled' : ''}>${runtimeLinks.get(x.id) ? 'إيقاف المشاركة' : 'تفعيل المشاركة'}</button> <button class="btn sm b-red" data-share-cancel="${esc(x.id)}" ${runtime.error || runtimeLinks.get(x.id) || pilotStates.get(x.id)?.enabled ? 'disabled' : ''}>إلغاء الطلب</button> ${deleteButton(x)}` : deleteButton(x)]
      ], rows);
      const labels = ['الشبكة الأولى','الشبكة الثانية','الحالة','اختبار كرت واحد','الإجراء'];
      list.querySelectorAll('tbody tr').forEach(row => {
        Array.from(row.cells).forEach((cell,i)=>cell.setAttribute('data-label',labels[i] || ''));
      });
      V.querySelectorAll('[data-pilot-toggle]').forEach(el => el.onclick = async () => {
        const enable = el.dataset.enabled !== 'true';
        const p = pilotStates.get(el.dataset.pilotToggle);
        if (busy || !p || p.error || (enable && (!p.eligible || !p.pilot_ready))) return;
        if (!await confirmBox(enable ? 'بدء الاختبار المحدود' : 'إيقاف الاختبار', enable ? 'يسمح الاختبار للكرت 820174143 فقط بالدخول إلى الزري نت. لا يُفعّل باقي الكروت. استخدم جهازًا واحدًا ثم أنهِ الجلسة للتحقق من الاستهلاك.' : 'يُمنع الدخول المشترك الجديد، وتبقى محاسبة الجلسة القائمة محفوظة حتى إغلاقها.', enable ? 'بدء الاختبار' : 'إيقاف الاختبار')) return;
        if (!alive() || busy) return;
        busy = true; el.disabled = true; sync();
        try {
          const v = await rpc('radius_share_pilot_set_v1',{p_id:el.dataset.pilotToggle,p_enabled:enable});
          if (v?.ok !== true || v.enabled !== enable) throw new Error('تعذر تأكيد حالة الاختبار');
          toast(enable ? 'تم تفعيل اختبار الكرت المحدد فقط' : 'تم إيقاف قبول الدخول المشترك الجديد');
          if (alive()) await R.shares(alive);
        } catch(e) {toast(e.message,true);} finally {busy=false; el.disabled=false; sync();}
      });
      V.querySelectorAll('[data-share-toggle]').forEach(el => el.onclick = async () => {
        const enable = el.dataset.enabled !== 'true';
        if (busy || runtime.error || (enable && !ready)) return;
        if (!await confirmBox(enable ? 'تفعيل المشاركة' : 'إيقاف المشاركة', enable ? 'سيُرسل أمر التفعيل إلى قاعدة البيانات؛ تُراجع شروط الجاهزية والتعارضات في الخادم.' : 'سيُرسل أمر إيقاف قبول تسجيل الدخول المشترك الجديد.', enable ? 'تفعيل' : 'إيقاف')) return;
        if (!alive() || busy) return;
        busy = true; el.disabled = true; sync();
        try {
          const result = await rpc('radius_share_set_enabled_v1', {p_id:el.dataset.shareToggle,p_enabled:enable});
          if (result?.ok !== true || result.enabled !== enable) throw new Error('تعذر تأكيد الحالة من الخادم');
          toast(enable ? 'تم حفظ حالة التفعيل الإداري' : 'تم حفظ حالة الإيقاف الإداري');
          if (alive()) await R.shares(alive);
        } catch(e) { toast(e.message,true); } finally { busy = false; el.disabled = false; sync(); }
      });
      V.querySelectorAll('[data-share-delete]').forEach(el => el.onclick=async()=>{
        if(busy||runtime.error||el.disabled)return;
        if(!await confirmBox('حذف طلب المشاركة','سيُزال الطلب من القائمة مع الاحتفاظ بسجل المراجعة والمحاسبة. لا تُحذف الكروت أو الجلسات.','حذف الطلب'))return;
        if(!alive()||busy||el.disabled)return;
        busy=true;el.disabled=true;sync();
        try{
          const x=await rpc('radius_share_draft_delete_v1',{p_id:el.dataset.shareDelete});
          if(x?.ok!==true||x.deleted!==true||String(x.id)!==el.dataset.shareDelete)throw new Error('تعذر تأكيد حذف الطلب');
          toast('تم حذف الطلب من القائمة');if(alive())await R.shares(alive);
        }catch(e){toast(e.message,true)}
        finally{busy=false;el.disabled=false;sync()}
      });
      V.querySelectorAll('[data-share-cancel]').forEach(el => el.onclick = async () => {
        if (busy || !await confirmBox('إلغاء الطلب','إلغاء طلب المراجعة فقط، دون تغيير المصادقة.','إلغاء الطلب')) return;
        el.disabled = true; busy = true; sync();
        try { await rpc('radius_share_draft_cancel',{p_id:el.dataset.shareCancel}); toast('أُلغي الطلب'); if(alive()) await R.shares(alive); }
        catch(e) { toast(e.message,true); } finally { busy = false; el.disabled = false; sync(); }
      });
    }
    function renderShareCheck(x){
      const values=[x.pairs,x.cards_a,x.cards_b,x.duplicate_usernames].map(v=>v==null||v===''||typeof v==='boolean'?NaN:Number(v));
      if(values.some(v=>!Number.isSafeInteger(v)||v<0))throw new Error('استجابة فحص غير صالحة');
      const conflict=values[3]>0;
      const labels=['الروابط المفحوصة','كروت الشبكة الأولى','كروت الشبكة الثانية','الأرقام المتعارضة'];
      const items=labels.map((label,i)=>'<div class="share-check-metric'+(i===3?(conflict?' conflict':' clear'):'')+'"><span>'+label+'</span><strong dir="ltr">'+values[i].toLocaleString('en-US')+'</strong></div>').join('');
      return '<div class="share-check-report"><h4>نتيجة فحص المشاركة</h4><div class="share-check-grid">'+items+'</div><p class="share-check-message '+(conflict?'conflict':'clear')+'"><strong>'+(conflict?'توجد أرقام متعارضة':'لا توجد أرقام متعارضة')+'</strong><span>'+(conflict?'يجب حل التعارضات قبل الحفظ.':'يمكن حفظ طلب المراجعة. المشاركة غير مفعّلة بعد.')+'</span></p>'+(conflict?'<div class="share-conflict-actions"><button type="button" class="btn b-blue" data-conflict-offset="0">عرض الكروت المتعارضة</button></div><div id="shareConflictDetails" aria-live="polite"></div>':'')+'</div>';
    }
    function renderConflictRows(x,selected){
      const rows=x.rows,total=Number(x.total),offset=Number(x.offset);
      if(!Array.isArray(rows)||!Number.isSafeInteger(total)||total<0||!Number.isSafeInteger(offset)||offset<0||rows.length>50)throw new Error('استجابة تفاصيل غير صالحة');
      const statusNames={new:'جديد',used:'مستخدم',expired:'منتهي',disabled:'معطّل',active:'فعّال'};
      const statusTag=v=>'<span class="share-conflict-status '+(v==='expired'||v==='disabled'?'inactive':v==='new'?'fresh':'')+'">'+esc(statusNames[v]||v||'غير محدد')+'</span>';
      const cell=(name,plan,state)=>'<div class="share-conflict-owner"><strong>'+esc(name)+'</strong><div><small>الباقة</small><span>'+esc(plan||'بدون باقة')+'</span></div><div><small>حالة الكرت المسجلة</small>'+statusTag(state)+'</div></div>';
      const entries=rows.map(r=>'<article class="share-conflict-card"><header><small>رقم الكرت المتعارض</small><bdi dir="ltr">'+esc(r.username)+'</bdi></header><div class="share-conflict-owners">'+cell(selected.nameA,r.plan_a,r.status_a)+cell(selected.nameB,r.plan_b,r.status_b)+'</div></article>').join('');
      return '<div class="share-conflict-list"><h4>الكروت المتعارضة ('+total.toLocaleString('en-US')+')</h4><p class="share-conflict-hint">عرض للقراءة فقط. حالة الكرت هي الحالة المسجلة في قاعدة البيانات، ولا تثبت وحدها صلاحية الرصيد أو الوقت المتبقي.</p>'+(!rows.length?'<div class="note">لا توجد تعارضات في هذه الصفحة. أعد الفحص إذا تغيرت البيانات.</div>':entries)+'<div class="share-conflict-pagination"><button type="button" class="btn sm" data-conflict-offset="'+Math.max(0,offset-50)+'" '+(offset===0?'disabled':'')+'>السابق</button><span>'+(rows.length?(offset+1)+' – '+(offset+rows.length):'0')+' من '+total+'</span><button type="button" class="btn sm" data-conflict-offset="'+(offset+50)+'" '+(offset+50>=total?'disabled':'')+'>التالي</button></div></div>';
    }
    status.addEventListener('click',async event=>{
      const button=event.target.closest('[data-conflict-offset]');
      if(!button||button.disabled||busy||!conflictSnapshot||conflictSnapshot.key!==key())return;
      const selected=conflictSnapshot,offset=Number(button.dataset.conflictOffset),details=status.querySelector('#shareConflictDetails');
      if(!details||!Number.isSafeInteger(offset)||offset<0)return;
      busy=true;sync();button.disabled=true;details.textContent='جارٍ تحميل الكروت المتعارضة…';
      try{
        const x=await rpc('radius_share_conflicts_v1',{p_nas_a:selected.a,p_nas_b:selected.b,p_offset:offset});
        if(!alive()||selected!==conflictSnapshot||selected.key!==key())return;
        if(x?.ok!==true||String(x.owner_a)!==selected.ownerA||String(x.owner_b)!==selected.ownerB||Number(x.offset)!==offset)throw new Error('تعذر تأكيد بيانات الشبكتين');
        details.innerHTML=renderConflictRows(x,selected);
      }catch(e){if(alive()&&selected===conflictSnapshot&&selected.key===key())details.textContent=e.message;}
      finally{busy=false;button.disabled=false;sync();}
    });
    check.onclick = async () => {
      if (busy || !valid()) return;
      busy = true; verified = null; conflictSnapshot=null; sync(); status.textContent = 'جارٍ فحص الشبكتين…';
      try {
        const x = await rpc('radius_share_batch_review_v1',{...selection(),p_save:false}); if (!alive()) return;
        if(x?.ok!==true || Number(x.pairs)!==pairCount())throw new Error('تعذر تأكيد فحص جميع الروابط');
        const c = Number(x.duplicate_usernames); if (!Number.isSafeInteger(c) || c < 0) throw new Error('استجابة فحص غير صالحة');
        status.innerHTML = renderShareCheck(x);
        if(c){const chosen=selection();conflictSnapshot={key:key(),a:chosen.p_a[0],b:chosen.p_b[0],ownerA:na.value,ownerB:nb.value,nameA:groups.get(na.value)?.name||'الشبكة الأولى',nameB:groups.get(nb.value)?.name||'الشبكة الثانية'};}
        if (!c) verified = key();
      } catch(e) { if(alive()) status.textContent = e.message; } finally { busy = false; sync(); }
    };
    activate.onclick = async () => {
      if (busy || !ready || runtime.error || result.error || !valid() || pairCount()!==1) return;
      const snapshot=key(), chosen=selection(), selected={p_nas_a:chosen.p_a[0],p_nas_b:chosen.p_b[0]};
      if (!await confirmBox('تفعيل المشاركة بالاتجاهين','يفحص الخادم الشبكتين والتعارضات والجاهزية، وينشئ الرابط أو يستخدم الرابط الموجود ثم يفعّله في عملية واحدة.','تفعيل المشاركة')) return;
      if (!alive() || busy || snapshot!==key() || !valid() || pairCount()!==1) return;
      busy = true; sync(); status.textContent = 'جارٍ التحقق والتفعيل…';
      try {
        const x = await rpc('radius_share_activate_pair_v1', selected);
        if (x?.ok !== true || x.enabled !== true || !x.id) throw new Error('تعذر تأكيد التفعيل من الخادم');
        toast('تم تفعيل رابط المشاركة');
        if (alive()) await R.shares(alive);
      } catch(e) { if (alive()) status.textContent = e.message; }
      finally { busy = false; sync(); }
    };
    save.onclick = async () => {
      if (busy || verified !== key() || !valid()) return;
      const snapshot=key(), selected=selection(), count=pairCount();
      if (!await confirmBox('حفظ طلب مشاركة','عدد الروابط المحددة: '+count+'؛ تُحفظ للمراجعة فقط ولا تتغير صلاحيات تسجيل الدخول.','حفظ الطلب')) return;
      if (!alive() || snapshot!==key() || verified !== key() || busy || !valid()) return;
      busy = true; sync();
      try { const x=await rpc('radius_share_batch_review_v1',{...selected,p_save:true}); if(x?.ok!==true||Number(x.pairs)!==count||Number(x.saved)+Number(x.existing)!==count)throw new Error('تعذر تأكيد حفظ الروابط'); toast('حُفظ '+x.saved+' رابط للمراجعة • موجود مسبقًا '+x.existing+' — دون تفعيل جديد'); if(alive()) await R.shares(alive); }
      catch(e) { if(alive()) status.textContent = e.message; } finally { busy = false; sync(); }
    };
    sync();
  };
};

;(() => {
const legacyRegister=window.registerRadiusNetworkShares;
/* Owner-level sharing UI. No router selection or live pilot controls. */
window.registerRadiusNetworkShares = function(ctx) {
  const {R,view,rpc,esc,hero,table,btn,pill,$,toast,confirmBox,isSuper} = ctx;
  R.shares = async alive => {
    const V=view();
    const heading=hero('مشاركة الكروت بين الشبكات','مشاركة جميع الكروت بالاتجاهين بين شبكتين','net');
    if (!isSuper()) { V.innerHTML=heading+'<div class="note bad">هذه الصفحة لمدير النظام فقط.</div>'; return; }
    const [nas, runtime] = await Promise.all([
      rpc('cc_nas').catch(e=>({error:e.message})),
      rpc('radius_share_owner_status_v1').catch(e=>({error:e.message}))
    ]);
    if (!alive()) return;
    const networks=new Map();
    for (const n of Array.isArray(nas)?nas:[]) {
      if (!n.owner) continue;
      const id=String(n.owner);
      if (!networks.has(id)) networks.set(id,{id,name:n.network||n.name||id,active:0});
      if (n.paused===false && !n.dup && !n.tunnel?.mismatch) networks.get(id).active++;
    }
    const options='<option value="">اختر الشبكة</option>'+[...networks.values()]
      .sort((x,y)=>x.name.localeCompare(y.name,'ar'))
      .map(n=>'<option value="'+esc(n.id)+'">'+esc(n.name)+'</option>').join('');
    const available=Array.isArray(nas) && runtime?.production_ready===true && Array.isArray(runtime.links);
    const links=Array.isArray(runtime?.links)?runtime.links:[];
    V.innerHTML=heading+
      (!available?'<div class="note bad">التفعيل العام على مستوى الشبكات غير جاهز من الخادم؛ لم يتم تفعيل أي مشاركة جديدة.</div>':'')+
      (nas?.error?'<div class="note bad">تعذر تحميل الشبكات.</div>':'')+
      '<div class="panel"><label for="shareA">الشبكة الأولى</label><select id="shareA">'+options+'</select>'+
      '<label for="shareB">الشبكة الثانية</label><select id="shareB">'+options+'</select>'+
      '<p>يشمل جميع الراوترات المؤهلة والكروت الحالية والجديدة بالاتجاهين، مع بقاء ملكية الكرت وباقته لدى شبكته الأصلية.</p>'+
      '<div class="acts">'+btn('shareActivate','تفعيل المشاركة','b-em')+'</div>'+
      '<div id="shareResult" role="status" aria-live="polite"></div></div>'+
      '<div class="panel"><h3>المشاركات الحالية</h3><div id="shareList"></div></div>';
    const a=$('#shareA'),b=$('#shareB'),activate=$('#shareActivate'),status=$('#shareResult');
    const selection=()=>({p_owner_a:a.value,p_owner_b:b.value});
    const same=(x,y)=>x.p_owner_a===y.p_owner_a&&x.p_owner_b===y.p_owner_b;
    const pair=(l,x)=>[l.owner_a,l.owner_b].includes(x.p_owner_a)&&[l.owner_a,l.owner_b].includes(x.p_owner_b);
    const valid=()=>a.value!==b.value&&networks.get(a.value)?.active>0&&networks.get(b.value)?.active>0;
    let busy=false;
    const sync=()=>{
      a.disabled=b.disabled=busy;
      activate.disabled=busy||!available||!valid()||links.some(l=>l.enabled===true&&pair(l,selection()));
      activate.title=available?'':'التفعيل العام غير جاهز';
    };
    a.onchange=b.onchange=()=>{status.textContent='';sync();};
    const list=$('#shareList');
    if (runtime?.error||!Array.isArray(runtime?.links)) {
      list.textContent='تعذر تحميل المشاركات على مستوى الشبكات. '+(runtime?.error||'استجابة غير متوقعة من الخادم.');
    } else if (!links.length) {
      list.textContent='لا توجد مشاركات مسجلة.';
    } else {
      list.innerHTML=table([
        ['الشبكة الأولى',l=>esc(l.name_a||networks.get(l.owner_a)?.name||l.owner_a)],
        ['الشبكة الثانية',l=>esc(l.name_b||networks.get(l.owner_b)?.name||l.owner_b)],
        ['الحالة',l=>l.enabled===true?pill(available?'p-g':'p-y',available?'مفعّلة':'مفعّلة إداريًا؛ الخادم غير جاهز'):pill('p-y','متوقفة')],
        ['الإجراء',l=>l.enabled===true?'<button class="btn sm b-red" data-share-stop="'+esc(l.id)+'">إيقاف المشاركة</button>':'—']
      ],links);
      V.querySelectorAll('[data-share-stop]').forEach(el=>el.onclick=async()=>{
        if(busy)return;
        const l=links.find(x=>String(x.id)===el.dataset.shareStop&&x.enabled===true);
        if(!l)return;
        if(!await confirmBox('إيقاف المشاركة','إيقاف تسجيلات الدخول المشتركة الجديدة بين الشبكتين.','إيقاف'))return;
        if(!alive()||busy)return;
        busy=true;el.disabled=true;sync();
        try{
          const x=await rpc('radius_share_owner_set_v1',{p_owner_a:l.owner_a,p_owner_b:l.owner_b,p_enabled:false});
          if(x?.ok!==true||x.enabled!==false)throw new Error('تعذر تأكيد الإيقاف');
          const fresh=await rpc('radius_share_owner_status_v1');
          if(!Array.isArray(fresh?.links)||fresh.links.some(z=>z.enabled===true&&pair(z,{p_owner_a:l.owner_a,p_owner_b:l.owner_b})))throw new Error('تعذر تأكيد الحالة؛ حدّث الصفحة');
          toast('تم إيقاف المشاركة');
          if(alive())await R.shares(alive);
        }catch(e){if(alive())toast(e.message,true);}
        finally{busy=false;el.disabled=false;sync();}
      });
    }
    activate.onclick=async()=>{
      if(busy||!available||!valid())return;
      const selected=selection();
      if(!await confirmBox('تفعيل المشاركة','تفعيل مشاركة الكروت بالاتجاهين بين الشبكتين المحددتين.','تفعيل المشاركة'))return;
      if(!alive()||busy||!valid()||!same(selected,selection()))return;
      busy=true;sync();status.textContent='جارٍ التحقق والتفعيل…';
      try{
        const check=await rpc('radius_share_owner_preflight_v1',selected);
        if(check?.ok!==true||check.production_ready!==true||check.occupied!==false||
           check.duplicate_usernames==null||check.duplicate_usernames===''||typeof check.duplicate_usernames==='boolean'||Number(check.duplicate_usernames)!==0)throw new Error('لا يمكن التفعيل: تعارض أرقام الكروت أو ارتباط سابق أو عدم جاهزية الخادم.');
        if(!alive()||!same(selected,selection()))return;
        const x=await rpc('radius_share_owner_set_v1',{...selected,p_enabled:true});
        if(x?.ok!==true||x.enabled!==true||!x.id)throw new Error('تعذر تأكيد التفعيل');
        const fresh=await rpc('radius_share_owner_status_v1');
        if(fresh?.production_ready!==true||!Array.isArray(fresh.links)||!fresh.links.some(l=>l.id===x.id&&l.enabled===true&&pair(l,selected)))throw new Error('تعذر تأكيد الحالة؛ حدّث الصفحة قبل إعادة المحاولة.');
        toast('تم تفعيل المشاركة بين الشبكتين');
        if(alive())await R.shares(alive);
      }catch(e){if(alive())status.textContent=e.message;}
      finally{busy=false;sync();}
    };
    sync();
  };
};

const ownerRegister=window.registerRadiusNetworkShares;
window.registerRadiusNetworkShares=function(ctx){
  legacyRegister(ctx);
  const legacy=ctx.R.shares;
  ownerRegister(ctx);
  const owner=ctx.R.shares;
  ctx.R.shares=async alive=>{
    if(!ctx.isSuper()) return legacy(alive);
    if(!alive())return;
    // Always display the owner-level page for the central administrator.
    // Its activation button independently fails closed if the RPC is unavailable.
    return owner(alive);
  };
};
})();
