/* Release-gated administrative UI; no production readiness implied. */
window.registerRadiusNetworkShares = function(ctx) {
  const {R, view, rpc, esc, hero, table, btn, pill, $, toast, confirmBox, isSuper} = ctx;
  R.shares = async alive => {
    const V = view();
    const heading = hero('مشاركة الكروت بين الشبكات', 'إعداد روابط محددة بين راوترات RADIUS دون تغيير ملكية الكروت', 'net');
    if (!isSuper()) { V.innerHTML = heading + '<div class="note bad">هذه الصفحة لمدير النظام فقط.</div>'; return; }
    const [nas, result, runtime] = await Promise.all([rpc('cc_nas'), rpc('radius_share_drafts_list').then(rows => ({rows})).catch(e => ({error:e.message})), rpc('radius_share_runtime_status_v1').then(data => ({data})).catch(e => ({error:e.message}))]);
    const ready = !runtime.error && runtime.data?.production_ready === true;
    const runtimeLinks = new Map((Array.isArray(runtime.data?.links) ? runtime.data.links : []).map(x => [x.id, x.enabled === true]));
    if (!alive()) return;
    const eligible = (Array.isArray(nas) ? nas : []).filter(n => !n.paused && !n.dup && !n.tunnel?.mismatch);
    const options = '<option value="">اختر الراوتر</option>' + eligible.map(n => `<option value="${esc(n.id)}">${esc(n.name)} — ${esc(n.nas_ip)} (${esc(n.network)})</option>`).join('');
    V.innerHTML = heading + '<div class="note">' + (runtime.error ? 'تعذر التحقق من حالة الإصدار؛ التفعيل مغلق احترازيًا.' : ready ? 'يمكن للمدير المركزي إدارة تفعيل الروابط بعد فحص التعارضات.' : 'المشاركة العامة غير جاهزة من الخادم. فحص التعارضات وحفظ الطلب متاحان، لكن لا يمكن تشغيل جميع الكروت بعد. الاختبار المحدود ليس تفعيلًا عامًا.') + '</div>' +
      `<div class="panel"><h3>إعداد رابط مشاركة</h3><label for="shareA">الشبكة الأولى / NAS</label><select id="shareA">${options}</select><label for="shareB">الشبكة الثانية / NAS</label><select id="shareB">${options}</select><p>المشاركة المقترحة في الاتجاهين، مع بقاء كل كرت وبيانات مبيعاته لدى مالكه.</p><div class="acts">${btn('shareCheck','فحص التعارضات','b-blue')}${btn('shareSave','حفظ طلب مراجعة','b-em')}${btn('shareActivate','تفعيل المشاركة مباشرة','b-em')}</div><div id="shareResult" role="status" aria-live="polite"></div></div>` +
      '<div class="panel"><h3>طلبات المشاركة</h3><div id="shareList"></div></div>';
    const a = $('#shareA'), b = $('#shareB'), status = $('#shareResult'), save = $('#shareSave'), check = $('#shareCheck'), activate = $('#shareActivate');
    // Require an explicit pair selection; never preselect a production router.
    let busy = false, verified = null;
    const selection = () => ({p_nas_a:a.value,p_nas_b:b.value});
    const key = () => a.value + ':' + b.value;
    const valid = () => {
      const na = eligible.find(n => String(n.id) === a.value);
      const nb = eligible.find(n => String(n.id) === b.value);
      return !!(na?.owner && nb?.owner && na.id !== nb.id && na.owner !== nb.owner);
    };
    const sync = () => { check.disabled = busy || !valid() || !!result.error; save.disabled = busy || !valid() || verified !== key() || !!result.error; activate.disabled = busy || !valid() || !ready || !!result.error || !!runtime.error; activate.title = !ready ? 'التفعيل العام متوقف من الخادم حتى اكتمال الجاهزية' : ''; a.disabled = b.disabled = busy; };
    const invalidate = () => { verified = null; status.textContent = ''; sync(); };
    a.onchange = b.onchange = invalidate;
    const list = $('#shareList');
    if (result.error) {
      list.innerHTML = '<div class="note bad">خدمة إعداد المشاركة غير متاحة. لم يتم تفعيل أي مشاركة. ' + esc(result.error) + '</div>';
    } else {
      const rows = Array.isArray(result.rows) ? result.rows : [];
      const pilotRows = rows.filter(x => x.status === 'pending_review' && [x.ip_a,x.ip_b].includes('10.99.2.100') && [x.ip_a,x.ip_b].includes('10.99.2.178'));
      const pilotStates = new Map(await Promise.all(pilotRows.map(async x => [x.id, await rpc('radius_share_pilot_status_v1',{p_id:x.id}).catch(e=>({error:e.message}))])));
      if (!alive()) return;
      list.innerHTML = table([
        ['الشبكة الأولى',x => esc(x.name_a) + '<br>' + esc(x.ip_a)],
        ['الشبكة الثانية',x => esc(x.name_b) + '<br>' + esc(x.ip_b)],
        ['الحالة',x => x.status === 'cancelled' ? pill('p-r','ملغى') : runtime.error ? pill('p-y','تعذر التحقق من حالة التفعيل') : runtimeLinks.get(x.id) ? pill('p-y','مفعّل إداريًا') : pill('p-y','غير مفعّل')],
        ['اختبار كرت واحد',x => {
          const p = pilotStates.get(x.id); if (!p) return '—';
          if (p.error) return '<span class="note bad">تعذر قراءة حالة الاختبار</span>';
          if (!p.eligible && !p.enabled) return 'غير مؤهل';
          return `<span>${p.enabled ? 'الاختبار نشط للكرت' : 'اختبار محدود للكرت'} ${esc(p.test_username)}</span><br><button class="btn sm ${p.enabled ? 'b-red' : 'b-em'}" data-pilot-toggle="${esc(x.id)}" data-enabled="${p.enabled ? 'true' : 'false'}" ${!p.enabled && !p.pilot_ready ? 'disabled' : ''}>${p.enabled ? 'إيقاف اختبار الكرت' : 'بدء اختبار كرت واحد'}</button>`;
        }],
        ['الإجراء',x => x.status === 'pending_review' ? `<button class="btn sm ${runtimeLinks.get(x.id) ? 'b-red' : 'b-em'}" data-share-toggle="${esc(x.id)}" data-enabled="${runtimeLinks.get(x.id) ? 'true' : 'false'}" ${runtime.error || (!runtimeLinks.get(x.id) && !ready) ? 'disabled' : ''}>${runtimeLinks.get(x.id) ? 'إيقاف المشاركة' : 'تفعيل المشاركة'}</button> <button class="btn sm b-red" data-share-cancel="${esc(x.id)}" ${runtime.error || runtimeLinks.get(x.id) || pilotStates.get(x.id)?.enabled ? 'disabled' : ''}>إلغاء الطلب</button>` : '—']
      ], rows);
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
      V.querySelectorAll('[data-share-cancel]').forEach(el => el.onclick = async () => {
        if (busy || !await confirmBox('إلغاء الطلب','إلغاء طلب المراجعة فقط، دون تغيير المصادقة.','إلغاء الطلب')) return;
        el.disabled = true; busy = true; sync();
        try { await rpc('radius_share_draft_cancel',{p_id:el.dataset.shareCancel}); toast('أُلغي الطلب'); if(alive()) await R.shares(alive); }
        catch(e) { toast(e.message,true); } finally { busy = false; el.disabled = false; sync(); }
      });
    }
    check.onclick = async () => {
      if (busy || !valid()) return;
      busy = true; verified = null; sync(); status.textContent = 'جارٍ فحص الشبكتين…';
      try {
        const x = await rpc('radius_share_preflight',selection()); if (!alive()) return;
        const c = Number(x.duplicate_usernames); if (x.duplicate_usernames == null || !Number.isSafeInteger(c) || c < 0) throw new Error('استجابة فحص غير صالحة');
        status.textContent = `كروت الشبكة الأولى: ${x.cards_a} | الثانية: ${x.cards_b} | أرقام متعارضة: ${c}. ` + (c ? 'يجب حل تعارض الأرقام قبل المتابعة.' : (ready ? 'لا توجد تعارضات؛ يمكنك طلب التفعيل المباشر.' : 'لا توجد تعارضات، لكن التفعيل العام ما زال مقفلاً من الخادم. يمكنك حفظ طلب المراجعة.'));
        if (!c) verified = key();
      } catch(e) { if(alive()) status.textContent = e.message; } finally { busy = false; sync(); }
    };
    activate.onclick = async () => {
      if (busy || !ready || runtime.error || result.error || !valid()) return;
      const selected = selection();
      if (!await confirmBox('تفعيل المشاركة بالاتجاهين','يفحص الخادم الشبكتين والتعارضات والجاهزية، وينشئ الرابط أو يستخدم الرابط الموجود ثم يفعّله في عملية واحدة.','تفعيل المشاركة')) return;
      if (!alive() || busy || selected.p_nas_a !== a.value || selected.p_nas_b !== b.value || !valid()) return;
      busy = true; sync(); status.textContent = 'جارٍ التحقق والتفعيل…';
      try {
        const preflight = await rpc('radius_share_preflight', selected);
        const conflicts = Number(preflight?.duplicate_usernames);
        if (preflight?.duplicate_usernames == null || !Number.isSafeInteger(conflicts) || conflicts !== 0) throw new Error('لا يمكن التفعيل: فشل الفحص أو توجد أرقام متعارضة.');
        if (!alive() || selected.p_nas_a !== a.value || selected.p_nas_b !== b.value) return;
        const current = await rpc('radius_share_runtime_status_v1');
        if (current?.production_ready !== true) throw new Error('المشاركة العامة غير جاهزة من الخادم (ROAMING_RELEASE_NOT_READY).');
        if (!alive()) return;
        const x = await rpc('radius_share_activate_pair_v1', selected);
        if (x?.ok !== true || x.enabled !== true || !x.id) throw new Error('تعذر تأكيد التفعيل من الخادم');
        const confirmed = await rpc('radius_share_runtime_status_v1');
        if (!Array.isArray(confirmed?.links) || !confirmed.links.some(link => link.id === x.id && link.enabled === true)) throw new Error('أرسل طلب التفعيل، لكن تعذر تأكيد الحالة الحالية. حدّث الصفحة قبل إعادة المحاولة.');
        toast('تم تأكيد تفعيل الرابط إداريًا؛ تحقق من تسجيل الدخول والاستهلاك.');
        if (alive()) await R.shares(alive);
      } catch(e) { if (alive()) status.textContent = e.message; }
      finally { busy = false; sync(); }
    };
    save.onclick = async () => {
      if (busy || verified !== key() || !valid()) return;
      const selected = selection();
      if (!await confirmBox('حفظ طلب مشاركة','يُحفظ رابط بانتظار المراجعة فقط، ولا تتغير صلاحيات تسجيل الدخول.','حفظ الطلب')) return;
      if (!alive() || selected.p_nas_a !== a.value || selected.p_nas_b !== b.value || verified !== key() || busy) return;
      busy = true; sync();
      try { await rpc('radius_share_draft_save',selected); toast('حُفظ طلب المراجعة — غير مفعّل'); if(alive()) await R.shares(alive); }
      catch(e) { if(alive()) status.textContent = e.message; } finally { busy = false; sync(); }
    };
    sync();
  };
};
