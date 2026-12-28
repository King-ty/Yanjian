#!/usr/bin/env node
// Offline backup using the same archive format as the app. No network, shell commands or configured credentials.
import * as fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

import {FORMAT,MAX_ARCHIVE,MAX_FILES,FILES,DIRS,allowed,validateNames,requireOk,manifestText,verifyArchive,rejectCredentials} from '../lib/domain/backup-archive.ts'
import {workspaceArchive,oldLocalBackup,backupFromFiles,diffBackup} from '../lib/domain/backup.ts'

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const stat = file => fs.lstatSync(file, { throwIfNoEntry: false })
const cleanTarget = file => requireOk(!stat(file), 'Destination already exists. Choose a new path.')
const within = (root, file) => {
  const rel = path.relative(root, file)
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)
}

function safeDirectory(dir) {
  // Check ancestors too. A symlinked parent must never redirect output or input.
  const root = path.parse(dir).root
  let current = root
  for (const part of dir.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part)
    requireOk(stat(current)?.isDirectory(), 'Missing directory or symbolic link in path.')
  }
}
function readRegular(file, maxSize) {
  const before = stat(file)
  requireOk(before?.isFile() && before.nlink === 1, 'Expected a regular file without links.')
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0))
  try {
    const opened = fs.fstatSync(fd)
    requireOk(opened.isFile() && opened.ino === before.ino && opened.dev === before.dev &&
      opened.size <= maxSize && opened.nlink === 1, 'File changed, linked or too large.')
    const data = fs.readFileSync(fd)
    requireOk(data.length === opened.size, 'File changed during read.')
    return data
  } finally { fs.closeSync(fd) }
}
const manifest=files=>sha256(manifestText(files))

function snapshot(root, withContent) {
  safeDirectory(root)
  const files = []
  let bytes = 0
  function add(file) {
    const data = readRegular(path.join(root, file), MAX_ARCHIVE / 2 - bytes)
    bytes += data.length
    requireOk(files.length < MAX_FILES, 'Too many files for a single backup.')
    // Fail closed on recognizable credentials rather than silently dropping user data.
    rejectCredentials(data.toString('utf8'))
    files.push({ path: file, size: data.length, sha256: sha256(data),
      ...(withContent ? {content: data.toString('base64')} : {}) })
  }
  function scan(rel, depth) {
    const dir = path.join(root, rel)
    requireOk(depth < 32 && stat(dir)?.isDirectory(), 'Unexpected directory depth, link or type.')
    for (const child of fs.readdirSync(dir)) {
      const file = rel + '/' + child
      const info = fs.lstatSync(path.join(dir, child))
      requireOk(!info.isSymbolicLink(), 'Symbolic links are not allowed in a data directory.')
      if (child.startsWith('.') || child === 'node_modules') continue
      if (info.isDirectory()) scan(file, depth + 1)
      else if (allowed(file)) add(file)
    }
  }
  if (stat(path.join(root, 'config'))) safeDirectory(path.join(root, 'config'))
  for (const f of FILES) if (stat(path.join(root, f))) add(f)
  for (const dir of DIRS) if (stat(path.join(root, dir))) scan(dir, 0)
  files.sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  validateNames(files)
  return { format: FORMAT, files, sha256: manifest(files) }
}

async function verified(archive) {
  safeDirectory(path.dirname(archive))
  let parsed
  const bytes = readRegular(archive, MAX_ARCHIVE)
  try { parsed = JSON.parse(bytes.toString('utf8')) }
  catch { throw new Error('Invalid backup JSON.') }
  if(parsed && !Object.hasOwn(parsed,'format'))parsed=await workspaceArchive(oldLocalBackup(parsed))
  const contents=await verifyArchive(parsed)
  // v1 archives may contain a raw historical checkout. A sharded archive
  // also promises a complete manifest, verified against its original records.
  let info
  try { info = JSON.parse(contents.get('data/desk.json')) }
  catch { throw new Error('Invalid library index JSON.') }
  if(info?.version===2) await backupFromFiles(contents)
  return {...parsed,contents}
}
async function stage(destination, action) {
  safeDirectory(path.dirname(destination))
  cleanTarget(destination)
  const tmp = fs.mkdtempSync(path.join(path.dirname(destination), '.yanjian-stage-'))
  try { return await action(tmp) }
  finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}
const writeNew = (p, data) => fs.writeFileSync(p, data, { flag: 'wx', mode: 0o600, flush: true })
function create(root, out) {
  requireOk(!within(root,out), 'Keep backups outside the source repository.')
  return stage(out, async tmp => {
    const bundle = snapshot(root, true)
    const staged = path.join(tmp, 'snapshot')
    writeNew(staged, JSON.stringify(bundle) + '\n')
    const checked = await verified(staged)
    requireOk(snapshot(root, false).sha256 === checked.sha256, 'Source changed during backup. Retry on a stable checkout.')
    fs.linkSync(staged, out) // Exclusively publish the already verified file.
    return checked
  })
}
async function restore(archive, out) {
  const bundle = await verified(archive)
  return stage(out, tmp => {
    for (const file of bundle.files) {
      const target = path.join(tmp, file.path)
      requireOk(within(tmp, target), 'Unsafe destination.')
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
      writeNew(target, Buffer.from(file.content, 'base64'))
    }
    requireOk(snapshot(tmp, false).sha256 === bundle.sha256, 'Restored tree checksum mismatch.')
    cleanTarget(out)
    fs.renameSync(tmp, out)
    return bundle
  })
}

async function preview(archive,dir){
  const bundle=await verified(archive)
  const saved=await backupFromFiles(bundle.contents)
  const summary={records:Object.keys(saved.state.records).length,reports:Object.keys(saved.state.reports).length,conflicts:saved.conflicts.length,pending:saved.pending,partial:saved.partial}
  if(dir){
    const files=await verifyArchive(snapshot(dir,true))
    const diff=diffBackup((await backupFromFiles(files)).state,saved.state)
    Object.assign(summary,diff.records,{diff})
  }
  return {...bundle,summary}
}

const HELP = `Usage:
  node scripts/backup.mjs create  <data-dir> <new-archive.json>
  node scripts/backup.mjs verify  <archive.json>
  node scripts/backup.mjs preview <archive.json> [data-dir]
  node scripts/backup.mjs restore <archive.json> <new-directory>`
try {
  const [cmd, ...args] = process.argv.slice(2)
  if (cmd === '--help' || cmd === 'help') console.log(HELP)
  else {
    const action = {create, verify: verified, restore,preview}[cmd]
    requireOk(['create','verify','restore','preview'].includes(cmd) && (action.length === args.length||(cmd==='preview'&&args.length===1)) &&
      args.every(Boolean), HELP)
    const bundle = await action(...args.map(s => path.resolve(s)))
    console.log(JSON.stringify({ operation: cmd, files: bundle.files.length, sha256: bundle.sha256,...bundle.summary }))
  }
} catch (e) {
  console.error('Backup operation failed:', e instanceof SyntaxError ? 'Invalid JSON in workspace.' : e.code || e.message)
  process.exitCode = 1
}
