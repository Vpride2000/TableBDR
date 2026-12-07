import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import { setupRoutes } from '../server/routes.js'

test('satellite sessions verify the server-issued token', async (t) => {
  const previousAdm = process.env.SAT_CTRL_PASS_ADM
  const previousOggf = process.env.SAT_CTRL_PASS_OGGF
  process.env.SAT_CTRL_PASS_ADM = 'test-password'
  process.env.SAT_CTRL_PASS_OGGF = 'og-test-password'
  const app = express()
  app.use(express.json())
  setupRoutes(app)
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve)
    server.once('error', reject)
  })
  try {
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const base = `http://127.0.0.1:${address.port}`
    assert.equal((await fetch(`${base}/api/satellites/session`)).status, 401)
    assert.equal((await fetch(`${base}/api/satellites/session`, { headers: { Authorization: 'Bearer invalid' } })).status, 401)
    const invalidLogin = await fetch(`${base}/api/satellites/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'ADM', password: 'wrong-password' }),
    })
    assert.equal(invalidLogin.status, 401)
    const login = await fetch(`${base}/api/satellites/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'ADM', password: 'test-password' }),
    })
    assert.equal(login.status, 200)
    const payload = await login.json() as { token: string }
    const response = await fetch(`${base}/api/satellites/session`, { headers: { Authorization: `Bearer ${payload.token}` } })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await response.json(), { ok: true, user: 'ADM' })
    const branchLogin = await fetch(`${base}/api/satellites/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'ОГГФ', password: 'og-test-password' }),
    })
    assert.equal(branchLogin.status, 200)
    const branchPayload = await branchLogin.json() as { token: string }
    const branchSession = await fetch(`${base}/api/satellites/session`, {
      headers: { Authorization: `Bearer ${branchPayload.token}` },
    })
    assert.deepEqual(await branchSession.json(), { ok: true, user: 'ОГГФ' })
    const now = Date.now()
    t.mock.method(Date, 'now', () => now + 8 * 60 * 60 * 1000 + 1)
    assert.equal((await fetch(`${base}/api/satellites/session`, { headers: { Authorization: `Bearer ${payload.token}` } })).status, 401)
    t.mock.restoreAll()
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
    if (previousAdm === undefined) delete process.env.SAT_CTRL_PASS_ADM
    else process.env.SAT_CTRL_PASS_ADM = previousAdm
    if (previousOggf === undefined) delete process.env.SAT_CTRL_PASS_OGGF
    else process.env.SAT_CTRL_PASS_OGGF = previousOggf
  }
})
