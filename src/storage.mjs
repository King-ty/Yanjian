import {changeSet,indexText,readIndex,recordPath,parseRecord,preview,sameEntry,stateText} from './records.mjs'
import {keys,validURL} from './reports.mjs'
import {listTreeDir} from './git-trees.mjs'

export class StorageError extends Error {
 constructor(status){super('Storage request failed');this.status=status}
}
export const shaOK=x=>typeof x==='string'&&/^[0-9a-f]{40}$/.test(x)
export const maxIndex=4*1024*1024
const conflict=()=>{throw new StorageError(409)}
export function repository(github,headers,config){
 const {api,branch}=config
 async function call(path,body,method=body?'POST':'GET',raw=false){
  const options={method,redirect:'manual',cache:'no-store',headers:{...headers}}
  if(body){options.headers['Content-Type']='application/json';options.body=JSON.stringify(body)}
  if(raw)options.headers.Accept='application/vnd.github.raw+json'
  const r=await github(api+path,options)
  if(!r.ok)throw new StorageError([401,409,422].includes(r.status)?(r.status===401?401:409):502)
  if(!raw)return r.json()
  if(Number(r.headers.get('content-length'))>maxIndex)throw new StorageError(413)
  const bytes=await r.arrayBuffer()
  if(bytes.byteLength>maxIndex)throw new StorageError(413)
  return new TextDecoder('utf-8',{fatal:true}).decode(bytes)
 }
 async function head(){
  const result=await call('/git/ref/heads/'+branch)
  if(!shaOK(result.object?.sha))throw new StorageError(502)
  return result.object.sha
 }
 function raw(path,ref){
  return call('/contents/'+path+'?ref='+ref,undefined,'GET',true)
 }
 async function snapshot(rev){
  const sha=rev||await head()
  if(!shaOK(sha))throw new StorageError(400)
  const index=readIndex(JSON.parse(await raw('data/desk.json',sha)))
  return {sha,...index}
 }
 async function original(summary,rev){
  const full=parseRecord(await raw(recordPath(summary),rev))
  if(!sameEntry(preview(full),summary))conflict()
  return full
 }
 async function detail(id,rev){
  if(!shaOK(rev)||rev!==await head())conflict()
  const {data}=await snapshot(rev)
  const summary=data.entries.find(e=>e.id===id)
  if(!summary)throw new StorageError(404)
  return {entry:await original(summary,rev)}
 }
 async function commitChange(parent,current,next,changedId){
  let change
  try{change=changeSet(current,next,changedId)}catch{throw new StorageError(400)}
  const {files,view,record}=change
  if(new TextEncoder().encode(indexText(view)).length>maxIndex)throw new StorageError(413)
  const meta=await call('')
  if(meta.private!==true||meta.id!==config.repoId||meta.full_name!==config.repo||meta.archived)throw new StorageError(403)
  const commitInfo=await call('/git/commits/'+parent)
  const treeSha=commitInfo.tree?.sha
  if(!shaOK(treeSha))throw new StorageError(502)
  const getTree=async ref=>{
   const t=await call('/git/trees/'+ref)
   if(!t||t.truncated!==false||!Array.isArray(t.tree))throw new StorageError(502)
   return t
  }
  const dirEntries=async dir=>{
   try{return await listTreeDir(getTree,treeSha,dir)}
   catch(e){throw new StorageError(e instanceof StorageError?e.status:(e?.status||502))}
  }
  const dataEntries=await dirEntries('data')
  const isRegular=e=>!!e&&e.type==='blob'&&e.mode==='100644'&&shaOK(e.sha)
  const hasDataFile=name=>isRegular(dataEntries.find(x=>x.fullPath==='data/'+name))
  if(!hasDataFile('state.json')||!hasDataFile('desk.json'))conflict()
  const state=JSON.parse(await raw('data/state.json',parent))
  if(!keys(state,Object.keys(JSON.parse(stateText(current.data))))||
    JSON.stringify(state.order)!==JSON.stringify(current.data.entries.map(e=>e.id))||
    state.version!==1||JSON.stringify(state.dismissed)!==JSON.stringify(current.data.dismissed))conflict()
  if(record){
   const old=current.data.entries.find(e=>e.id===record.id), path=recordPath(record)
   const kindEntries=await dirEntries('records/'+record.kind)
   const fileEntry=kindEntries.find(x=>x.fullPath===path)
   const regularFile=isRegular(fileEntry)
   if(old){
    if(!regularFile)conflict()
    await original(old,parent)
   }else if(fileEntry)conflict()
  }
  const staged=await call('/git/trees',{base_tree:treeSha,tree:Object.entries(files).map(([path,content])=>
    ({path,mode:'100644',type:'blob',content}))})
  if(!shaOK(staged.sha))throw new StorageError(502)
  const commit=await call('/git/commits',{message:'Save research records and index',tree:staged.sha,parents:[parent]})
  if(!shaOK(commit.sha))throw new StorageError(502)
  const updated=await call('/git/refs/heads/'+branch,{sha:commit.sha,force:false},'PATCH')
  if(updated.object?.sha!==commit.sha)throw new StorageError(502)
  return {sha:commit.sha,...view}
 }
 async function save(input){
  // The snapshot revision is the commit, never a mutable ref. A later change
  // can only abort the non-force ref update, never overwrite a scheduled job.
  const parent=await head()
  if(input.sha!==parent)conflict()
  const current=await snapshot(parent)
  return commitChange(parent,current,input.data,input.changedId)
 }
 async function applyChange(input){
  const parent=await head()
  if(input.sha!==parent)conflict()
  const current=await snapshot(parent)
  const plan=await input.build(current)
  if(!plan)return {sha:current.sha,...current,unchanged:true}
  const saved=await commitChange(parent,current,plan.next,plan.changedId??null)
  return {...saved,unchanged:false}
 }
 async function schedule(){
  const result=JSON.parse(await raw('config/tasks.json',branch)), safe={}
  if(typeof result?.period==='string')safe.period=result.period.slice(0,120)
  for(const name of ['daily','weekly']){
   const task=result?.[name]
   if(!task)continue
   const {label,title,summary,url}=task
   if([label,title,summary].every(v=>typeof v==='string'&&v.length<=500)){
    safe[name]={label,title,summary,url:validURL(url)?url:''}
   }
  }
  return safe
 }
 return {snapshot,detail,save,schedule,applyChange,head}
}
