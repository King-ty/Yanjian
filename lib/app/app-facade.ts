import { workspaceArchive } from '../domain/backup.ts';
import { zoteroMode } from './zotero-delivery.ts';
import { describeUndo } from '../domain/review-undo.ts';
import type { Platform } from '../platform/types.ts';
import { pendingEdits } from '../platform/workspace-tx.ts';
import { createPlatformActions } from './platform-actions.ts';
import type { Conflict, IntegrationsData } from '../domain/types.ts';
import type { SyncPhase } from '../sync/auto-sync.ts';
import {
  createWorkspaceSession,
  workspaceKey,
  workspaceFactory,
} from './workspace-session.ts';
import { verifyRepository } from './repository-identity.ts';
import type { LocalStore } from '../platform/types.ts';
import type { Credential } from '../platform/credentials.ts';
import type { ProjectedFeed } from '../domain/projection.ts';
import { createFeedRefresh } from './feed-refresh.ts';
import { createConnectionConfigStore } from './connection-config.ts';
import { startOAuthFlow, type OAuthExchangeResult } from './oauth-flow.ts';
import { createGatewayAdminClient } from './gateway-admin-client.ts';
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
  workspaceKey: string;
  feed: ProjectedFeed;
  undo: ReturnType<typeof describeUndo>;
  integrations: IntegrationsData;
  interests: string;
  conflictsCount: number;
  conflicts: Conflict[];
  dirty: boolean;
  pendingEdits: number;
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
  zoteroMode: ReturnType<typeof zoteroMode>;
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
  const selectStore = workspaceFactory(platform);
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
  let feedError: string | null = null;
  const projection = createFeedRefresh(
    (feed) => {
      feedError = null;
      cachedFeed = feed;
      rebuild();
    },
    () => {
      feedError = '收件箱刷新失败，请重试';
      rebuild();
    },
  );

  const listeners = new Set<() => void>();

  let intent = 0;
  let started = false;
  let identityError: string | null = null;
  function current(c: ConnectionConfig) {
    const saved = configStore.getConnection();
    return (
      c.ownerRepo === saved.ownerRepo &&
      c.branch === saved.branch &&
      c.expectedRepoId === saved.expectedRepoId
    );
  }
  function githubToken(): string {
    return current(connection) ? credentials.read('github').token : '';
  }
  function canAutoSync() {
    return autoSyncEnabled && !!session.key && !!githubToken();
  }
  function rebuild() {
    uiState = buildUiState();
    for (const fn of listeners) fn();
  }
  function createSession(c: ConnectionConfig, store: LocalStore) {
    return createWorkspaceSession({
      platform,
      storage,
      store,
      connection: c,
      current: () => current(c),
      allowed: () => autoSyncEnabled,
      ...(deps.lifecycle ? { lifecycle: deps.lifecycle } : {}),
      onChange: rebuild,
      onData() {
        uiState = buildUiState();
        void refreshFeed(rebuild).catch(() => {});
      },
      onNotice(n) {
        externalNotice = n;
        rebuild();
      },
    });
  }
  let session = createSession(connection, selectStore(workspaceKey(connection)));
  function refreshFeed(unchanged?: () => void): Promise<void> {
    return projection.refresh(session.store.getSnapshot().state, unchanged);
  }
  async function activate(
    next: ConnectionConfig,
    seq: number,
    credential?: Omit<Credential, 'generation'>,
    pat = false,
  ) {
    if (seq !== intent) return;
    const key = workspaceKey(next);
    const old = session;
    const target = key === old.key ? old.store : selectStore(key);
    try {
      await target.open();
      if (seq !== intent) return;
      if (pat && (gatewayUrl || configStore.getGatewayUrl()))
        gatewayUrl = configStore.setGatewayUrl('');
      if (credential) credentials.save('github', credential);
      connection = next;
      configStore.setConnection(next);
      old.stop();
      session = createSession(next, target);
      identityError = null;
      externalNotice = null;
      feedError = null;
      projection.reset();
      cachedFeed = {
        items: [],
        records: [],
        counts: { pending: 0, accepted: 0, dismissed: 0, total: 0 },
      };
      if (target !== old.store && old.store !== platform.workspace) old.store.close();
      rebuild();
    } finally {
      if (target !== session.store && target !== platform.workspace) target.close();
    }
    const active = session;
    await refreshFeed();
    if (seq !== intent) return;
    if (started) await active.syncCoord.start(false);
    if (key) await active.syncCoord.syncNow();
    if (session === active) await refreshFeed();
  }
  async function applyOAuthResult(result: OAuthExchangeResult, seq = ++intent) {
    const ownerRepo = result.ownerRepo || connection.ownerRepo;
    const branch = result.branch || connection.branch || 'main';
    const expectedRepoId =
      result.expectedRepoId ??
      (ownerRepo === connection.ownerRepo ? connection.expectedRepoId : undefined);
    const next = ownerRepo
      ? await verifyRepository(platform.fetch, result.token, {
          ownerRepo,
          branch,
          expectedRepoId,
        })
      : { ownerRepo, branch };
    await activate(next, seq, {
      token: result.token,
      remembered: result.remembered,
      ...(result.expiresIn !== undefined
        ? { expiresAt: platform.now() + result.expiresIn * 1000 }
        : {}),
    });
  }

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
    const stateSnap = session.store.getSnapshot();
    const syncSnap = session.syncCoord.getSnapshot();
    const connected = !!cred.token && current(connection);
    return {
      ready,
      workspaceKey: session.key,
      feed: cachedFeed,
      zoteroMode: zoteroMode(stateSnap),
      undo: describeUndo(stateSnap.undo),
      integrations: stateSnap.state.integrations,
      interests: stateSnap.state.interests,
      conflictsCount: stateSnap.conflicts.length,
      conflicts: stateSnap.conflicts,
      dirty: stateSnap.meta.dirtySince !== null,
      pendingEdits: pendingEdits(stateSnap.meta),
      syncing: syncSnap.syncing,
      syncPhase: syncSnap.phase,
      syncProgress: syncSnap.progress,
      syncMessage: syncSnap.message,
      lastSyncedAt: syncSnap.lastSyncedAt,
      lastError: identityError || feedError || syncSnap.lastError,
      githubConnected: connected,
      githubRemembered: cred.remembered,
      githubExpiresAt: cred.expiresAt ?? null,
      credentialStatus: {
        github: connected,
        zotero: !!session.credentials.read('zotero').token,
        obsidianVault: !!session.credentials.read('obsidianVault').token,
      },
      connection: { ...connection },
      gatewayUrl,
      legacyGatewayUrl: configStore.getLegacyGatewayUrl(),
      autoSyncEnabled,
      pendingExternal: session.external.getPendingSnapshot(),
      externalNotice,
      updateAvailable,
    };
  }

  async function verifyAndResume() {
    const seq = ++intent;
    try {
      const next = await verifyRepository(platform.fetch, githubToken(), connection);
      if (current(connection)) await activate(next, seq);
    } catch (error) {
      if (seq === intent) {
        identityError = error instanceof Error ? error.message : String(error);
        rebuild();
      }
    }
  }

  let uiState: ControllerState = buildUiState();

  let stopUpdates: (() => void) | null = null;

  const api = {
    get actions() {
      return session.actions;
    },

    async start(): Promise<() => void> {
      const initial = session;
      await initial.store.open();
      ready = true;
      initial.external.resumeZotero();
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

      const unobserve = credentials.observe(() => rebuild());
      started = true;
      if (
        initial === session &&
        !session.key &&
        connection.ownerRepo &&
        githubToken()
      ) {
        await verifyAndResume();
      } else if (initial === session) {
        await initial.syncCoord.start(canAutoSync());
      }
      rebuild();
      void refreshFeed().catch(() => {});
      let stopped = false;
      return () => {
        if (stopped) return;
        stopped = true;
        intent++;
        started = false;
        projection.reset();
        unobserve();
        session.stop();
        session.store.close();
        if (session.store !== platform.workspace) platform.workspace.close();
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
      session.syncCoord.setAutoSyncEnabled(enabled);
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
      const seq = ++intent;
      const branch = opts.branch?.trim() || 'main';
      const token = opts.token.trim();
      const next = await verifyRepository(
        platform.fetch,
        token,
        { ownerRepo, branch, expectedRepoId: opts.expectedRepoId },
        { verifyBranch: true, requirePush: true },
      );
      await activate(next, seq, { token, remembered: opts.remembered }, true);
    },

    async applyOAuthResult(result: OAuthExchangeResult) {
      await applyOAuthResult(result);
    },
    supportsShareInbox: !!deps.shareSubmitRunner,
    async submitSharedUrl(url: string, note = '') {
      if (!deps.shareSubmitRunner) throw new Error('当前环境不支持链接投递');
      const active = session;
      await deps.shareSubmitRunner(url, note);
      if (active !== session) return;
      await active.syncCoord.syncNow();
      await refreshFeed();
    },
    async consumeSharedUrls(): Promise<string[]> {
      return deps.consumeSharedRunner ? deps.consumeSharedRunner() : [];
    },

    disconnectGitHub() {
      intent++;
      credentials.clear('github');
      if (gatewayUrl) gatewayUrl = configStore.setGatewayUrl('');
      session.stop();
      session = createSession(connection, session.store);
      if (started) void session.syncCoord.start(false);
      rebuild();
    },

    async syncNow() {
      if (!session.key && githubToken() && connection.ownerRepo)
        return verifyAndResume();
      const active = session;
      await active.syncCoord.syncNow();
      if (session === active) await refreshFeed();
    },

    async startOAuth(remembered: boolean) {
      if (deps.oauthFlowRunner) {
        if (!approvedGateway()) throw new Error('请先填写兼容网关地址');
        const seq = ++intent;
        await deps.oauthFlowRunner({
          gatewayUrl,
          remembered,
          returnHash: deps.returnHash ? deps.returnHash() : '#inbox',
          sessionStorage: deps.sessionStorage || storage,
          storage,
          applyResult: (result) => applyOAuthResult(result, seq),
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
      return session.actions.listDeletedRecords();
    },

    restoreDeletedRecord(id: string) {
      return session.actions.restoreDeletedRecord(id);
    },

    hasSlotToken(slot: 'zotero' | 'obsidianVault') {
      return session.external.hasSlotToken(slot);
    },

    get saveZoteroCredentials() {
      return session.external.saveZoteroCredentials;
    },
    get fetchZoteroCollectionsList() {
      return session.external.fetchZoteroCollectionsList;
    },
    get setZoteroCollectionKey() {
      return session.external.setZoteroCollectionKey;
    },
    get setZoteroMode() {
      return session.external.setZoteroMode;
    },
    get pushZoteroBatch() {
      return session.external.pushZoteroBatch;
    },
    get setZoteroAutoPush() {
      return session.external.setZoteroAutoPush;
    },
    get clearZoteroKey() {
      return session.external.clearZoteroKey;
    },
    get saveObsidianConfig() {
      return session.external.saveObsidianConfig;
    },
    get findZoteroMatch() {
      return session.external.findZoteroMatch;
    },
    get pushZotero() {
      return session.external.pushZotero;
    },
    get pushObsidian() {
      return session.external.pushObsidian;
    },

    ...createPlatformActions(platform, () => session.store),
    async openLocalWorkspace() {
      const seq = ++intent;
      await platform.workspace.open();
      if (seq !== intent) return;
      credentials.clear('github');
      if (gatewayUrl) gatewayUrl = configStore.setGatewayUrl('');
      await activate({ ownerRepo: '', branch: 'main' }, seq);
    },
    async exportLocalBackup() {
      const active = session;
      const snap = active.store.getSnapshot();
      const archive = await workspaceArchive({
        exportedAt: new Date(platform.now()).toISOString(),
        state: snap.state,
        conflicts: snap.conflicts,
        pending: pendingEdits(snap.meta),
        source: active.key ? connection : null,
      });
      if (active !== session) throw Error('工作区已切换');
      platform.downloadFile(
        'yanjian-local-backup-' + Date.now() + '.json',
        JSON.stringify({ ...archive, note: '本导出不含任何 GitHub/Zotero Token' }) +
          '\n',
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
