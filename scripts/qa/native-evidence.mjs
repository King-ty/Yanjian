#!/usr/bin/env node
// One local capture of each explicitly selected simulator. Do not start apps,
// install packages, read user settings or send captures to a service.
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { adb } from './android-cdp.mjs';
import { screenshot } from './ios-sim.mjs';
import { checkout, verificationSummary } from '../verification.mjs';
import { nativeShots, screenshotIndex } from '../benchmark-report.mjs';

export function simulatorTargets(env) {
  const android = env.QA_ANDROID_SERIAL || '';
  const ios = env.QA_IOS_UDID || '';
  const harmony = env.YANJIAN_HM_SIM_TARGET || '';
  if (
    !/^emulator-[1-9]\d{0,4}$/.test(android) ||
    Number(android.slice(9)) > 65535 ||
    !/^[0-9A-Fa-f]{8}-(?:[0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{12}$/.test(ios) ||
    !/^127\.0\.0\.1:[1-9]\d{0,4}$/.test(harmony) ||
    Number(harmony.split(':')[1]) > 65535
  ) {
    throw Error(
      'Set QA_ANDROID_SERIAL, QA_IOS_UDID and YANJIAN_HM_SIM_TARGET to dedicated simulators.',
    );
  }
  return { android, ios, harmony };
}

function capture({ android, ios, harmony }, dir) {
  const hdc =
    process.env.YANJIAN_HDC ||
    '/Applications/DevEco-Studio.app/Contents/sdk/default/openharmony/toolchains/hdc';
  const run = (file, ...args) =>
    execFileSync(file, args, { timeout: 30000, stdio: 'pipe', encoding: 'utf8' });
  if (!run(hdc, 'list', 'targets').split(/\s+/).includes(harmony))
    throw Error('Simulator is offline');
  const hm = (...args) => run(hdc, '-t', harmony, ...args);
  writeFileSync(
    join(dir, 'android.png'),
    adb(android, ['exec-out', 'screencap', '-p'], { buffer: true }),
    { flag: 'wx' },
  );
  screenshot(ios, join(dir, 'ios.png'));
  const remote = '/data/local/tmp/yanjian-' + randomUUID() + '.jpeg';
  const jpeg = join(dir, 'capture.jpeg');
  try {
    hm('shell', 'snapshot_display', '-f', remote);
    hm('file', 'recv', remote, jpeg);
    run('sips', '-s', 'format', 'png', jpeg, '--out', join(dir, 'harmony.png'));
  } finally {
    try {
      hm('shell', 'rm', '-f', remote);
    } catch {
      /* best effort on disconnect */
    }
    try {
      unlinkSync(jpeg);
    } catch {
      /* no temporary download */
    }
  }
}

export function captureBatch({ env, root, receipt, state = checkout, grab = capture }) {
  const targets = simulatorTargets(env);
  const start = state();
  if (
    !start.sha ||
    start.dirty ||
    verificationSummary(receipt, start.sha).status !== 'passed'
  )
    throw Error('Verify the clean simulator build commit before capturing.');
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, 'native-'));
  function record(status, screens = []) {
    writeFileSync(
      join(dir, 'run.json'),
      JSON.stringify({ ...start, status, screens }, null, 2) + '\n',
    );
  }
  record('failed');
  try {
    grab(targets, dir);
  } catch {
    throw Error('Capture failed. Check simulator and SDK availability.');
  }
  const screens = screenshotIndex(dir, nativeShots);
  const end = state();
  if (end.dirty || end.sha !== start.sha || screens.some((s) => s.status !== 'ok'))
    throw Error('Incomplete screenshots or checkout changed during capture.');
  record('passed', screens);
  return dir;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  let receipt;
  try {
    receipt = JSON.parse(readFileSync('test-results/verify.json', 'utf8'));
  } catch {
    /* handled below */
  }
  try {
    const path = captureBatch({ env: process.env, root: 'test-results', receipt });
    console.log(
      'Review the three synthetic screenshots before including --native ' + path,
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
