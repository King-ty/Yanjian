import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {readFileSync,mkdtempSync,rmSync,mkdirSync,writeFileSync,unlinkSync} from 'node:fs'
import {parseRecord,formatRecord,recordPath} from '../../legacy/src/records.mjs'
import {candidateId} from '../../legacy/src/reports.mjs'
const bin=fileURLToPath(new URL('../../scripts/library.mjs',import.meta.url))
const note={id:'one',kind:'note',title:'"hello": x\n## 😀',topic:'one',url:'',starred:true,updatedAt:'2026-02-02T13:22:00Z',links:[],body:'\n---\r\n\n# note\n\n测试\n'}
function storage(t){
 const root=mkdtempSync(join(tmpdir(),'yanjian-'))
 t.after(()=>rmSync(root,{recursive:true,force:true}))
 const path=name=>join(root,'copy',name)
 const save=(name,data)=>{mkdirSync(join(path(name),'..'),{recursive:true});writeFileSync(path(name),typeof data==='string'?data:JSON.stringify(data))}
 const read=name=>readFileSync(path(name),'utf8')
 const run=(cmd,ok=true)=>{
   const result=spawnSync(process.execPath,[bin,cmd,path('')],{encoding:'utf8'})
   assert.equal(result.status===0,ok,result.stderr)
   return ok&&JSON.parse(result.stdout)
 }
 return {read,run,save,path}
}
test('front matter preserves body, Unicode, embedded separators and structured fields',()=>{
 const source=formatRecord(note)
 assert.deepEqual(parseRecord(source),note)
 assert.throws(()=>parseRecord(source.replace('id:','id: "dup"\nid:')))
 assert.throws(()=>parseRecord(source.replace('id:', 'constructor:')))
 assert.throws(()=>recordPath({...note,id:'../bad'}))
})
test('migration preserves v1 bytes, order and legacy review identity on repeated runs',async t=>{
 const {read,run,save}=storage(t)
 const report={date:'2026-02-02',task:'daily',items:[{title:'A',topic:'B',body:'C',category:'博客',url:''}]}
 const old='AUTO-2026-02-02-daily-1'
 const legacy=JSON.stringify({version:1,entries:[note],dismissed:[old]},null,2)
 save('data/desk.json',legacy)
 save('inbox/2026-02-02-daily.json',report)
 for(const command of ['migrate','migrate','verify']){
   assert.equal(run(command).verified,true)
   assert.equal(read('data/desk.json'),legacy)
   assert.deepEqual(parseRecord(read(recordPath(note))),note)
   assert.equal(JSON.parse(read('data/aliases.json'))[await candidateId(report,report.items[0])],old)
 }
})
test('rebuild derives previews from Markdown and fails closed on missing records',t=>{
 const {save,read,run,path}=storage(t)
 run('init')
 const long={...note,body:'a'.repeat(511)+'😀'.repeat(40)}
 save(recordPath(long),formatRecord(long))
 run('verify',false)
 run('rebuild')
 run('verify')
 const index=JSON.parse(read('data/desk.json'))
 assert.deepEqual(index.partial,[long.id])
 assert.equal(index.entries[0].body.length,511)
 assert.equal(parseRecord(read(recordPath(long))).body,long.body)
 unlinkSync(path(recordPath(long)))
 run('rebuild',false)
 assert.deepEqual(JSON.parse(read('data/desk.json')),index)
})
