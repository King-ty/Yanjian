export type RecordKind = 'question' | 'paper' | 'idea' | 'note';

export interface RecordEntry {
  id: string;
  kind: RecordKind;
  title: string;
  topic: string;
  url: string;
  starred: boolean;
  updatedAt: string;
  links: string[];
  body: string;
}

export type Category = '论文' | '开源' | '研究' | '新闻' | '兴趣' | '博客';

export interface ReportItem {
  title: string;
  category: Category;
  url: string;
  topic: string;
  body: string;
  about?: string;
}

export interface Report {
  date: string;
  task: string;
  source?: string;
  items: ReportItem[];
}

export interface FeedbackItem {
  id: string;
  url: string;
  title: string;
  topic: string;
  category: Category | '';
  task: string;
  key: string;
  reason: string;
  at: string;
}

export interface FeedbackLedger {
  version: 1;
  items: FeedbackItem[];
}

export interface DeskData {
  version: 1;
  entries: RecordEntry[];
  dismissed?: string[];
  partial?: string[];
}

export type DecisionStatus = 'dismissed' | 'restored';

export interface Decision {
  status: DecisionStatus;
  reason: string;
  at: string;
  deviceId: string;
}

export type DecisionMap = Record<string, Decision>;

export interface Tombstone {
  id: string;
  kind: RecordKind;
  deletedAt: string;
  deviceId: string;
}

export type TombstoneMap = Record<string, Tombstone>;

export interface ExternalLinkZotero {
  key: string;
}

export interface ExternalLinkObsidian {
  path: string;
  vault: string;
}

export interface ObsidianConfig {
  repo: string;
  repoId: string;
  branch: string;
  dir: string;
  vault: string;
}

export interface ZoteroConfig {
  userId: string;
  collectionKey: string;
  autoPush?: boolean;
}

export interface IntegrationsData {
  version: 1;
  obsidian?: ObsidianConfig;
  zotero?: ZoteroConfig;
  links?: Record<
    string,
    { zotero?: ExternalLinkZotero; obsidian?: ExternalLinkObsidian }
  >;
}

export interface TreeEntry {
  path: string;
  mode: string;
  type: string;
  sha: string;
  size?: number;
  fullPath?: string;
}

export interface FoldedCandidateSummary {
  id: string;
  source: string;
  date: string;
  task: string;
  title: string;
  body: string;
}

export interface CandidateItem {
  id: string;
  status: 'pending' | 'accepted' | 'dismissed';
  recordId: string;
  reason: string;
  dedupKey: string;
  source: string;
  date: string;
  task: string;
  category: Category;
  topic: string;
  title: string;
  url: string;
  body: string;
  about?: string;
  folded?: FoldedCandidateSummary[];
}

export interface StatusSets {
  reasons?: Map<string, string>;
  accepted: Set<string>;
  dismissed: Set<string>;
  recordKeys: Map<string, string>;
  feedbackById: Map<string, FeedbackItem>;
  feedbackByKey: Map<string, FeedbackItem>;
}

export type Conflict =
  | {
      id: string;
      collection: 'records';
      entityId: string;
      base: RecordEntry | null;
      local: RecordEntry | null;
      remote: RecordEntry | null;
    }
  | {
      id: string;
      collection: 'decisions';
      entityId: string;
      base: Decision | null;
      local: Decision | null;
      remote: Decision | null;
    }
  | {
      id: string;
      collection: 'tombstones';
      entityId: string;
      base: Tombstone | null;
      local: Tombstone | null;
      remote: Tombstone | null;
    }
  | {
      id: string;
      collection: 'aliases';
      entityId: string;
      base: string | null;
      local: string | null;
      remote: string | null;
    }
  | {
      id: string;
      collection: 'integrations';
      entityId: string;
      base: unknown;
      local: unknown;
      remote: unknown;
    }
  | {
      id: string;
      collection: 'preferences';
      entityId: string;
      base: string | null;
      local: string | null;
      remote: string | null;
    };

export type ConflictResolution =
  | 'local'
  | 'remote'
  | { record: RecordEntry | null }
  | { decision: Decision | null };
