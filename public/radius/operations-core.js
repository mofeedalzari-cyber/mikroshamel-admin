(function(root){
  'use strict';
  function filterRows(rows, filters){
    var q=String(filters.q||'').trim().toLowerCase();
    return rows.filter(function(row){
      if(filters.network && (row.network||row.network_name||row.email||'')!==filters.network)return false;
      if(filters.status && row.status!==filters.status)return false;
      var date=String(row.recorded_at||row.ends_at||row.started||'').slice(0,10);
      if(filters.from && (!date || date<filters.from))return false;
      if(filters.to && (!date || date>filters.to))return false;
      return !q || [row.username,row.network,row.network_name,row.email,row.plan,row.plan_name,row.plan_code,row.nas_ip,row.ip,row.mac,row.reference].some(function(v){return String(v||'').toLowerCase().includes(q);});
    });
  }
  function csv(columns,rows){
    function cell(v){var s=String(v==null?'':v);if(/^[\s]*[=+@-]/.test(s)||/^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';}
    return '\uFEFF'+[columns.map(function(c){return cell(c[0]);}).join(',')].concat(rows.map(function(r){return columns.map(function(c){return cell(c[1](r));}).join(',');})).join('\r\n');
  }
  var api={filterRows:filterRows,csv:csv,publicCardColumns:[['الكرت',function(r){return r.username;}],['الباقة',function(r){return r.plan_name;}],['الحالة',function(r){return r.status;}],['السعر',function(r){return r.price;}],['الأيام المتبقية',function(r){return r.valid_left_days;}]]};
  root.RadiusOperationsCore=api;
  if(typeof module==='object')module.exports=api;
})(typeof window==='object'?window:globalThis);