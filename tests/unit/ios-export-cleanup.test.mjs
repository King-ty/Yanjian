import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

test(
  'iOS launch removes abandoned exports but leaves unrelated files and links alone',
  {
    skip: process.platform !== 'darwin',
    timeout: 90000,
  },
  () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yj-export-test-'));
    try {
      const staging = path.join(tmp, 'staging');
      const create = (parent, name) => {
        const dir = path.join(staging, parent);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, name), 'test');
        return dir;
      };
      const exportDir = () => 'export-' + randomUUID();
      const name = 'yanjian-local-backup-1700000000000.json';
      const abandoned = [
        create('YanjianBackupParts', 'data.tmp'),
        create(exportDir(), name),
        create(exportDir(), 'yanjian-checks-1700000000000.json'),
      ];
      const keep = [
        create('export-unrelated', name),
        create(exportDir(), 'other.json'),
        create(exportDir(), name),
      ];
      fs.writeFileSync(path.join(keep[2], 'second.txt'), 'keep');
      const target = create('untouched', name);
      const link = path.join(staging, exportDir());
      fs.symlinkSync(target, link);
      const source = path.join(tmp, 'main.swift');
      const exe = path.join(tmp, 'test');
      fs.writeFileSync(
        source,
        [
          'import Foundation',
          'struct BridgeError: Error { let code: String }',
          'let dir = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)',
          '_ = BackupParts(temporaryDirectory: dir)',
        ].join('\n'),
      );
      execFileSync(
        'xcrun',
        ['swiftc', 'apps/mobile/ios/Sources/BackupParts.swift', source, '-o', exe],
        {
          timeout: 80000,
          stdio: 'pipe',
        },
      );
      for (let i = 0; i < 2; i++) execFileSync(exe, [staging], { timeout: 4000 });
      for (const d of abandoned) assert.equal(fs.existsSync(d), false);
      for (const d of keep) assert.ok(fs.existsSync(d));
      assert.ok(fs.lstatSync(link).isSymbolicLink());
      assert.equal(fs.readFileSync(path.join(target, name), 'utf8'), 'test');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  },
);
