import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'

const script = fileURLToPath(new URL('../../scripts/backup.mjs', import.meta.url))
const files = {
  'interests.md':'# 示例兴趣\n',
  'README.md':'# Fictional desk\n',
  'data/desk.json':'{"version":1,"entries":[]}',
  'data/index.json':'{"version":2}',
  'records/note/NOTE-alpha.md':'---\r\nid: NOTE-alpha\r\n---\r\n草稿 🧩\r\n',
  'config/tasks.json':'{}',
  '.checks/input.json':'{"sample":1}',
  'inbox/2025-01-01-daily.json':'{"items":[]}'
}

function fixture(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'offline-backup-'))
  t.after(() => fs.rmSync(root, {recursive:true,force:true}))
  const loc = name => path.join(root,name)
  const write = (name,data) => {
    fs.mkdirSync(path.dirname(loc(name)),{recursive:true})
    fs.writeFileSync(loc(name),data)
  }
  const read = name => fs.readFileSync(loc(name),'utf8')
  for (const [name,data] of Object.entries(files)) write('source/' + name, data)
  const run = (...args) => spawnSync(process.execPath,[script,...args],{cwd:root,encoding:'utf8'})
  const ok = (...args) => {
    const result = run(...args)
    assert.equal(result.status,0,result.stderr)
    return JSON.parse(result.stdout)
  }
  const fail = (...args) => {
    const result = run(...args)
    assert.equal(result.status,1)
    assert.equal(fs.readdirSync(root).some(x=>x.startsWith('.yanjian-stage-')),false)
    return result.stderr
  }
  const create = () => ok('create','source','copy.json')
  return {loc,write,read,ok,fail,create}
}

test('offline backup retains byte-for-byte data and excludes unrelated files', t => {
  const f=fixture(t)
  for (const excluded of ['.env','.git/config','src/test.js','data/nested/.git/config','data/api_key.json',
                          'config/secret.json','config/auth.json','records/snippet.js','records/private.pem']) {
    f.write('source/'+excluded,'excluded')
  }
  const backup=f.create()
  assert.equal(backup.files,Object.keys(files).length)
  assert.equal(f.ok('verify','copy.json').sha256,backup.sha256)
  assert.equal(fs.statSync(f.loc('copy.json')).mode & 0o077,0)
  assert.equal(f.ok('restore','copy.json','restore').sha256,backup.sha256)
  for(const [name,data] of Object.entries(files)) assert.equal(f.read('restore/'+name),data)
  assert.deepEqual(JSON.parse(f.read('copy.json')).files.map(x=>x.path).sort(), Object.keys(files).sort())
  assert.equal(f.ok('create','restore','second.json').sha256,backup.sha256)
})
test('existing files and directories are never overwritten and an archive cannot include itself', t=>{
  const f=fixture(t)
  f.create()
  f.write('source/interests.md','new contents')
  const old=f.read('copy.json')
  f.fail('create','source','copy.json')
  f.fail('create','source','source/copy.json')
  f.fail('restore','copy.json','source')
  assert.equal(f.read('copy.json'),old)
  assert.equal(f.read('source/interests.md'),'new contents')
  fs.mkdirSync(f.loc('empty'))
  f.fail('restore','copy.json','empty')
  assert.equal(fs.readdirSync(f.loc('empty')).length,0)
  f.fail('create','empty','bad.json')
  assert.equal(fs.existsSync(f.loc('bad.json')),false)
})
test('content changes, removed files and truncated snapshots fail before restoring', t=>{
  const f=fixture(t)
  f.create()
  for (const mutate of [x=>{x.files.at(-1).content='aGFjaw=='},x=>x.files.pop(),x=>{x.format='unknown'}]) {
    const bundle=JSON.parse(f.read('copy.json'))
    mutate(bundle)
    f.write('bad.json',JSON.stringify(bundle))
    f.fail('verify','bad.json')
    f.fail('restore','bad.json','restore')
    assert.equal(fs.existsSync(f.loc('restore')),false)
  }
  f.write('bad.json','{')
  f.fail('verify','bad.json')
})
test('unsafe paths, credential/config paths and duplicates fail even with a matching digest', t=>{
  const f=fixture(t)
  f.create()
  for (const bad of ['data/../outside.json','records/folder/../../.git/test.md','records\\..\\write.md',
                    '/absolute','data/AUX.json','config/credentials.json','records/.git/note.md','data/desk.json']) {
    const bundle=JSON.parse(f.read('copy.json'))
    bundle.files[0].path=bad
    bundle.sha256=createHash('sha256').update(JSON.stringify([bundle.format,...bundle.files.map(x=>[x.path,x.size,x.sha256])])).digest('hex')
    f.write('bad.json',JSON.stringify(bundle))
    assert.match(f.fail('restore','bad.json','restore'),/path/i)
    assert.equal(fs.existsSync(f.loc('restore')),false)
    assert.equal(fs.existsSync(f.loc('outside.json')),false)
  }
})
test('refuses linked files or ancestors in source, destination and input archive', {skip:process.platform==='win32'}, t=>{
  const f=fixture(t)
  f.create()
  fs.symlinkSync(f.loc('source'),f.loc('linkdir'),'dir')
  fs.symlinkSync(f.loc('copy.json'),f.loc('linkfile'))
  f.fail('create','linkdir','out.json')
  f.fail('restore','copy.json','linkdir/new')
  f.fail('verify','linkfile')
  fs.symlinkSync(f.loc('copy.json'),f.loc('source/data/link.json'))
  f.fail('create','source','out.json')
  fs.unlinkSync(f.loc('source/data/link.json'))
  fs.linkSync(f.loc('copy.json'),f.loc('source/data/hard.json'))
  f.fail('create','source','out.json')
  assert.equal(fs.existsSync(f.loc('out.json')),false)
})
test('suspicious credential in otherwise valid data cannot be copied or logged', t=>{
  const f=fixture(t)
  const value='synthetic-credential-please-ignore'
  f.write('source/config/tasks.json',JSON.stringify({client_secret:value}))
  const message=f.fail('create','source','copy.json')
  assert.ok(!message.includes(value))
  assert.equal(fs.existsSync(f.loc('copy.json')),false)
})

test('a damaged index fails before a backup is published and no parser excerpt is printed',t=>{
  const f=fixture(t)
  f.write('source/data/desk.json','{synthetic-note-fragment')
  const message=f.fail('create','source','broken.json')
  assert.ok(!message.includes('synthetic-note'))
  assert.ok(!fs.existsSync(f.loc('broken.json')))
})
