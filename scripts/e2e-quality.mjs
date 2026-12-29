import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFakeGitHub } from '../tests/helpers/fake-github.mjs';
import { formatRecord, indexText, viewOf, stateText } from '../lib/domain/records.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shotDir = path.join(root, 'test-results/screenshots');

function seedQualityFake() {
  const q1 = {
    id: 'Q1', kind: 'question', title: 'Quality Q1', topic: 'Agents',
    url: 'https://example.com/q1', starred: false, updatedAt: '2026-12-24T09:00:00.000Z', links: [], body: 'Long body\n'.repeat(500),
  };
  const n1 = {
    id: 'N1', kind: 'note', title: 'Quality Note 1', topic: 'Tools',
    url: 'https://example.com/n1', starred: false, updatedAt: '2026-12-24T09:00:00.000Z', links: ['Q1'], body: 'note body',
  };
  const desk = { version: 1, entries: [q1, n1], dismissed: [] };
  const daily = {
    date: '2026-12-25', task: 'daily',
    items: [
      { title: 'A11y Paper One', category: '论文', url: 'https://arxiv.org/abs/2601.77701', topic: 'RL', body: 'summary one' },
      { title: 'A11y Paper Two', category: '开源', url: 'https://github.com/example/repo', topic: 'Tools', body: 'summary two' },
    ],
  };
  return createFakeGitHub({
    initialFiles: {
      'records/question/Q1.md': formatRecord(q1),
      'records/note/N1.md': formatRecord(n1),
      'data/desk.json': indexText(viewOf(desk)),
      'data/state.json': stateText(desk),
      'data/aliases.json': '{}\n',
      'interests.md': '# Interests\n',
      'inbox/2026-12-25-daily.json': JSON.stringify(daily, null, 2) + '\n',
    },
  });
}

async function bridge(route, fake) {
  const req = route.request();
  const method = req.method();
  const corsHeaders = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
    'access-control-allow-headers': '*',
    'access-control-expose-headers': 'ETag, Location',
  };
  if (method === 'OPTIONS') {
    await route.fulfill({ status: 204, headers: corsHeaders, body: '' });
    return;
  }
  const fullHeaders = await req.allHeaders();
  const res = await fake.fetch(req.url(), {
    method, headers: fullHeaders, body: req.postData() ?? undefined,
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const headers = { ...corsHeaders };
  res.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
  await route.fulfill({ status: res.status, headers, body: buf });
}

// Zero-dependency DOM accessibility audit executed inside real browser (computed styles + contrast).
export async function runA11yDomAudit(page, label) {
  const violations = await page.evaluate(() => {
    const out = [];
    const isVisible = (el) => {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return false;
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const cs = getComputedStyle(cur);
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return false;
        if (cur.getAttribute('aria-hidden') === 'true') return false;
        cur = cur.parentElement;
      }
      return true;
    };
    const labelledText = (idList) =>
      (idList || '').split(/\s+/).filter(Boolean).map((id) => {
        const t = document.getElementById(id);
        return t ? t.textContent.trim() : '';
      }).join(' ').trim();
    const accessibleName = (el) => {
      const aria = (el.getAttribute('aria-label') || '').trim();
      if (aria) return aria;
      const lb = labelledText(el.getAttribute('aria-labelledby'));
      if (lb) return lb;
      return (el.innerText || el.textContent || '').trim();
    };

    // 1. Buttons and links accessible names
    for (const el of document.querySelectorAll('button, a[href]')) {
      if (!isVisible(el)) continue;
      if (!accessibleName(el)) out.push({ type: 'unnamed-interactive', tag: el.tagName, snippet: el.outerHTML.slice(0, 120) });
    }

    // 2. Form field labels
    for (const el of document.querySelectorAll('input:not([type="hidden"]), select, textarea')) {
      if (!isVisible(el)) continue;
      if ((el.getAttribute('aria-label') || '').trim()) continue;
      if (labelledText(el.getAttribute('aria-labelledby'))) continue;
      const wrapLabel = el.closest('label');
      if (wrapLabel && wrapLabel.textContent.trim()) continue;
      if (el.id) {
        const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (l && l.textContent.trim()) continue;
      }
      out.push({ type: 'unlabeled-field', tag: el.tagName, inputType: el.getAttribute('type') || '', placeholder: el.getAttribute('placeholder') || '' });
    }

    // 3. Duplicate IDs
    const idCounts = new Map();
    for (const el of document.querySelectorAll('[id]')) {
      const id = el.id;
      if (!id) continue;
      idCounts.set(id, (idCounts.get(id) || 0) + 1);
    }
    for (const [id, n] of idCounts) if (n > 1) out.push({ type: 'duplicate-id', id, count: n });

    // 4. Dialog accessible name
    for (const d of document.querySelectorAll('[role="dialog"]')) {
      if (!isVisible(d)) continue;
      const name = (d.getAttribute('aria-label') || '').trim() || labelledText(d.getAttribute('aria-labelledby'));
      if (!name) out.push({ type: 'dialog-no-accessible-name', labelledby: d.getAttribute('aria-labelledby') });
    }

    // 5. Tabs ARIA state and container
    for (const t of document.querySelectorAll('[role="tab"]')) {
      if (!isVisible(t)) continue;
      const sel = t.getAttribute('aria-selected');
      if (sel !== 'true' && sel !== 'false') out.push({ type: 'tab-missing-aria-selected' });
      if (!t.closest('[role="tablist"]')) out.push({ type: 'tab-outside-tablist' });
    }

    // 6. WCAG contrast ratio on direct text nodes
    const canvas = document.createElement('canvas');
    canvas.width = 1; canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const colorCache = new Map();
    const parseColor = (s) => {
      const key = s || '';
      if (colorCache.has(key)) return colorCache.get(key);
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = 'rgba(0,0,0,0)';
      ctx.fillStyle = key;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      const out = [d[0], d[1], d[2], d[3] / 255];
      colorCache.set(key, out);
      return out;
    };
    const blend = (fg, bg) => {
      const a = fg[3] + bg[3] * (1 - fg[3]);
      if (a === 0) return [0, 0, 0, 0];
      return [
        (fg[0] * fg[3] + bg[0] * bg[3] * (1 - fg[3])) / a,
        (fg[1] * fg[3] + bg[1] * bg[3] * (1 - fg[3])) / a,
        (fg[2] * fg[3] + bg[2] * bg[3] * (1 - fg[3])) / a,
        a,
      ];
    };
    const effBg = (el) => {
      // Collect background layers from top (element) down to root, then composite bottom-up over white.
      const layers = [];
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const bg = parseColor(getComputedStyle(cur).backgroundColor);
        if (bg[3] > 0) layers.push(bg);
        cur = cur.parentElement;
      }
      let acc = [255, 255, 255, 1];
      for (let i = layers.length - 1; i >= 0; i--) acc = blend(layers[i], acc);
      return acc;
    };
    const lum = (rgb) => {
      const f = (v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
    };
    const seenContrast = new Set();
    for (const el of document.querySelectorAll('body *')) {
      if (!isVisible(el)) continue;
      if (el.closest('[disabled], [aria-disabled="true"]')) continue;
      const directText = [...el.childNodes]
        .filter((n) => n.nodeType === 3)
        .map((n) => n.textContent)
        .join('')
        .replace(/\s+/g, ' ')
        .trim();
      if (!directText) continue;
      const cs = getComputedStyle(el);
      const fg = parseColor(cs.color);
      const bg = effBg(el);
      // Composite semi-transparent foreground over effective background for contrast.
      const fgOpaque = blend(fg, bg);
      const l1 = lum(fgOpaque), l2 = lum(bg);
      const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      const fs = parseFloat(cs.fontSize) || 16;
      const fw = parseInt(cs.fontWeight, 10) || 400;
      const large = fs >= 24 || (fs >= 18.66 && fw >= 700);
      const req = large ? 3.0 : 4.5;
      if (ratio + 0.02 < req) {
        const key = directText.slice(0, 25) + '|' + cs.color + '|' + cs.fontSize;
        if (seenContrast.has(key)) continue;
        seenContrast.add(key);
        out.push({
          type: 'low-contrast',
          text: directText.slice(0, 40),
          ratio: Number(ratio.toFixed(2)),
          required: req,
          color: cs.color,
          bg: `rgb(${Math.round(bg[0])}, ${Math.round(bg[1])}, ${Math.round(bg[2])})`,
          cls: String(el.className).slice(0, 80),
        });
      }
    }
    return out.slice(0, 60);
  });
  assert.deepEqual(violations, [], `[a11y ${label}] ${violations.length} violations:\n` + JSON.stringify(violations, null, 2));
}

export async function runA11yKeyboardFlow({ chromium, siteUrl }) {
  console.log('\n=== E2E accessibility audit & keyboard-only interaction [Chromium] ===');
  fs.mkdirSync(shotDir, { recursive: true });
  const fake = seedQualityFake();
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'zh-CN', serviceWorkers: 'block',
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('https://api.github.com/**', (route) => bridge(route, fake));

    // Local unconfigured inbox audit first (no token needed).
    await page.goto(siteUrl + '#inbox', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('inbox-stats').waitFor({ timeout: 10000 });
    await runA11yDomAudit(page, 'inbox-unconfigured');

    // Connect PAT so all views have real data.
    await page.goto(siteUrl + '#settings', { waitUntil: 'domcontentloaded' });
    await page.getByPlaceholder('your-name/research-desk').fill(fake.ownerRepo);
    await page.getByPlaceholder('github_pat_…').fill('github_pat_fake_e2e_token_1234567890');
    await page.getByRole('button', { name: /验证并保存连接/ }).click();
    await page.getByText('已验证仓库权限并连接成功！').waitFor({ timeout: 20000 });
    await runA11yDomAudit(page, 'settings-connected');
    await page.screenshot({ path: path.join(shotDir, 'a11y-settings-mobile.png') });

    // Inbox populated + open detail dialog via keyboard Enter.
    await page.goto(siteUrl + '#inbox', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('candidate-list').waitFor({ timeout: 10000 });
    await page.locator('[data-candidate-id]').first().waitFor();
    await runA11yDomAudit(page, 'inbox-populated');

    const firstTitleBtn = page.locator('[data-candidate-id]').first().locator('button.text-left');
    await firstTitleBtn.focus();
    await page.keyboard.press('Enter');
    await page.locator('[role="dialog"]').waitFor({ timeout: 8000 });
    await runA11yDomAudit(page, 'inbox-detail-dialog-open');

    // Focus moves inside modal and Tab stays trapped inside modal across 25 presses.
    const focusInsideDialog = async () => page.evaluate(() => {
      const d = document.querySelector('[role="dialog"]');
      return !!(d && d.contains(document.activeElement));
    });
    try {
      await page.waitForFunction(() => {
        const d = document.querySelector('[role="dialog"]');
        return !!(d && d.contains(document.activeElement));
      }, null, { timeout: 3000 });
    } catch {
      const activeInfo = await page.evaluate(() => document.activeElement ? document.activeElement.tagName + '.' + document.activeElement.className : 'none');
      throw new Error('dialog opening did not move focus inside dialog (activeElement=' + activeInfo + ')');
    }
    assert.equal(await focusInsideDialog(), true, 'dialog opening moves focus inside dialog');
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press('Tab');
      assert.equal(await focusInsideDialog(), true, `Tab press #${i + 1} keeps focus trapped inside modal`);
    }

    // Escape closes dialog and focus returns outside (to trigger/document).
    await page.keyboard.press('Escape');
    await page.locator('[role="dialog"]').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), null, { timeout: 5000 });
    assert.equal(await focusInsideDialog(), false, 'after Escape focus no longer inside closed dialog');

    // Spacebar on focused dismiss button dismisses; keyboard restore via Undo button Enter.
    const beforeCount = await page.locator('[data-candidate-id]').count();
    const dismissBtn = page.locator('[data-candidate-id] [data-action="dismiss"]').first();
    await dismissBtn.focus();
    await page.keyboard.press('Space');
    await page.waitForFunction((n) => document.querySelectorAll('[data-candidate-id]').length === n - 1, beforeCount, { timeout: 3000 });
    const undoBtn = page.getByRole('button', { name: /撤销/ });
    await undoBtn.waitFor({ timeout: 3000 });
    await undoBtn.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: /撤销/ }).waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});

    // Library view audit + editor dialog audit + keyboard Escape close.
    await page.goto(siteUrl + '#library', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('library-list').waitFor({ timeout: 10000 });
    await runA11yDomAudit(page, 'library');
    await page.locator('[data-testid="library-list"] button.text-left').first().click();
    await page.getByText('编辑正式库记录').waitFor({ timeout: 8000 });
    await runA11yDomAudit(page, 'record-editor-dialog-open');
    // Checkbox Space toggle in dialog (star checkbox)
    const starBox = page.locator('[role="dialog"] input[type="checkbox"]').last();
    const beforeChecked = await starBox.isChecked();
    await starBox.focus();
    await page.keyboard.press('Space');
    assert.notEqual(await starBox.isChecked(), beforeChecked, 'Space toggles focused checkbox');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), null, { timeout: 5000 });

    // Conflicts view audit.
    await page.goto(siteUrl + '#conflicts', { waitUntil: 'domcontentloaded' });
    await page.getByText('冲突审阅').waitFor({ timeout: 8000 });
    await runA11yDomAudit(page, 'conflicts-view');

    // Stats view audit + keyboard window switch.
    await page.goto(siteUrl + '#stats', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('stats-overview').waitFor({ timeout: 8000 });
    await runA11yDomAudit(page, 'stats-view');
    const w7 = page.getByRole('button', { name: '近 7 天' });
    // Interpolating both colors between inverse states makes the labels
    // unreadable for part of the transition, even when both endpoints pass.
    const windows = page.getByRole('group', { name: '统计时间窗口' });
    await windows.evaluate((el) => {
      el.addEventListener('transitionrun', (event) => {
        if (event.propertyName === 'color' || event.propertyName === 'background-color')
          el.dataset.colorTransition = event.propertyName;
      });
    });
    await w7.focus();
    await page.keyboard.press('Enter');
    await w7.waitFor({ timeout: 5000 });
    await page.waitForFunction(() => document.querySelector('button[aria-pressed="true"]')?.textContent?.includes('近 7 天'), null, { timeout: 5000 });
    await runA11yDomAudit(page, 'stats-7d');
    await windows.evaluate(() => new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
    assert.equal(await windows.getAttribute('data-color-transition'), null,
      'stats time range should switch foreground and background together');

    assert.deepEqual(errors, [], 'no page errors during a11y/keyboard flow: ' + errors.join('; '));
    await context.close();
    console.log('E2E a11y audit & keyboard interaction PASSED');
  } finally {
    await browser.close();
  }
}

async function checkVisualInvariants(page, label, { expectMobileNav }) {
  const report = await page.evaluate(() => {
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return false;
      let cur = el;
      while (cur && cur.nodeType === 1) {
        if (getComputedStyle(cur).display === 'none') return false;
        cur = cur.parentElement;
      }
      return true;
    };
    // 1. WCAG 2.5.8 AA minimum target size 24x24 CSS px on visible buttons and nav links
    const tiny = [];
    const btns = [];
    for (const b of document.querySelectorAll('button')) {
      if (!visible(b)) continue;
      const r = b.getBoundingClientRect();
      // Only consider fully unobstructed buttons (not partially scrolled under sticky/fixed bars).
      const pts = [
        [r.left + r.width / 2, r.top + r.height / 2],
        [r.left + 2, r.top + 2],
        [r.left + r.width - 2, r.top + 2],
        [r.left + 2, r.top + r.height - 2],
        [r.left + r.width - 2, r.top + r.height - 2],
      ];
      const clear = pts.every(([px, py]) => {
        if (px < 0 || py < 0 || px >= window.innerWidth || py >= window.innerHeight) return false;
        const hit = document.elementFromPoint(px, py);
        return hit && (hit === b || b.contains(hit));
      });
      if (!clear) continue;
      btns.push({ r: { l: r.left, t: r.top, w: r.width, h: r.height }, label: (b.innerText || b.getAttribute('aria-label') || '').trim().slice(0, 30) });
      if (r.width < 24 || r.height < 24) tiny.push({ label: (b.innerText || '').slice(0, 20), w: r.width, h: r.height });
    }
    // 2. Overlapping button rects (>2px overlap on both axes)
    const overlaps = [];
    for (let i = 0; i < btns.length; i++) {
      for (let j = i + 1; j < btns.length; j++) {
        const a = btns[i].r, b = btns[j].r;
        const ox = Math.min(a.l + a.w, b.l + b.w) - Math.max(a.l, b.l);
        const oy = Math.min(a.t + a.h, b.t + b.h) - Math.max(a.t, b.t);
        if (ox > 2 && oy > 2) overlaps.push({ a: btns[i].label, b: btns[j].label, ox, oy });
      }
    }
    // 3. Fixed bottom nav / sticky header geometry
    const nav = document.querySelector('nav[aria-label="移动端主导航"]');
    const header = document.querySelector('header');
    const navRect = nav ? nav.getBoundingClientRect() : null;
    const headerRect = header ? header.getBoundingClientRect() : null;
    const overflow = document.documentElement.scrollWidth - window.innerWidth;
    return { tiny, overlaps: overlaps.slice(0, 10), navRect: navRect ? { top: navRect.top, bottom: navRect.bottom, h: navRect.height } : null, headerTop: headerRect ? headerRect.top : null, innerHeight: window.innerHeight, overflow };
  });

  assert.deepEqual(report.tiny, [], `[${label}] buttons below 24px WCAG AA target size: ` + JSON.stringify(report.tiny));
  assert.deepEqual(report.overlaps, [], `[${label}] overlapping buttons detected: ` + JSON.stringify(report.overlaps));
  assert.ok(report.overflow <= 1, `[${label}] horizontal overflow ${report.overflow}px`);
  assert.ok(report.headerTop !== null && Math.abs(report.headerTop) <= 2, `[${label}] sticky header stays at top after scroll (top=${report.headerTop})`);

  if (expectMobileNav) {
    assert.ok(report.navRect && Math.abs(report.navRect.bottom - report.innerHeight) <= 2, `[${label}] mobile bottom nav fixed to viewport bottom`);
    assert.ok(report.navRect.h >= 48, `[${label}] bottom nav bar height adequate`);
  } else {
    assert.ok(!report.navRect || report.navRect.h === 0, `[${label}] mobile bottom nav hidden on desktop viewport`);
  }
}

export async function runVisualLayoutFlow({ chromium, siteUrl }) {
  console.log('\n=== E2E visual layout invariants across viewports [Chromium] ===');
  fs.mkdirSync(shotDir, { recursive: true });
  const fake = seedQualityFake();
  const browser = await chromium.launch({ headless: true });
  try {
    for (const vp of [
      { name: 'mobile-390', width: 390, height: 844, mobileNav: true },
      { name: 'narrow-320', width: 320, height: 720, mobileNav: true },
      { name: 'desktop-1280', width: 1280, height: 800, mobileNav: false },
    ]) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        isMobile: vp.width < 640,
        hasTouch: vp.width < 640,
        locale: 'zh-CN',
        serviceWorkers: 'block',
      });
      const page = await context.newPage();
      await page.route('https://api.github.com/**', (route) => bridge(route, fake));
      await page.goto(siteUrl + '#settings', { waitUntil: 'domcontentloaded' });
      await page.getByPlaceholder('your-name/research-desk').fill(fake.ownerRepo);
      await page.getByPlaceholder('github_pat_…').fill('github_pat_fake_e2e_token_1234567890');
      await page.getByRole('button', { name: /验证并保存连接/ }).click();
      await page.getByText('已验证仓库权限并连接成功！').waitFor({ timeout: 20000 });

      for (const [hash, marker] of [['#inbox', '[data-testid="candidate-list"], [data-testid="inbox-stats"]'], ['#library', '[data-testid="library-list"]'], ['#stats', '[data-testid="stats-overview"]'], ['#conflicts', 'text=冲突审阅'], ['#settings', 'text=设置与连接']]) {
        await page.goto(siteUrl + hash, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector(marker.startsWith('text=') ? `text=${marker.slice(5)}` : marker.split(',')[0].trim(), { timeout: 10000 });
        await page.waitForTimeout(300);
        // Scroll to verify sticky/fixed positions
        await page.evaluate(() => window.scrollTo(0, 250));
        await page.waitForTimeout(100);
        await checkVisualInvariants(page, `${vp.name}:${hash}`, { expectMobileNav: vp.mobileNav });
      }
      await page.screenshot({ path: path.join(shotDir, `layout-${vp.name}-settings.png`) });
      await context.close();
    }

    // Dialog containment check on long content in mobile viewport.
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'zh-CN', serviceWorkers: 'block',
    });
    const page = await context.newPage();
    await page.route('https://api.github.com/**', (route) => bridge(route, fake));
    await page.goto(siteUrl + '#settings', { waitUntil: 'domcontentloaded' });
    await page.getByPlaceholder('your-name/research-desk').fill(fake.ownerRepo);
    await page.getByPlaceholder('github_pat_…').fill('github_pat_fake_e2e_token_1234567890');
    await page.getByRole('button', { name: /验证并保存连接/ }).click();
    await page.getByText('已验证仓库权限并连接成功！').waitFor({ timeout: 20000 });
    await page.goto(siteUrl + '#library', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('library-list').waitFor({ timeout: 10000 });
    await page.locator('[data-testid="library-list"] button.text-left').first().click();
    await page.getByText('编辑正式库记录').waitFor({ timeout: 8000 });
    const closeRect = await page.locator('button[aria-label="关闭弹窗"]').evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, h: r.height };
    });
    assert.ok(closeRect.top >= 0 && closeRect.bottom <= 845 && closeRect.h >= 40, 'dialog close button fully visible within mobile viewport');
    const dialogRect = await page.locator('[role="dialog"]').evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, scrollH: el.scrollHeight };
    });
    assert.ok(dialogRect.top >= -1 && dialogRect.bottom <= 845 + 1, `dialog fits inside viewport (top=${dialogRect.top}, bottom=${dialogRect.bottom})`);
    await page.screenshot({ path: path.join(shotDir, 'dialog-long-content-mobile.png') });
    await context.close();
    console.log('E2E visual layout invariants PASSED (screenshots saved to test-results/screenshots/)');
  } finally {
    await browser.close();
  }
}

export async function runQualityE2E({ chromium, siteUrl, only = [] }) {
  const want = (k) => !only.length || only.includes(k);
  if (want('a11y-keyboard')) await runA11yKeyboardFlow({ chromium, siteUrl });
  if (want('visual-layout')) await runVisualLayoutFlow({ chromium, siteUrl });
}
