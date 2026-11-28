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
