import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph, dependents, Slice, view, type View } from './index.ts';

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
