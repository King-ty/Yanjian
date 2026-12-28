#!/usr/bin/env node
// Local checkout only. Never pushes and never deletes records.
import {readFileSync,writeFileSync,mkdirSync,existsSync,readdirSync,lstatSync,renameSync} from 'node:fs'
import {resolve,join,dirname} from 'node:path'
import {randomUUID} from 'node:crypto'
import {isDeepStrictEqual as equal} from 'node:util'
import {formatRecord,parseRecord,recordPath,indexText,stateText,viewOf,readIndex,validDesk} from '../lib/domain/records.ts'
import {verifyIndexParts,buildLibraryIndex} from '../lib/domain/index-format.ts'
import {buildDiscussionIndex,discussionParts,DISCUSSIONS_PATH} from '../lib/domain/discussion-index.ts'
import {gitBlobSha} from '../lib/sync/git-sha.ts'
import {workspaceReportPaths} from '../lib/domain/report-files.ts'
import {validateReport,candidateId,reportPath,marker,inboxDirectory} from '../lib/domain/reports.ts'

const [cmd,dir,...args]=process.argv.slice(2)
if(!dir||args.length||!['init','migrate','rebuild','verify'].includes(cmd)){
 console.error('Usage: node scripts/library.mjs init|migrate|rebuild|verify DATA_DIRECTORY');process.exit(2)
}
const root=resolve(dir)
function file(path){
 let p=root
 for(const token of ['',...path.split('/')]){
  if(token==='..')throw Error('Invalid path')
  p=join(p,token)
  try{if(lstatSync(p).isSymbolicLink())throw Error('Symlink blocked')}catch(e){if(e.code!=='ENOENT')throw e}
 }
 return p
}
const read=p=>readFileSync(file(p),'utf8')
const json=p=>JSON.parse(read(p))
const files=p=>existsSync(file(p))?readdirSync(file(p)).sort():[]
function save(path,value,replace=false){
 const p=file(path)
 mkdirSync(dirname(p),{recursive:true})
 if(!replace){
  if(existsSync(p)&&read(path)===value)return
  writeFileSync(p,value,{flag:'wx',mode:0o600});return
 }
 const tmp=p+'.'+randomUUID()
 writeFileSync(tmp,value,{flag:'wx',mode:0o600});renameSync(tmp,p)
}
if(cmd==='init'){
 if(existsSync(root))throw Error('Choose a new directory for init')
 save('data/desk.json','{"version":1,"entries":[]}\n')
 save('interests.md','# Reading interests\n')
 save('config/tasks.json','{}\n')
}
const idx='data/desk.json',state='data/state.json',aliases='data/aliases.json'
const byPath={},rawReports=new Map()
function visitReports(dir){
 for(const name of files(dir)){
  const p=dir+'/'+name
  if(inboxDirectory(p)&&lstatSync(file(p)).isDirectory()){visitReports(p);continue}
  if(!reportPath.test(p))continue
  const raw=read(p),r=JSON.parse(raw)
  if(cmd==='rebuild')rawReports.set(p,raw)
  if(!validateReport(r,p))throw Error('Invalid report '+p)
  byPath[p]=r
 }
}
visitReports('inbox')
const reports=workspaceReportPaths(byPath).map(p=>byPath[p])
if((cmd==='migrate'||cmd==='init')&&!existsSync(file(state))){
 const desk=json(idx)
 if(!validDesk(desk)||files('records').length)throw Error('Migrate only a v1 dataset without existing records')
 const map={}
 for(const r of reports){
  if(r.task.startsWith('agent-'))continue
  for(const [n,item] of r.items.entries()){
   const k=await candidateId(r,item)
   if(map[k])throw Error('Duplicate item, resolve before migration')
   map[k]='AUTO-'+r.date+'-'+r.task+'-'+(n+1)
  }
 }
 const view=viewOf(desk)
 for(const entry of desk.entries){
  const md=formatRecord(entry)
  if(!equal(parseRecord(md),entry))throw Error('Round trip failed')
  save(recordPath(entry),md)
 }
 save(aliases,JSON.stringify(map,null,2)+'\n')
 save(state,stateText(desk))
 if(!equal(json(idx),JSON.parse(indexText(view))))save(idx,indexText(view),true)
}
const s=json(state), map=json(aliases)
if(!Array.isArray(s.order)||new Set(s.order).size!==s.order.length||
 Object.keys(s).some(k=>!['order','dismissed','version'].includes(k))||s.version!==1||
 !map||Array.isArray(map)||typeof map!=='object'||Object.entries(map).some(([a,b])=>!marker.test(a)||!marker.test(b)))throw Error('Bad state or aliases')
const entries=new Map()
for(const kind of files('records')){
 for(const name of files('records/'+kind)){
  if(!name.endsWith('.md'))continue
  const p='records/'+kind+'/'+name,e=parseRecord(read(p))
  if(p!==recordPath(e)||entries.has(e.id))throw Error('Duplicate or misplaced record '+p)
  entries.set(e.id,e)
 }
}
const known=new Set(s.order)
const order=[...s.order,...[...entries.keys()].filter(k=>!known.has(k)).sort()]
const full={version:1,entries:order.map(id=>entries.get(id))}
if(s.dismissed!==undefined)full.dismissed=s.dismissed
if(!validDesk(full))throw Error('Missing, invalid or dangling records')
const view=viewOf(full)
const current=existsSync(file(idx))?read(idx):null
let sharded=false
try{sharded=JSON.parse(current)?.version===2}catch{if(cmd!=='rebuild')throw Error('Invalid index')}
if(cmd==='rebuild'){
 // Publish the header last. Preserve any legacy embedded dismissals until
 // the owner has moved them to the monthly decisions format.
 const hasCatalog=existsSync(file(DISCUSSIONS_PATH))
 const previousCatalog=hasCatalog?read(DISCUSSIONS_PATH):null
 if(hasCatalog)await discussionParts(previousCatalog)
 const blobs=new Map()
 for(const [path,text] of rawReports)blobs.set(path,await gitBlobSha(text))
 const discussion=blobs.size||hasCatalog?await buildDiscussionIndex(byPath,blobs,{}):new Map()
 for(const [path,text] of rawReports)if(read(path)!==text)throw Error('Report changed during rebuild')
 const outputs=full.dismissed?.length?new Map([[idx,indexText(view)]]):await buildLibraryIndex(view,sharded)
 for(const [p,text] of outputs)if(p!==idx&&(!existsSync(file(p))||read(p)!==text))save(p,text,true)
 save(state,stateText(full),true)
 save(idx,outputs.get(idx),true)
 // Offline checkouts have no verified remote tree IDs. Leave them out.
 for(const [p,text] of discussion)if(p!==DISCUSSIONS_PATH)save(p,text)
 if(discussion.size){
  const before=existsSync(file(DISCUSSIONS_PATH))?read(DISCUSSIONS_PATH):null
  if(before!==previousCatalog)throw Error('Discussion index changed during rebuild')
  save(DISCUSSIONS_PATH,discussion.get(DISCUSSIONS_PATH),hasCatalog)
 }
}
if(!equal(s.order,order)&&cmd!=='rebuild')throw Error('Index drift: rebuild after checking Markdown changes')
if(json(idx).version===2)await verifyIndexParts(read(idx),full,async(p,limit)=>{
 if(!existsSync(file(p))||lstatSync(file(p)).size>limit)return null
 return read(p)
})
else{
 if(!equal(json(idx),JSON.parse(indexText(view))))throw Error('Index drift: rebuild after checking Markdown changes')
 readIndex(json(idx))
}
console.log(JSON.stringify({operation:cmd,records:order.length,reports:reports.length,aliases:Object.keys(map).length,verified:true}))
