import type { ConnectionConfig, StorageLike } from '../../app/types.ts';
import type { createConnectionConfigStore } from '../../app/connection-config.ts';

const DEFAULT_BRANCH = 'yanjian.qa.default-branch.v1';

function validBranch(value: string): boolean {
  return /^[\w.-]{1,200}$/.test(value) && !value.includes('..');
}

// The QA build pins a repository. A tester may still switch between its
// branches. Changing the build's seed explicitly starts a fresh selection.
export function bindQaConnection(
  storage: StorageLike,
  store: ReturnType<typeof createConnectionConfigStore>,
  target: ConnectionConfig,
) {
  if (!validBranch(target.branch)) throw new Error('Invalid QA branch');
  const selection = (): ConnectionConfig => {
    const saved = store.getConnection();
    const trusted =
      storage.getItem(DEFAULT_BRANCH) === target.branch &&
      target.expectedRepoId !== undefined &&
      saved.expectedRepoId === target.expectedRepoId &&
      saved.ownerRepo.toLowerCase() === target.ownerRepo.toLowerCase() &&
      validBranch(saved.branch);
    return { ...target, branch: trusted ? saved.branch : target.branch };
  };
  const initial = selection();
  store.setConnection(initial);
  const active = store.getConnection();
  if (
    active.ownerRepo !== target.ownerRepo ||
    active.expectedRepoId !== target.expectedRepoId ||
    active.branch !== initial.branch
  )
    throw new Error('Unable to persist QA connection');
  storage.setItem(DEFAULT_BRANCH, target.branch);
  return selection;
}
