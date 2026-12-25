import {page} from './views.mjs';

const API='https://api.github.com', OAUTH='https://github.com/login/oauth';

const FLOW='__Host-yanjian-flow', SID='__Host-yanjian';
const encode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
const random=()=>encode(crypto.getRandomValues(new Uint8Array(32)));
const digest=async s=>encode(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)));
const validId=id=>typeof id==='string' && /^[\w-]{43}$/.test(id);
const cookie=(name,v,ttl)=>name+'='+v+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+ttl;
const clearFlow=cookie(FLOW,'',0),clearSession=cookie(SID,'',0);
const base={
  'Cache-Control':'private, no-store, max-age=0','Referrer-Policy':'no-referrer',
  'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY',
  'X-Robots-Tag':'noindex, nofollow, noarchive',
  'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://github.com"
};
function readCookie(req,name) {
  const pairs=(req.headers.get('cookie')||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(name+'='));
  if(pairs.length!==1)return null;
  const id=pairs[0].slice(name.length+1);
  return validId(id)?id:null;
}
function response(body,status,more={},cookies=[]) {
  const headers=new Headers({...base,...more});
  for(const c of cookies)headers.append('Set-Cookie',c);
  return new Response(body,{status,headers});
}
const html=(view,status=200,options={},cookies=[])=>response(page(view,options),status,{'Content-Type':'text/html; charset=utf-8'},cookies);
const error=(message,status=400)=>html('error',status,{message},[clearFlow]);
const redirect=(url,cookies=[])=>response(null,303,{Location:url},cookies);
const installUrl=app=>'https://github.com/apps/'+app.slug+'/installations/new';
function request(github,url,params={}) {
  const defaults={'User-Agent':'Yanjian-Research-Desk',Accept:'application/vnd.github+json'};
  return github(url,{redirect:'manual',cache:'no-store',...params,headers:{...defaults,...params.headers}});
}
async function startFlow(vault,type,config) {
  const {origin:ORIGIN,repo}=config;
  const CALLBACK=ORIGIN+'/auth/callback';
  const app=await vault.readApp();
  if(type==='login'&&!app)return html('pending');
  if(type==='register'&&app)return redirect('/auth/install');
  const state=random(),nonce=random(),verifier=random();
  await vault.issueFlow(await digest(nonce),{state,type,verifier});
  const set=cookie(FLOW,nonce,900);
  if(type==='register'){
    const manifest={
      name:'Yanjian Desk '+random().slice(0,7).toLowerCase().replaceAll('_','x'),
      url:ORIGIN+'/', redirect_url:ORIGIN+'/auth/registered',
      callback_urls:[CALLBACK], setup_url:ORIGIN+'/auth/installed',
      description:'研笺个人工作台。仅在选定的私有仓库中读取与保存研究记录。',
      hook_attributes:{url:ORIGIN+'/auth/webhook-disabled',active:false},
      public:false,request_oauth_on_install:false,setup_on_update:false,
      default_permissions:{contents:'write'},default_events:[]
    };
    return html('setup',200,{action:'https://github.com/settings/apps/new?state='+state,repo,manifest:JSON.stringify(manifest)},[set]);
  }
  const args=new URLSearchParams({client_id:app.clientId,redirect_uri:CALLBACK,state,
    code_challenge:await digest(verifier),code_challenge_method:'S256'});
  return redirect(OAUTH+'/authorize?'+args,[set]);
}
async function consume(req,url,vault,type){
  const nonce=readCookie(req,FLOW), state=url.searchParams.get('state');
  if(!nonce || !validId(state) || url.searchParams.getAll('state').length!==1)return null;
  const flow=await vault.takeFlow(await digest(nonce));
  return flow && flow.type===type && flow.state===state?flow:null;
}
async function register(code,vault,github,{owner:OWNER}){
  if(await vault.readApp())return redirect('/',[clearFlow]);
  const r=await request(github,API+'/app-manifests/'+encodeURIComponent(code)+'/conversions',{method:'POST'});
  if(!r.ok)return error('GitHub 未能完成应用注册，请从初始设置链接重试。',502);
  const info=await r.json();
  if(info.owner?.id!==OWNER || info.public===true || !info.client_id || !info.client_secret ||
      !/^[a-zA-Z0-9-]+$/.test(info.slug||'') || info.permissions?.contents!=='write' ||
      Object.keys(info.permissions).some(p=>!['contents','metadata'].includes(p)))
    return error('此应用的所有者或权限不符合研笺的配置。',403);
  // The conversion also returns a private key and webhook secret. Do not retain them.
  const ok=await vault.saveApp({clientId:info.client_id,clientSecret:info.client_secret,slug:info.slug});
  return redirect(ok?'/auth/install':'/',[clearFlow]);
}
async function finishLogin(req,code,flow,vault,github,config){
  const {repo:REPO,repoId:REPO_ID,owner:OWNER}=config;
  const CALLBACK=config.origin+'/auth/callback';
  const app=await vault.readApp();
  if(!app)return error('请先完成 GitHub 应用注册。');
  const r=await request(github,OAUTH+'/access_token',{method:'POST',
    headers:{'Accept':'application/json','Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({client_id:app.clientId,client_secret:app.clientSecret,code,
      redirect_uri:CALLBACK,code_verifier:flow.verifier}).toString()});
  if(!r.ok)return error('GitHub 授权暂时不可用，请重新登录。',502);
  const result=await r.json(),token=result.access_token;
  if(!token || result.error)return error('登录授权已经失效，请重新登录。',401);
  const headers={Authorization:'Bearer '+token};
  const identity=await request(github,API+'/user',{headers});
  if(!identity.ok || (await identity.json()).id!==OWNER)return error('此 GitHub 账户没有访问权限。',403);
  const repo=await request(github,API+'/repos/'+REPO,{headers});
  if([403,404].includes(repo.status))return redirect('/auth/install',[clearFlow]);
  if(!repo.ok)return error('暂时无法确认私库权限，请稍后重试。',502);
  const meta=await repo.json();
  if(meta.id!==REPO_ID || !meta.private || meta.full_name!==REPO || meta.permissions?.push===false)
    return error('私库身份、可见性或写入权限不符合要求。',403);
  const ttl=Math.min(28800,Number(result.expires_in??28800));
  if(!Number.isSafeInteger(ttl) || ttl<=0)return error('GitHub 会话无效，请重新登录。');
  const old=readCookie(req,SID);
  if(old)await vault.dropSession(await digest(old));
  const sid=random();
  await vault.createSession(await digest(sid),token,Date.now()+ttl*1000);
  return redirect('/',[cookie(SID,sid,ttl),clearFlow]);
}
export {digest as digestToken};

export async function handleAuth(req,vault,github,config){
  const {origin:ORIGIN,repo}=config;
  const url=new URL(req.url),path=url.pathname;
  if(url.origin!==ORIGIN)return response(null,403);
  const authz=req.headers.get('authorization');
  if(authz!==null&&!path.startsWith('/auth/')){
    const m=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(authz);
    if(!m)return response(JSON.stringify({error:'Invalid Authorization header'}),401,{'Content-Type':'application/json'});
    const id=await digest(m[1]);
    if(typeof vault.readAgentToken==='function'){
      const ag=await vault.readAgentToken(id);
      if(ag){
        if(typeof ag.githubToken!=='string'||!ag.githubToken||typeof ag.agent!=='string'||!/^[a-z0-9][a-z0-9-]{0,23}$/.test(ag.agent))
          return response(JSON.stringify({error:'Invalid or expired Agent token'}),401,{'Content-Type':'application/json'});
        return {bearer:true,agent:true,agentName:ag.agent,bearerId:id,token:ag.githubToken};
      }
    }
    const meta=await vault.readApiToken(id);
    if(!meta||typeof meta.githubToken!=='string'||!meta.githubToken)
      return response(JSON.stringify({error:'Invalid or expired API token'}),401,{'Content-Type':'application/json'});
    return {bearer:true,agent:false,bearerId:id,token:meta.githubToken};
  }
  const sid=readCookie(req,SID);
  if(path==='/auth/logout'){
    if(req.method!=='POST'||req.headers.get('Origin')!==ORIGIN)return response(null,403);
    if(sid)await vault.dropSession(await digest(sid));
    return redirect('/auth/signed-out',[clearSession,clearFlow]);
  }
  if(path.startsWith('/auth/')){
    if(req.method!=='GET')return response(null,405);
    if(path==='/auth/signed-out')return html('logout');
    if(path==='/auth/setup')return startFlow(vault,'register',config);
    if(path==='/auth/install'){
      const app=await vault.readApp();
      return app?html('install',200,{repo,installUrl:installUrl(app)}):html('pending');
    }
    if(path==='/auth/installed'||path==='/auth/login')return startFlow(vault,'login',config);
    if(path==='/auth/registered'||path==='/auth/callback'){
      const registering=path==='/auth/registered';
      const flow=await consume(req,url,vault,registering?'register':'login');
      if(!flow)return error('登录链接已过期或浏览器会话不匹配，请在同一浏览器重试。');
      const code=url.searchParams.get('code');
      if(!code||!/^[-_a-zA-Z0-9.]{1,512}$/.test(code)||url.searchParams.getAll('code').length!==1)
        return error('GitHub 未完成授权。');
      return registering?register(code,vault,github,config):finishLogin(req,code,flow,vault,github,config);
    }
    return response(null,404);
  }
  const token=sid?await vault.readSession(await digest(sid)):null;
  if(token)return {token};
  if(path==='/' && req.method==='GET')return html((await vault.readApp())?'login':'pending',200,{},sid?[clearSession]:[]);
  return response(JSON.stringify({error:'Sign in required'}),401,{'Content-Type':'application/json'},sid?[clearSession]:[]);
}
