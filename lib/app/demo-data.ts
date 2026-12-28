import type { Report } from '../domain/types.ts';
import type { LocalStore } from '../platform/types.ts';

interface DemoSeedItem {
  category: '论文' | '开源' | '研究' | '新闻' | '兴趣' | '博客';
  topic: string;
  url: string;
  zhTitle: string;
  zhBody: string;
  enTitle: string;
  enBody: string;
}

const SEEDS: Array<{
  task: string;
  source: string;
  dayOffset: number;
  items: DemoSeedItem[];
}> = [
  {
    task: 'agent-demo1',
    source: 'chatgpt',
    dayOffset: 0,
    items: [
      {
        category: '论文',
        topic: 'RL 后训练容错',
        url: 'https://arxiv.org/abs/2601.01001',
        zhTitle: '示例：用异步 actor 池隔离 rollout 故障，把训练中断率压到接近零',
        zhBody:
          '虚构演示候选（ChatGPT）：作者把推理 rollout worker 放进可独立重启的隔离池，训练主进程只消费带版本号的经验批次。理由是和你关注的「故障续跑而不只是快速报错」直接相关，值得看看它的队列背压设计。',
        enTitle:
          'Demo: isolating rollout failures with an async actor pool to keep training running',
        enBody:
          'Synthetic demo item (ChatGPT): isolates rollout workers in restartable pools and lets trainers consume versioned batches. Included because fault continuation (not just fast failure) is relevant to your research profile.',
      },
      {
        category: '开源',
        topic: '本地优先同步',
        url: 'https://github.com/example-lab/local-merge-kit',
        zhTitle: '示例：零依赖 CRDT 字段级合并小库，适合个人 Markdown 笔记同步',
        zhBody:
          '虚构演示候选（ChatGPT）：强调无需中心化服务器的三方合并策略，带完整冲突回放测试集。可对比研笺当前的字段级合并与冲突人工裁决取舍。',
        enTitle: 'Demo: dependency-free field-level merge toolkit for Markdown notes',
        enBody:
          'Synthetic demo item (ChatGPT): field-level three-way merge with a conflict replay suite and no central server. Useful to compare against manual conflict review.',
      },
      {
        category: '论文',
        topic: '长上下文检索',
        url: 'https://arxiv.org/abs/2601.01002',
        zhTitle: '示例：先检索论证结构再检索原文，长综述问答准确率提升 9%',
        zhBody:
          '虚构演示候选（ChatGPT）：把论文摘要与实验结论拆成两层索引，避免长文档切块丢失因果关系。样本只在 3 个领域验证，泛化边界需要注意。',
        enTitle:
          'Demo: retrieving argument graphs before raw passages for long surveys',
        enBody:
          'Synthetic demo item (ChatGPT): two-level index separating claims from evidence passages, reporting +9% QA accuracy on three domains with limited cross-domain evaluation.',
      },
      {
        category: '开源',
        topic: 'Zotero 周边工具',
        url: 'https://github.com/example-lab/zotero-tag-triage',
        zhTitle: '示例：命令行批量整理 Zotero 未读标签与失效链接的检查器',
        zhBody:
          '虚构演示候选（ChatGPT）：只做元数据批处理不改 PDF，支持干跑预览和 JSON 报告导出，适合嵌入每周整理脚本。',
        enTitle: 'Demo: CLI checker for stale tags and broken links in Zotero metadata',
        enBody:
          'Synthetic demo item (ChatGPT): metadata-only batch triage with dry-run previews and JSON reports; never touches PDF files.',
      },
      {
        category: '研究',
        topic: '实验可复现性',
        zhTitle: '示例：社区复测 40 篇小模型推理论文，仅 23 篇默认脚本可一键复跑',
        zhBody:
          '虚构演示候选（ChatGPT）：统计复跑失败主要来自未固定的随机种子与隐藏依赖版本。提醒我们评估新论文时先看环境锁定与最小复现脚本。',
        enTitle: 'Demo: reproducibility audit of 40 small-model inference papers',
        enBody:
          'Synthetic demo item (ChatGPT): only 23 of 40 audited papers rerun out of the box; failures mostly trace to unpinned seeds and implicit dependency versions.',
        url: 'https://arxiv.org/abs/2601.01003',
      },
    ],
  },
  {
    task: 'agent-demo2',
    source: 'kimi',
    dayOffset: 0,
    items: [
      {
        category: '论文',
        topic: 'MoE 路由数值稳定',
        url: 'https://arxiv.org/abs/2601.01004',
        zhTitle: '示例：用确定性 top-k 平局裁决消除 MoE 专家路由的非确定性抖动',
        zhBody:
          '虚构演示候选（Kimi）：在概率几乎相等的 token 上，默认并行排序会因浮点微差选不同专家。该文给出硬件无关的稳定 tie-break 哈希，代价是极小的额外计算。',
        enTitle: 'Demo: deterministic tie-breaking for stable MoE expert routing',
        enBody:
          'Synthetic demo item (Kimi): replaces non-deterministic tie resolution with a hardware-independent hash so borderline tokens route identically across runs.',
      },
      {
        category: '开源',
        topic: 'AI Agent 评测',
        url: 'https://github.com/example-lab/agent-trace-lens',
        zhTitle: '示例：开源多 Agent 工具调用轨迹对比查看器，支持离线 HTML 报告',
        zhBody:
          '虚构演示候选（Kimi）：把多个 Agent 对同一问题的检索路径并排展示，适合用来分析外部 Agent 推荐理由质量，而不把数据交给云端。',
        enTitle: 'Demo: offline trace comparison viewer for multi-agent tool calls',
        enBody:
          'Synthetic demo item (Kimi): side-by-side comparison of tool-call traces exported as self-contained offline HTML reports.',
      },
      {
        category: '博客',
        topic: '个人知识管理',
        url: 'https://blog.example.com/local-first-inbox-workflow',
        zhTitle: '示例：为什么「先收件箱快筛，再进主力笔记库」比全自动收藏更省心力',
        zhBody:
          '虚构演示候选（Kimi）：作者分享自己每天 10 分钟处理候选流的规则，强调给拒绝理由打标签能让后续检索输入更准。',
        enTitle:
          'Demo: why triage-first beats automatic collecting for research inboxes',
        enBody:
          'Synthetic demo item (Kimi): a practitioner workflow of ten-minute daily triage where explicit dismiss reasons improve later retrieval.',
      },
      {
        category: '兴趣',
        topic: '研究品味与判断',
        url: 'https://arxiv.org/abs/2601.01005',
        zhTitle: '示例：用负反馈样例反向约束文献推荐提示词的可行性小实验',
        zhBody:
          '虚构演示候选（Kimi）：对比只给正向兴趣和同时给负向样例时，Agent 推荐命中率的变化。实验规模小但结论和你的负反馈账本设计呼应。',
        enTitle: 'Demo: conditioning literature recommendations on negative examples',
        enBody:
          'Synthetic demo item (Kimi): a small study comparing positive-only versus positive-plus-negative prompts; aligns with your feedback ledger.',
      },
    ],
  },
  {
    task: 'agent-demo3',
    source: 'claude',
    dayOffset: 1,
    items: [
      {
        category: '论文',
        topic: '多模态文档理解',
        url: 'https://arxiv.org/abs/2601.01006',
        zhTitle: '示例：轻量版面模型与 VLM 分阶段读论文图表，显存占用减半',
        zhBody:
          '虚构演示候选（Claude）：先用规则筛掉纯装饰图，再把关键图表交给视觉模型精读，在学术图表问答基准上成本明显下降。适合做「值不值得精读」的粗筛参考。',
        enTitle:
          'Demo: staged figure reading cuts memory use while preserving QA accuracy',
        enBody:
          'Synthetic demo item (Claude): filters decorative figures with cheap layout rules before sending key figures to a vision-language model.',
      },
      {
        category: '开源',
        topic: '静态站点与隐私',
        url: 'https://github.com/example-lab/private-notes-static',
        zhTitle: '示例：把 Markdown 笔记发布为带密码保护的纯静态页面',
        zhBody:
          '虚构演示候选（Claude）：所有渲染在构建期完成、无需后端，强调读者端解密而非服务端鉴权；适合看本地优先内容外部分享的边界。',
        enTitle:
          'Demo: publishing Markdown notes as encrypted static pages without a backend',
        enBody:
          'Synthetic demo item (Claude): build-time rendering with client-side decryption and zero server-side session state.',
      },
      {
        category: '研究',
        topic: '文献综述自动化',
        url: 'https://arxiv.org/abs/2601.01007',
        zhTitle: '示例：系统综述筛选中，人工只看 AI 高置信候选项会漏掉多少关键论文？',
        zhBody:
          '虚构演示候选（Claude）：模拟不同自动化阈值下的召回率损失，结论支持「AI 排序但不替人做最终排除」的工作流定位。',
        enTitle:
          'Demo: recall loss when humans review only high-confidence AI candidates',
        enBody:
          'Synthetic demo item (Claude): simulates recall under automation thresholds; supports keeping final exclusion decisions with humans.',
      },
    ],
  },
];

export function buildDemoReports(
  nowMs: number,
  english: boolean,
): Array<{ path: string; report: Report }> {
  return SEEDS.map((batch) => {
    const date = new Date(nowMs - batch.dayOffset * 86400000)
      .toISOString()
      .slice(0, 10);
    const report = {
      date,
      task: batch.task,
      source: batch.source,
      items: batch.items.map((it) => ({
        title: english ? it.enTitle : it.zhTitle,
        category: it.category,
        url: it.url,
        topic: it.topic,
        body: english ? it.enBody : it.zhBody,
      })),
    };
    return { path: 'inbox/' + date + '-' + batch.task + '.json', report };
  });
}

export async function seedDemoStore(
  store: LocalStore,
  nowMs: number,
  english: boolean,
): Promise<number> {
  await store.open();
  const reports = buildDemoReports(nowMs, english);
  await store.transact(
    (tx) => {
      for (const r of reports) tx.addReport(r.path, r.report);
    },
    { remote: true },
  );
  return reports.reduce((sum, r) => sum + r.report.items.length, 0);
}
