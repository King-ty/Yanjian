export type SyncErrorKind =
  | 'retry'
  | 'blocked'
  | 'busy'
  | 'head-moved'
  | 'ambiguous'
  | 'unauthorized';

export class SyncError extends Error {
  kind: SyncErrorKind;
  status: number;
  retryAt: number;
  constructor(
    kind: SyncErrorKind,
    message: string,
    options: { status?: number; retryAt?: number } = {},
  ) {
    super(message);
    this.name = 'SyncError';
    this.kind = kind;
    this.status = options.status ?? 0;
    this.retryAt = options.retryAt ?? 0;
  }
}

export class HeadMovedError extends SyncError {
  constructor(message = 'Branch head moved during commit') {
    super('head-moved', message, { status: 409 });
    this.name = 'HeadMovedError';
  }
}

export class AmbiguousCommitError extends SyncError {
  opId: string;
  expectedHeadOid: string;
  constructor(
    opId: string,
    expectedHeadOid: string,
    message = 'Commit result unknown due to network interruption',
  ) {
    super('ambiguous', message, { status: 0 });
    this.name = 'AmbiguousCommitError';
    this.opId = opId;
    this.expectedHeadOid = expectedHeadOid;
  }
}
