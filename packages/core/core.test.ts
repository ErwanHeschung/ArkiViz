import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph, checkFlow, dependents, Flow, flowsThrough, inline, path, resolveSide, Slice, view, walk, type View } from './index.ts';

const payments = Slice.parse({
  system: 'payments',
  containers: {
    api: { components: { checkout: {}, ledger: {} } },
    db: { kind: 'database' },
  },
  externals: { stripe: {} },
  relations: [
    { from: 'api.checkout', to: 'api.ledger', label: 'writes' },
    { from: 'api.ledger', to: 'db', label: 'SQL' },
    { from: 'api.checkout', to: 'stripe', label: 'charge', kind: 'async' },
  ],
});
const web = Slice.parse({
  system: 'web',
  containers: { frontend: { components: { cart: {} } } },
  relations: [
    { from: 'frontend.cart', to: 'payments:api.checkout', label: 'POST /pay' },
    { from: 'frontend', to: 'payments:', label: 'coarse' },
  ],
});

const edges = (v: View) => v.edges.map((e) => `${e.from} -> ${e.to}`).sort();
const roles = (v: View) => Object.fromEntries(v.nodes.map((n) => [n.id, n.role]));

test('landscape lifts everything to top-level and merges duplicates', () => {
  const { graph, issues } = buildGraph([payments, web]);
  assert.deepEqual(issues, []);
  const v = view(graph, null);
  assert.deepEqual(edges(v), ['payments -> payments:stripe', 'web -> payments']);
  const w = v.edges.find((e) => e.from === 'web')!;
  assert.equal(w.count, 2);
  assert.equal(w.relations.length, 2);
  assert.deepEqual(w.labels, ['POST /pay', 'coarse']);
  assert.equal(v.edges.find((e) => e.to === 'payments:stripe')!.async, true);
});

test('container view shows children, outside callers as context, coarse refs on the frame', () => {
  const { graph } = buildGraph([payments, web]);
  const v = view(graph, 'payments:api');
  assert.deepEqual(v.breadcrumb, ['payments', 'payments:api']);
  assert.deepEqual(edges(v), [
    'payments:api.checkout -> payments:api.ledger',
    'payments:api.checkout -> payments:stripe',
    'payments:api.ledger -> payments:db',
    'web -> payments:api',
    'web -> payments:api.checkout',
  ]);
  assert.deepEqual(roles(v), {
    'payments:api.checkout': 'child',
    'payments:api.ledger': 'child',
    'payments:db': 'context',
    'payments:stripe': 'context',
    web: 'context',
    'payments:api': 'focus',
  });
});

test('system view hides edges internal to one container', () => {
  const { graph } = buildGraph([payments]);
  assert.deepEqual(edges(view(graph, 'payments')), ['payments:api -> payments:db', 'payments:api -> payments:stripe']);
});

test('unloaded repos become stubs with a warning', () => {
  const { graph, issues } = buildGraph([web]);
  assert.equal(graph.elements.get('payments')?.stub, true);
  assert.deepEqual(issues.map((i) => i.severity), ['warning']);
  assert.deepEqual(edges(view(graph, null)), ['web -> payments']);
});

test('errors: unknown element, duplicate id, foreign source, self loop', () => {
  const bad = Slice.parse({
    system: 'payments',
    containers: { api: {}, stripe: {} },
    externals: { stripe: {} },
    relations: [
      { from: 'api', to: 'nope' },
      { from: 'web:frontend', to: 'api' },
      { from: 'api', to: 'api' },
    ],
  });
  const { issues } = buildGraph([bad, web]);
  assert.deepEqual(
    issues.filter((i) => i.scope === 'payments').map((i) => i.message),
    [
      'duplicate id payments:stripe',
      'unknown element payments:nope',
      'relation web:frontend -> payments:api must start in payments',
      'relation payments:api points to itself',
    ],
  );
});

test('schema rejects unknown fields and bad names', () => {
  assert.equal(Slice.safeParse({ system: 'x', containerz: {} }).success, false);
  assert.equal(Slice.safeParse({ system: 'Bad Name' }).success, false);
});

test('dependents walks callers transitively, skipping the target itself', () => {
  const { graph } = buildGraph([payments, web]);
  assert.deepEqual(Object.fromEntries(dependents(graph, 'payments:db')), {
    'payments:api.ledger': 1,
    'payments:api.checkout': 2,
    'web:frontend.cart': 3,
    'web:frontend': 1, // calls the whole payments system, so it may hit db
  });
});

test('a zoomed view ignores relations between two outsiders', () => {
  const catalog = Slice.parse({ system: 'catalog', containers: { api: {} }, relations: [{ from: 'api', to: 'web:frontend' }] });
  const { graph } = buildGraph([payments, web, catalog]);
  const v = view(graph, 'payments:api');
  assert.equal(v.nodes.some((n) => n.id === 'catalog'), false);
  assert.equal(edges(view(graph, null)).includes('catalog -> web'), true);
});

test('kind is one of the base set', () => {
  assert.equal(Slice.safeParse({ system: 'x', containers: { db: { kind: 'database' } } }).success, true);
  const bad = Slice.safeParse({ system: 'x', containers: { db: { kind: 'databse' } } });
  assert.equal(bad.success, false);
  assert.match(bad.error!.issues[0]!.message, /one of: person, ui/);
});

test('flows: steps need a relation behind them, either way, at any detail', () => {
  const { graph } = buildGraph([payments, web]);
  const flow = Flow.parse({
    name: 'Pay',
    steps: [
      { from: 'web:frontend.cart', to: 'payments:api', label: 'POST /pay' }, // coarser than the relation
      { from: 'payments:api.checkout', to: 'web:frontend.cart', label: 'reply' }, // travels it backwards
      { branch: { ok: [{ from: 'payments:api.ledger', to: 'payments:db' }], ko: [{ from: 'payments:db', to: 'payments:stripe' }] } },
    ],
  });
  const { flow: f, issues } = checkFlow(graph, flow, 'pay', 'workspace');
  assert.deepEqual(issues.map((i) => i.message), ['step payments:db -> payments:stripe has no relation behind it']);
  const ok = walk(f.items);
  assert.deepEqual(ok.steps.map((s) => s.label ?? `${s.from} -> ${s.to}`), ['POST /pay', 'reply', 'payments:api.ledger -> payments:db']);
  assert.equal((ok.steps[1] as { via: { back: boolean } }).via.back, true);
  assert.deepEqual(ok.forks, [{ at: 2, key: '2', options: ['ok', 'ko'], chosen: 'ok' }]);
  assert.equal(walk(f.items, { 2: 'ko' }).steps[2]!.to, 'payments:stripe');
  assert.deepEqual(flowsThrough(graph, [f], 'payments:db').map((x) => x.id), ['pay']);
});

test('path follows calls from a to b', () => {
  const { graph } = buildGraph([payments, web]);
  assert.deepEqual(path(graph, 'web:frontend.cart', 'payments:db')!.map((s) => `${s.from} -> ${s.to}`), [
    'web:frontend.cart -> payments:api.checkout',
    'payments:api.checkout -> payments:api.ledger',
    'payments:api.ledger -> payments:db',
  ]);
  assert.equal(path(graph, 'payments:db', 'web:frontend'), null);
});

test('path follows an event from its queue to the consumer', () => {
  const shop = Slice.parse({
    system: 'shop',
    containers: { api: {}, events: { kind: 'queue' }, stock: {} },
    relations: [
      { from: 'api', to: 'events', label: 'publish', kind: 'async' },
      { from: 'stock', to: 'events', label: 'consumes', kind: 'async' },
    ],
  });
  const { graph } = buildGraph([shop]);
  assert.deepEqual(path(graph, 'shop:api', 'shop:stock')!.map((s) => `${s.from} -> ${s.to}${s.via!.back ? ' (back)' : ''}`), [
    'shop:api -> shop:events',
    'shop:events -> shop:stock (back)',
  ]);
});

test('payloads: inline fields and refs into contract files, with nested and circular $refs', () => {
  assert.deepEqual(inline({ id: 'string', 'note?': 'string', status: 'paid|failed', items: [{ sku: 'string' }] }), {
    type: 'object',
    properties: {
      id: { type: 'string' },
      note: { type: 'string' },
      status: { type: 'string', enum: ['paid', 'failed'] },
      items: { type: 'array', items: { type: 'object', properties: { sku: { type: 'string' } }, required: ['sku'] } },
    },
    required: ['id', 'status', 'items'],
  });
  const docs: Record<string, unknown> = {
    'contracts/api.yaml': {
      components: {
        schemas: {
          Pay: { type: 'object', required: ['amount'], properties: { amount: { $ref: 'money.yaml#/Money' }, parent: { $ref: '#/components/schemas/Pay' } } },
        },
      },
    },
    'contracts/money.yaml': { Money: { type: 'integer', description: 'cents' } },
  };
  const load = (f: string) => {
    if (!(f in docs)) throw new Error(`no ${f}`);
    return docs[f];
  };
  const pay = resolveSide('contracts/api.yaml#/components/schemas/Pay', load);
  assert.equal(pay.source, 'contracts/api.yaml#/components/schemas/Pay');
  assert.deepEqual(pay.properties!.amount, { type: 'integer', description: 'cents', title: 'Money' });
  assert.deepEqual(pay.properties!.parent, { circular: 'Pay' });
  assert.throws(() => resolveSide('contracts/api.yaml#/components/schemas/Nope', load), /does not resolve/);
});

test('workspace actors are top-level people; their relations start in the workspace', () => {
  const { graph, issues } = buildGraph([payments, web], { actors: { customer: {} }, relations: [{ from: 'customer', to: 'web:frontend' }] });
  assert.deepEqual(issues, []);
  assert.equal(graph.elements.get('workspace:customer')?.kind, 'person');
  assert.deepEqual(edges(view(graph, null)), ['payments -> payments:stripe', 'web -> payments', 'workspace:customer -> web']);
});
