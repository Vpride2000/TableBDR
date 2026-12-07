import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { registerCurrentUserRoute } from '../server/currentUser.js';

async function withServer(
  trustLocalProxy: boolean,
  run: (url: string) => Promise<void>,
): Promise<void> {
  const app = express();
  registerCurrentUserRoute(app, trustLocalProxy);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    await run(`http://127.0.0.1:${address.port}/api/current-user`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

test('returns the authenticated proxy user without caching', async () => {
  await withServer(true, async (url) => {
    const response = await fetch(url, { headers: { 'X-Authenticated-User': 'user@ESK.NEDRA.GAZPROM.RU' } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { user: 'user@ESK.NEDRA.GAZPROM.RU' });
  });
});

test('rejects missing and malformed proxy identities', async () => {
  await withServer(true, async (url) => {
    assert.equal((await fetch(url)).status, 401);
    assert.equal((await fetch(url, { headers: { 'X-Authenticated-User': 'first,second' } })).status, 502);
  });
});

test('does not trust a supplied identity when integration is disabled', async () => {
  await withServer(false, async (url) => {
    const response = await fetch(url, { headers: { 'X-Authenticated-User': 'forged' } });
    assert.equal(response.status, 503);
  });
});
