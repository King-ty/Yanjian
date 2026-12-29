import assert from 'node:assert/strict';
import { createFakeGitHub } from '../tests/helpers/fake-github.mjs';

export async function runUploadBatches({chromium,siteUrl,bridgeGitHub}){
  console.log('\n=== E2E captured edit counts and event-based batches [Chromium] ===');
  const report={date:'2026-12-28',task:'agent-test',items:Array.from({length:8},(_,i)=>({title:'Batch paper '+i,category:'论文',url:'https://example.com/paper'+i,topic:'Queue',body:'Test '+i}))};
  const fake=createFakeGitHub({initialFiles:{'inbox/2026-12-28-agent-test.json':JSON.stringify(report)}});
  const browser=await chromium.launch();
  const barriers=[];
  try{
    const page=await browser.newPage({locale:'zh-CN',serviceWorkers:'block',viewport:{width:390,height:844}});
    await page.route('https://api.github.com/**',route=>bridgeGitHub(route,fake));
    await page.goto(siteUrl+'#settings');
    await page.getByPlaceholder('your-name/research-desk').fill(fake.ownerRepo);
    await page.getByPlaceholder('github_pat_…').fill('github_pat_synthetic_queue_test');
    await page.getByRole('button',{name:/验证并保存连接/}).click();
    await page.getByText('已验证仓库权限并连接成功！').waitFor();
    const auto=page.getByRole('checkbox',{name:/启用自动同步/});
    const manual=page.getByRole('button',{name:/待同步/});
    const pill=n=>page.getByRole('button',{name:'待同步 '+n,exact:true}).waitFor({timeout:5000});
    const dismiss=async remaining=>{
      await page.locator('[data-action="dismiss"]').first().click();
      await page.waitForFunction(n=>document.querySelectorAll('[data-candidate-id]').length===n,remaining);
    };
    const block=()=>{
      const gate=Promise.withResolvers();
      barriers.push(gate);
      fake.hooks.beforeCommitMutation=()=>gate.promise;
      return gate;
    };
    await auto.uncheck();
    await page.goto(siteUrl+'#inbox');
    const initial=fake.commitCount();
    const first=block();
    await dismiss(7);
    await pill(1);
    await manual.click();
    await page.getByText('正在提交到 GitHub',{exact:false}).first().waitFor();
    for(const n of [6,5,4])await dismiss(n);
    await pill(4);
    first.resolve();
    await pill(3);
    assert.equal(fake.commitCount(),initial+1);
    await page.reload();
    await pill(3);
    await page.goto(siteUrl+'#settings');
    assert.equal(await auto.isChecked(),false);
    await page.goto(siteUrl+'#inbox');
    assert.equal(fake.commitCount(),initial+1);
    await manual.click();
    await manual.waitFor({state:'hidden'});
    assert.equal(fake.commitCount(),initial+2);
    await page.goto(siteUrl+'#settings');
    await auto.check();
    await page.goto(siteUrl+'#inbox');
    const second=block();
    await dismiss(3);
    await pill(1);
    await page.waitForTimeout(1300);
    assert.equal(fake.commitCount(),initial+2);
    await manual.click();
    await page.getByText('正在提交到 GitHub',{exact:false}).first().waitFor();
    for(const n of [2,1,0])await dismiss(n);
    await pill(4);
    second.resolve();
    await pill(3);
    await page.waitForTimeout(1300);
    assert.equal(fake.commitCount(),initial+3,'edits made during upload wait for the next event');
    await pill(3);
    await manual.click();
    await manual.waitFor({state:'hidden'});
    assert.equal(fake.commitCount(),initial+4);
    const decisions=JSON.parse(fake.readFileAtHead('data/decisions/2026-12.json'));
    assert.equal(Object.keys(decisions.items).length,8);
    console.log('E2E event-based batches PASSED (manual + restart, then 1 + 3 across two events, 8 decisions)');
  }finally{
    for(const gate of barriers)gate.resolve();
    await browser.close();
  }
}
