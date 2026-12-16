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
    const available=runtime?.production_ready===true && Array.isArray(runtime.links);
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
      list.textContent='تعذر تحميل المشاركات على مستوى الشبكات.';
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
        const l=links.find(x=>x.id===el.dataset.shareStop&&x.enabled===true);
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
           check.duplicate_usernames==null||Number(check.duplicate_usernames)!==0)throw new Error('لا يمكن التفعيل: تعارض أرقام الكروت أو ارتباط سابق أو عدم جاهزية الخادم.');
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
