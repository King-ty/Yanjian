import test from 'node:test';
import assert from 'node:assert/strict';
import {
  pushRecordToZotero,
  pushRecordToObsidian,
  buildZoteroItemPayload,
  listZoteroCollections,
} from '../../lib/external-push.ts';
import { createFakeGitHub } from '../helpers/fake-github.mjs';

const record = {
  id: 'Q1', kind: 'question', title: 'Research Question', topic: 'RL',
  url: 'https://arxiv.org/abs/2501.12345', starred: false,
  updatedAt: '2026-12-25T08:00:00.000Z', links: [], body: 'Research notes',
};

test('Zotero payload includes DOI and Yanjian-ID marker, browser direct requests never set User-Agent', async () => {
  const p = buildZoteroItemPayload({ ...record, kind: 'paper' }, 'ABCDEFGH');
  assert.equal(p.itemType, 'preprint'); // arXiv URLs map to Zotero preprint
  const pDoi = buildZoteroItemPayload({ ...record, kind: 'paper', url: 'https://doi.org/10.1234/test.1' }, 'ABCDEFGH');
  assert.equal(pDoi.itemType, 'journalArticle');
  assert.equal(pDoi.DOI, '10.1234/test.1');
  assert.ok(Array.isArray(p.collections));
  assert.ok(String(p.extra).includes('Yanjian-ID: Q1'));

  const calls = [];
  const fakeFetch = async (url, init = {}) => {
    calls.push({ url, init });
    if (String(url).includes('/collections')) {
      return new Response(JSON.stringify([{ key: 'ABCDEFGH', data: { name: 'Inbox' } }]), { status: 200 });
    }
    if (init.method === 'GET' || (init.method || 'GET') === 'GET') {
      return new Response('[]', { status: 200 });
    }
    return new Response(JSON.stringify({ successful: { '0': { key: 'ITEM1234' } } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  const cols = await listZoteroCollections(fakeFetch, '12345', 'zoterokey1234567890');
  assert.deepEqual(cols, [{ key: 'ABCDEFGH', name: 'Inbox' }]);

  const res = await pushRecordToZotero({
    fetchImpl: fakeFetch,
    userId: '12345',
    apiKey: 'zoterokey1234567890',
    collectionKey: 'ABCDEFGH',
    record: { ...record, kind: 'paper' },
    writeToken: 'wt-1234567890abcdef',
  });
  assert.equal(res.key, 'ITEM1234');
  assert.equal(res.status, 'created');

  const postCall = calls.find((c) => (c.init.method || 'GET') === 'POST');
  assert.ok(postCall);
  assert.equal('User-Agent' in postCall.init.headers, false, 'User-Agent never set explicitly for browser fetch');
  assert.ok(postCall.init.headers['Zotero-Write-Token']);
});

test('Obsidian direct push writes via non-force CAS, refuses foreign files, produces obsidian:// link', async () => {
  const fake = createFakeGitHub({
    ownerRepo: 'owner/vault',
    initialFiles: { 'Research/Research Question.md': '---\ntitle: someone else\n---\nForeign content' },
  });
  const bridgeFetch = (input, init) => fake.fetch(input, init);

  const res = await pushRecordToObsidian({
    fetchImpl: bridgeFetch,
    config: { repo: 'owner/vault', repoId: '123456', branch: 'main', dir: 'Research', vault: 'MyVault' },
    vaultToken: 'vault-pat',
    record,
    questionTitles: {},
  });
  // Foreign file occupied base name -> chooseObsidianPath picks another non-conflicting path.
  assert.notEqual(res.path, 'Research/Research Question.md');
  assert.ok(res.deepLink.startsWith('obsidian://open?vault=MyVault&file='));
  assert.ok(fake.readFileAtHead('Research/Research Question.md').includes('Foreign content'), 'foreign file untouched');

  // Second push to same record updates owned file via link or same yanjian_id check.
  const again = await pushRecordToObsidian({
    fetchImpl: bridgeFetch,
    config: { repo: 'owner/vault', repoId: '123456', branch: 'main', dir: 'Research', vault: 'MyVault' },
    vaultToken: 'vault-pat',
    record,
    questionTitles: {},
    existingPath: res.path,
  });
  assert.equal(again.status, 'unchanged');
  assert.equal(again.path, res.path);
});
