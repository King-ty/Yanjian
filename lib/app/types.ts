import type { StorageLike } from '../platform/credentials.ts';
import type { SyncPhase } from '../sync/auto-sync.ts';

export interface ConnectionConfig {
  ownerRepo: string;
  branch: string;
  expectedRepoId?: number;
}

export interface AppConfigDefaults {
  ownerRepo?: string;
  gatewayUrl?: string;
}

export interface LifecyclePort {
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

export interface SyncCoordinatorSnapshot {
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
