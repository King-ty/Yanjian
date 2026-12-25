#!/usr/bin/env node
// Self-contained offline backup. No network, shell commands or configured credentials.
import * as fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

const FORMAT = 'yanjian-data-v1'
const MAX_ARCHIVE = 128 * 1024 * 1024
const MAX_FILES = 50_000
const FILES = ['interests.md', 'README.md', 'config/tasks.json']
const DIRS = ['data', 'records', 'inbox', '.checks']
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const requireOk = (ok, reason) => { if (!ok) throw new Error(reason) }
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
function allowed(file) {
  if (typeof file !== 'string' || file.length > 1024) return false
  if (FILES.includes(file)) return true
  const [folder, ...parts] = file.split('/')
  if (!DIRS.includes(folder) || !parts.length || parts.length > 32) return false
  if (parts.some(part => !part || part.startsWith('.') || /[. ]$/.test(part) ||
        /[\\:*?"<>|\x00-\x1f\x7f]/.test(part) ||
        /^(?:node_modules|aux|con|prn|nul|lpt\d|com\d)(?:\.|$)/i.test(part) ||
        /^(?:credentials?|private[-_]?key|api[-_]?key|secrets?|session[-_]?key|token|password|oauth|auth|env)(?:\.|$)/i.test(part))) return false
  if (folder === '.checks') return parts.length === 1 && file.endsWith('.json')
  if (folder === 'inbox') return file.endsWith('.json')
  return /\.(json|jsonl|md)$/.test(file)
}
function validateNames(files) {
  const names = new Set()
  for (const {path: file} of files) {
    requireOk(allowed(file), 'Disallowed, absolute or unsafe path.')
    const key = file.normalize('NFC').toLowerCase()
    requireOk(!names.has(key), 'Duplicate or case-conflicting path.')
    names.add(key)
  }
  for (const name of names) {
    const parts = name.split('/')
    for (let i = 1; i < parts.length; i++) {
      requireOk(!names.has(parts.slice(0,i).join('/')), 'Path conflicts with another file.')
    }
  }
  requireOk(files.some(f => f.path === 'data/desk.json'), 'Missing data/desk.json.')
}

function manifest(files) {
  return sha256(JSON.stringify([FORMAT, ...files.map(f => [f.path, f.size, f.sha256])]))
}

function snapshot(root, withContent) {
  safeDirectory(root)
  const files = []
  let bytes = 0
  function add(file) {
    const data = readRegular(path.join(root, file), MAX_ARCHIVE / 2 - bytes)
    bytes += data.length
    requireOk(files.length < MAX_FILES, 'Too many files for a single backup.')
    // Fail closed on recognizable credentials rather than silently dropping user data.
    requireOk(!/(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|"(?:client_secret|access_token|private_key|SESSION_KEY|GITHUB_TOKEN)"\s*:\s*"[^"]+"/.test(data.toString('utf8')), 'Possible private credential in data. Inspect locally before backing up.')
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

function verified(archive) {
  safeDirectory(path.dirname(archive))
  let parsed
  const bytes = readRegular(archive, MAX_ARCHIVE)
  try { parsed = JSON.parse(bytes.toString('utf8')) }
  catch { throw new Error('Invalid backup JSON.') }
  requireOk(parsed?.format === FORMAT && Array.isArray(parsed.files) &&
    parsed.files.length <= MAX_FILES, 'Invalid backup format.')
  validateNames(parsed.files)
  let total = 0
  for (const file of parsed.files) {
    requireOk(typeof file.content === 'string', 'Missing file contents.')
    const data = Buffer.from(file.content, 'base64')
    total += data.length
    requireOk(total <= MAX_ARCHIVE / 2 && file.content === data.toString('base64') &&
      file.size === data.length && file.sha256 === sha256(data), 'File size, encoding or checksum mismatch.')
  }
  requireOk(parsed.sha256 === manifest(parsed.files), 'Manifest checksum mismatch.')
  return parsed
}
function stage(destination, action) {
  safeDirectory(path.dirname(destination))
  cleanTarget(destination)
  const tmp = fs.mkdtempSync(path.join(path.dirname(destination), '.yanjian-stage-'))
  try { return action(tmp) }
  finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}
const writeNew = (p, data) => fs.writeFileSync(p, data, { flag: 'wx', mode: 0o600, flush: true })
function create(root, out) {
  requireOk(!within(root,out), 'Keep backups outside the source repository.')
  return stage(out, tmp => {
    const bundle = snapshot(root, true)
    const staged = path.join(tmp, 'snapshot')
    writeNew(staged, JSON.stringify(bundle) + '\n')
    const checked = verified(staged)
    requireOk(snapshot(root, false).sha256 === checked.sha256, 'Source changed during backup. Retry on a stable checkout.')
    fs.linkSync(staged, out) // Exclusively publish the already verified file.
    return checked
  })
}
function restore(archive, out) {
  const bundle = verified(archive)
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

const HELP = `Usage:
  node scripts/backup.mjs create  <data-dir> <new-archive.json>
  node scripts/backup.mjs verify  <archive.json>
  node scripts/backup.mjs restore <archive.json> <new-directory>`
try {
  const [cmd, ...args] = process.argv.slice(2)
  if (cmd === '--help' || cmd === 'help') console.log(HELP)
  else {
    const action = {create, verify: verified, restore}[cmd]
    requireOk(['create','verify','restore'].includes(cmd) && action.length === args.length &&
      args.every(Boolean), HELP)
    const bundle = action(...args.map(s => path.resolve(s)))
    console.log(JSON.stringify({ operation: cmd, files: bundle.files.length, sha256: bundle.sha256 }))
  }
} catch (e) {
  console.error('Backup operation failed:', e.code || e.message)
  process.exitCode = 1
}
