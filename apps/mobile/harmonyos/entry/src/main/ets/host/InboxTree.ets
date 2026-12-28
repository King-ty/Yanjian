// Pure ArkTS. The same source runs against deterministic directory fixtures.
export interface TreeEntry { path: string; sha: string; tree: boolean; }
export interface TreePage { entries: TreeEntry[]; truncated: boolean; }
export interface InboxSource {
  list(sha: string): Promise<TreePage>;
  titles(path: string, name: string): Promise<string[]>;
  equivalent(a: string, b: string): Promise<boolean>;
}
export interface Delivery { name: string; titles: string[]; }

function folder(path: string): boolean {
  return /^inbox(?:\/[0-9]{4}(?:\/(?:0[1-9]|1[0-2])(?:\/(?:0[1-9]|[12][0-9]|3[01]))?)?)?$/.test(path);
}

function logical(path: string): string {
  const flat = path.slice(6).replace(/^([0-9]{4})\/([0-9]{2})\/([0-9]{2})\//, '$1-$2-$3-');
  if (!path.startsWith('inbox/') || !/^\d{4}-\d{2}-\d{2}-(daily|weekly|start|agent-[a-z0-9][a-z0-9-]{0,23})\.json$/.test(flat)) return '';
  const date = flat.slice(0,10);
  const d = new Date(date+'T00:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10) === date ? flat : '';
}

export class InboxTree {
  entries: TreeEntry[] = [];
  names: string[] = [];
  pending: Delivery[] = [];
  found: number = 0;
  private files: Map<string, TreeEntry> = new Map<string, TreeEntry>();
  private previous: Map<string, string> = new Map<string, string>();
  private children: Map<string, TreeEntry[]> = new Map<string, TreeEntry[]>();

  async scan(root: string, before: TreeEntry[], known: Set<string> | null, source: InboxSource): Promise<void> {
    for (const e of before) {
      if (e.tree) this.previous.set(e.path, e.sha);
      if (e.path === '') continue;
      const i = e.path.lastIndexOf('/');
      const parent = i < 0 ? '' : e.path.slice(0,i);
      const rows = this.children.get(parent) ?? new Array<TreeEntry>();
      const child: TreeEntry = {path:e.path.slice(i+1),sha:e.sha,tree:e.tree};
      rows.push(child);
      this.children.set(parent, rows);
    }
    await this.walk(root,'',source);
    this.names = Array.from(this.files.keys()).sort();
    if (known === null) return;
    for (const name of this.names) {
      if (known.has(name)) continue;
      const file = this.files.get(name);
      if (!file) throw new Error('missing delivery');
      const titles = await source.titles(file.path,name);
      if (titles.length > 8) throw new Error('invalid items');
      this.found += titles.length;
      this.pending.push({name:name,titles:titles});
    }
  }

  private async walk(sha: string, dir: string, source: InboxSource): Promise<void> {
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('invalid tree');
    this.entries.push({path:dir,sha:sha,tree:true});
    let rows: TreeEntry[];
    if (this.previous.get(dir) === sha) {
      rows = this.children.get(dir) ?? new Array<TreeEntry>();
    } else {
      const page = await source.list(sha);
      if (page.truncated !== false || !Array.isArray(page.entries)) throw new Error('incomplete tree');
      rows = page.entries;
    }
    const seen = new Set<string>();
    for (const e of rows) {
      if (!e.path || e.path.includes('/') || e.path.includes('\\') || e.path === '.' || e.path === '..' ||
          !/^[0-9a-f]{40}$/.test(e.sha) || seen.has(e.path)) throw new Error('invalid entry');
      seen.add(e.path);
      const path = dir ? dir + '/' + e.path : e.path;
      if (e.tree) {
        if (folder(path)) await this.walk(e.sha,path,source);
        continue;
      }
      const name = logical(path);
      if (!name) continue;
      const file: TreeEntry = {path:path,sha:e.sha,tree:false};
      const other = this.files.get(name);
      if (other && other.sha !== e.sha && !(await source.equivalent(other.path,path))) throw new Error('report conflict');
      this.entries.push(file);
      this.files.set(name,file);
    }
  }
}
