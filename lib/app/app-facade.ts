import type { Platform } from '../platform/types.ts';
import { fetchWithInit } from '../utils/http.ts';
import type { Conflict, IntegrationsData } from '../domain/types.ts';
import type { SyncPhase } from '../sync/auto-sync.ts';
import {
  createGitHubTransport,
  type GitHubTransport,
} from '../sync/github-transport.ts';
import { createActions } from '../usecases.ts';
import { projectFeed, type ProjectedFeed } from '../domain/projection.ts';
import { createConnectionConfigStore } from './connection-config.ts';
import { startOAuthFlow, type OAuthExchangeResult } from './oauth-flow.ts';
import { createGatewayAdminClient } from './gateway-admin-client.ts';
import { createSyncCoordinator } from './sync-coordinator.ts';
import { createExternalServices } from './external-services.ts';
import type {
  AppConfigDefaults,
  ConnectionConfig,
  ExternalNotice,
  LifecyclePort,
  StorageLike,
  SyncProgressInfo,
  ZoteroCollection,
} from './types.ts';

export interface ControllerState {
  ready: boolean;
  feed: ProjectedFeed;
  integrations: IntegrationsData;
  interests: string;
  conflictsCount: number;
  conflicts: Conflict[];
  dirty: boolean;
  syncing: boolean;
  syncPhase: SyncPhase['phase'];
  syncProgress: SyncProgressInfo | null;
  syncMessage: string;
  lastSyncedAt: string | null;
  lastError: string | null;
  githubConnected: boolean;
  githubRemembered: boolean;
  githubExpiresAt: number | null;
  credentialStatus: {
    github: boolean;
    zotero: boolean;
    obsidianVault: boolean;
  };
  connection: ConnectionConfig;
  gatewayUrl: string;
  legacyGatewayUrl: string;
  autoSyncEnabled: boolean;
  pendingExternal: Record<string, boolean>;
  externalNotice: ExternalNotice | null;
  updateAvailable: boolean;
}

export function createAppFacade(deps: {
  platform: Platform;
  storage: StorageLike;
  sessionStorage?: StorageLike;
  configDefaults?: AppConfigDefaults;
  oauthBaseUrl?: string;
  oauthOrigin?: string;
  lifecycle?: LifecyclePort;
  watchUpdates?: (onUpdate: (apply: () => void) => void) => () => void;
  navigateTo?: (url: string) => void;
  oauthFlowRunner?: (opts: {
    gatewayUrl: string;
    remembered: boolean;
    returnHash: string;
    sessionStorage: StorageLike;
    storage: StorageLike;
    applyResult: (result: OAuthExchangeResult) => Promise<void>;
  }) => Promise<void>;
  persistStorage?: () => Promise<void>;
  returnHash?: () => string;
  shareSubmitRunner?: (url: string, note?: string) => Promise<void>;
  consumeSharedRunner?: () => Promise<string[]>;
}) {
  const { platform, storage } = deps;
  const store = platform.workspace;
  const credentials = platform.credentials;
  const configStore = createConnectionConfigStore(storage, deps.configDefaults || {});

  let connection = configStore.getConnection();
  let gatewayUrl = configStore.getGatewayUrl();
  let autoSyncEnabled = configStore.getAutoSyncEnabled();
  let externalNotice: ExternalNotice | null = null;
  let updateApply: (() => void) | null = null;
  let updateAvailable = false;
  let ready = false;
  let cachedFeed: ProjectedFeed = {
    items: [],
    records: [],
    counts: { pending: 0, accepted: 0, dismissed: 0, total: 0 },
  };
  let feedSeq = 0;

  const listeners = new Set<() => void>();

  function githubToken(): string {
    return credentials.read('github').token;
  }

  let transport: GitHubTransport | null = null;
  let transportKey = '';
  function ensureTransport(): GitHubTransport | null {
    const token = githubToken();
    if (!token || !connection.ownerRepo) {
      transport = null;
      transportKey = '';
      return null;
    }
    const key = token + '|' + connection.ownerRepo;
    if (!transport || transportKey !== key) {
      transport = createGitHubTransport({
        ownerRepo: connection.ownerRepo,
        token,
        fetchImpl: (input, init) => platform.fetch(input, init),
      });
      transportKey = key;
    }
    return transport;
  }

  function canAutoSync(): boolean {
    return autoSyncEnabled && !!githubToken() && !!connection.ownerRepo;
  }

  function rebuild(): void {
    uiState = buildUiState();
    for (const fn of listeners) fn();
  }

  const syncCoord = createSyncCoordinator({
    store,
    getTransport: ensureTransport,
    lock: platform.syncLock,
    getBranch: () => connection.branch,
    getExpectedRepoId: () => connection.expectedRepoId,
    canAutoSync,
    now: () => platform.now(),
    ...(deps.lifecycle ? { lifecycle: deps.lifecycle } : {}),
    onChange: rebuild,
  });

  async function refreshFeed(): Promise<void> {
    const seq = ++feedSeq;
    const feed = await projectFeed(store.getSnapshot().state);
    if (seq !== feedSeq) return;
    cachedFeed = feed;
    rebuild();
  }

  async function applyOAuthResult(result: OAuthExchangeResult): Promise<void> {
    const ownerRepo = result.ownerRepo || connection.ownerRepo;
    const branch = result.branch || connection.branch || 'main';
    const expectedRepoId =
      result.expectedRepoId !== undefined
        ? result.expectedRepoId
        : result.ownerRepo && result.ownerRepo !== connection.ownerRepo
          ? undefined
          : connection.expectedRepoId;
    connection = {
      ownerRepo,
      branch,
      ...(expectedRepoId !== undefined ? { expectedRepoId } : {}),
    };
    configStore.setConnection(connection);
    credentials.save('github', {
      token: result.token,
      remembered: result.remembered,
      ...(result.expiresIn !== undefined
        ? { expiresAt: platform.now() + result.expiresIn * 1000 }
        : {}),
    });
    transport = null;
    transportKey = '';
    syncCoord.resetConnectionState();
    rebuild();
    if (ownerRepo) {
      await syncCoord.syncNow();
      await refreshFeed();
    }
  }

  const baseActions = createActions({
    store,
    onLocalEdit: () => {
      syncCoord.notifyLocalEdit();
      void refreshFeed();
    },
    now: () => new Date(platform.now()),
    deviceId: 'web-' + crypto.randomUUID().slice(0, 8),
  });

  // Single canonical actions object (accept wraps autoPush; never two divergent entries).
  const actions = {
    ...baseActions,
    accept: async (...args: Parameters<typeof baseActions.accept>): Promise<string> => {
      const id = await baseActions.accept(...args);
      const rec = store.getSnapshot().state.records[id];
      if (
        id === args[0].id &&
        rec &&
        store.getSnapshot().state.integrations.zotero?.autoPush &&
        credentials.read('zotero').token
      ) {
        void external.pushZotero(rec);
      }
      return id;
    },
  };

  const external = createExternalServices({
    store,
    credentials,
    fetchImpl: platform.fetch,
    getGithubToken: githubToken,
    getOwnerRepo: () => connection.ownerRepo,
    actions: baseActions,
    onChange: rebuild,
    onNotice: (n) => {
      externalNotice = n;
      rebuild();
    },
  });

  // Consent can be revoked from a different tab. Never forward a replacement PAT.
  const approvedGateway = () =>
    configStore.getGatewayUrl() === gatewayUrl ? gatewayUrl : '';
  const admin = createGatewayAdminClient({
    fetchImpl: platform.fetch,
    getGatewayUrl: approvedGateway,
    getOwnerToken: githubToken,
  });

  function buildUiState(): ControllerState {
    const cred = credentials.read('github');
    const stateSnap = store.getSnapshot();
    const syncSnap = syncCoord.getSnapshot();
    return {
      ready,
      feed: cachedFeed,
      integrations: stateSnap.state.integrations,
      interests: stateSnap.state.interests,
      conflictsCount: stateSnap.conflicts.length,
      conflicts: stateSnap.conflicts,
      dirty: stateSnap.meta.dirtySince !== null,
      syncing: syncSnap.syncing,
      syncPhase: syncSnap.phase,
      syncProgress: syncSnap.progress,
      syncMessage: syncSnap.message,
      lastSyncedAt: syncSnap.lastSyncedAt,
      lastError: syncSnap.lastError,
      githubConnected: !!cred.token,
      githubRemembered: cred.remembered,
      githubExpiresAt: cred.expiresAt ?? null,
      credentialStatus: {
        github: !!cred.token,
        zotero: !!credentials.read('zotero').token,
        obsidianVault: !!credentials.read('obsidianVault').token,
      },
      connection: { ...connection },
      gatewayUrl,
      legacyGatewayUrl: configStore.getLegacyGatewayUrl(),
      autoSyncEnabled,
      pendingExternal: external.getPendingSnapshot(),
      externalNotice,
      updateAvailable,
    };
  }

  let uiState: ControllerState = buildUiState();

  const unsubStore = store.subscribe(() => {
    rebuild();
    void refreshFeed();
  });

  let stopLifecycle: (() => void) | null = null;
  let stopUpdates: (() => void) | null = null;

  const api = {
    actions,

    async start(): Promise<() => void> {
      await store.open();
      ready = true;
      await refreshFeed();
      rebuild();

      if (deps.persistStorage) void deps.persistStorage().catch(() => {});

      if (deps.watchUpdates) {
        stopUpdates = deps.watchUpdates((apply) => {
          updateApply = apply;
          updateAvailable = true;
          rebuild();
        });
      }

      await syncCoord.start(!!githubToken() && !!connection.ownerRepo);
      rebuild();
      void refreshFeed();

      stopLifecycle = () => syncCoord.stop();
      let stopped = false;
      return () => {
        if (stopped) return;
        stopped = true;
        unsubStore();
        stopLifecycle?.();
        stopUpdates?.();
      };
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    getState(): ControllerState {
      return uiState;
    },

    canAutoSync,

    setGatewayUrl(url: string) {
      gatewayUrl = configStore.setGatewayUrl(url);
      rebuild();
    },

    setAutoSyncEnabled(enabled: boolean) {
      autoSyncEnabled = enabled;
      configStore.setAutoSyncEnabled(enabled);
      syncCoord.setAutoSyncEnabled(enabled);
      rebuild();
    },

    async connectWithPat(opts: {
      ownerRepo: string;
      branch?: string;
      token: string;
      remembered: boolean;
      expectedRepoId?: number;
    }): Promise<void> {
      const ownerRepo = opts.ownerRepo
        .trim()
        .replace(/^https:\/\/github\.com\//, '')
        .replace(/\/+$/, '')
        .replace(/\.git$/, '');
      if (!/^[\w.-]+\/[\w.-]+$/.test(ownerRepo)) {
        throw new Error('仓库格式应为 owner/repo（例如 your-name/research-desk）');
      }
      const branch = (opts.branch || 'main').trim();
      const token = opts.token.trim();
      const testT = createGitHubTransport({
        ownerRepo,
        token,
        fetchImpl: (input, init) => platform.fetch(input, init),
      });
      const meta = await testT.getRepoMeta();
      if (meta.private !== true)
        throw new Error('为保护研究隐私，数据仓库必须是 Private 私有仓库');
      if (opts.expectedRepoId && Number(meta.id) !== Number(opts.expectedRepoId)) {
        throw new Error('仓库数字 ID 与预期不符');
      }
      await testT.getBranchHead(branch);
      const perms = (meta as unknown as { permissions?: { push?: boolean } })
        .permissions;
      if (perms && perms.push === false) {
        throw new Error(
          '该 Token 对此仓库只有读取权限，请使用具备 Contents 读写权限的 Fine-grained Token',
        );
      }

      if (gatewayUrl || configStore.getGatewayUrl())
        gatewayUrl = configStore.setGatewayUrl('');
      connection = {
        ownerRepo,
        branch,
        expectedRepoId: Number(meta.id) || opts.expectedRepoId,
      };
      configStore.setConnection(connection);
      credentials.save('github', { token, remembered: opts.remembered });
      transport = null;
      syncCoord.resetConnectionState();
      rebuild();
      await syncCoord.syncNow();
      await refreshFeed();
    },

    async applyOAuthResult(result: OAuthExchangeResult) {
      await applyOAuthResult(result);
    },
    supportsShareInbox: !!deps.shareSubmitRunner,
    async submitSharedUrl(url: string, note = '') {
      if (!deps.shareSubmitRunner) throw new Error('当前环境不支持链接投递');
      await deps.shareSubmitRunner(url, note);
      await syncCoord.syncNow();
      await refreshFeed();
    },
    async consumeSharedUrls(): Promise<string[]> {
      return deps.consumeSharedRunner ? deps.consumeSharedRunner() : [];
    },

    disconnectGitHub() {
      credentials.clear('github');
      if (gatewayUrl) gatewayUrl = configStore.setGatewayUrl('');
      syncCoord.resetConnectionState();
      transport = null;
      rebuild();
    },

    async syncNow() {
      await syncCoord.syncNow();
      await refreshFeed();
    },

    async startOAuth(remembered: boolean) {
      if (deps.oauthFlowRunner) {
        if (!approvedGateway()) throw new Error('请先填写兼容网关地址');
        await deps.oauthFlowRunner({
          gatewayUrl,
          remembered,
          returnHash: deps.returnHash ? deps.returnHash() : '#inbox',
          sessionStorage: deps.sessionStorage || storage,
          storage,
          applyResult: applyOAuthResult,
        });
        return;
      }
      if (!deps.navigateTo) throw new Error('当前环境不支持跳转授权');
      await startOAuthFlow({
        gatewayUrl: approvedGateway(),
        remembered,
        baseUrl: deps.oauthBaseUrl || '/',
        origin: deps.oauthOrigin || '',
        storage: deps.sessionStorage || storage,
        fetchImpl: platform.fetch,
        navigate: deps.navigateTo,
        ...(deps.returnHash ? { returnHash: deps.returnHash() } : {}),
      });
    },

    applyWebUpdate() {
      if (updateApply) updateApply();
    },

    ...admin,

    listDeletedRecords() {
      return baseActions.listDeletedRecords();
    },

    restoreDeletedRecord(id: string) {
      return baseActions.restoreDeletedRecord(id);
    },

    hasSlotToken(slot: 'zotero' | 'obsidianVault') {
      return external.hasSlotToken(slot);
    },

    saveZoteroCredentials: external.saveZoteroCredentials,
    fetchZoteroCollectionsList: external.fetchZoteroCollectionsList,
    setZoteroCollectionKey: external.setZoteroCollectionKey,
    setZoteroAutoPush: external.setZoteroAutoPush,
    clearZoteroKey: external.clearZoteroKey,
    saveObsidianConfig: external.saveObsidianConfig,
    findZoteroMatch: external.findZoteroMatch,
    pushZotero: external.pushZotero,
    pushObsidian: external.pushObsidian,

    async fetchGitHubRepoMeta(
      repo: string,
      token?: string,
    ): Promise<{ id?: number; private?: boolean }> {
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('仓库格式应为 owner/repo');
      const res = await fetchWithInit(
        platform.fetch,
        'https://api.github.com/repos/' + repo,
        {
          headers: {
            Accept: 'application/vnd.github+json',
            ...(token ? { Authorization: 'Bearer ' + token } : {}),
          },
          cache: 'no-store',
        },
      );
      if (!res.ok) throw new Error('读取仓库信息失败 (HTTP ' + res.status + ')');
      return (await res.json()) as { id?: number; private?: boolean };
    },

    openObsidianLink(recordId: string) {
      const link = store.getSnapshot().state.integrations.links?.[recordId]?.obsidian;
      if (link) {
        platform.openExternal(
          'obsidian://open?vault=' +
            encodeURIComponent(link.vault) +
            '&file=' +
            encodeURIComponent(link.path.replace(/\.md$/, '')),
        );
      }
    },

    openExternalUrl(url: string) {
      if (
        !url.startsWith('https://') &&
        !url.startsWith('obsidian://') &&
        !url.startsWith('zotero://')
      )
        return;
      platform.openExternal(url);
    },

    exportLocalBackup() {
      const data = {
        exportedAt: new Date(platform.now()).toISOString(),
        state: store.getSnapshot().state,
        conflicts: store.getSnapshot().conflicts,
        note: '本导出不含任何 GitHub/Zotero Token',
      };
      platform.downloadFile(
        'yanjian-local-backup-' + Date.now() + '.json',
        JSON.stringify(data, null, 2) + '\n',
      );
    },

    clearExternalNotice() {
      externalNotice = null;
      rebuild();
    },
  };

  return api;
}

export type AppFacade = ReturnType<typeof createAppFacade>;

export type { ZoteroCollection };
