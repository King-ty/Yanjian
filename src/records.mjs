import {keys,validURL,marker} from './reports.mjs'
export const idOK=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(x)
const meta=['id','kind','title','topic','url','starred','updatedAt','links']
const str=(s,n)=>typeof s==='string'&&s.length<=n
export function validRecord(e){
 return keys(e,[...meta,'body'])&&idOK(e.id)&&['question','paper','idea','note'].includes(e.kind)&&
  str(e.title,240)&&!!e.title.trim()&&str(e.topic,80)&&str(e.body,30000)&&validURL(e.url)&&typeof e.starred==='boolean'&&
  str(e.updatedAt,40)&&/^\d{4}-\d\d-\d\dT/.test(e.updatedAt)&&Number.isFinite(Date.parse(e.updatedAt))&&
  Array.isArray(e.links)&&e.links.length<=32&&e.links.every(idOK)&&new Set(e.links).size===e.links.length&&!e.links.includes(e.id)
}
export function formatRecord(entry){
 if(!validRecord(entry))throw Error('Invalid entry')
 return '---\n'+meta.map(k=>k+': '+JSON.stringify(entry[k])).join('\n')+'\n---\n'+entry.body
}
export function parseRecord(md){
 const match=/^---\r?\n([\s\S]+?)\r?\n---\r?\n/.exec(md)
 if(!match)throw Error('Missing front matter')
 const e={}
 for(const line of match[1].split(/\r?\n/)){
  const k=line.split(':')[0]
  if(!meta.includes(k)||Object.hasOwn(e,k))throw Error('Unknown or duplicate key')
  e[k]=JSON.parse(line.slice(k.length+1))
 }
 e.body=md.slice(match[0].length)
 if(!validRecord(e))throw Error('Invalid Markdown metadata')
 return e
}
export function recordPath(e){
 if(!validRecord(e))throw Error('Invalid entry')
 return 'records/'+e.kind+'/'+e.id+'.md'
}
export const validDismissals=ids=>Array.isArray(ids)&&ids.length<=50000&&
  new Set(ids).size===ids.length&&ids.every(x=>typeof x==='string'&&marker.test(x))
export function validDesk(d){
 if(!keys(d,['version','entries'])&&!(keys(d,['version','entries','dismissed'])&&validDismissals(d.dismissed)))return false
 if(d.version!==1||!Array.isArray(d.entries)||d.entries.length>30000)return false
 const ids=new Set(),questions=new Set()
 for(const e of d.entries){
  if(!validRecord(e)||ids.has(e.id.toLowerCase()))return false
  ids.add(e.id.toLowerCase())
  if(e.kind==='question')questions.add(e.id)
 }
 return d.entries.every(e=>e.links.every(id=>questions.has(id)))
}
export const preview=e=>e.body.length<=512?e:{...e,body:e.body.slice(0,512).replace(/[\uD800-\uDBFF]$/,'')}
export function readIndex(d){
 const {partial=[],...data}=d
 if(!validDesk(data)||!Array.isArray(partial)||new Set(partial).size!==partial.length)throw Error('Bad index')
 const ids=new Set(data.entries.map(e=>e.id))
 if(!partial.every(id=>ids.has(id)))throw Error('Unknown partial entry')
 return {data,partial}
}
export const sameEntry=(a,b)=>meta.concat('body').every(k=>JSON.stringify(a[k])===JSON.stringify(b[k]))
export function searchIndexEntries(desk, query='', offset=0, limit=10){
  const needle=String(query||'').trim().toLowerCase()
  const partial=new Set(desk.partial||[])
  const entries=desk.entries||[]
  const hits=needle?entries.filter(e=>[e.id,e.kind,e.title,e.topic,e.url,e.body,...e.links].some(v=>v.toLowerCase().includes(needle))):entries
  const items=hits.slice(offset,offset+limit).map(({id,kind,title,topic,updatedAt,starred})=>
    ({id,kind,title,topic,updatedAt,starred,partial:partial.has(id)}))
  return {scope:'index',total:hits.length,items,next:offset+items.length<hits.length?offset+items.length:null}
}
export function viewOf(desk,keepPartial=[]){
 if(!validDesk(desk))throw Error('Invalid data')
 const keep=new Set(keepPartial), partial=[]
 const entries=desk.entries.map(e=>{
  const short=preview(e)
  if(short!==e||keep.has(e.id))partial.push(e.id)
  return short
 })
 const data={...desk,entries}
 return {data,partial}
}
export const indexText=({data,partial})=>JSON.stringify(partial.length?{...data,partial}:data)+'\n'
export function stateText(desk){
 const {entries,...state}=desk
 return JSON.stringify({...state,order:entries.map(e=>e.id)})+'\n'
}
// At most one record per change, or a change to review status only.
// Unrelated items and their full Markdown bodies remain untouched.
export function changeSet(current,next,changedId){
 if(!validDesk(next))throw Error('Invalid update')
 const old=current.data.entries
 if(next.entries.length<old.length||next.entries.length>old.length+1)throw Error('Invalid entry count')
 const delta=[]
 for(const [i,e] of next.entries.entries()){
  if(old[i]&&(old[i].id!==e.id||old[i].kind!==e.kind))throw Error('Entry identity changed')
  if(!old[i]||!sameEntry(old[i],e))delta.push(e)
 }
 if(delta.length>1)throw Error('Only one entry per change')
 const record=delta[0]
 if(changedId!=null&&changedId!==record?.id)throw Error('Unexpected edit')
 if(record&&current.partial.includes(record.id)&&(!changedId||old.find(e=>e.id===changedId).body===record.body))
  throw Error('Cannot save a preview as the full record')
 const view=viewOf(next,current.partial.filter(id=>id!==record?.id))
 const files={'data/desk.json':indexText(view),'data/state.json':stateText(next)}
 if(record)files[recordPath(record)]=formatRecord(record)
 return {files,view,record}
}
