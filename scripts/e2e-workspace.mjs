import assert from 'node:assert/strict';
import {createFakeGitHub} from '../tests/helpers/fake-github.mjs';
import {formatRecord} from '../lib/domain/records.ts';

export async function runWorkspaceSwitch({chromium,siteUrl,bridgeGitHub}){
  console.log('\n=== E2E workspace isolation across repositories [Chromium] ===');
  const repo=(id,label)=>createFakeGitHub({ownerRepo:'owner/'+label,repoId:id,initialFiles:{
    ['records/note/'+label+'.md']:formatRecord({id:label,title:label,kind:'note',body:'Private '+label,topic:'',starred:false,links:[],url:'',updatedAt:'2026-12-24T09:00:00.000Z'}),
    'interests.md':label+' interests',
  }});
  const a=repo(10,'AlphaNote'), b=repo(11,'BetaNote');
  const browser=await chromium.launch();
  try{
    const context=await browser.newContext({locale:'zh-CN',serviceWorkers:'block'});
    const errors=[];
    context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
    await context.route('https://api.github.com/**',route=>{
      const req=route.request(), dest=req.url()+' '+(req.postData()||'');
      return bridgeGitHub(route,dest.includes(b.ownerRepo)?b:a);
    });
    const page=await context.newPage();
    const settings=siteUrl+'#settings';
    const connect=async(target)=>{
      await page.getByPlaceholder('your-name/research-desk').fill(target.ownerRepo);
      await page.getByPlaceholder('github_pat_…').fill('github_pat_synthetic_workspace');
      await page.getByRole('button',{name:/验证并保存连接/}).click();
      await page.waitForFunction(name=>JSON.parse(localStorage.getItem('yanjian.connection.v1')||'{}').ownerRepo===name,target.ownerRepo);
      await page.getByText('已验证仓库权限并连接成功！').waitFor();
    };
    await page.goto(settings);
    await connect(a);
    const second=await context.newPage();
    await second.goto(siteUrl+'#library');
    await second.getByText('AlphaNote',{exact:true}).first().waitFor();
    await page.getByRole('button',{name:/断开并清除本机/}).click();
    await connect(b);
    await page.goto(siteUrl+'#library');
    await page.getByText('BetaNote',{exact:true}).first().waitFor();
    assert.equal(await page.getByText('AlphaNote',{exact:true}).count(),0);
    assert.equal(await second.getByText('BetaNote',{exact:true}).count(),0);
    assert.equal(b.readFileAtHead('records/note/AlphaNote.md'),null);
    assert.equal(b.readFileAtHead('interests.md'),'BetaNote interests');
    await page.goto(settings);
    await connect(a);
    await page.goto(siteUrl+'#library');
    await page.reload();
    await page.getByText('AlphaNote',{exact:true}).first().waitFor();
    assert.equal(await page.getByText('BetaNote',{exact:true}).count(),0);
    assert.equal(a.readFileAtHead('records/note/BetaNote.md'),null);
    assert.deepEqual(errors,[]);
    console.log('E2E workspace switch PASSED (A → B → A, two tabs, reload, remote content)');
  }finally{await browser.close();}
}
