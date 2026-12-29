export interface InitialDownload {
  head: string;
  resuming?: boolean;
  // Selected by the pinned tree walk. A resumed import omits staged blobs.
  entries: ReadonlyMap<string, string>;
  // Returns the number of successfully verified paths saved.
  stage: (texts: ReadonlyMap<string, string>) => Promise<number>;
}
export type InitialReader = (args: InitialDownload) => Promise<void>;
