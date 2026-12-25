import {listInbox} from './inbox.mjs'
import {handleAuth} from './auth.mjs'
import {settings} from './config.mjs'
import {repository,StorageError,shaOK,maxIndex} from './storage.mjs'
import {validDesk,idOK} from './records.mjs'
import {keys} from './reports.mjs'
const td = new TextDecoder('utf-8', { fatal: true })
const security = {
  'cache-control': 'private, no-store, max-age=0',
  'content-security-policy': "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data:",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()'
};
const send = (status, obj) => Response.json(obj, { status, headers: security });
const fail = (status, error) => send(status, {error});
async function boundedText(request, limit) {
  if (Number(request.headers.get('Content-Length')) > limit) throw new RangeError();
  if (!request.body) throw new SyntaxError();
  const reader = request.body.getReader(), bytes = [];
  let count = 0;
  for (;;) {
    const {value,done} = await reader.read();
    if(done) break;
    count += value.byteLength;
    if(count > limit) { await reader.cancel(); throw new RangeError(); }
    bytes.push(value);
  }
  return td.decode(await new Blob(bytes).arrayBuffer());
}
export function makeWorker(fetchGitHub=fetch) {
  return {
    async fetch(request,env) {
      if (!env.VAULT) return fail(503,'Login unavailable')
      let config
      try { config=settings(env) } catch { return fail(503,'Invalid configuration') }
      try {
        const auth=await handleAuth(request,env.VAULT.getByName(config.vaultName),fetchGitHub,config)
        if (auth instanceof Response) return auth
        if (!auth?.token) return fail(401,'Sign in required')
        const url=new URL(request.url)
        const path=url.pathname
        const headers={
          'User-Agent':'Yanjian-Worker',
          'Authorization':'Bearer '+auth.token,
          'Accept':'application/vnd.github+json',
          'Cache-Control':'no-cache'
        }
        const storage=repository(fetchGitHub,headers,config)
        if (path==='/api/inbox') {
          if (request.method!=='GET') return fail(405,'Read only')
          return await listInbox(fetchGitHub,headers,config,url,send,fail)
        }
        if (path==='/schedule.js') {
          if (request.method!=='GET') return fail(405,'Read only')
          const data=await storage.schedule()
          const script=JSON.stringify(data).replaceAll('<','\\u003c')
          return new Response('window.deskSchedule = '+script+';\n',
            {headers:{...security,'Content-Type':'application/javascript; charset=utf-8'}})
        }
        if(path.startsWith('/api/records/')) {
          if (request.method!=='GET') return fail(405,'Read only')
          const id=path.slice('/api/records/'.length)
          if (!idOK(id)) return fail(400,'Invalid record')
          return send(200,await storage.detail(id,url.searchParams.get('rev')))
        }
        if (path!=='/api/desk') {
          if (path.startsWith('/api/')) return fail(404,'Not found')
          if (!['GET','HEAD'].includes(request.method)) return fail(405,'Method not allowed')
          const asset=await env.ASSETS.fetch(request)
          const h=new Headers(asset.headers)
          for(const [k,v] of Object.entries(security)) h.set(k,v)
          return new Response(asset.body,{status:asset.status,headers:h})
        }
        if (request.method==='GET') return send(200,await storage.snapshot())
        if (request.method!=='PUT') return fail(405,'Method not allowed')
        if (request.headers.get('Origin')!==config.origin || request.headers.get('X-Research-Desk')!=='1')
          return fail(403,'Same-origin request required')
        if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()!=='application/json')
          return fail(415,'JSON required')
        let input
        try { input=JSON.parse(await boundedText(request,maxIndex+192*1024)) }
        catch(error) { return error instanceof RangeError ? fail(413,'Too large') : fail(400,'Invalid JSON') }
        if(!(keys(input,['sha','data']) || (keys(input,['sha','data','changedId']) && idOK(input.changedId))) ||
            !shaOK(input.sha) || !validDesk(input.data)) return fail(400,'Invalid library data')
        return send(200,await storage.save(input))
      } catch (error) {
        const status=error instanceof StorageError?error.status:502
        return fail(status,'Could not verify access or storage response')
      }
    }
  }
}
export default makeWorker()
