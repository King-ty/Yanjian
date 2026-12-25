import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';

import { createFakeGitHub } from '../helpers/fake-github.mjs';
import { repository } from '../../legacy/src/storage.mjs';
import {
  formatRecord,
  indexText,
  viewOf,
  stateText,
  recordPath,
} from '../../lib/domain/records.ts';

function bridgeFetch(fake) {
  return async (url, init = {}) => {
    const res = await fake.fetch(url, init);
    return res;
  };
}

function makeFixture() {
  const q1 = {
    id: 'Q100', kind: 'question', title: 'Unified mock Q', topic: 'Agents',
    url: 'https://example.com/q100', starred: false,
    updatedAt: '2026-12-25T08:00:00.000Z', links: [], body: 'legacy on unified simulator',
  };
  const desk = { version: 1, entries: [q1], dismissed: [] };
  const view = viewOf(desk);
  return {
    files: {
      'records/question/Q100.md': formatRecord(q1),
      'data/desk.json': indexText(view),
      'data/state.json': stateText(view.data),
      'data/aliases.json': '{}\n',
      'interests.md': '# Interests\n',
    },
    q1,
  };
}

function makeRepo(fake) {
  return repository(
    bridgeFetch(fake),
    { Authorization: 'Bearer test-token' },
    { api: 'https://api.github.com/repos/o/unified', branch: 'main', repoId: 123456, repo: 'o/unified' },
  );
}

test('legacy repository() works on the unified REST+GraphQL fake-github simulator', async () => {
  const { files } = makeFixture();
  const fake = createFakeGitHub({ ownerRepo: 'o/unified', repoId: 123456, initialFiles: files });
  const repo = makeRepo(fake);

  const snap = await repo.snapshot();
  assert.equal(snap.data.entries.length, 1);
  assert.equal(snap.data.entries[0].id, 'Q100');

  // Create-only inbox submission via PUT /contents (no sha -> refuse overwrite with 422 -> false).
  const reportPath = 'inbox/2026-12-25-agent-unified.json';
  const reportText = JSON.stringify({
    date: '2026-12-25',
    task: 'agent-unified',
    items: [{ title: 'Candidate A', category: '论文', url: 'https://arxiv.org/abs/2612.00001', topic: 'Agents', body: 'summary' }],
  });
  assert.equal(await repo.createInboxFile(reportPath, reportText), true);
  assert.equal(await repo.createInboxFile(reportPath, reportText), false, 'duplicate PUT without sha refused');
  assert.equal(fake.readFileAtHead(reportPath), reportText);

  // applyChange with REST tree/commit/PATCH non-force CAS pipeline.
  const fresh = await repo.snapshot();
  const res = await repo.applyChange({
    sha: fresh.sha,
    build: (current) => ({
      changedId: 'Q101',
      next: {
        ...current.data,
        entries: [...current.data.entries, { ...current.data.entries[0], id: 'Q101', title: 'Second Q' }],
      },
    }),
  });
  assert.equal(res.unchanged, false);
  assert.equal(fake.head(), res.sha);
  const after = await repo.snapshot();
  assert.equal(after.data.entries.length, 2);

  // Non-force ref update refuses non-fast-forward (422) and stale snapshot sha (409).
  await assert.rejects(
    repo.applyChange({ sha: snap.sha, build: (current) => ({ next: current.data }) }),
    (e) => e.status === 409,
  );
  const restRes = await fake.fetch('https://api.github.com/repos/o/unified/git/refs/heads/main', {
    method: 'PATCH',
    headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ sha: snap.sha, force: false }),
  });
  assert.equal(restRes.status, 422, 'non-fast-forward ref update rejected');

  // Resulting repo passes untouched scripts/library.mjs verify.
  const tmp = mkdtempSync(join(tmpdir(), 'yj-unified-verify-'));
  try {
    const headFiles = fake.filesAtHead();
    for (const [p, text] of Object.entries(headFiles)) {
      const fp = join(tmp, p);
      mkdirSync(dirname(fp), { recursive: true });
      writeFileSync(fp, text);
    }
    execFileSync(process.execPath, ['scripts/library.mjs', 'verify', tmp], { encoding: 'utf8' });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  assert.ok(recordPath(after.data.entries[1]).endsWith('Q101.md'));
});
