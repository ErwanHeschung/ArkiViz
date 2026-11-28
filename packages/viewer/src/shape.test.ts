import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rows, typeOf } from './shape.ts';

test('preview rows: nested fields indented, optional marked, deep and extra fields counted', () => {
  const order = {
    type: 'object',
    required: ['userId', 'items'],
    properties: {
      userId: { type: 'string' },
      items: { type: 'array', items: { type: 'object', required: ['sku'], properties: { sku: { type: 'string' }, qty: { type: 'integer' }, meta: { type: 'object', properties: { gift: { type: 'boolean' } } } } } },
      status: { enum: ['ok', 'failed'] },
    },
  };
  assert.deepEqual(rows(order).rows, [
    { depth: 0, name: 'userId', optional: false, type: 'string' },
    { depth: 0, name: 'items', optional: false, type: 'object[]' },
    { depth: 1, name: 'sku', optional: false, type: 'string' },
    { depth: 1, name: 'qty', optional: true, type: 'integer' },
    { depth: 1, name: 'meta', optional: true, type: 'object' },
    { depth: 0, name: 'status', optional: true, type: 'ok | failed' },
  ]);
  assert.equal(rows(order).more, 1, 'meta.gift is below the second level');
  const cut = rows(order, 3);
  assert.equal(cut.rows.length, 3);
  assert.equal(cut.more, 4, 'qty, meta, meta.gift and status left out');
  assert.equal(typeOf({ type: 'string', format: 'date-time', nullable: true }), 'string · date-time · or null');
});
