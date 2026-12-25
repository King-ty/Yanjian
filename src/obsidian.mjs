import {validObsidianConfig, chooseObsidianPath, obsidianMarkdownFor} from './integrations.mjs';

export class ObsidianError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

const sha40 = s => typeof s === 'string' && /^[0-9a-f]{40}$/.test(s);
const encPath = p => p.split('/').map(encodeURIComponent).join('/');

async function ghCall(github, headers, repo, path, method = 'GET', body, raw = false) {
  const opts = {method, redirect: 'manual', cache: 'no-store', headers: {...headers}};
  if (raw) opts.headers.Accept = 'application/vnd.github.raw+json';
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const r = await github(`https://api.github.com/repos/${repo}` + path, opts);
  if (raw) {
    if (r.status === 404) return null;
    if (!r.ok) throw new ObsidianError('读取 vault 仓库文件失败 (' + r.status + ')。', 502);
    return r.text();
  }
  if (!r.ok) {
    if (r.status === 401) throw new ObsidianError('GitHub 登录已失效，请重新登录后再写入 vault。', 401);
    if (r.status === 403 || r.status === 404) throw new ObsidianError('无权访问 vault 仓库，请检查仓库名称与权限。', 400);
    if (r.status === 409 || r.status === 422) throw new ObsidianError('vault 仓库分支刚有更新，请重试一次。', 409);
    throw new ObsidianError('GitHub 写入失败 (' + r.status + ')。', 502);
  }
  if (r.status === 204) return {};
  return r.json();
}

export async function verifyObsidianRepo(github, headers, cfg) {
  if (!validObsidianConfig(cfg)) throw new ObsidianError('Obsidian 配置字段格式不正确（目录不能含特殊符号或 ..）。', 400);
  const meta = await ghCall(github, headers, cfg.repo, '', 'GET');
  if (meta.private !== true) throw new ObsidianError('Obsidian vault 仓库必须是私有仓库。', 400);
  if (String(meta.id) !== String(cfg.repoId)) throw new ObsidianError('vault 仓库数字 ID 与仓库名不匹配。', 400);
  if (meta.full_name !== cfg.repo || meta.archived) throw new ObsidianError('vault 仓库名称不匹配或已归档。', 400);
  const ref = await ghCall(github, headers, cfg.repo, '/git/ref/heads/' + cfg.branch);
  if (!sha40(ref?.object?.sha)) throw new ObsidianError('vault 分支不存在。', 400);
  return meta;
}

export async function pushToObsidian(github, headers, cfg, record, questionTitles = {}, existingLink = null) {
  if (!validObsidianConfig(cfg)) throw new ObsidianError('Obsidian 配置无效。', 400);
  const repo = cfg.repo, branch = cfg.branch;
  const ref = await ghCall(github, headers, repo, '/git/ref/heads/' + branch);
  const parentSha = ref?.object?.sha;
  if (!sha40(parentSha)) throw new ObsidianError('无法读取 vault 分支版本。', 502);

  const existingLookup = async p => {
    const txt = await ghCall(github, headers, repo, '/contents/' + encPath(p) + '?ref=' + parentSha, 'GET', undefined, true);
    if (txt === null) return null;
    return txt.length <= 512 * 1024 ? txt : null;
  };
  const targetPath = await chooseObsidianPath(cfg.dir, record, existingLookup, existingLink?.obsidian?.path || '');
  const content = obsidianMarkdownFor(record, questionTitles);
  const prevText = await existingLookup(targetPath);

  let status = 'created';
  if (prevText !== null) {
    status = prevText === content ? 'unchanged' : 'updated';
  }
  if (status === 'unchanged') {
    return {
      status, path: targetPath, vault: cfg.vault, commitSha: parentSha,
      deepLink: 'obsidian://open?vault=' + encodeURIComponent(cfg.vault) + '&file=' + encodeURIComponent(targetPath.replace(/\.md$/, '')),
    };
  }

  const commitInfo = await ghCall(github, headers, repo, '/git/commits/' + parentSha);
  const baseTree = commitInfo?.tree?.sha;
  if (!sha40(baseTree)) throw new ObsidianError('无法读取 vault 文件树。', 502);
  const staged = await ghCall(github, headers, repo, '/git/trees', 'POST', {
    base_tree: baseTree,
    tree: [{path: targetPath, mode: '100644', type: 'blob', content}],
  });
  if (!sha40(staged?.sha)) throw new ObsidianError('生成 vault 文件树失败。', 502);
  const commit = await ghCall(github, headers, repo, '/git/commits', 'POST', {
    message: 'Sync note from Yanjian (' + record.id + ')',
    tree: staged.sha,
    parents: [parentSha],
  });
  if (!sha40(commit?.sha)) throw new ObsidianError('生成 vault 提交失败。', 502);
  const updated = await ghCall(github, headers, repo, '/git/refs/heads/' + branch, 'PATCH', {
    sha: commit.sha, force: false,
  });
  if (updated?.object?.sha !== commit.sha) throw new ObsidianError('更新 vault 分支指针失败。', 502);

  return {
    status, path: targetPath, vault: cfg.vault, commitSha: commit.sha,
    deepLink: 'obsidian://open?vault=' + encodeURIComponent(cfg.vault) + '&file=' + encodeURIComponent(targetPath.replace(/\.md$/, '')),
  };
}
