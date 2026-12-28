import { spawnSync } from 'node:child_process';
import { setTimeout as pauseFor } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

export const browserArguments = ['install', 'chromium', 'webkit'];
const cli = (args, opts) =>
  spawnSync(process.execPath, ['node_modules/@playwright/test/cli.js', ...args], opts);

// A hard timeout on the CLI can leave its child package manager holding the
// dpkg lock. Give dependencies their own Actions timeout and retry only after
// the command has exited. Browser downloads remain independently bounded.
export async function installSystemDependencies({ run = cli, pause = pauseFor } = {}) {
  for (let n = 1; n <= 2; n++) {
    const result = run(['install-deps', 'chromium', 'webkit'], { stdio: 'inherit' });
    if (result.status === 0 && !result.error) return;
    if (n < 2) await pause(5000);
  }
  throw new Error('System dependencies failed after 2 attempts');
}

export async function installBrowsers({
  run = (opts) => cli(browserArguments, opts),
  pause = pauseFor,
} = {}) {
  for (let n = 1; n <= 3; n++) {
    const result = run({
      stdio: 'inherit',
      timeout: 180000,
      killSignal: 'SIGKILL',
      env: { ...process.env, PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT: '45000' },
    });
    if (result.status === 0 && !result.error) return;
    if (n < 3) await pause(2000 * n);
  }
  throw new Error('Browser installation failed after 3 attempts');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await (process.argv.includes('--system')
    ? installSystemDependencies()
    : installBrowsers());
