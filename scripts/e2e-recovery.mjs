import assert from 'node:assert/strict';
import { createFakeGitHub } from '../tests/helpers/fake-github.mjs';
import { formatRecord, parseRecord } from '../lib/domain/records.ts';

export async function runRecovery({ chromium, siteUrl, bridgeGitHub }) {
  console.log('\n=== E2E two devices, pending edits, switch and restore [Chromium] ===');
  const record = { id: 'LibraryA', kind: 'paper', title: 'Local annotation', url: 'https://example.com/source', topic:'A', body:'Private text A', starred:true, links:[], updatedAt:'2026-11-10T00:00:00.000Z' };
  const path = 'records/paper/LibraryA.md';
  const report = { date:'2026-11-22', task:'agent-amber', items:['New reading', 'Review later'].map((title,i) => ({
    title, category:'论文', url: i ? 'https://example.com/later' : record.url+'?utm_source=agent', body:'Another thought', topic:'Test',
  })) };
  const a = createFakeGitHub({ ownerRepo:'owner/library-a',repoId:123,initialFiles:{
    [path]:formatRecord(record), 'inbox/2026-11-22-agent-amber.json':JSON.stringify(report),
  }});
  const b = createFakeGitHub({ ownerRepo:'owner/library-b', repoId:456, initialFiles:{'interests.md':'Separate library B'} });
  const browser = await chromium.launch();
  const gate = Promise.withResolvers();
  const stray = [];
  const createPage = async () => {
    const page=await browser.newPage({locale:'zh-CN',serviceWorkers:'block',viewport:{width:390,height:844}});
    await page.route(/^https:\/\//,route=>{
      const req=route.request(), dest=req.url()+' '+(req.postData()||'');
      if (!req.url().startsWith('https://api.github.com/')) {
        stray.push(new URL(req.url()).origin);
        return route.abort();
      }
      return bridgeGitHub(route,dest.includes(b.ownerRepo)?b:a);
    });
    return page;
  };
  const connect=async(page,repo)=>{
    await page.goto(siteUrl+'#settings');
    await page.getByPlaceholder('your-name/research-desk').fill(repo.ownerRepo);
    await page.getByPlaceholder('github_pat_…').fill('github_pat_synthetic_acceptance');
    await page.getByRole('button',{name:/验证并保存连接/}).click();
    await page.waitForFunction(owner=>JSON.parse(localStorage.getItem('yanjian.connection.v1')||'{}').ownerRepo===owner,repo.ownerRepo);
    await page.getByText('已验证仓库权限并连接成功！').waitFor();
    await page.getByRole('checkbox',{name:/启用自动同步/}).uncheck();
    await page.goto(siteUrl+'#inbox');
  };
  try {
    const first=await createPage();
    await connect(first,a);
    await first.getByRole('tab',{name:/全部/}).click();
    await first.getByRole('button',{name:'New reading'}).click();
    await first.getByRole('dialog').locator('textarea').fill('Human-selected note');
    await first.getByRole('button',{name:'确认追加'}).click();
    await first.getByText('已追加到正式记录').waitFor();
    a.hooks.beforeCommitMutation=()=>gate.promise;
    await first.getByRole('button',{name:/待同步/}).click();
    await first.getByText('正在提交到 GitHub',{exact:false}).first().waitFor();
    await first.locator('[data-action="dismiss"]').first().click();
    await first.getByRole('button',{name:'待同步 2',exact:true}).waitFor();
    gate.resolve();
    await first.getByRole('button',{name:'待同步 1',exact:true}).waitFor();
    await connect(first,b);
    assert.equal(await first.getByText('Review later',{exact:true}).count(),0);
    assert.doesNotMatch(JSON.stringify(b.filesAtHead()), /LibraryA|Private text A|Human-selected|agent-amber/);
    await connect(first,a);
    await first.getByRole('tab',{name:/已忽略/}).click();
    const month='data/decisions/2026-11.json';
    await first.locator('[data-action="restore"]').first().waitFor();
    assert.equal(Object.keys(JSON.parse(a.readFileAtHead(month)).items).length,1);
    await first.locator('[data-action="restore"]').first().click();
    const sync=first.getByRole('button',{name:/待同步/});
    await sync.click();
    await sync.waitFor({state:'hidden'});
    assert.deepEqual(JSON.parse(a.readFileAtHead(month)).items,{});
    assert.deepEqual(JSON.parse(a.readFileAtHead('data/feedback.json')).items,[]);
    const second=await createPage();
    await connect(second,a);
    await second.getByRole('button',{name:'Review later'}).waitFor();
    const saved=parseRecord(a.readFileAtHead(path));
    assert.equal(saved.starred,true);
    assert.equal(saved.body,'Private text A\n\n### amber · 2026-11-22\n\nHuman-selected note');
    assert.deepEqual(stray,[]);
    console.log('E2E recovery PASSED (no gateway traffic, isolated B, current note and restored last decision on new device)');
  } finally { gate.resolve(); await browser.close(); }
}
