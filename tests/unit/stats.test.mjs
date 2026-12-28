import test from 'node:test';
import assert from 'node:assert/strict';

import { computeReviewStats } from '../../lib/domain/stats.ts';
import { emptyWorkspace } from '../../lib/domain/workspace.ts';
import { createActions } from '../../lib/usecases.ts';
import { createMemoryLocalStore } from '../../lib/platform/memory-store.ts';

function seedWorkspace() {
  const ws = emptyWorkspace();
  ws.records.R_STAR = {
    id: 'R_STAR', kind: 'paper', title: 'Starred paper', topic: 'AI',
    url: 'https://example.com/already-known', starred: true,
    updatedAt: '2026-12-20T00:00:00.000Z', links: [], body: 'b',
  };
  ws.records.Q_ONE = {
    id: 'Q_ONE', kind: 'question', title: 'Question 1', topic: 'AI',
    url: '', starred: false,
    updatedAt: '2026-12-20T00:00:00.000Z', links: [], body: 'q',
  };
  // Window reference at local 04:00 on 2026-12-26 -> 14d window startDate = 2026-12-13; 7d = 2026-12-20.
  ws.reports['inbox/2026-12-26-daily.json'] = {
    date: '2026-12-26', task: 'daily',
    items: [
      { title: 'Daily A accepted', category: '论文', url: 'https://example.com/d1', topic: 'AI', body: 'b' },
      { title: 'Daily B pending', category: '博客', url: 'https://example.com/d2', topic: 'AI', body: 'b' },
    ],
  };
  ws.reports['inbox/2026-12-25-agent-alpha.json'] = {
    date: '2026-12-25', task: 'agent-alpha', source: 'alpha',
    items: [
      { title: 'Alpha already in library', category: '论文', url: 'https://example.com/already-known', topic: 'AI', body: 'b' },
      { title: 'Alpha dismissed tag combo', category: '新闻', url: 'https://example.com/a-dis-1', topic: 'AI', body: 'b' },
      { title: 'Cross review accepted', category: '研究', url: 'https://example.com/cr-1', topic: 'AI', body: 'b', about: 'R_STAR' },
      { title: 'Cross review pending', category: '研究', url: 'https://example.com/cr-2', topic: 'AI', body: 'b', about: 'Q_ONE' },
      { title: 'Cross review dismissed empty reason', category: '研究', url: 'https://example.com/cr-3', topic: 'AI', body: 'b', about: 'Q_ONE' },
    ],
  };
  ws.reports['inbox/2026-12-22-agent-beta.json'] = {
    date: '2026-12-22', task: 'agent-beta',
    items: [
      { title: 'Beta dismissed 1d later', category: '论文', url: 'https://example.com/b1', topic: 'AI', body: 'b' },
      { title: 'Beta dismissed 2d later', category: '论文', url: 'https://example.com/b2', topic: 'AI', body: 'b' },
    ],
  };
  ws.reports['inbox/2026-12-10-agent-alpha.json'] = {
    date: '2026-12-10', task: 'agent-alpha', source: 'alpha',
    items: [
      { title: 'Old item outside 14d dismissed 4d later', category: '论文', url: 'https://example.com/old1', topic: 'AI', body: 'b' },
    ],
  };
  return ws;
}

async function addDecisionsAndRecord(state) {
  // Find candidate ids by projecting raw report items via buildCandidateIndex.
  const { buildCandidateIndex } = await import('../../lib/domain/workspace.ts');
  const idx = await buildCandidateIndex(state);
  const byTitle = (t) => [...idx.values()].find((m) => m.title === t).id;
  state.decisions[byTitle('Alpha dismissed tag combo')] = {
    status: 'dismissed', reason: '太浅、不相关、太浅', at: new Date('2026-12-25T01:00:00.000').toISOString(), deviceId: 't',
  };
  state.decisions[byTitle('Cross review dismissed empty reason')] = {
    status: 'dismissed', reason: '', at: new Date('2026-12-25T06:00:00.000').toISOString(), deviceId: 't',
  };
  state.decisions[byTitle('Beta dismissed 1d later')] = {
    status: 'dismissed', reason: '已看过', at: new Date('2026-12-23T05:00:00.000').toISOString(), deviceId: 't',
  };
  state.decisions[byTitle('Beta dismissed 2d later')] = {
    status: 'dismissed', reason: '太旧', at: new Date('2026-12-24T05:00:00.000').toISOString(), deviceId: 't',
  };
  state.decisions[byTitle('Old item outside 14d dismissed 4d later')] = {
    status: 'dismissed', reason: '重复', at: new Date('2026-12-14T05:00:00.000').toISOString(), deviceId: 't',
  };
  // Accept the cross review candidate -> own record with id = candidate id.
  const crAcceptedId = byTitle('Cross review accepted');
  state.records[crAcceptedId] = {
    id: crAcceptedId, kind: 'note', title: 'Cross review accepted', topic: 'AI',
    url: 'https://example.com/cr-1', starred: false,
    updatedAt: '2026-12-25T02:00:00.000Z', links: [], body: 'b',
  };
  // Also accept Daily A -> record.
  const daId = byTitle('Daily A accepted');
  state.records[daId] = {
    id: daId, kind: 'paper', title: 'Daily A accepted', topic: 'AI',
    url: 'https://example.com/d1', starred: false,
    updatedAt: '2026-12-26T01:00:00.000Z', links: [], body: 'b',
  };
  return state;
}

test('computeReviewStats computes windowed dedup-aware funnel, sources, reason tags, latency buckets and positive pool', async () => {
  const ws = await addDecisionsAndRecord(seedWorkspace());
  const now = new Date(2026, 11, 26, 4);

  const s14 = await computeReviewStats(ws, 14, now);
  assert.equal(s14.days, 14);
  assert.equal(s14.endDate, '2026-12-26');
  assert.equal(s14.startDate, '2026-12-13', '14-day window includes start day 2026-12-13 (12-26 minus 13)');

  // All unique review cards, with a separate denominator for papers.
  assert.equal(s14.overview.total, 9, '2 daily + 5 alpha Dec25 + 2 beta Dec22 = 9 raw candidates (Dec10 excluded)');
  assert.equal(s14.overview.accepted, 3, 'Daily A + Alpha already in library (same URL as R_STAR) + Cross review accepted');
  assert.equal(s14.overview.dismissed, 4, 'Alpha combo + Cross review empty reason + 2 Beta dismissed');
  assert.equal(s14.overview.pending, 2, 'Daily B pending + Cross review pending');
  assert.equal(s14.overview.decidedAcceptRate, 2 / 4, 'reviewed papers only, excluding independent comments and other categories');
  assert.equal(s14.overview.paperReviewed,4);
  assert.equal(s14.overview.paperAccepted,2);
  assert.equal(s14.overview.aboutTotal, 3);
  assert.equal(s14.overview.aboutAccepted, 1);
  assert.equal(s14.overview.aboutPending, 1);

  const alphaRow = s14.bySource.find((r) => r.source === 'alpha');
  assert.ok(alphaRow);
  assert.equal(alphaRow.total, 5);
  assert.equal(alphaRow.aboutCount, 3);
  assert.equal(s14.bySource[0].total >= s14.bySource[s14.bySource.length - 1].total, true, 'sorted by total desc');

  // Reasons: 太浅 1 (deduped within combo), 不相关 1, 未填理由 1, 已看过 1, 太旧 1 -> no duplicates.
  assert.equal(s14.reasons.find((r) => r.tag === '太浅').count, 1, 'duplicate tag inside one reason counted once per candidate');
  assert.equal(s14.reasons.find((r) => r.tag === '不相关').count, 1);
  assert.equal(s14.reasons.find((r) => r.tag === '未填理由').count, 1);
  assert.equal(s14.reasons.find((r) => r.tag === '重复'), undefined, 'Dec10 dismissal outside 14d window excluded');

  // Latency in 14d: Dec25->Dec25 (0d), Dec25->Dec25 (0d), Dec22->Dec23 (1d), Dec22->Dec24 (2d) -> 4 measured.
  assert.deepEqual(s14.latency, { sameDay: 2, within1Day: 1, days2to3: 1, over3Days: 0, totalMeasured: 4 });

  assert.equal(s14.positive.starredRecords, 1);
  assert.equal(s14.positive.questionRecords, 1);

  // All-time window (days=null) includes Dec10 item -> 10 items, over3Days latency bucket hit (diff 4).
  const sAll = await computeReviewStats(ws, null, now);
  assert.equal(sAll.startDate, '');
  assert.equal(sAll.overview.total, 10);
  assert.equal(sAll.latency.over3Days, 1);
  assert.equal(sAll.latency.totalMeasured, 5);
  assert.ok(sAll.reasons.some((r) => r.tag === '重复'));

  // Empty window with zero decided items -> null acceptRate and empty rows/reasons.
  const s7Empty = await computeReviewStats(emptyWorkspace(), 7, now);
  assert.equal(s7Empty.overview.total, 0);
  assert.equal(s7Empty.overview.decidedAcceptRate, null);
  assert.deepEqual(s7Empty.bySource, []);
  assert.deepEqual(s7Empty.reasons, []);

  // Rows whose decided count is zero get null decidedAcceptRate (Daily source has accepted too; test a pure-pending source).
  ws.reports['inbox/2026-12-26-agent-pend.json'] = {
    date: '2026-12-26', task: 'agent-pend',
    items: [{ title: 'Only pending item', category: '博客', url: 'https://example.com/p-only', topic: 'AI', body: 'b' }],
  };
  const sPendingOnly = await computeReviewStats(ws, 7, now);
  assert.equal(sPendingOnly.bySource.find((r) => r.source === 'pend').decidedAcceptRate, null);

  for (const bad of [0, -1, 1.5, 36501]) {
    await assert.rejects(computeReviewStats(ws, bad, now), /Invalid stats window days/);
  }
});

test('usecases reviewStats delegates to computeReviewStats with deps.now and default 14d window', async () => {
  const ws = await addDecisionsAndRecord(seedWorkspace());
  const store = createMemoryLocalStore({ state: ws });
  const actions = createActions({ store, now: () => new Date(2026, 11, 26, 4) });
  const def = await actions.reviewStats();
  assert.equal(def.days, 14);
  assert.equal(def.overview.total, 9);
  const all = await actions.reviewStats(null);
  assert.equal(all.days, null);
  assert.equal(all.overview.total, 10);

  // Default now argument branch (new Date()) when deps.now omitted runs cleanly.
  const actionsNoNow = createActions({ store });
  const rDefaultNow = await actionsNoNow.reviewStats(14);
  assert.equal(rDefaultNow.days, 14);
});

test('reasonParts and REASON_TAGS expose only current three tags and clean split parts', async () => {
  const { REASON_TAGS, REASON_MAX_LEN, reasonParts } = await import('../../lib/domain/feedback.ts');
  assert.deepEqual([...REASON_TAGS], ['不感兴趣', '无新意', '已看过']);
  assert.equal(REASON_MAX_LEN, 40);
  assert.deepEqual(reasonParts(' 不感兴趣、无新意，不感兴趣,已看过、、自定义  '), ['不感兴趣', '无新意', '已看过', '自定义']);
  assert.deepEqual(reasonParts(''), []);
  assert.deepEqual(reasonParts('、，,'), []);
});


test('one review across sources, daily deliveries, exclusive papers and separate commentary', async () => {
  const state = emptyWorkspace();
  const add = (date, source, entries, suffix='') => {
    const task = 'agent-' + source + suffix;
    state.reports['inbox/'+date+'-'+task+'.json'] = {
      task, source, date,
      items: entries.map(([title,url,about])=>({
        title,url,topic:'AI',body:'Summary '+title,category:'论文',...(about?{about}:{})
      }))
    };
  };
  const url='https://doi.org/10.5555/sample';
  add('2026-12-30','a',[['Paper A',url],['Exclusive','https://example.org/solo']]);
  add('2026-12-31','b',[['Paper B',url+'?utm_source=b']]);
  add('2027-01-01','c',[['Paper C',url],['Reply',url,'Q1']]);
  add('2027-01-01','a',[['Paper A again',url],['Pending','https://example.org/open']]);
  const clock=new Date(2027,0,1,14);
  const store=createMemoryLocalStore({state});
  const actions=createActions({store,now:()=>clock});
  const id=async title=>(await actions.project()).items.find(c=>c.title===title||c.folded?.some(f=>f.title===title)).id;
  await actions.dismiss(await id('Paper A'),'无新意、无新意');
  await actions.accept((await actions.project()).items.find(it=>it.title==='Exclusive'));
  const result=await actions.reviewStats(7);
  assert.equal(result.overview.total,4);
  assert.equal(result.overview.dismissed,1);
  assert.equal(result.overview.aboutTotal,1);
  assert.equal(result.overview.aboutPending,1);
  assert.deepEqual(result.reasons,[{tag:'无新意',count:1}]);
  assert.equal(result.latency.totalMeasured,1);
  assert.equal(result.overview.paperTotal,3);
  assert.equal(result.overview.paperReviewed,2);
  assert.equal(result.overview.decidedAcceptRate,0.5);
  const a=result.bySource.find(row=>row.source==='a');
  assert.deepEqual([a.total,a.paperDeliveries,a.paperTotal,a.paperReviewed,a.accepted,a.dismissed,a.pending],[4,4,3,2,1,1,1]);
  assert.deepEqual([a.exclusive,a.shared,a.repeats,a.repeatRate,a.decidedAcceptRate],[2,1,1,0.25,0.5]);
  assert.deepEqual(a.trend.map(p=>[p.date,p.total,p.paperReviewed,p.decidedAcceptRate]),[['2026-12-30',2,2,0.5],['2027-01-01',2,1,0]]);
  const c=result.bySource.find(row=>row.source==='c');
  assert.deepEqual([c.total,c.paperTotal,c.shared,c.repeats,c.aboutCount,c.decidedAcceptRate],[2,1,1,0,1,0]);
  assert.equal(result.bySource.find(row=>row.source==='b').total,1);
  const recent=await actions.reviewStats(1);
  assert.equal(recent.bySource.find(row=>row.source==='a').repeats,0);
  assert.equal(recent.overview.decidedAcceptRate,0);
  await actions.restore(await id('Paper A'));
  assert.equal((await actions.reviewStats(1)).overview.decidedAcceptRate,null);
  const all=await actions.reviewStats(null);
  assert.deepEqual(all.bySource.find(row=>row.source==='a').trend.map(row=>row.date),['2026-12','2027-01']);
});
