const base='([0-9]{4}-[0-9]{2}-[0-9]{2})-(daily|weekly|start|agent-[a-z0-9][a-z0-9-]{0,23})'
export const reportPath=new RegExp('^inbox/'+base+'[.]json$')
export const marker=new RegExp('^AUTO-'+base+'-(?:[1-9][0-9]?|[a-f0-9]{16})$')
export const reportLimit=24576
export const categories=['论文','开源','研究','新闻','兴趣','博客']
export const keys = (v, keys) => v && typeof v==='object' && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v,k));
const subset = (v, allowed, required) => v && typeof v==='object' && !Array.isArray(v)
  && Object.keys(v).every(k => allowed.includes(k)) && required.every(k => Object.hasOwn(v,k));
const str = (s, n) => typeof s === 'string' && s.length <= n;
const sourceRe = /^[a-z0-9][a-z0-9-]{0,23}$/;
const aboutRe = /^[A-Za-z0-9_-]{1,64}$/;
export function validURL(s) {
  if (s==='') return true;
  if (!str(s,2048) || !s.startsWith('https://')) return false;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch { return false; }
}
const label=(x,n)=>str(x,n)&&x.trim().length>0
export function validIsoDate(s){
  if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false
  const d=new Date(s)
  return Number.isFinite(+d)&&d.toISOString().slice(0,10)===s
}
export function validateReport(r,path){
 const m=typeof path==='string'&&reportPath.exec(path)
 if(!m||!r||typeof r!=='object'||Array.isArray(r)||r.date!==m[1]||r.task!==m[2])return false
 const topKeys=['task','date','items']
 if(r.task.startsWith('agent-')){
  if(!subset(r,[...topKeys,'source'],topKeys))return false
  if(r.source!==undefined&&(typeof r.source!=='string'||!sourceRe.test(r.source)))return false
 }else if(!keys(r,topKeys))return false
 if(!validIsoDate(r.date))return false
 if(!Array.isArray(r.items)||r.items.length>8)return false
 for(const x of r.items){
  if(!subset(x,['title','category','url','topic','body','about'],['title','category','url','topic','body']))return false
  if(x.about!==undefined&&(typeof x.about!=='string'||!aboutRe.test(x.about)))return false
  if(!(categories.includes(x.category)&&label(x.title,240)&&label(x.topic,80)&&label(x.body,12000)&&validURL(x.url)))return false
 }
 return new TextEncoder().encode(JSON.stringify(r)).length<=reportLimit
}
export async function candidateId(r,x){
 // Legacy tuple kept byte-identical for existing items so aliases.json mappings never break.
 const tuple=x.about!==undefined
  ?[r.date,r.task,x.category,x.url,x.title,x.topic,x.body,x.about]
  :[r.date,r.task,x.category,x.url,x.title,x.topic,x.body]
 const raw=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(tuple)))
 return 'AUTO-'+r.date+'-'+r.task+'-'+Array.from(new Uint8Array(raw,0,8),v=>v.toString(16).padStart(2,'0')).join('')
}
