// Shared offline checkout reader. Reject links and credential-like data before archiving.
import * as fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

import {FORMAT,MAX_ARCHIVE,MAX_FILES,FILES,DIRS,allowed,validateNames,requireOk,manifestText,rejectCredentials} from '../lib/domain/backup-archive.ts'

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

export {sha256,stat,cleanTarget,within,safeDirectory,readRegular,snapshot}
