import {
  makeCheckReport,
  reportPath,
  type CheckInput,
} from '../domain/check-report.ts';
import {
  assertRepositoryIdentity,
  type GitHubTransport,
} from '../sync/github-transport.ts';
import type { SyncLock } from '../platform/locks.ts';
import type { ConnectionConfig } from './types.ts';

export type ReportPorts = CheckInput & {
  target: ConnectionConfig;
  lock: SyncLock;
  canSubmit: boolean;
  transport: () => GitHubTransport | null;
  copy: (text: string) => Promise<void>;
  save: (name: string, text: string) => void | Promise<void>;
};
export type ReportPreview = ReturnType<typeof prepareCheckReport>;

// A preview owns a frozen payload and its original workspace. Merely opening or
// dismissing it does not access the network or persist any information.
export function prepareCheckReport(opts: ReportPorts) {
  const data = makeCheckReport(opts);
  const text = JSON.stringify(data, null, 2) + '\n';
  const path = reportPath(data);
  const { ownerRepo, branch, expectedRepoId } = opts.target;
  const submit = async () =>
    opts.lock.run(async () => {
      const remote = opts.transport();
      if (!remote || !expectedRepoId) throw new Error('No active workspace');
      const meta = await remote.getRepoMeta();
      assertRepositoryIdentity(meta, ownerRepo, expectedRepoId, true);
      const head = await remote.getBranchHead(branch);
      const current = (await remote.readFilesAt(head, [path])).get(path);
      if (current === text) return;
      if (current !== null) throw new Error('Report exists');
      await remote.commitFiles({
        branch,
        expectedHeadOid: head,
        headline: 'Share inbox check report',
        opId: crypto.randomUUID(),
        changes: [{ path, content: text }],
      });
    });
  return {
    text,
    copy: () => opts.copy(text),
    save: async () => {
      await opts.save('yanjian-checks-' + data.at + '.json', text);
    },
    submit: opts.canSubmit ? submit : undefined,
  };
}
