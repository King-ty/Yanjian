import { createHash } from 'node:crypto';

function sha1Hex(buf) {
  return createHash('sha1').update(buf).digest('hex');
}

function gitBlobSha(buf) {
  const body = typeof buf === 'string' ? Buffer.from(buf, 'utf8') : buf;
  return sha1Hex(Buffer.concat([Buffer.from(`blob ${body.length}\0`), body]));
}

export function createFakeGitHub({
  ownerRepo = 'owner/research-desk',
  branch = 'main',
  initialFiles = {},
  privateRepo = true,
  repoId = 123456,
} = {}) {
  const [owner] = ownerRepo.split('/');
  const blobs = new Map(); // sha -> Buffer
  const trees = new Map(); // sha -> Array<{path, mode, type, sha, size?}>
  const commits = new Map(); // sha -> {sha, tree, parents, message, time}
  const branches = new Map();
  const nonces = new Map();

  function putBlob(text) {
    const buf = Buffer.from(text, 'utf8');
    const sha = gitBlobSha(buf);
    blobs.set(sha, buf);
    return { sha, size: buf.length };
  }

  function buildTreeFromFiles(fileMap) {
    // fileMap: Map<path, contentText> or plain object
    const entries = new Map();
    const raw = fileMap instanceof Map ? fileMap : new Map(Object.entries(fileMap));
    for (const [path, content] of raw) {
      if (content === null || content === undefined) continue;
      const { sha, size } = putBlob(content);
      entries.set(path, { path, sha, type: 'blob', mode: '100644', size });
    }

    function buildDir(dirPrefix) {
      const children = new Map(); // name -> {type, sha, ...}
      for (const [path, entry] of entries) {
        if (dirPrefix && !path.startsWith(dirPrefix + '/')) continue;
        const rest = dirPrefix ? path.slice(dirPrefix.length + 1) : path;
        if (!rest) continue;
        const slash = rest.indexOf('/');
        if (slash === -1) {
          children.set(rest, entry);
        } else {
          const name = rest.slice(0, slash);
          if (!children.has(name) || children.get(name).type === 'tree') {
            children.set(name, { type: 'tree', name, mode: '040000' });
          }
        }
      }
      const out = [];
      for (const name of [...children.keys()].sort()) {
        const child = children.get(name);
        if (child.type === 'tree') {
          const subSha = buildDir(dirPrefix ? dirPrefix + '/' + name : name);
          out.push({ path: name, mode: '040000', type: 'tree', sha: subSha });
        } else {
          out.push({ path: name, mode: child.mode, type: 'blob', sha: child.sha, size: child.size });
        }
      }
      const canonical = out.map((e) => `${e.mode} ${e.type} ${e.sha}\t${e.path}`).join('\n');
      const treeSha = sha1Hex(`tree ${canonical.length}\0${canonical}`);
      trees.set(treeSha, out);
      return treeSha;
    }

    return buildDir('');
  }

  // A content GET reads one immutable blob. Materializing the entire
  // checkout for each path makes server-side allocations dominate sync.
  function fileAtCommit(commitSha, path) {
    let row = { type: 'tree', sha: commits.get(commitSha)?.tree };
    for (const part of path.split('/')) {
      if (row?.type !== 'tree') return undefined;
      row = trees.get(row.sha)?.find((entry) => entry.path === part);
    }
    return row?.type === 'blob' ? blobs.get(row.sha).toString('utf8') : undefined;
  }

  function filesAtCommit(commitSha) {
    const commit = commits.get(commitSha);
    if (!commit) throw new Error('Unknown commit ' + commitSha);
    const out = new Map();
    function walk(treeSha, prefix) {
      const rows = trees.get(treeSha) || [];
      for (const e of rows) {
        const p = prefix ? prefix + '/' + e.path : e.path;
        if (e.type === 'tree') walk(e.sha, p);
        else {
          const buf = blobs.get(e.sha);
          out.set(p, buf.toString('utf8'));
        }
      }
    }
    walk(commit.tree, '');
    return out;
  }

  function filesAtTreeSha(treeSha) {
    const out = new Map();
    function walk(sha, prefix) {
      for (const e of trees.get(sha) || []) {
        const p = prefix ? prefix + '/' + e.path : e.path;
        if (e.type === 'tree') walk(e.sha, p);
        else out.set(p, (blobs.get(e.sha) || Buffer.alloc(0)).toString('utf8'));
      }
    }
    walk(treeSha, '');
    return out;
  }

  function isAncestor(maybeAncestor, descendantSha) {
    const seen = new Set();
    const queue = [descendantSha];
    while (queue.length) {
      const cur = queue.shift();
      if (cur === maybeAncestor) return true;
      if (seen.has(cur)) continue;
      seen.add(cur);
      for (const p of commits.get(cur)?.parents || []) queue.push(p);
    }
    return false;
  }

  function makeCommit({ treeSha, parents, message }) {
    const time = Date.now() + (nonces.get(message) || 0);
    nonces.set(message, (nonces.get(message) || 0) + 1);
    const sha = sha1Hex(
      `commit ${treeSha} ${parents.join(',')} ${time}\0${message}\n`,
    );
    commits.set(sha, { sha, tree: treeSha, parents, message, time });
    return sha;
  }

  const initTree = buildTreeFromFiles(initialFiles);
  const initCommit = makeCommit({ treeSha: initTree, parents: [], message: 'Initial commit' });
  branches.set(branch, initCommit);

  const requestLog = [];
  const hooks = {
    beforeCommitMutation: null, // async () => void, runs before CAS check
    dropResponseAfterCommit: false, // apply commit then throw network error
    onRequest: null, // optional sync hook(info) -> Response | null | undefined
  };

  function findTreeForRef(refOrSha) {
    if (trees.has(refOrSha)) return refOrSha;
    const c = commits.get(refOrSha);
    if (c) return c.tree;
    // Resolve branch name
    const b = branches.get(refOrSha);
    if (b) return commits.get(b).tree;
    return null;
  }

  async function handleFetch(input, init = {}) {
    const url = typeof input === 'string' ? input : input.url;
    const method = (init.method || 'GET').toUpperCase();
    requestLog.push({ method, url });
    if (hooks.onRequest) {
      const custom = await hooks.onRequest({ method, url, init });
      if (custom) return custom;
    }

    const u = new URL(url);
    const headers = init.headers || {};
    const authz = headers instanceof Headers ? headers.get('authorization') : Object.entries(headers).find(([k]) => k.toLowerCase() === 'authorization')?.[1];
    if (!authz || !String(authz).startsWith('Bearer ')) {
      return jsonRes(401, { message: 'Bad credentials' });
    }

    if (u.hostname === 'api.github.com' && u.pathname === '/graphql' && method === 'POST') {
      const body = JSON.parse(String(init.body || '{}'));
      const q = body.query || '';
      if (body.operationName==='ReadBlobs') {
        const v=body.variables;
        if(v.owner+'/'+v.name!==ownerRepo)return jsonRes(200,{data:{repository:null}});
        const repository={};
        for(let i=0;v['oid'+i];i++){
          const oid=v['oid'+i],data=blobs.get(oid);
          repository['b'+i]=data?{oid,byteSize:data.length,text:data.toString('utf8'),isTruncated:false}:null;
        }
        return jsonRes(200,{data:{repository}});
      }
      if (q.includes('createCommitOnBranch')) {
        const inputObj = body.variables?.input || {};
        const repoOk = inputObj.branch?.repositoryNameWithOwner === ownerRepo;
        const rawBranch = inputObj.branch?.branchName || branch;
        const bName = rawBranch.startsWith('refs/heads/') ? rawBranch.slice('refs/heads/'.length) : rawBranch;
        if (!repoOk || !branches.has(bName)) {
          return jsonRes(200, {
            data: { createCommitOnBranch: null },
            errors: [{ message: 'Could not resolve to a Repository or Branch.', type: 'NOT_FOUND' }],
          });
        }
        if (hooks.beforeCommitMutation) {
          const fn = hooks.beforeCommitMutation;
          hooks.beforeCommitMutation = null;
          await fn();
        }
        const curHead = branches.get(bName);
        if (inputObj.expectedHeadOid !== curHead) {
          return jsonRes(200, {
            data: { createCommitOnBranch: null },
            errors: [
              {
                message: `Expected branch to point to "${inputObj.expectedHeadOid}", but it was "${curHead}".`,
                type: 'STALE_OBJECT',
              },
            ],
          });
        }

        const changes = inputObj.fileChanges || {};
        const additions = changes.additions || [];
        const deletions = changes.deletions || [];
        const paths = [...additions.map((a) => a.path), ...deletions.map((d) => d.path)];
        if (new Set(paths).size !== paths.length) {
          return jsonRes(200, {
            data: null,
            errors: [{ message: 'Duplicate path in fileChanges' }],
          });
        }

        const files = filesAtCommit(curHead);
        for (const d of deletions) {
          // Exact GitHub behavior: deleting a non-existent path aborts the whole commit.
          if (!files.has(d.path)) {
            return jsonRes(200, {
              data: { createCommitOnBranch: null },
              errors: [{ message: `Could not delete file: ${d.path} does not exist.` }],
            });
          }
        }
        for (const a of additions) {
          if (typeof a.contents !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(a.contents) || a.contents.length % 4 !== 0) {
            return jsonRes(200, { data: null, errors: [{ message: 'Invalid base64 contents' }] });
          }
          const text = Buffer.from(a.contents, 'base64').toString('utf8');
          files.set(a.path, text);
        }
        for (const d of deletions) files.delete(d.path);

        const treeSha = buildTreeFromFiles(files);
        const headline = inputObj.message?.headline || '';
        const msgBody = inputObj.message?.body || '';
        const fullMsg = msgBody ? `${headline}\n\n${msgBody}` : headline;
        const newCommit = makeCommit({ treeSha, parents: [curHead], message: fullMsg });
        branches.set(bName, newCommit);

        if (hooks.dropResponseAfterCommit) {
          hooks.dropResponseAfterCommit = false;
          throw new TypeError('socket hang up');
        }

        return jsonRes(200, {
          data: {
            createCommitOnBranch: {
              commit: { oid: newCommit },
              ref: { name: `refs/heads/${bName}` },
            },
          },
        });
      }
      return jsonRes(400, { errors: [{ message: 'Unsupported GraphQL query in fake' }] });
    }

    // REST repo-scoped endpoints
    const prefix = `/repos/${ownerRepo}`;
    if (!u.pathname.startsWith(prefix)) return jsonRes(404, { message: 'Not Found' });
    const rest = u.pathname.slice(prefix.length);

    if (rest === '' && method === 'GET') {
      return jsonRes(200, {
        id: repoId,
        private: privateRepo,
        full_name: ownerRepo,
        default_branch: branch,
        archived: false,
        permissions: { push: true, pull: true },
      });
    }

    const refMatch = /^\/git\/ref\/heads\/(.+)$/.exec(rest);
    if (refMatch && method === 'GET') {
      const bName = decodeURIComponent(refMatch[1]);
      const sha = branches.get(bName);
      if (!sha) return jsonRes(404, { message: 'Not Found' });
      return jsonRes(200, { ref: `refs/heads/${bName}`, object: { sha, type: 'commit' } });
    }

    const commitMatch = /^\/git\/commits\/([0-9a-f]{40})$/.exec(rest);
    if (commitMatch && method === 'GET') {
      const c = commits.get(commitMatch[1]);
      if (!c) return jsonRes(404, { message: 'Not Found' });
      return jsonRes(200, { sha: c.sha, tree: { sha: c.tree }, message: c.message, parents: c.parents.map((p) => ({ sha: p })) });
    }

    const treeMatch = /^\/git\/trees\/(.+)$/.exec(rest);
    if (treeMatch && method === 'GET') {
      if (u.searchParams.get('recursive') === '1') {
        throw new Error('FORBIDDEN TEST VIOLATION: recursive=1 tree call is banned in Yanjian');
      }
      const ref = decodeURIComponent(treeMatch[1]);
      const treeSha = findTreeForRef(ref);
      if (!treeSha) return jsonRes(404, { message: 'Not Found' });
      const rows = trees.get(treeSha) || [];
      return jsonRes(200, { sha: treeSha, tree: rows, truncated: false });
    }

    if (rest === '/commits' && method === 'GET') {
      const shaParam = u.searchParams.get('sha') || branch;
      const head = branches.get(shaParam) || shaParam;
      if (!commits.has(head)) return jsonRes(404, { message: 'Not Found' });
      const perPage = Math.min(100, Number(u.searchParams.get('per_page') || 30));
      const out = [];
      const seen = new Set();
      const queue = [head];
      while (queue.length && out.length < perPage) {
        const s = queue.shift();
        if (seen.has(s)) continue;
        seen.add(s);
        const c = commits.get(s);
        out.push({ sha: c.sha, commit: { message: c.message } });
        queue.push(...c.parents);
      }
      return jsonRes(200, out);
    }

    const contentsMatch = /^\/contents\/(.+)$/.exec(rest);
    if (contentsMatch && method === 'GET') {
      const path = contentsMatch[1].split('/').map(decodeURIComponent).join('/');
      const refParam = u.searchParams.get('ref') || branches.get(branch);
      const commitSha = commits.has(refParam) ? refParam : branches.get(refParam);
      if (!commitSha) return jsonRes(404, { message: 'Not Found' });
      const text = fileAtCommit(commitSha, path);
      if (text === undefined) return jsonRes(404, { message: 'Not Found' });
      const accept = String(headers instanceof Headers ? headers.get('accept') : Object.entries(headers).find(([k]) => k.toLowerCase() === 'accept')?.[1] || '');
      if (accept.includes('application/vnd.github.raw')) {
        return new Response(text, {
          status: 200,
          headers: { 'content-type': 'text/plain; charset=utf-8', etag: '"' + gitBlobSha(text) + '"' },
        });
      }
      return jsonRes(200, {
        path,
        sha: gitBlobSha(text),
        encoding: 'base64',
        content: Buffer.from(text, 'utf8').toString('base64'),
        size: Buffer.byteLength(text),
      });
    }

    if (rest === '/git/trees' && method === 'POST') {
      const body = JSON.parse(String(init.body || '{}'));
      let files = new Map();
      if (body.base_tree !== undefined) {
        const baseTreeSha = findTreeForRef(String(body.base_tree));
        if (!baseTreeSha) return jsonRes(404, { message: 'Base tree Not Found' });
        files = filesAtTreeSha(baseTreeSha);
      }
      for (const item of body.tree || []) {
        if (!item || typeof item.path !== 'string') return jsonRes(422, { message: 'Invalid tree item' });
        if (item.content === null || item.sha === null) { files.delete(item.path); continue; }
        if (item.type === 'tree') continue;
        let text;
        if (typeof item.content === 'string') {
          text = item.encoding === 'base64' ? Buffer.from(item.content, 'base64').toString('utf8') : item.content;
        } else if (typeof item.sha === 'string' && blobs.has(item.sha)) {
          text = blobs.get(item.sha).toString('utf8');
        } else {
          return jsonRes(422, { message: 'Tree item missing content or valid blob sha' });
        }
        files.set(item.path, text);
      }
      const treeSha = buildTreeFromFiles(files);
      return jsonRes(201, { sha: treeSha, tree: trees.get(treeSha), truncated: false });
    }

    if (rest === '/git/commits' && method === 'POST') {
      const body = JSON.parse(String(init.body || '{}'));
      if (typeof body.tree !== 'string' || !trees.has(body.tree)) return jsonRes(422, { message: 'Tree does not exist' });
      const parents = Array.isArray(body.parents) ? body.parents : [];
      if (parents.some((p) => !commits.has(p))) return jsonRes(422, { message: 'Parent commit does not exist' });
      const sha = makeCommit({ treeSha: body.tree, parents, message: String(body.message || '') });
      return jsonRes(201, { sha, tree: { sha: body.tree }, message: body.message || '', parents: parents.map((p) => ({ sha: p })) });
    }

    const blobMatch = /^\/git\/blobs\/([0-9a-f]{40})$/.exec(rest);
    if (blobMatch && method === 'GET') {
      const sha = blobMatch[1];
      const blob = blobs.get(sha);
      if (!blob) return jsonRes(404, {message: 'Blob not found'});
      return jsonRes(200, {sha, size:blob.length, encoding:'base64', content:blob.toString('base64')});
    }
    if (rest === '/git/blobs' && method === 'POST') {
      const body = JSON.parse(String(init.body || '{}'));
      const text = body.encoding === 'base64'
        ? Buffer.from(String(body.content || ''), 'base64').toString('utf8')
        : String(body.content || '');
      const { sha, size } = putBlob(text);
      return jsonRes(201, { sha, size });
    }

    const patchRefMatch = /^\/git\/refs?\/heads\/(.+)$/.exec(rest);
    if (patchRefMatch && method === 'PATCH') {
      const bName = decodeURIComponent(patchRefMatch[1]);
      if (!branches.has(bName)) return jsonRes(404, { message: 'Not Found' });
      const body = JSON.parse(String(init.body || '{}'));
      const newSha = body.sha;
      if (typeof newSha !== 'string' || !commits.has(newSha)) return jsonRes(422, { message: 'Object does not exist' });
      if (hooks.beforeCommitMutation) {
        const fn = hooks.beforeCommitMutation;
        hooks.beforeCommitMutation = null;
        await fn();
      }
      const cur = branches.get(bName);
      if (!body.force && newSha !== cur && !isAncestor(cur, newSha)) {
        return jsonRes(422, { message: 'Update is not a fast forward' });
      }
      branches.set(bName, newSha);
      return jsonRes(200, { ref: 'refs/heads/' + bName, object: { sha: newSha, type: 'commit' } });
    }

    if (contentsMatch && method === 'PUT') {
      const path = contentsMatch[1].split('/').map(decodeURIComponent).join('/');
      const body = JSON.parse(String(init.body || '{}'));
      const targetBranch = body.branch || branch;
      const curHead = branches.get(targetBranch);
      if (!curHead) return jsonRes(404, { message: 'Branch Not Found' });
      const text = Buffer.from(String(body.content || ''), 'base64').toString('utf8');
      const files = filesAtCommit(curHead);
      const exists = files.has(path);
      if (exists) {
        if (!body.sha) return jsonRes(422, { message: '"sha" wasn\'t supplied' });
        if (body.sha !== gitBlobSha(files.get(path))) return jsonRes(409, { message: 'Conflict: sha mismatch' });
      }
      files.set(path, text);
      const tSha = buildTreeFromFiles(files);
      const newCommit = makeCommit({ treeSha: tSha, parents: [curHead], message: String(body.message || 'Update content') });
      branches.set(targetBranch, newCommit);
      return jsonRes(exists ? 200 : 201, {
        content: { path, sha: gitBlobSha(text) },
        commit: { sha: newCommit },
      });
    }

    return jsonRes(404, { message: 'Not Found' });
  }

  function jsonRes(status, body) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }

  return {
    ownerRepo,
    branch,
    blobs,
    trees,
    commits,
    branches,
    requestLog,
    hooks,
    fetch: handleFetch,
    head: () => branches.get(branch),
    readFileAtHead(path) {
      return filesAtCommit(branches.get(branch)).get(path) ?? null;
    },
    filesAtHead() {
      return Object.fromEntries(filesAtCommit(branches.get(branch)));
    },
    commitCount() {
      return commits.size;
    },
    commitMessages() {
      return [...commits.values()].map((c) => c.message);
    },
    async externalCommit(fileMap, message = 'external commit') {
      const cur = branches.get(branch);
      const files = filesAtCommit(cur);
      for (const [p, content] of Object.entries(fileMap)) {
        if (content === null) files.delete(p);
        else files.set(p, content);
      }
      const treeSha = buildTreeFromFiles(files);
      const sha = makeCommit({ treeSha, parents: [cur], message });
      branches.set(branch, sha);
      return sha;
    },
  };
}
