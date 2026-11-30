import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { Client } from 'pg';
import { setupRoutes } from '../server/routes.js';

test('contract state updates reject invalid ids and non-string values', async () => {
  const app = express();
  app.use(express.json());
  setupRoutes(app);
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Test server did not start');
    const request = (id: string, body: unknown) => fetch(`http://127.0.0.1:${address.port}/api/gn/contracts/${id}/state`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    for (const [id, body] of [['0', { state: 'test' }], ['invalid', { state: 'test' }], ['1', {}], ['1', { state: null }], ['1', { state: 42 }]] as const) {
      const response = await request(id, body);
      assert.equal(response.status, 400);
      assert.equal((await response.json() as { error: string }).error, 'Invalid contract state');
    }
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('contract state update writes only the state and update date', async () => {
  const methods = ['connect', 'query', 'end'] as const;
  const originals = methods.map((name) => {
    const descriptor = Object.getOwnPropertyDescriptor(Client.prototype, name);
    if (!descriptor) throw new Error(`Missing pg Client method: ${name}`);
    return descriptor;
  });
  let state = 'Before';
  Object.defineProperty(Client.prototype, 'connect', { configurable: true, value: async () => {} });
  Object.defineProperty(Client.prototype, 'end', { configurable: true, value: async () => {} });
  Object.defineProperty(Client.prototype, 'query', {
    configurable: true,
    value: async (sql: string, values: [string, number]) => {
      assert.match(sql, /SET "GN_contract_state" = \$1, "GN_contract_status_updated_at" = CURRENT_DATE/);
      assert.match(sql, /WHERE "GN_contract_id" = \$2/);
      if (values[1] !== 1) return { rowCount: 0, rows: [] };
      state = values[0];
      return { rowCount: 1, rows: [{ state, statusUpdatedAt: '2026-11-27' }] };
    },
  });
  const app = express();
  app.use(express.json());
  setupRoutes(app);
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Test server did not start');
    const request = (id: number, value: string) => fetch(`http://127.0.0.1:${address.port}/api/gn/contracts/${id}/state`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: value }),
    });
    const saved = await request(1, 'Updated');
    assert.equal(saved.status, 200);
    assert.deepEqual(await saved.json(), { state: 'Updated', statusUpdatedAt: '2026-11-27' });
    assert.equal(state, 'Updated');
    assert.equal((await request(1, '')).status, 200);
    assert.equal(state, '');
    assert.equal((await request(2, 'Other')).status, 404);
    assert.equal(state, '');
  } finally {
    try {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    } finally {
      methods.forEach((name, index) => Object.defineProperty(Client.prototype, name, originals[index]));
    }
  }
});
