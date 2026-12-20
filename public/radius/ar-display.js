/* Arabic display layer: translates raw English status/enum values shown in the UI and colors them. Display only. */
(function(){
var T={online:['متصل','g'],offline:['غير متصل','r'],connected:['متصل','g'],disconnected:['منقطع','r'],up:['يعمل','g'],down:['متوقف','r'],
active:['نشط','g'],inactive:['غير نشط','x'],enabled:['مفعّل','g'],disabled:['معطّل','x'],ok:['سليم','g'],healthy:['سليم','g'],success:['نجاح','g'],succeeded:['نجح','g'],
done:['تم','g'],completed:['مكتمل','g'],complete:['مكتمل','g'],approved:['مقبول','g'],verified:['موثّق','g'],running:['قيد التشغيل','b'],processing:['قيد المعالجة','b'],
queued:['في الانتظار','y'],pending:['قيد الانتظار','y'],awaiting_confirm:['بانتظار التأكيد','y'],waiting:['منتظر','y'],draft:['مسودة','x'],scheduled:['مجدول','b'],
failed:['فشل','r'],failure:['فشل','r'],error:['خطأ','r'],cancelled:['ملغى','x'],canceled:['ملغى','x'],rejected:['مرفوض','r'],expired:['منتهي','r'],suspended:['موقوف','r'],
blocked:['محظور','r'],timeout:['انتهت المهلة','r'],unknown:['غير معروف','x'],stale:['متقادم','y'],warning:['تحذير','y'],idle:['خامل','x'],trialing:['تجريبي','b'],
trial:['تجريبي','b'],paid:['مدفوع','g'],unpaid:['غير مدفوع','r'],refunded:['مسترد','x'],archived:['مؤرشف','x'],new:['جديد','b'],used:['مستخدم','x'],
install:['تثبيت','b'],uninstall:['إزالة','r'],update:['تحديث','b'],upgrade:['ترقية','b'],restart:['إعادة تشغيل','y'],reboot:['إعادة تشغيل','y'],deploy:['نشر','b'],
provision:['تجهيز','b'],backup:['نسخ احتياطي','b'],restore:['استعادة','y'],sync:['مزامنة','b'],configure:['تهيئة','b'],config:['تهيئة','b'],
'idle in transaction':['خامل داخل معاملة','y'],true:['نعم','g'],false:['لا','x'],yes:['نعم','g'],no:['لا','x'],null:['—','x'],
daily:['يومي','b'],weekly:['أسبوعي','b'],monthly:['شهري','b'],yearly:['سنوي','b'],lifetime:['مدى الحياة','v'],manual:['يدوي','x'],auto:['تلقائي','b'],
master:['رئيسي','v'],primary:['رئيسي','v'],replica:['نسخة','b'],central:['مركزي','v'],local:['محلي','x']};
var SKIP={INPUT:1,TEXTAREA:1,SELECT:1,OPTION:1,SCRIPT:1,STYLE:1,CODE:1,PRE:1};
function fix(root){
  var w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,null),n,list=[];
  while((n=w.nextNode()))list.push(n);
  list.forEach(function(t){
    var p=t.parentNode;if(!p||SKIP[p.nodeName]||p.closest&&p.closest('[contenteditable],.no-ar'))return;
    // Only translate explicitly marked status values, never user data, credentials, or notes.
    if(!p.closest||!p.closest(".pill,[data-ar-status]"))return;
    var raw=t.nodeValue,k=raw.trim().toLowerCase();if(!k||k.length>22)return;
    var m=Object.prototype.hasOwnProperty.call(T,k)?T[k]:null;if(!m)return;
    t.nodeValue=raw.replace(raw.trim(),m[0]);
    var cell=p.closest&&p.closest('td');
    if(cell&&p===cell&&!cell.querySelector('.pill')){var s=document.createElement('span');s.className='pill p-'+m[1];cell.insertBefore(s,t);s.appendChild(t);}
  });
}
var busy=false;
function run(){if(busy)return;busy=true;requestAnimationFrame(function(){try{fix(document.body)}finally{busy=false}})}
function start(){run();new MutationObserver(run).observe(document.body,{childList:true,subtree:true,characterData:true})}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
})();
