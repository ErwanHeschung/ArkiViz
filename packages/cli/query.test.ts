import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph, Slice } from '@arkiviz/core';
import { query } from './query.ts';

test('query: a short name works when it names one element, and asks when it names several', () => {
  const pay = Slice.parse({ system: 'pay', containers: { api: { components: { ledger: {} } }, db: {} }, relations: [{ from: 'api.ledger', to: 'db' }] });
  const web = Slice.parse({ system: 'web', containers: { api: {} }, relations: [{ from: 'api', to: 'pay:api.ledger' }] });
  const { graph } = buildGraph([pay, web]);
  const ask = (...args: string[]) => query(graph, [], args, {});
  assert.deepEqual(ask('dependents', 'ledger'), { ok: true, data: [{ id: 'web:api', distance: 1 }], text: 'D1  api (web:api)' });
  assert.deepEqual(ask('path', 'web:api', 'db').ok, true);
  assert.deepEqual(ask('element', 'api'), { ok: false, error: 'api could be pay:api, web:api: say which' });
  assert.equal(ask('element', 'pay:api').ok, true, 'a full id is always exact');
});
