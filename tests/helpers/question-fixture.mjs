import { candidateId, reportLocation } from '../../lib/domain/reports.ts';
import {
  formatRecord,
  recordPath,
  viewOf,
  indexText,
} from '../../lib/domain/records.ts';

export async function questionFixture() {
  const files = {};
  async function reply(source, date, about, title, body, dated) {
    const task = 'agent-' + source;
    const item = {
      title,
      about,
      body,
      category: '研究',
      topic: 'Retrieval',
      url: 'https://example.org/evidence/' + source,
    };
    const report = { date, task, source, items: [item] };
    const paths = reportLocation('inbox/' + date + '-' + task + '.json');
    files[dated ? paths.dated : paths.legacy] = JSON.stringify(report);
    return candidateId(report, item);
  }
  const first = await reply(
    'cedar',
    '2025-12-30',
    'Q',
    'Rerank a shortlist',
    'Evaluate recall at ten.',
    false,
  );
  const second = await reply(
    'ocean',
    '2026-01-02',
    first,
    'Compare the baseline',
    'Small pilot, no replication.',
    true,
  );
  const third = await reply(
    'cloud',
    '2026-01-04',
    second,
    'Try a held-out set',
    'Keep the test split separate.',
    true,
  );
  await reply('rain', '2026-01-07', 'GONE', 'Outside discussion', 'Unrelated', false);
  files['data/decisions/2026-01.json'] = JSON.stringify({
    version: 1,
    items: {
      [second]: {
        status: 'dismissed',
        reason: 'Sample too small',
        at: '2026-01-03T08:00:00Z',
        deviceId: 'fixture',
      },
    },
  });
  const row = (id, kind, title, links = ['Q']) => ({
    id,
    kind,
    title,
    links,
    topic: 'Retrieval',
    body: 'Full text for ' + id + ' — ' + title,
    url: 'https://example.org/read/' + id,
    starred: false,
    updatedAt: '2026-02-01T00:00:00Z',
  });
  const entries = [
    row('Q', 'question', 'How can we improve retrieval?', []),
    row('P', 'paper', 'Ranking and retrieval'),
    row('N', 'note', 'Recall vs. precision'),
    row('I', 'idea', 'Stratify by language'),
    row('Other', 'note', 'Unlinked retrieval', []),
    row(first, 'note', 'A saved comment', []),
  ];
  for (const record of entries) files[recordPath(record)] = formatRecord(record);
  files['data/desk.json'] = indexText(viewOf({ version: 1, entries }));
  files['data/state.json'] = JSON.stringify({
    version: 1,
    order: entries.map((r) => r.id),
  });
  return { files, entries, first, second, third };
}
