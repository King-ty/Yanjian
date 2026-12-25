// Compatibility re-export shell: single source of truth lives in lib/domain/records.ts.
export * from '../../lib/domain/records.ts';
import { validDesk, sameEntry, preview, viewOf, indexText, stateText, recordPath, formatRecord } from '../../lib/domain/records.ts';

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
