import { spawnSync } from 'node:child_process';
import { setTimeout as pauseFor } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

export async function installBrowsers({
  run = (opts) =>
    spawnSync(
      process.execPath,
      [
        'node_modules/@playwright/test/cli.js',
        'install',
        '--with-deps',
        'chromium',
        'webkit',
      ],
      opts,
    ),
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
  await installBrowsers();
