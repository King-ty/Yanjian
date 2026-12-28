#!/usr/bin/env node

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function loadQaCoords(env = process.env, opts = {}) {
  const requireQaRepoId = opts.requireQaRepoId !== false;
  const configPath = opts.configPath || env.YANJIAN_QA_CONFIG || path.join(os.homedir(), '.config', 'yanjian-qa', 'qa-repo.json');
  let cfg = {};
  try {
    cfg = JSON.parse(fs.readFileSync(configPath, 'utf8')) || {};
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      cfg = {};
    } else {
      throw new Error(`Unable to read QA coordinate config at ${configPath}: ${err.message}`);
    }
  }

  const qaRepo = String(env.YANJIAN_QA_REPO || cfg.fullName || '').trim();
  const formalRepo = String(env.YANJIAN_FORMAL_REPO || cfg.formalRepo || '').trim();
  const repoIdRaw = env.YANJIAN_QA_REPO_ID || cfg.repoId;
  const qaRepoId = Number(repoIdRaw);
  const hasValidId = Number.isSafeInteger(qaRepoId) && qaRepoId > 0;
  const branch = String(env.YANJIAN_QA_BRANCH || cfg.branch || 'main').trim();

  if (!REPO_RE.test(qaRepo)) {
    throw new Error(`QA target repo is missing or invalid (${qaRepo || 'unset'}). Set YANJIAN_QA_REPO=owner/name or fullName in ${configPath}.`);
  }
  if (!REPO_RE.test(formalRepo)) {
    throw new Error(`Formal private repo for zero-write guard is missing or invalid (${formalRepo || 'unset'}). Set YANJIAN_FORMAL_REPO=owner/name or formalRepo in ${configPath}.`);
  }
  if (qaRepo.toLowerCase() === formalRepo.toLowerCase()) {
    throw new Error('Refusing QA run: QA target repo and formal repo must not be the same repository.');
  }
  if (requireQaRepoId && (!hasValidId || String(repoIdRaw ?? '').trim() === '')) {
    throw new Error(`QA repo numeric ID is missing or invalid (${repoIdRaw ?? 'unset'}). Set YANJIAN_QA_REPO_ID or repoId in ${configPath}.`);
  }

  return { qaRepo, qaRepoId: hasValidId ? qaRepoId : null, formalRepo, branch };
}
