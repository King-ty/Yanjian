import type { Conflict, IntegrationsData } from '../domain/types.ts';
import type { ProjectedFeed } from '../domain/projection.ts';
import type { describeUndo } from '../domain/review-undo.ts';
import type { ZoteroMode } from '../platform/types.ts';
import type { StorageLike } from '../platform/credentials.ts';
import type { SyncPhase } from '../sync/auto-sync.ts';

export interface ConnectionConfig {
  ownerRepo: string;
  branch: string;
  expectedRepoId?: number;
}

export interface AppConfigDefaults {
  ownerRepo?: string;
}

export interface LifecyclePort {
  isForeground?: () => boolean;
  onForeground(cb: () => void): () => void;
  onHidden(cb: () => void): () => void;
}

export type ExternalNotice = {
  kind: 'ok' | 'err';
  text: string;
  deepLink?: string;
  id: number;
};

export interface SyncProgressInfo {
  label: string;
  done?: number;
  total?: number;
}

export type RepositorySetup = 'checking' | 'initializing' | 'initialized' | 'existing';

export interface SyncCoordinatorSnapshot {
  repositorySetup: RepositorySetup;
  phase: SyncPhase['phase'];
  progress: SyncProgressInfo | null;
  message: string;
  lastSyncedAt: string | null;
  lastError: string | null;
  syncing: boolean;
}

export interface AgentTokenRow {
  id: string;
  agent: string;
  createdAt: number | null;
  expiresAt: number | null;
}

export interface MintedAgentToken {
  token: string;
  id: string;
  agent: string;
  expiresAt: number;
}

export interface ZoteroCollection {
  key: string;
  name: string;
}

export type { StorageLike };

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
  repositorySetup: RepositorySetup;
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
  zoteroMode: ZoteroMode;
  pendingExternal: Record<string, boolean>;
  externalNotice: ExternalNotice | null;
  updateAvailable: boolean;
}
