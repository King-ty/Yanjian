import type { Category, RecordEntry, Report, ReportItem } from '../domain/types.ts';
import { calendarDay, dayOffset } from '../domain/inbox-groups.ts';
import { candidateId } from '../domain/reports.ts';
import type { LocalStore } from '../platform/types.ts';

const questionId = 'demo-review';
const discussion = 'agent-willow';

export function buildDemoReports(
  nowMs: number,
  english: boolean,
): Array<{ path: string; report: Report }> {
  const today = calendarDay(new Date(nowMs));
  const day = (n: number) => dayOffset(today, -n);
  const t = (zh: string, en: string) => (english ? en : zh);
  const topic = t('证据检索', 'Evidence retrieval');
  const item = (
    key: string,
    title: string,
    body: string,
    category: Category = '论文',
    about?: string,
  ): ReportItem => ({
    category,
    topic,
    url: key ? 'https://example.org/yanjian-demo/' + key : '',
    title: t('示例：', 'Demo: ') + title,
    body,
    ...(about ? { about } : {}),
  });
  const batch = (age: number, source: string, items: ReportItem[]) => {
    const date = day(age),
      task = 'agent-' + source;
    return {
      path: 'inbox/' + date.replaceAll('-', '/') + '/' + task + '.json',
      report: { date, task, source, items },
    };
  };
  const shared = (summary: string) =>
    item(
      'shortlist',
      t('先找证据，再给长综述排序', 'Shortlist evidence before ranking a long review'),
      summary,
    );
  // A legacy ID makes a stable, explicit parent for the reply in both languages.
  const parent = 'AUTO-' + day(1) + '-' + discussion + '-1';
  return [
    batch(0, 'willow', [
      shared(
        t(
          '把摘要和图注分开检索，再合并候选。可以在详情里对比三个来源，保留最有用的看法。',
          'Retrieve abstracts and captions separately. Compare the three perspectives in Details before keeping one.',
        ),
      ),
      item(
        'reader',
        t('可离线回放检索结果的阅读器', 'An offline retrieval viewer'),
        t(
          '用固定样本复查排序位置，支持逐页查看遗漏段落。',
          'Inspect missed passages one page at a time using a fixed sample.',
        ),
        '开源',
      ),
      item(
        'plots',
        t('图表里的反例会被摘要漏掉吗？', 'Can a chart contradict its abstract?'),
        t(
          '对照图注和原文，单独统计改变结论的图表。',
          'Compare captions with the text and count figures that change a conclusion.',
        ),
      ),
      item(
        'labels',
        t('让两位读者独立标注证据', 'Two independent readers label the evidence'),
        t(
          '先记录分歧，再比较标注标准。',
          'Record disagreements before comparing the annotation rules.',
        ),
        '研究',
      ),
    ]),
    batch(0, 'maple', [
      shared(
        t(
          '补充实验只看了英文摘要。建议保留多语种对照，避免把语种差异当作排序改善。',
          'The pilot only used English abstracts. Include a multilingual comparison to separate ranking from language effects.',
        ),
      ),
      item(
        'titles',
        t('标题相同，版本却不同', 'Matching titles can hide different versions'),
        t(
          '分开记录预印本、正式版和勘误的时间戳。',
          'Track the dates of preprints, final versions and corrections separately.',
        ),
      ),
      item(
        'queries',
        t('问题改写对召回的影响', 'Query wording and recall'),
        t(
          '保留原问题作对照，用同一批资料重试关键词扩展。',
          'Keep the original question as a control when expanding search terms.',
        ),
      ),
      item(
        'budget',
        t('如何分配精读时间', 'A reading time budget'),
        t(
          '优先精读结论不一致的原文，并保留判断依据。',
          'Read sources with conflicting conclusions first and preserve the reasons for your choice.',
        ),
        '博客',
      ),
      item(
        'counter',
        t('用反例测试检索遗漏', 'Testing for missed counterexamples'),
        t(
          '把已知反例藏在附录，测量不同窗口的召回率。',
          'Place a known counterexample in the appendix and compare retrieval windows.',
        ),
      ),
    ]),
    batch(0, 'coral', [
      shared(
        t(
          '按小节统计召回。正文和附录的差异可能比全篇平均值更有意义。',
          'Measure recall by section. The gap between the main text and the appendix may matter more than the average.',
        ),
      ),
      item(
        'pilot',
        t('为先导实验补一组盲测', 'Add a blind evaluation to the pilot'),
        t(
          '沿用原评议的题集，另留一组未见问题。检查两组是否得出一致结论。',
          'Keep the original pilot and set aside unseen questions. Compare the two outcomes.',
        ),
        '研究',
        parent,
      ),
      item(
        'tables',
        t('表格检索中保留列名', 'Keep column names in table retrieval'),
        t(
          '同一数字在不同列里含义不同。比较有无列名时的表现。',
          'The same number may refer to different measures in different columns.',
        ),
      ),
      item(
        'audit',
        t('复核长文的引文位置', 'Auditing citations in long texts'),
        t(
          '抽样核实每条引用是否真的支持对应结论。',
          'Check whether sampled citations actually support each claim.',
        ),
        '开源',
      ),
      item(
        'speed',
        t('排序速度和阅读质量能否兼顾', 'Balancing ranking speed and reading quality'),
        t(
          '记录检索耗时，也记录研究者找到第一条可用证据的时间。',
          'Record both retrieval latency and time to the first usable piece of evidence.',
        ),
      ),
    ]),
    batch(1, 'willow', [
      item(
        'proposal',
        t('只用四份综述做检索评估', 'A pilot with just four reviews'),
        t(
          '先导结果适合提出假设，样本还不足以支持广泛结论。',
          'This pilot can suggest a hypothesis, though the sample is too small for a general claim.',
        ),
        '研究',
        questionId,
      ),
      shared(
        t(
          '早期版本在附录上的表现需要复核。',
          'Recheck the earlier results on appendices.',
        ),
      ),
    ]),
    batch(2, 'maple', [
      item(
        'recall',
        t('长综述里的证据召回', 'Evidence recall in long reviews'),
        t(
          '固定十个候选，分别核对正文、图注和附录中的证据。',
          'At a fixed cutoff of ten, check evidence in text, captions and appendices separately.',
        ),
      ),
    ]),
    batch(3, 'coral', [
      item(
        'duplicate',
        t('同一批短摘要的再分析', 'Another analysis of the same short abstracts'),
        t(
          '没有新语种或更长文档的样本。',
          'The sample adds no new languages or longer texts.',
        ),
      ),
    ]),
    batch(4, 'willow', [
      item(
        'negative',
        t('用负例校正检索排序', 'Negative examples for evidence ranking'),
        t(
          '将词汇相似、结论相反的段落纳入评估。',
          'Include passages with similar wording but opposite conclusions.',
        ),
      ),
    ]),
  ];
}

export async function seedDemoStore(
  store: LocalStore,
  nowMs: number,
  english: boolean,
): Promise<number> {
  await store.open();
  const batches = buildDemoReports(nowMs, english);
  const t = (zh: string, en: string) => (english ? en : zh);
  const at = new Date(nowMs).toISOString();
  const record = (
    id: string,
    kind: RecordEntry['kind'],
    title: string,
    body: string,
  ): RecordEntry => ({
    id,
    kind,
    title,
    body,
    starred: kind === 'question',
    topic: t('证据检索', 'Evidence retrieval'),
    url: '',
    updatedAt: at,
    links: kind === 'question' ? [] : [questionId],
  });
  const records = [
    record(
      questionId,
      'question',
      t('长综述里，怎样少漏掉反例？', 'How can a review find more counterexamples?'),
      t(
        '当前进度：区分正文和附录，复查只用摘要检索会漏掉的证据。',
        'Compare main text and appendices. What would an abstract-only search miss?',
      ),
    ),
    record(
      'demo-note',
      'note',
      t('证据核对笔记', 'Evidence checklist'),
      t('复查研究问题、样本和版本。', 'Check the question, sample and version.'),
    ),
    record(
      'demo-idea',
      'idea',
      t('按语言分层抽样', 'Stratify by language'),
      t(
        '为语言较少的分组保留独立测试集。',
        'Keep a separate test set for less represented languages.',
      ),
    ),
  ];
  const dismissed: Array<[string, string]> = [];
  const aliases: Record<string, string> = {};
  for (const { report } of batches) {
    if (report.date === calendarDay(new Date(nowMs))) continue;
    const item = report.items[0];
    const id = await candidateId(report, item);
    if (item.about) {
      const legacy = 'AUTO-' + report.date + '-' + report.task + '-1';
      aliases[id] = legacy;
      dismissed.push([
        legacy,
        t('样本太小，需独立复验', 'Small sample, needs independent testing'),
      ]);
    } else if (report.source === 'coral') dismissed.push([id, '无新意']);
    else records.push({ ...record(id, 'paper', item.title, item.body), url: item.url });
  }
  await store.transact(
    (tx) => {
      for (const r of batches) tx.addReport(r.path, r.report);
      tx.setAliases(aliases);
      for (const r of records) tx.putRecord(r);
      for (const [id, reason] of dismissed)
        tx.putDecision(id, { status: 'dismissed', reason, at, deviceId: 'demo' });
    },
    { remote: true },
  );
  return batches.reduce((n, b) => n + b.report.items.length, 0);
}
