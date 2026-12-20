(function(root){
'use strict';
const reads=new Set(["admin_app_subscriptions_page_v1", "admin_cloud_tunnels2", "admin_list_plans", "admin_list_transactions", "admin_user_routers", "bkp_snap_list", "bkp_snap_preview", "cc_audit_list", "cc_config_jobs_list", "cc_db_health", "cc_logs", "cc_migrations", "cc_mikrotik_commands", "cc_nas", "cc_network_detail", "cc_networks", "cc_overview", "cc_pools", "cc_servers", "central_vps_jobs_list", "central_vps_list", "dbm_tables", "radius_access_list", "radius_access_me", "radius_admin_dash", "radius_admin_log", "radius_admin_overview", "radius_admin_sales", "radius_admin_sessions", "radius_backup_info", "radius_card_bonus", "radius_card_usage", "radius_nas_conflicts", "radius_share_conflicts_v1", "radius_share_drafts_list", "radius_share_owner_preflight_v1", "radius_share_owner_status_v1", "radius_share_pilot_status_v1", "radius_share_runtime_status_v1", "radius_super_dash", "radius_super_log", "radius_super_ov", "radius_super_owners", "radius_super_sessions", "rsub_audit_list", "rsub_my_live", "rsub_my_perms", "rsub_my_subscription", "rsub_notifications_list", "rsub_owner_cards2", "rsub_owner_plans", "rsub_owner_radius", "rsub_payments_list", "rsub_plans_list", "rsub_roles_list", "rsub_stats", "rsub_requests_list", "rsub_subscriptions_list", "cc_nas_dashboard_v1"]);
function isRead(path,method='GET'){
  if(/^(GET|HEAD)$/i.test(method))return true;
  const m=path.match(/\/rpc\/([a-z0-9_]+)(?:\?|$)/i);
  return !!m&&reads.has(m[1]);
}
async function request(url,opt={},ms=0){
  const controller=ms?new AbortController():null;
  const timer=controller?setTimeout(()=>controller.abort(),ms):null;
  try{
    const response=await fetch(url,{...opt,cache:'no-store',...(controller?{signal:controller.signal}:{})});
    const text=await response.text();
    let data=null;
    if(text){try{data=JSON.parse(text)}catch(e){if(response.ok)throw new Error('استجابة الخادم غير صالحة');}}
    return {status:response.status,ok:response.ok,data};
  }catch(e){
    if(e.name==='AbortError')throw new Error('انتهت مهلة الاتصال بالخادم؛ حاول مجدداً');
    throw e;
  }finally{if(timer!==null)clearTimeout(timer);}
}
function singleFlight(fn){
  let pending=null;
  return function(...args){
    if(pending)return pending;
    const work=Promise.resolve().then(()=>fn(...args));
    pending=work;
    work.then(()=>{if(pending===work)pending=null},()=>{if(pending===work)pending=null});
    return work;
  }
}
const api={isRead,request,singleFlight};
root.RadiusTransport=api;
if(typeof module==='object')module.exports=api;
})(typeof window==='object'?window:globalThis);
