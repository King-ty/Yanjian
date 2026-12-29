import { createAppearanceCoordinator } from '../../lib/app/appearance-coordinator.ts';

// Lightweight reactive AppFacade test double for jsdom component tests.
// Snapshot identity changes on setState() so useSyncExternalStore re-renders cleanly.
export function createMockController(initialState = {}, overrides = {}) {
  let state = {
    ready: true,
    githubConnected: false,
    githubRemembered: false,
    githubExpiresAt: null,
    syncing: false,
    dirty: false,
    pendingEdits:0,
    undo:null,
    zoteroMode:'after-sync',
    lastSyncedAt: null,
    lastError: null,
    syncMessage: '',
    syncProgress: null,
    updateAvailable: false,
    externalNotice: null,
    conflictsCount: 0,
    conflicts: [],
    autoSyncEnabled: true,
    workspaceKey:'',
    gatewayUrl: '',
    interests: '# Interests',
    connection: { ownerRepo: '', branch: 'main' },
    credentialStatus: { github: false, zotero: false, obsidianVault: false },
    integrations: { version: 1, links: {} },
    pendingExternal: {},
    feed: {
      items: [],
      records: [],
      counts: { pending: 0, accepted: 0, dismissed: 0, total: 0 },
    },
    ...initialState,
  };
  const listeners = new Set();
  const calls = [];
  const asyncRecord = (name, defaultResult) => async (...args) => {
    calls.push({ method: name, args });
    if (overrides[name]) return overrides[name](...args);
    return typeof defaultResult === "function" ? defaultResult(...args) : defaultResult;
  };
  const syncRecord = (name, defaultResult) => (...args) => {
    calls.push({ method: name, args });
    if (overrides[name]) return overrides[name](...args);
    return typeof defaultResult === "function" ? defaultResult(...args) : defaultResult;
  };
  const record = asyncRecord;

  const emptyStats = (days = 14) => ({
    days,
    startDate: days === null ? '' : '2026-12-12',
    endDate: '2026-12-25',
    overview: { total: 0, paperTotal:0,paperReviewed:0,paperAccepted:0,accepted: 0, dismissed: 0, pending: 0, decidedAcceptRate: null, aboutTotal: 0, aboutAccepted: 0, aboutPending: 0 },
    bySource: [],
    reasons: [],
    latency: { sameDay: 0, within1Day: 0, days2to3: 0, over3Days: 0, totalMeasured: 0 },
    positive: { starredRecords: 0, questionRecords: 0 },
  });
  const baseActions = {};
  for (const k of ['undoReview','skipUndo','dismiss', 'accept', 'appendPerspective', 'restore', 'saveRecord', 'deleteRecord', 'toggleStar', 'resolveConflict', 'saveInterests', 'saveIntegrations', 'reviewStats']) {
    baseActions[k] = record('actions.' + k, k === 'accept' ? 'NEW_ID' : k === 'reviewStats' ? (days = 14) => emptyStats(days) : undefined);
  }

  const memoryStore = new Map();
  const appearanceApi = createAppearanceCoordinator({
    storage: {
      getItem: (k) => memoryStore.get(k) ?? null,
      setItem: (k, v) => { memoryStore.set(k, String(v)); },
    },
    getSystemLanguages: () => ['zh-CN'],
    isSystemDark: () => false,
  }).api;

  const controller = {
    ...appearanceApi,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    getState: () => state,
    get calls() { return calls; },
    actions: { ...baseActions, ...(overrides.actions || {}) },
    setGatewayUrl: syncRecord('setGatewayUrl', undefined),
    setDemoActive: syncRecord('setDemoActive', undefined),
    setSyncPaused:record('setSyncPaused',undefined),
    syncTiming:()=>({paused:false,asOf:Date.now(),rateUntil:0,next:null,staged:null}),
    getSyncSchedule:()=>({minutes:10,daily:true,checkRemote:false,times:['09:00','20:00']}),
    setSyncSchedule:()=>{},
    onTimeChange:()=>{},
    setAutoSyncEnabled: syncRecord('setAutoSyncEnabled', undefined),
    connectWithPat: record('connectWithPat', undefined),
    openLocalWorkspace:record('openLocalWorkspace',undefined),
    disconnectGitHub: syncRecord('disconnectGitHub', undefined),
    syncNow: record('syncNow', undefined),
    startOAuth: record('startOAuth', undefined),
    applyWebUpdate: syncRecord('applyWebUpdate', undefined),
    listAgentTokens: record('listAgentTokens', []),
    mintAgentToken: record('mintAgentToken', { token: 'mint-tok', agent: 'chatgpt', expiresAt: 1767000000000, id: 'hash1' }),
    revokeAgentToken: record('revokeAgentToken', undefined),
    listDeletedRecords: record('listDeletedRecords', []),
    restoreDeletedRecord: record('restoreDeletedRecord', true),
    hasSlotToken: syncRecord('hasSlotToken', false),
    saveZoteroCredentials: record('saveZoteroCredentials', []),
    fetchZoteroCollectionsList: record('fetchZoteroCollectionsList', []),
    setZoteroCollectionKey: record('setZoteroCollectionKey', undefined),
    setZoteroMode:record('setZoteroMode',undefined),
    pushZoteroBatch:record('pushZoteroBatch',undefined),
    setZoteroAutoPush: record('setZoteroAutoPush', undefined),
    clearZoteroKey: syncRecord('clearZoteroKey', undefined),
    saveObsidianConfig: record('saveObsidianConfig', undefined),
    findZoteroMatch: record('findZoteroMatch', null),
    pushZotero: record('pushZotero', undefined),
    pushObsidian: record('pushObsidian', undefined),
    fetchGitHubRepoMeta: record('fetchGitHubRepoMeta', { id: 123456, private: true }),
    openObsidianLink: syncRecord('openObsidianLink', undefined),
    openExternalUrl: syncRecord('openExternalUrl', undefined),
    supportsShareInbox: false,
    supportsNotifications: false,
    getNotificationState: syncRecord('getNotificationState', () => ({
        settings: { watchEnabled: true, times: ['09:00', '20:00'], includeTitles: false },
        permissionEnabled: false,
        watchScheduled: false,
        reminderMode: 'timepoints-alarm',
        nextTriggerAt: 0,
        scheduledCount: 2,
        lastCheckAt: 0,
        lastFound: 0,
        lastCheckSummary: '',
        detail: '',
        lastNotice: '',
        error: '',
      })),
    observeNotifications: syncRecord('observeNotifications', () => () => {}),
    refreshNotificationStatus: record('refreshNotificationStatus', undefined),
    requestNotificationPermission: record('requestNotificationPermission', true),
    updateNotificationSettings: record('updateNotificationSettings', undefined),
    runInboxCheckNow: record('runInboxCheckNow', undefined),
    flushNotifications: record('flushNotifications', undefined),
    submitSharedUrl: record('submitSharedUrl', undefined),
    consumeSharedUrls: record('consumeSharedUrls', []),
    exportLocalBackup: record('exportLocalBackup', undefined),
    createLocalSnapshot: record('createLocalSnapshot',undefined),
    listLocalSnapshots: record('listLocalSnapshots',[]),
    clearExternalNotice: syncRecord('clearExternalNotice', undefined),
  };

  for (const [k, v] of Object.entries(overrides)) {
    if (k === 'actions') continue;
    if (typeof v !== 'function') controller[k] = v;
  }

  async function setState(patch) {
    const { act } = await import('react');
    await act(async () => {
      state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
      for (const fn of listeners) fn();
    });
  }

  return { controller, setState, getState: () => state, calls };
}
