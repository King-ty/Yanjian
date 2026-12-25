import {fixtureConfig,fixtureVars} from '../../fixtures/config.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { handleAuth } from '../../legacy/src/auth.mjs'
const ORIGIN=fixtureConfig.origin

const app = {owner:{id:11111},slug:'yanjian-unit-test',client_id:'mock-id',client_secret:'mock-client-secret',
  public:false,permissions:{contents:'write',metadata:'read'},pem:'not-retained',webhook_secret:'not-used'}
async function setup(override={}) {
  let saved, calls=0
  const flows=new Map()
  const vault={
    async readApp(){return saved},
    async saveApp(value){if(saved)return false; saved=value;return true},
    async issueFlow(id,value){flows.set(id,value)},
    async takeFlow(id){const v=flows.get(id);flows.delete(id);return v}
  }
  const gh=async(url,init)=>{
    assert.equal(url,'https://api.github.com/app-manifests/mockcode/conversions')
    assert.equal(init.method,'POST')
    assert.equal(init.redirect,'manual')
    calls++
    return Response.json({...app,...override})
  }
  const send=(path,cookie='')=>handleAuth(new Request(ORIGIN+path,{headers:{cookie}}),vault,gh,fixtureConfig)
  const page=await send('/auth/setup')
  const body=await page.text()
  const cookie=page.headers.get('set-cookie').split(';')[0]
  const state=body.match(/settings\/apps\/new\?state=([\w-]+)/)[1]
  const manifest=JSON.parse(body.match(/name="manifest" value="([^"]+)"/)[1].replaceAll('&quot;','"'))
  const callback='/auth/registered?code=mockcode&state='+state
  return {read:()=>saved,count:()=>calls,send,callback,cookie,manifest}
}

test('setup issues a private app manifest, ignores unused secrets and cannot overwrite a registration',async()=>{
 const t=await setup()
 assert.equal(t.manifest.public,false)
 assert.equal(t.manifest.hook_attributes.active,false)
 assert.deepEqual(t.manifest.callback_urls,[ORIGIN+'/auth/callback'])
 assert.deepEqual(t.manifest.default_permissions,{contents:'write'})
 const next=await t.send(t.callback,t.cookie)
 assert.equal(next.headers.get('Location'),'/auth/install')
 assert.deepEqual(t.read(),{clientId:app.client_id,clientSecret:app.client_secret,slug:app.slug})
 assert.equal((await t.send('/auth/setup')).status,303)
 assert.equal((await t.send(t.callback,t.cookie)).status,400)
 assert.equal(t.count(),1)
})
test('setup refuses unrelated owner, public app or expanded permissions',async()=>{
 for(const opts of [{owner:{id:1}},{public:true},{permissions:{contents:'write',actions:'write'}}]){
  const t=await setup(opts)
  assert.equal((await t.send(t.callback,t.cookie)).status,403)
  assert.equal(t.read(),undefined)
 }
})
test('setup requires its own matching browser context',async()=>{
 const t=await setup()
 assert.equal((await t.send(t.callback)).status,400)
 assert.equal((await t.send(t.callback.replace('registered','callback'),t.cookie)).status,400)
 assert.equal(t.count(),0)
})
