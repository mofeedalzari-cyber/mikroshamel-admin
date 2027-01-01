import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import test from 'node:test';
const html=readFileSync(new URL('../public/radius/index.html',import.meta.url),'utf8');
const api=html.slice(html.indexOf('let S = null,'),html.indexOf('const rpc = '));
const transport=readFileSync(new URL('../public/radius/transport.js',import.meta.url),'utf8');
const bootLogout=html.slice(html.indexOf('function logout(){'),html.indexOf('async function enter()'));
function setup(fetch) {
  const storage=new Map(), nodes=new Map(), elem=()=>({value:'',textContent:'',replaceChildren(){},classList:{add(){},remove(){}},remove(){}});
  const ctx=vm.createContext({fetch,Date,setTimeout,clearTimeout,AbortController,console,Error,SB:'https://example.invalid',KEY:'mock',SK:'test',sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},document:{body:elem()},$:(id)=>{if(!nodes.has(id))nodes.set(id,elem());return nodes.get(id);},$$:()=>[],close:()=>{},status:()=>{},actionBusy:false,tok:0,R:{},ME:{role:'super_admin'}});
  vm.runInContext(transport+';this.window=this;',ctx);vm.runInContext(api+'\n'+bootLogout+'\nthis.api={auth,req,logout,loadS,setSession:(x)=>{sessionStorage.setItem(SK,JSON.stringify(x));loadS()},getSession:()=>S};',ctx);
  return ctx.api;
}
const response=(status,body)=>({status,ok:status>=200&&status<300,json:async()=>body,text:async()=>JSON.stringify(body)});
const tokens={access_token:'new',refresh_token:'rotated',expires_in:3600,user:{email:'fixture@example.invalid'}};
const expired={at:'old',rt:'refresh',exp:1};
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
test('concurrent expired requests share one refresh and use the new access token',async()=>{
  let refreshCalls=0,authHeaders=[];
  const api=setup(async(url,options)=>{
    if(url.includes('/auth/')){refreshCalls++;await delay(20);return response(200,tokens);}
    authHeaders.push(options.headers.Authorization);return response(200,{ok:true});
  });
  api.setSession(expired);
  await Promise.all([api.req('/one'),api.req('/two'),api.req('/three')]);
  assert.equal(refreshCalls,1);
  assert.deepEqual(authHeaders,['Bearer new','Bearer new','Bearer new']);
});
test('401 responses for the old token retry without rotating the new token again',async()=>{
  let refreshCalls=0;
  const api=setup(async(url,options)=>{
    if(url.includes('/auth/')){refreshCalls++;await delay(10);return response(200,tokens);}
    if(options.headers.Authorization==='Bearer old'){if(url.endsWith('late'))await delay(45);return response(401,{});}
    return response(200,{ok:true});
  });
  api.setSession({...expired,exp:Date.now()+100000});
  await Promise.all([api.req('/early'),api.req('/late')]);
  assert.equal(refreshCalls,1);
});
test('logout invalidates an in-flight refresh and prevents sending subsequent RPC',async()=>{
  let release, rpcCalls=0;
  const api=setup(async(url)=>{
    if(url.includes('/auth/'))return new Promise(resolve=>release=()=>resolve(response(200,tokens)));
    rpcCalls++;return response(200,{ok:true});
  });
  api.setSession(expired);
  const pending=api.req('/cards');
  api.logout();release();
  await assert.rejects(pending);
  assert.equal(api.getSession(),null);
  assert.equal(rpcCalls,0);
});
test('old refresh failure must not log out a newly authenticated session',async()=>{
  let release;
  const api=setup(async(url,options)=>{
    if(url.includes('grant_type=refresh_token'))return new Promise(resolve=>release=()=>resolve(response(401,{})));
    if(url.includes('grant_type=password'))return response(200,tokens);
    return response(200,{ok:true});
  });
  api.setSession(expired);
  const old=api.req('/old');api.logout();
  await api.auth({email:'fixture',password:'mock'},'password');release();
  await assert.rejects(old);
  assert.equal(api.getSession().at,'new');
});
test('a delayed RPC result is rejected after logout',async()=>{
  let release;
  const api=setup(async()=>new Promise(resolve=>release=()=>resolve(response(200,[1]))));
  api.setSession({...expired,exp:Date.now()+100000});
  const pending=api.req('/cards');api.logout();release();
  await assert.rejects(pending);
});
test('malformed success response is not treated as valid data',async()=>{
  const api=setup(async()=>({ok:true,status:200,text:async()=>'<html>bad gateway</html>'}));
  api.setSession({...expired,exp:Date.now()+100000});
  await assert.rejects(api.req('/cards'));
});

test('read-only RPCs have a timeout but mutations are not blindly replayed',async()=>{
  const ctx=vm.createContext({fetch:(_u,opt)=>new Promise((_resolve,reject)=>opt.signal.addEventListener('abort',()=>reject(Object.assign(new Error('abort'),{name:'AbortError'})))),AbortController,setTimeout,clearTimeout});
  vm.runInContext(transport,ctx);const t=ctx.RadiusTransport;
  assert(t.isRead('/rest/v1/rpc/cc_nas_dashboard_v1','POST'));
  assert(t.isRead('/rest/v1/rpc/radius_card_usage?limit=1000','POST'));
  assert(!t.isRead('/rest/v1/rpc/cc_nas_delete','POST'));
  assert(!t.isRead('/rest/v1/radius_cards','PATCH'));
  await assert.rejects(t.request('https://example.invalid',{},10),/مهلة/);
});
