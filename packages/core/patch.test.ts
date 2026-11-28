import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDocument } from 'yaml';
import { applyPatch } from './patch.ts';

test('patch: add, update, remove, keep comments', () => {
  const doc = parseDocument(`system: pay
# the API
containers:
  api: { kind: service, components: { checkout: { desc: x } } }
externals:
  stripe: { desc: cards }
relations:
  - { from: api.checkout, to: stripe, label: charge }
`);
  applyPatch(doc, [
    { op: 'add_element', id: 'wallet', fields: { kind: 'service', tech: 'Kotlin' } },
    { op: 'update_element', id: 'stripe', fields: { desc: 'Card processor' } },
    { op: 'add_relation', from: 'api.checkout', to: 'wallet', label: 'pay with saved card' },
    { op: 'remove_relation', from: 'api.checkout', to: 'stripe' },
    { op: 'remove_element', id: 'api.checkout' },
  ]);
  const out = doc.toString();
  assert.match(out, /# the API/);
  const js = doc.toJS();
  assert.equal(js.containers.wallet.tech, 'Kotlin');
  assert.equal(js.externals.stripe.desc, 'Card processor');
  assert.deepEqual(js.relations, [{ from: 'api.checkout', to: 'wallet', label: 'pay with saved card' }]);
  assert.equal(js.containers.api.components.checkout, undefined);
  assert.throws(() => applyPatch(doc, [{ op: 'update_element', id: 'nope', fields: {} }]), /no element nope/);
});

test('patch: payloads, as a contract ref or inline fields, set and removed per side', () => {
  const doc = parseDocument(`system: pay
relations:
  - { from: api, to: db, label: SQL }
`);
  applyPatch(doc, [
    { op: 'add_relation', from: 'web:cart', to: 'api', label: 'POST /refund', payload: { request: '../openapi.yaml#/components/schemas/Refund', response: '{ id: string, status: "ok|failed" }' } },
    { op: 'set_payload', from: 'api', to: 'db', payload: { request: '{ "query?": string }' } },
  ]);
  let js = doc.toJS();
  assert.deepEqual(js.relations[1].payload, { request: '../openapi.yaml#/components/schemas/Refund', response: { id: 'string', status: 'ok|failed' } });
  assert.deepEqual(js.relations[0].payload, { request: { 'query?': 'string' } });
  applyPatch(doc, [{ op: 'set_payload', from: 'api', to: 'db', label: 'SQL', payload: { request: '' } }]);
  js = doc.toJS();
  assert.equal(js.relations[0].payload, undefined, 'last side removed: no empty payload left');
});
