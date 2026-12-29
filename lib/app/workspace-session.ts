import { backupAfterEdits } from './backup-actions.ts';
import { uncertain } from '../platform/zotero-jobs.ts';
import { scheduleZotero } from './zotero-delivery.ts';
import type { Platform, LocalStore } from '../platform/types.ts';
import type { StorageLike, CredentialPort } from '../platform/credentials.ts';
import { createMemoryLocalStore } from '../platform/memory-store.ts';
import { createRateWindow } from '../sync/http-client.ts';
import { createGitHubTransport } from '../sync/github-transport.ts';
import { createSyncCoordinator } from './sync-coordinator.ts';
import { createExternalServices } from './external-services.ts';
import { createActions } from '../usecases.ts';
import type { ConnectionConfig, ExternalNotice, LifecyclePort } from './types.ts';

export function workspaceKey(c: ConnectionConfig): string {
  return c.ownerRepo &&
    Number.isSafeInteger(c.expectedRepoId) &&
    (c.expectedRepoId ?? 0) > 0
    ? 'repo:' + c.expectedRepoId + ':' + encodeURIComponent(c.branch)
    : '';
}

export function workspaceFactory(platform: Platform) {
  const memory = new Map<string, LocalStore>();
  return (key: string) => {
    if (!key) return platform.workspace;
    if (platform.workspaceFor) return platform.workspaceFor(key);
    let store = memory.get(key);
    if (!store) {
      store = createMemoryLocalStore();
      memory.set(key, store);
    }
    return store;
  };
}

// A running operation owns its original store, branch and transport for its entire
// lifetime. A retired session can never resolve a new repository through a getter.
export function createWorkspaceSession(deps: {
  platform: Platform;
  storage: StorageLike;
  connection: ConnectionConfig;
  store: LocalStore;
  allowed: () => boolean;
  held: () => boolean;
  current: () => boolean;
  lifecycle?: LifecyclePort;
  onChange: () => void;
  onData: () => void;
  onNotice: (notice: ExternalNotice) => void;
}) {
  const { platform, store, connection } = deps;
  const key = workspaceKey(connection);
  const rateWindow = createRateWindow(deps.storage, key);
  let active = true;
  const aborter = new AbortController();
  const notify = () => {
    if (active) deps.onChange();
  };
  const githubToken = () =>
    active && deps.current() ? platform.credentials.read('github').token : '';
  const guardedFetch: typeof fetch = async (input, init) => {
    if (!active || !deps.current()) throw new Error('工作区已切换');
    const response = await platform.fetch(input, {
      ...init,
      signal: init?.signal
        ? AbortSignal.any([aborter.signal, init.signal])
        : aborter.signal,
    });
    if (!active || !deps.current()) throw new Error('工作区已切换');
    return response;
  };
  const credentials: CredentialPort = {
    ...platform.credentials,
    read(slot) {
      const value = platform.credentials.read(slot);
      if (slot === 'github' || !value.token) return value;
      const binding = deps.storage.getItem('yanjian.credential.owner.' + slot);
      return binding === JSON.stringify([key, value.generation])
        ? value
        : { token: '', generation: '', remembered: false };
    },
    save(slot, value) {
      if (!active || !deps.current()) throw new Error('工作区已切换');
      const cred = platform.credentials.save(slot, value);
      deps.storage.setItem(
        'yanjian.credential.owner.' + slot,
        JSON.stringify([key, cred.generation]),
      );
      return cred;
    },
    clear(slot) {
      if (active && this.read(slot).token) platform.credentials.clear(slot);
    },
  };
  // Sync and restore share one lock per verified workspace, even across tabs.
  const lock = (key && platform.syncLock.forWorkspace?.(key)) || platform.syncLock;
  const syncCoord = createSyncCoordinator({
    workspace: key,
    rateUntil: () => rateWindow.until(),
    store,
    storage: deps.storage,
    getTransport(beforeRequest) {
      const syncFetch: typeof fetch = async (input, init) => {
        beforeRequest();
        return guardedFetch(input, init);
      };
      const token = githubToken();
      if (!key || !token) return null;
      const transport = createGitHubTransport({
        ownerRepo: connection.ownerRepo,
        token,
        batchInitial: platform.kind === 'web',
        rateWindow,
        fetchImpl: syncFetch,
      });
      if (platform.shallowReader)
        transport.readInitial = platform.shallowReader({
          ownerRepo: connection.ownerRepo,
          token,
          fetchImpl: syncFetch,
          rateWindow,
        });
      return transport;
    },
    lock,
    getBranch: () => connection.branch,
    getExpectedRepoId: () => connection.expectedRepoId,
    canAutoSync: () => active && !!key && !!githubToken() && deps.allowed(),
    now: () => platform.now(),
    ...(deps.lifecycle ? { lifecycle: deps.lifecycle } : {}),
    onChange: notify,
  });
  const history = backupAfterEdits(store, () => platform.now());
  const actions = createActions({
    onUndoNotice(text) {
      if (active)
        deps.onNotice({
          kind: text === uncertain ? 'err' : 'ok',
          text,
          id: Date.now(),
        });
    },
    prepareRecord(tx, record) {
      if (active && credentials.read('zotero').token) scheduleZotero(tx, record);
    },
    store,
    onLocalEdit: () => {
      history.request();
      syncCoord.notifyLocalEdit();
    },
    now: () => new Date(platform.now()),
    deviceId: 'web-' + crypto.randomUUID().slice(0, 8),
  });

  const external = createExternalServices({
    store,
    credentials,
    fetchImpl: guardedFetch,
    getGithubToken: githubToken,
    getOwnerRepo: () => connection.ownerRepo,
    actions,
    active: () => active && deps.current(),
    onEdit: () => syncCoord.notifyLocalEdit(),
    onChange: notify,
    onNotice: (n) => {
      if (active) deps.onNotice(n);
    },
  });

  let deferred = false;
  function requestDelivery() {
    if (deps.held()) {
      deferred = true;
      return;
    }
    deferred = false;
    external.resumeZotero();
  }
  function holdBackground(held: boolean) {
    syncCoord.holdBackground(held);
    if (!held && deferred) requestDelivery();
  }
  const unsubscribe = store.subscribe((s) => {
    deps.onData();
    if (s.meta.zoteroJobs) requestDelivery();
  });
  function stop() {
    active = false;
    aborter.abort();
    history.stop();
    syncCoord.stop();
    unsubscribe();
  }
  return {
    store,
    key,
    lock,
    async previewChecks(
      input: Pick<import('./check-report.ts').ReportPorts, 'checks' | 'lastSuccessAt'>,
    ) {
      const { prepareCheckReport } = await import('./check-report.ts');
      if (!platform.clientInfo || !active || !deps.current())
        throw new Error('Unavailable');
      return prepareCheckReport({
        ...platform.clientInfo,
        at: platform.now(),
        checks: input.checks,
        lastSuccessAt: input.lastSuccessAt,
        target: { ...connection },
        lock,
        save: (name, text) => platform.downloadFile(name, text, 'application/json'),
        canSubmit: !!key && !!githubToken(),
        transport() {
          const token = githubToken();
          if (!token || !key || !active || !deps.current()) return null;
          return createGitHubTransport({
            ownerRepo: connection.ownerRepo,
            token,
            rateWindow,
            fetchImpl: guardedFetch,
          });
        },
      });
    },
    credentials,
    actions,
    external,
    syncCoord,
    stop,
    requestDelivery,
    holdBackground,
  };
}
