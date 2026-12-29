import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  realpathSync,
  rmSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeGitHub } from '../tests/helpers/fake-github.mjs';
import { makeReports } from './benchmark-triage.mjs';
export async function runBackupRestore({ chromium, siteUrl, bridgeGitHub }) {
  console.log('\n=== E2E backup, CLI round trip and stale restore [Chromium] ===');
  const browser = await chromium.launch();
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'yanjian-rehearsal-'));
  const cli = (...args) =>
    execFileSync(process.execPath, ['scripts/backup.mjs', ...args], {
      encoding: 'utf8',
    });
  try {
    const fake = createFakeGitHub({
      initialFiles: {
        'interests.md': 'first entry',
        ...Object.fromEntries(
          Object.entries(makeReports(2)).map(([p, r]) => [p, JSON.stringify(r)]),
        ),
      },
    });
    const page = await browser.newPage({
      locale: 'zh-CN',
      serviceWorkers: 'block',
      viewport: { width: 390, height: 844 },
    });
    page.setDefaultTimeout(9000);
    await page.route('https://api.github.com/**', (route) => bridgeGitHub(route, fake));
    const btn = (name) => page.getByRole('button', { name });
    const interests = page.getByLabel(/研究兴趣/);
    const upload = page.getByLabel('选择备份文件');
    const edit = async (text) => {
      await interests.fill(text);
      await interests.blur();
      await btn(/待同步/)
        .first()
        .waitFor();
    };
    await page.goto(siteUrl + '#settings');
    await page.getByPlaceholder('your-name/research-desk').fill(fake.ownerRepo);
    await page.getByPlaceholder('github_pat_…').fill('github_pat_synthetic_backup');
    await btn(/验证并保存连接/).click();
    await page.getByText('已验证仓库权限并连接成功！').waitFor();
    const auto = page.getByRole('checkbox', { name: /启用自动同步/ });
    await auto.uncheck();
    const download = page.waitForEvent('download');
    await btn(/导出本机备份/).click();
    const file = join(dir, 'web.json'),
      copy = join(dir, 'copy'),
      repacked = join(dir, 'cli.json');
    await (await download).saveAs(file);
    assert.ok(!readFileSync(file, 'utf8').includes('github_pat_synthetic_backup'));
    cli('verify', file);
    cli('restore', file, copy);
    assert.equal(
      readFileSync(join(copy, 'interests.md'), 'utf8').trim(),
      'first entry',
    );
    writeFileSync(join(copy, 'interests.md'), 'offline revision\n');
    cli('create', copy, repacked);
    const before = fake.requestLog.length;
    await edit('local version');
    await upload.setInputFiles({
      name: 'bad.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{}'),
    });
    await btn('预览恢复差异').click();
    await page.getByText(/无法预览/).waitFor();
    assert.equal(await btn('确认恢复到本机').count(), 0);
    // Use a long valid name as returned by a system document picker. Some
    // WebViews expand innerWidth when content overflows. Compare to clientWidth.
    await page.setViewportSize({ width: 320, height: 640 });
    const filename = 'yanjian-local-backup-' + '资料-'.repeat(16) + '1234567890123.json';
    await upload.setInputFiles({
      name: filename,
      mimeType: 'application/json',
      buffer: readFileSync(repacked),
    });
    const checkWidth = async () => {
      const bounds = await upload.evaluate((input) => {
        const root = document.documentElement;
        return {
          name: input.files[0]?.name,
          width: root.clientWidth,
          content: root.scrollWidth,
          overflow: getComputedStyle(input).overflowX,
          text: getComputedStyle(input).textOverflow,
          right: input.getBoundingClientRect().right,
        };
      });
      assert.equal(bounds.name, filename);
      assert.equal(bounds.width, 320);
      assert.ok(bounds.content <= bounds.width + 1 && bounds.right <= bounds.width);
      assert.match(bounds.overflow, /^(hidden|clip)$/);
      assert.equal(bounds.text, 'ellipsis');
    };
    await checkWidth();
    await page.getByLabel('替换本机资料').check();
    await btn('预览恢复差异').click();
    await page.getByText('研究兴趣或外部库设置有变化。').waitFor();
    await checkWidth();
    await edit('during preview');
    await page.waitForFunction(
      () => document.querySelector('textarea')?.defaultValue === 'during preview',
    );
    await btn('确认恢复到本机').click();
    await page.getByText(/资料有变化，已重新计算/).waitFor();
    assert.equal(await interests.inputValue(), 'during preview');
    await btn('确认恢复到本机').click();
    await page.getByText(/已恢复到本机/).waitFor();
    assert.equal((await interests.inputValue()).trim(), 'offline revision');
    assert.equal(await auto.isChecked(), false);
    assert.equal(fake.requestLog.length, before);
    await page.reload();
    await interests.waitFor();
    await page.waitForFunction(
      () => document.querySelector('textarea')?.value.trim() === 'offline revision',
    );
    assert.equal(fake.requestLog.length, before);
    await btn('查看历史快照').click();
    await btn('恢复此快照').first().click();
    await page.getByLabel('替换本机资料').check();
    await btn('预览恢复差异').click();
    await btn('确认恢复到本机').click();
    await page.getByText(/已恢复到本机/).waitFor();
    assert.equal((await interests.inputValue()).trim(), 'during preview');
    assert.equal(fake.requestLog.length, before);
    assert.equal(fake.readFileAtHead('interests.md'), 'first entry');
    console.log(
      'E2E backup PASSED (CLI interchange, stale preview, cold restart and protection copy, zero remote calls)',
    );
  } finally {
    await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
