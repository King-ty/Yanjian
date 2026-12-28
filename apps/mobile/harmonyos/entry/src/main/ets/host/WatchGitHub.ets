import { InboxSource, TreeEntry, TreePage } from './InboxTree';

interface RepoMeta { id: number; full_name: string; private: boolean; archived: boolean; }
interface GitObject { sha: string; }
interface GitRef { object: GitObject; }
interface GitCommit { sha: string; tree: GitObject; }
interface GitEntry { sha: string; mode: string; path: string; type: string; }
interface GitTree { sha: string; tree: GitEntry[]; truncated: boolean; }
interface InboxItem { title: string; }
interface InboxFile { date: string; task: string; items: InboxItem[]; }
type ReadGit = (path: string, raw: boolean) => Promise<string>;

export class WatchGitHub implements InboxSource {
  private read: ReadGit;
  private head: string = '';
  scope: string = '';

  constructor(read: ReadGit) {
    this.read = read;
  }

  async root(owner: string, branch: string, expected: number): Promise<string> {
    if (!/^[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+$/.test(owner) || !branch || branch.includes('..')) throw new Error('invalid repository');
    const repo = JSON.parse(await this.read('',false)) as RepoMeta;
    if (!Number.isSafeInteger(repo.id) || repo.id <= 0 || (expected > 0 && expected !== repo.id) ||
        repo.private !== true || repo.archived !== false || owner.toLowerCase() !== repo.full_name.toLowerCase()) throw new Error('repository changed');
    this.scope = String(repo.id) + ':' + branch;
    const ref = JSON.parse(await this.read('/git/ref/heads/' + encodeURIComponent(branch),false)) as GitRef;
    this.head = ref.object.sha;
    if (!/^[0-9a-f]{40}$/.test(this.head)) throw new Error('invalid head');
    const commit = JSON.parse(await this.read('/git/commits/' + this.head,false)) as GitCommit;
    if (commit.sha !== this.head) throw new Error('unexpected commit');
    return commit.tree.sha;
  }

  async list(sha: string): Promise<TreePage> {
    const page = JSON.parse(await this.read('/git/trees/' + sha,false)) as GitTree;
    if (page.sha !== sha || page.truncated !== false || !Array.isArray(page.tree)) throw new Error('incomplete tree');
    const rows: TreeEntry[] = [];
    for (const e of page.tree) {
      const folder = e.type === 'tree' && e.mode === '040000';
      if (!folder && !(e.type === 'blob' && (e.mode === '100644' || e.mode === '100755'))) continue;
      rows.push({path:e.path,sha:e.sha,tree:folder});
    }
    return {entries:rows,truncated:false};
  }

  private async report(path: string): Promise<InboxFile> {
    return JSON.parse(await this.read('/contents/' + path + '?ref=' + this.head,true)) as InboxFile;
  }

  async equivalent(a: string, b: string): Promise<boolean> {
    const keys: string[] = ['date','task','source','items','category','title','url','topic','body','about'];
    const first = await this.report(a);
    const second = await this.report(b);
    return JSON.stringify(first,keys) === JSON.stringify(second,keys);
  }

  async titles(path: string, name: string): Promise<string[]> {
    const r = await this.report(path);
    if (name !== r.date + '-' + r.task + '.json' || !Array.isArray(r.items)) throw new Error('report mismatch');
    const out: string[] = [];
    for (const item of r.items) {
      if (typeof item.title !== 'string' || !item.title.trim()) throw new Error('invalid title');
      out.push(item.title.trim());
    }
    return out;
  }
}
