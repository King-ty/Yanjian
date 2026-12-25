import {fixtureConfig,fixtureVars} from '../../fixtures/config.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { handleAuth } from '../../legacy/src/auth.mjs'

// All storage and outbound requests stay in memory, including failures.
const origin = 'https://desk.example.org'
const callback = origin + '/auth/callback'
const app = { clientId: 'Iv1.1234567890abcdef', clientSecret: 'private-test-client-secret', slug: 'fake-desk' }
const token = 'private-test-access-token'
const code = 'a0123456789012345678'
const owner = { id: 11111, login: 'example-owner' }
const repo = {
  id: 22222, private: true, full_name: 'example-owner/notebook',
  owner, permissions: { pull: true, push: true }
}

function fixture({ user = owner, repository = repo, exchangeError = false } = {}) {
  const flows = new Map(), sessions = new Map(), calls = []
  let registration = app
  const vault = {
    async readApp() { return registration },
    async saveApp(value) {
      if (registration) return false
      registration = value
      return true
    },
    async issueFlow(id, value) { flows.set(id, structuredClone(value)) },
    async takeFlow(id) {
      const flow = flows.get(id)
      flows.delete(id)
      return flow ?? null
    },
    async createSession(id, value, expiresMs) { sessions.set(id, { value, expiresMs }) },
    async readSession(id) { return sessions.get(id)?.value ?? null },
    async dropSession(id) { sessions.delete(id) }
  }
  const github = async (resource, init) => {
    const req = new Request(resource, init)
    const url = new URL(req.url)
    const endpoint = url.origin + url.pathname
    calls.push(req)
    if (endpoint === 'https://github.com/login/oauth/access_token') {
      if (exchangeError) return Response.json({ error: 'bad_verification_code', error_description: token }, {status: 400})
      return Response.json({ token_type: 'bearer', access_token: token, expires_in: 28800 })
    }
    if (endpoint === 'https://api.github.com/user') return Response.json(user)
    if (endpoint === 'https://api.github.com/repos/example-owner/notebook') return Response.json(repository)
    throw new Error('Unexpected outbound request')
  }
  const request = (path, cookie = '', init = {}) => handleAuth(
    new Request(new URL(path, origin), { ...init, headers: { ...init.headers, cookie } }),
    vault, github, fixtureConfig
  )
  return { request, sessions, calls }
}

function activeCookies(response) {
  const values = response.headers.getSetCookie().filter(v => !/;\s*max-age=0(?:;|$)/i.test(v))
  assert.ok(values.length, 'An active cookie must be present')
  for (const value of values) {
    assert.match(value, /;\s*HttpOnly(?:;|$)/i)
    assert.match(value, /;\s*Secure(?:;|$)/i)
    assert.match(value, /;\s*SameSite=(Lax|Strict)(?:;|$)/i)
  }
  return values.map(c => c.split(';')[0]).join('; ')
}

async function noSecrets(response) {
  assert.ok(response instanceof Response)
  const output = JSON.stringify([...response.headers]) + await response.clone().text()
  for (const marker of [token, app.clientSecret, code]) {
    assert.ok(!output.includes(marker), 'Secrets and authorization codes must not reach a response')
  }
}

async function begin(f) {
  const response = await f.request('/auth/login')
  await noSecrets(response)
  assert.ok([302, 303, 307].includes(response.status))
  const target = new URL(response.headers.get('location'))
  assert.equal(target.origin + target.pathname, 'https://github.com/login/oauth/authorize')
  const params = target.searchParams
  assert.equal(params.get('client_id'), app.clientId)
  assert.equal(params.get('redirect_uri'), callback)
  assert.equal(params.get('code_challenge_method'), 'S256')
  assert.match(params.get('code_challenge'), /^[a-zA-Z0-9_-]{43}$/)
  const state = params.get('state')
  assert.ok(state && state.length >= 20)
  const path = '/auth/callback?' + new URLSearchParams({ code, state })
  return { path, state, cookie: activeCookies(response), challenge: params.get('code_challenge') }
}

async function login(f) {
  const flow = await begin(f)
  const response = await f.request(flow.path, flow.cookie)
  await noSecrets(response)
  assert.ok([302,303].includes(response.status))
  assert.equal(new URL(response.headers.get('location'), origin).href, origin + '/')
  assert.equal(f.sessions.size, 1)
  const cookie = activeCookies(response)
  assert.equal((await f.request('/api/desk', cookie)).token, token)
  return { flow, cookie }
}

test('anonymous API requests never touch GitHub or expose desk data', async () => {
  const f = fixture()
  const response = await f.request('/api/desk')
  assert.equal(response.status, 401)
  await noSecrets(response)
  assert.equal(f.calls.length, 0)
})

test('GitHub login binds PKCE to the exchange and verifies both user and repository', async () => {
  const f = fixture()
  const { flow } = await login(f)
  const [exchange, identity, access] = f.calls
  assert.equal(exchange.method, 'POST')
  assert.equal(exchange.url, 'https://github.com/login/oauth/access_token')
  const raw = await exchange.text()
  const params = raw.trim().startsWith('{') ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw))
  assert.equal(params.client_id, app.clientId)
  assert.equal(params.client_secret, app.clientSecret)
  assert.equal(params.redirect_uri, callback)
  assert.equal(params.code, code)
  assert.equal(createHash('sha256').update(params.code_verifier).digest('base64url'), flow.challenge)
  assert.equal(identity.url, 'https://api.github.com/user')
  assert.equal(access.url, 'https://api.github.com/repos/example-owner/notebook')
  for (const req of [identity, access]) {
    assert.equal(req.method, 'GET')
    assert.equal(req.headers.get('authorization')?.toLowerCase(), 'bearer ' + token)
  }
})

test('login attempts use independent state and verifier values', async () => {
  const f = fixture()
  const first = await begin(f), second = await begin(f)
  assert.notEqual(first.state, second.state)
  assert.notEqual(first.challenge, second.challenge)
  assert.notEqual(first.cookie, second.cookie)
  await noSecrets(await f.request(first.path, second.cookie))
  assert.equal(f.calls.length, 0)
  assert.equal(f.sessions.size, 0)
})

test('missing flow cookie or invalid state is rejected before exchanging the code', async () => {
  for (const mode of ['missing-cookie', 'wrong-state']) {
    const f = fixture()
    const flow = await begin(f)
    const path = new URL(flow.path, origin)
    if (mode === 'wrong-state') path.searchParams.set('state', 'z'.repeat(flow.state.length))
    await noSecrets(await f.request(path, mode === 'missing-cookie' ? '' : flow.cookie))
    assert.equal(f.calls.length, 0)
    assert.equal(f.sessions.size, 0)
  }
})

test('callback replay cannot mint a second session', async () => {
  const f = fixture()
  const { flow } = await login(f)
  const count = f.calls.length
  await noSecrets(await f.request(flow.path, flow.cookie))
  assert.equal(f.calls.length, count)
  assert.equal(f.sessions.size, 1)
})

test('a matching name alone does not authorize a different account or repository', async () => {
  for (const options of [
    { user: { ...owner, id: 999 } },
    { repository: { ...repo, id: 999 } },
    { repository: { ...repo, private: false } },
    { exchangeError: true }
  ]) {
    const f = fixture(options)
    const flow = await begin(f)
    await noSecrets(await f.request(flow.path, flow.cookie))
    assert.equal(f.sessions.size, 0)
    assert.equal((await f.request('/api/desk', flow.cookie)).status, 401)
  }
})

test('logout requires same-origin POST and invalidates the server session', async () => {
  const f = fixture()
  const { cookie } = await login(f)
  await f.request('/auth/logout', cookie)
  await f.request('/auth/logout', cookie, { method:'POST', headers: { Origin:'https://other.example' } })
  assert.equal((await f.request('/api/desk', cookie)).token, token)
  const response = await f.request('/auth/logout', cookie, { method:'POST', headers: { Origin:origin } })
  await noSecrets(response)
  assert.equal(f.sessions.size, 0)
  assert.equal((await f.request('/api/desk', cookie)).status, 401)
  assert.ok(response.headers.getSetCookie().some(c => /;\s*max-age=0(?:;|$)/i.test(c)))
})
