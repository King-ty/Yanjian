// Publish a large, synthetic tree without per-file API requests. The remote
// and credential helper are transient, and progress is never copied into logs.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function fixtureRef(repo, branch, expected, files) {
  if (
    !/^[\w.-]+\/[\w.-]+$/.test(repo) ||
    !/^yjqa-[a-f0-9]{20}$/.test(branch) ||
    (files ? expected !== '' : !/^[\da-f]{40}$/.test(expected))
  )
    throw Error('QA lease');
  const ref = 'refs/heads/' + branch;
  const cwd = mkdtempSync(join(tmpdir(), 'fixture-'));
  const env = {
    ...process.env,
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'remote.fixture.url',
    GIT_CONFIG_VALUE_0: 'https://github.com/' + repo + '.git',
    GIT_TERMINAL_PROMPT: '0',
  };
  for (const key of [
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_COMMON_DIR',
    'GIT_INDEX_FILE',
    'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  ])
    delete env[key];
  const git = (args, input) =>
    execFileSync('git', args, {
      cwd,
      env,
      input,
      stdio: 'pipe',
      encoding: 'utf8',
      timeout: 120000,
    }).trim();
  try {
    git(['init', '--bare', '-q']);
    let tip = '';
    if (files) {
      const rows = [
        'commit refs/heads/fixture',
        'committer QA Fixture <fixture@example.org> ' +
          Math.floor(Date.now() / 1000) +
          ' +0000',
        'data 17',
        'Synthetic fixture',
      ];
      for (const { path, content } of files) {
        if (
          !/^(?:(?:inbox|records|data)\/[\w./-]+|interests\.md)$/.test(path) ||
          path.includes('..') ||
          typeof content !== 'string'
        )
          throw Error('QA file');
        rows.push(
          'M 100644 inline ' + path,
          'data ' + Buffer.byteLength(content),
          content,
        );
      }
      git(['fast-import', '--quiet'], rows.join('\n') + '\n\n');
      tip = git(['rev-parse', 'refs/heads/fixture']);
      if (!/^[\da-f]{40}$/.test(tip)) throw Error('QA commit');
    }
    git([
      '-c',
      'credential.helper=',
      '-c',
      'credential.helper=!gh auth git-credential',
      'push',
      '--no-verify',
      '--no-follow-tags',
      '--force-with-lease=' + ref + ':' + expected,
      'fixture',
      tip + ':' + ref,
    ]);
    return tip;
  } catch {
    throw Error('QA fixture transfer failed');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
