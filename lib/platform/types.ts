import type { ReviewUndo } from '../domain/review-undo.ts';
import type { WorkspaceState, StoredBase } from '../domain/workspace.ts';
import type {
  Conflict,
  RecordEntry,
  Decision,
  Tombstone,
  IntegrationsData,
  Report,
} from '../domain/types.ts';

export type ZoteroMode = 'after-sync' | 'immediate' | 'manual';
export interface ZoteroJob {
  id: string;
  userId: string;
  token: string;
  mode: ZoteroMode;
  version: number;
  phase: 'waiting' | 'checking' | 'sending' | 'failed';
  undone?: boolean;
  attempted?: boolean;
  startedAt?: number;
}
export interface SyncMeta {
  restored?: 'offline' | 'reconnecting' | false;
  zoteroMode?: ZoteroMode;
  zoteroJobs?: Record<string, ZoteroJob>;
  dirtySince: number | null;
  editVersion?: number;
  pendingEdits?: number;
  unverifiedOps: string[];
  pendingCommit?: { opId: string; digest: string };
  notBefore: number;
  autoBlocked: string | null;
}

export interface LocalSnapshot {
  state: WorkspaceState;
  base: StoredBase;
  meta: SyncMeta;
  conflicts: Conflict[];
  revision: number;
  undo?: readonly ReviewUndo[];
}

export interface BackupRow {
  info: BackupInfo;
  state: WorkspaceState;
  conflicts?: Conflict[];
}

export interface BackupInfo {
  records?: number;
  reports?: number;
  bytes?: number;
  pending?: number;
  id: string;
  at: number;
  reason: string;
}

export interface WorkspaceTx {
  readonly state: WorkspaceState;
  readonly original: LocalSnapshot;
  putRecord(r: RecordEntry): void;
  deleteRecord(id: string): void;
  putDecision(cid: string, d: Decision): void;
  deleteDecision(cid: string): void;
  putTombstone(t: Tombstone): void;
  deleteTombstone(id: string): void;
  addReport(path: string, report: Report): void;
  setAliases(aliases: Record<string, string>): void;
  setIntegrations(integrations: IntegrationsData): void;
  setInterests(text: string): void;
  setBase(base: StoredBase): void;
  setUndo(steps: readonly ReviewUndo[]): void;
  setConflicts(conflicts: Conflict[]): void;
  updateMeta(patch: Partial<SyncMeta>): void;
  applyWorkspace(next: WorkspaceState): void;
  /** Replace the local report cache only during an explicit, protected restore. */
  restoreReports(reports: WorkspaceState['reports']): void;
}

export type DownloadRow = { scope: string; sha: string; text: string };
export interface DownloadStore {
  read(paths: readonly string[]): Promise<Map<string, DownloadRow>>;
  save(entries: ReadonlyMap<string, DownloadRow>): Promise<void>;
  clear(): Promise<void>;
}
export interface LocalStore {
  /** Incomplete remote files, deliberately outside the current workspace. */
  downloads?: DownloadStore;
  /** Call before inspecting the base contents. Memory stores keep them resident. */
  ensureBase?(checkRevision?: boolean): Promise<void>;
  open(): Promise<void>;
  getSnapshot(): LocalSnapshot;
  subscribe(listener: (snapshot: LocalSnapshot) => void): () => void;
  transact(
    mutator: (tx: WorkspaceTx) => void,
    opts?: { forceBackup?: boolean; reason?: string; remote?: boolean },
  ): Promise<void>;
  reload(): Promise<void>;
  listBackups(): Promise<BackupInfo[]>;
  readBackupRow(id: string): Promise<BackupRow | null>;
  readBackup(id: string): Promise<WorkspaceState | null>;
  close(): void;
}

import type { CredentialPort } from './credentials.ts';
import type { SyncLock } from './locks.ts';

export interface InboxWatchRepoConfig {
  ownerRepo: string;
  branch: string;
  expectedRepoId?: number;
}

export interface InboxWatchLabels {
  title: string;
  bodyCount: string;
  bodyTitles: string;
}

export interface NotificationStatusData {
  checks?: import('../domain/check-history.ts').WatchCheck[];
  lastSuccessAt?: number;
  permissionEnabled: boolean;
  watchScheduled: boolean;
  reminderMode: string;
  nextTriggerAt: number;
  scheduledCount: number;
  lastCheckAt: number;
  lastFound: number;
  lastCheckSummary: string;
  detail?: string;
}

export interface NotificationPort {
  status(): Promise<NotificationStatusData>;
  requestPermission(): Promise<{ permissionEnabled: boolean }>;
  postLocal(opts: {
    notifId: string;
    title: string;
    body: string;
    target: string;
  }): Promise<{ posted: boolean }>;
  configureWatch(opts: {
    enabled: boolean;
    times: string[];
    includeTitles: boolean;
    runNow?: boolean;
    repo: InboxWatchRepoConfig;
    labels?: InboxWatchLabels;
  }): Promise<NotificationStatusData>;
}

export interface Platform {
  kind: 'web' | 'node' | 'mobile';
  clientInfo?: {
    platform: string;
    version: string;
    copy: (s: string) => Promise<void>;
  };
  shallowReader?: (
    options: import('../sync/shallow-download.ts').ShallowOptions,
  ) => import('../sync/initial-download.ts').InitialReader;
  workspace: LocalStore;
  workspaceFor?: (key: string) => LocalStore;
  credentials: CredentialPort;
  fetch: typeof fetch;
  openExternal(url: string): void;
  downloadFile(name: string, contents: string, type?: string): void | Promise<void>;
  syncLock: SyncLock;
  now(): number;
  notifications?: NotificationPort;
}
