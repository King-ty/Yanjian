import {candidateId,reportPath,reportLimit,marker,validateReport} from './reports.mjs'
const sha=s=>typeof s==='string'&&/^[0-9a-f]{40}$/.test(s)
const regular=f=>f.type==='blob'&&f.mode==='100644'&&sha(f.sha)
const decoder=new TextDecoder('utf8',{fatal:true})
function decode(file,blob,max){
 if(blob?.sha!==file.sha||blob.encoding!=='base64'||typeof blob.content!=='string'||blob.content.length>max*1.6||blob.size>max)throw Error('Invalid blob')
 const raw=atob(blob.content)
 if(raw.length>max)throw Error('Blob too large')
 const bytes=new Uint8Array(raw.length)
 for(let n=0;n<bytes.length;n++)bytes[n]=raw.charCodeAt(n)
 return JSON.parse(decoder.decode(bytes))
}
export async function listInbox(github,headers,config,url,send,fail){
 const read=path=>github(config.api+'/git/'+path,{headers,redirect:'manual',cache:'no-store'})
 const denied=status=>status===401?fail(401,'Session expired'):fail(502,'Could not read the inbox')
 const q=(url.searchParams.get('q')||'').trim().toLowerCase()
 const cursor=url.searchParams.get('cursor')||''
 const limit=Number(url.searchParams.get('limit')??8)
 if(!Number.isInteger(limit)||limit<1||limit>12||q.length>80||cursor&&!reportPath.test(cursor))return fail(400,'Invalid page')
 // A path cursor stays stable when newer reports arrive on main.
 const r=await read('trees/'+config.branch+'?recursive=1')
 if(!r.ok)return denied(r.status)
 const snapshot=await r.json()
 if(snapshot.truncated!==false||!Array.isArray(snapshot.tree))return denied(502)
 const files=snapshot.tree.filter(f=>regular(f)&&reportPath.test(f.path)).sort((a,b)=>a.path>b.path?-1:a.path<b.path?1:0)
 const rest=cursor?files.filter(f=>f.path<cursor):files
 const selected=rest.slice(0,limit)
 const aliasFile=snapshot.tree.find(f=>f.path==='data/aliases.json')
 let aliases={}
 if(aliasFile){
  if(!regular(aliasFile))return denied(502)
  const a=await read('blobs/'+aliasFile.sha)
  if(!a.ok)return denied(a.status)
  aliases=decode(aliasFile,await a.json(),1024*1024)
  if(!aliases||Array.isArray(aliases)||typeof aliases!=='object')return denied(502)
 }
 const reports=[]
 let skipped=0
 for(let i=0;i<selected.length;i+=4){
  const batch=await Promise.all(selected.slice(i,i+4).map(async file=>{
   if(!Number.isSafeInteger(file.size)||file.size<1||file.size>reportLimit)return {skip:true}
   const res=await read('blobs/'+file.sha)
   if(!res.ok)return {error:res.status}
   const blob=await res.json()
   let r
   try{r=decode(file,blob,reportLimit)}catch{return {skip:true}}
   if(!validateReport(r,file.path))return {skip:true}
   const items=[]
   for(const x of r.items){
    if(q&&![r.date,r.task,...Object.values(x)].join(' ').toLowerCase().includes(q))continue
    const key=await candidateId(r,x)
    const id=aliases[key]??key
    if(!marker.test(id)||!id.startsWith('AUTO-'+r.date+'-'+r.task+'-'))return {skip:true}
    items.push({...x,id})
   }
   return q&&!items.length?{}:{report:{...r,items}}
  }))
  for(const {error,report,skip} of batch){
   if(error)return denied(error)
   if(skip)skipped++
   if(report)reports.push(report)
  }
 }
 return send(200,{reports,skipped,total:files.length,nextCursor:rest.length>limit?selected.at(-1).path:null})
}
