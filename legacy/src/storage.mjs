import {changeSet,indexText,readIndex,recordPath,parseRecord,preview,sameEntry,stateText} from './records.mjs'
import {keys,validURL,reportPath} from './reports.mjs'
import {listTreeDir} from './git-trees.mjs'
import {FEEDBACK_PATH,validFeedback} from './feedback.mjs'
import {INTEGRATIONS_PATH,validIntegrationsData} from './integrations.mjs'

export class StorageError extends Error {
 constructor(status){super('Storage request failed');this.status=status}
}
export const shaOK=x=>typeof x==='string'&&/^[0-9a-f]{40}$/.test(x)
export const maxIndex=4*1024*1024
const agentCreatePath=/^inbox\/\d{4}-\d{2}-\d{2}-agent-[a-z0-9][a-z0-9-]{0,23}\.json$/
const readAllowed=p=>p===FEEDBACK_PATH||p===INTEGRATIONS_PATH||p==='interests.md'
const conflict=()=>{throw new StorageError(409)}

function toBase64Utf8(text){
 const bytes=new TextEncoder().encode(text)
 let bin=''
 for(let i=0;i<bytes.length;i+=0x8000)bin+=String.fromCharCode(...bytes.subarray(i,i+0x8000))
 return btoa(bin)
}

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
 // Reads optional metadata files; returns null when the file does not exist (404).
 // Fails closed on other HTTP errors, invalid UTF-8, or oversize content.
 async function readRawAt(path,ref,limit=1024*1024){
  if(!readAllowed(path)||!shaOK(ref))throw new StorageError(400)
  const r=await github(api+'/contents/'+path+'?ref='+ref,{
   method:'GET',redirect:'manual',cache:'no-store',
   headers:{...headers,Accept:'application/vnd.github.raw+json'},
  })
  if(r.status===404)return null
  if(!r.ok)throw new StorageError(r.status===401?401:502)
  const bytes=await r.arrayBuffer()
  if(bytes.byteLength>limit)throw new StorageError(413)
  return new TextDecoder('utf-8',{fatal:true}).decode(bytes)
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
 function validateExtraFiles(extraFiles){
  const clean={}
  for(const [path,text] of Object.entries(extraFiles||{})){
   if(path!==FEEDBACK_PATH&&path!==INTEGRATIONS_PATH)throw new StorageError(400)
   if(typeof text!=='string'||new TextEncoder().encode(text).length>1024*1024)throw new StorageError(413)
   let parsed
   try{parsed=JSON.parse(text)}catch{throw new StorageError(400)}
   if(path===FEEDBACK_PATH&&!validFeedback(parsed))throw new StorageError(400)
   if(path===INTEGRATIONS_PATH&&!validIntegrationsData(parsed))throw new StorageError(400)
   clean[path]=text
  }
  return clean
 }
 async function commitChange(parent,current,next,changedId,extraFiles={}){
  const extra=validateExtraFiles(extraFiles)
  let change
  try{change=changeSet(current,next,changedId)}catch{throw new StorageError(400)}
  const {view,record}=change
  const files={...change.files,...extra}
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
  for(const path of Object.keys(extra)){
   const existing=dataEntries.find(x=>x.fullPath===path)
   if(existing&&!isRegular(existing))conflict()
  }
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
  if(!plan||plan.unchanged)return {sha:current.sha,...current,unchanged:true,meta:plan?.meta||null}
  const saved=await commitChange(parent,current,plan.next,plan.changedId??null,plan.extraFiles||{})
  return {...saved,unchanged:false,meta:plan.meta||null}
 }
 // Create-only atomic candidate report creation for HTTP agent submissions.
 // Mirrors CLI githubStore: PUT /contents without sha refuses overwrites (422 -> false).
 async function createInboxFile(path,contentText){
  if(typeof path!=='string'||!agentCreatePath.test(path)||!reportPath.test(path))throw new StorageError(400)
  const meta=await call('')
  if(meta.private!==true||meta.id!==config.repoId||meta.full_name!==config.repo||meta.archived)throw new StorageError(403)
  try{
   await call('/contents/'+path,{message:'Submit Yanjian candidate '+path,branch,content:toBase64Utf8(contentText)},'PUT')
   return true
  }catch(e){
   if(e instanceof StorageError&&e.status===409)return false
   throw e
  }
 }
 // Read-back a file at branch HEAD via contents raw for verification.
 async function readBranchFile(path,limit=1024*1024){
  const sha=await head()
  const r=await github(api+'/contents/'+path+'?ref='+sha,{
   method:'GET',redirect:'manual',cache:'no-store',headers:{...headers,Accept:'application/vnd.github.raw+json'},
  })
  if(r.status===404)return null
  if(!r.ok)throw new StorageError(502)
  const buf=await r.arrayBuffer()
  if(buf.byteLength>limit)throw new StorageError(413)
  return new TextDecoder('utf-8',{fatal:true}).decode(buf)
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
 return {snapshot,detail,save,schedule,applyChange,head,readRawAt,createInboxFile,readBranchFile}
}
