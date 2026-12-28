import { projectFeed, type ProjectedFeed } from '../domain/projection.ts';
import type { WorkspaceState } from '../domain/workspace.ts';

// Share work only while all four immutable inputs are the same. An older projection
// can finish after its successor but may never publish to the new session.
export function createFeedRefresh(
  publish: (feed: ProjectedFeed) => void,
  failed?: () => void,
) {
  let last: { state: WorkspaceState; task: Promise<void> } | undefined;
  return {
    reset() {
      last = undefined;
    },
    refresh(state: WorkspaceState, unchanged?: () => void): Promise<void> {
      const prev = last?.state;
      if (
        last &&
        prev &&
        state.reports === prev.reports &&
        state.aliases === prev.aliases &&
        state.decisions === prev.decisions &&
        state.records === prev.records
      ) {
        unchanged?.();
        return last.task;
      }
      const task = projectFeed(state)
        .then((feed) => {
          if (last?.task === task) publish(feed);
        })
        .catch((e) => {
          if (last?.task !== task) return;
          last = undefined;
          failed?.();
          throw e;
        });
      last = { state, task };
      return task;
    },
  };
}
