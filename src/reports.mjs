const base='([0-9]{4}-[0-9]{2}-[0-9]{2})-(daily|weekly|start|agent-[a-z0-9][a-z0-9-]{0,23})'
export const reportPath=new RegExp('^inbox/'+base+'[.]json$')
export const marker=new RegExp('^AUTO-'+base+'-(?:[1-9][0-9]?|[a-f0-9]{16})$')
export const reportLimit=24576
export const categories=['论文','开源','研究','新闻','兴趣','博客']
export const keys = (v, keys) => v && typeof v==='object' && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v,k));
const str = (s, n) => typeof s === 'string' && s.length <= n;
export function validURL(s) {
  if (s==='') return true;
  if (!str(s,2048) || !s.startsWith('https://')) return false;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch { return false; }
}
const label=(x,n)=>str(x,n)&&x.trim().length>0
export function validateReport(r,path){
 const m=typeof path==='string'&&reportPath.exec(path)
 if(!m||!keys(r,['task','date','items'])||r.date!==m[1]||r.task!==m[2])return false
 const d=new Date(r.date)
 if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==r.date)return false
 return Array.isArray(r.items)&&r.items.length<=8&&r.items.every(x=>keys(x,['title','category','url','topic','body'])&&categories.includes(x.category)&&label(x.title,240)&&label(x.topic,80)&&label(x.body,12000)&&validURL(x.url))&&new TextEncoder().encode(JSON.stringify(r)).length<=reportLimit
}
export async function candidateId(r,x){
 const raw=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([r.date,r.task,x.category,x.url,x.title,x.topic,x.body])))
 return 'AUTO-'+r.date+'-'+r.task+'-'+Array.from(new Uint8Array(raw,0,8),v=>v.toString(16).padStart(2,'0')).join('')
}
