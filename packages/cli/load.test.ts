import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load } from './load.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, stdio: 'pipe' });

/** A code repo whose model lives on an orphan `arkiviz` branch, as `arkiviz init` will set it up. */
function codeRepo(root: string): string {
  const dir = join(root, 'payments');
  mkdirSync(dir);
  git(dir, 'init', '-q');
  writeFileSync(join(dir, 'main.go'), 'package main\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'code');
  git(dir, 'checkout', '-q', '--orphan', 'arkiviz');
  git(dir, 'rm', '-rqf', '.');
  writeFileSync(join(dir, 'model.yaml'), 'system: payments\ncontainers:\n  api: { desc: Takes payments }\n');
  git(dir, 'add', 'model.yaml');
  git(dir, 'commit', '-qm', 'model');
  git(dir, 'checkout', '-q', 'main');
  return dir;
}

function workspace(root: string, repos: string, files: Record<string, string> = {}): string {
  const ws = join(root, 'ws');
  mkdirSync(join(ws, 'repos'), { recursive: true });
  writeFileSync(join(ws, 'arkiviz.yaml'), `repos:\n${repos}\n`);
  for (const [f, body] of Object.entries(files)) writeFileSync(join(ws, f), body);
  return ws;
}

test('workspace repos: git remote (arkiviz branch), described in repos/, and a local override', async () => {
  const root = mkdtempSync(join(tmpdir(), 'arkiviz-'));
  const remote = codeRepo(root);
  const ws = workspace(root, `  payments: { git: "file://${remote}" }\n  shipping: {}`, {
    'repos/shipping.yaml': 'system: shipping\ncontainers:\n  dispatcher: {}\nrelations:\n  - { from: dispatcher, to: payments:api }\n',
  });

  const fetched = await load([ws]);
  assert.deepEqual(fetched.issues, []);
  assert.equal(fetched.graph.elements.get('payments:api')?.desc, 'Takes payments');
  assert.ok(existsSync(join(ws, '.arkiviz/repos/payments/model.yaml')), 'fetched into the workspace cache');
  assert.equal(fetched.graph.relations[0]?.to, 'payments:api');

  const mine = join(root, 'mine');
  mkdirSync(mine);
  writeFileSync(join(mine, 'model.yaml'), 'system: payments\ncontainers:\n  api: { desc: My local edit }\n');
  const overridden = await load([ws], { local: { payments: mine } });
  assert.equal(overridden.graph.elements.get('payments:api')?.desc, 'My local edit');
});

test('an unreachable remote is a warning, and its refs show as a stub', async () => {
  const root = mkdtempSync(join(tmpdir(), 'arkiviz-'));
  const ws = workspace(root, `  payments: { git: "file://${root}/nowhere" }\n  shipping: {}`, {
    'repos/shipping.yaml': 'system: shipping\ncontainers:\n  dispatcher: {}\nrelations:\n  - { from: dispatcher, to: payments:api }\n',
  });
  const { graph, issues } = await load([ws]);
  assert.deepEqual(issues.map((i) => i.severity), ['warning', 'warning']);
  assert.match(issues[0]!.message, /payments: could not fetch/);
  assert.equal(graph.elements.get('payments')?.stub, true);
});

test('a repo with no source is an error that says how to give one', async () => {
  const root = mkdtempSync(join(tmpdir(), 'arkiviz-'));
  const { issues } = await load([workspace(root, '  ghost: {}')]);
  assert.match(issues[0]!.message, /ghost: give a path, a git remote, or describe it in repos\/ghost.yaml/);
});

test('a fetched repo reads payload refs into its code from the code branch, the one being built when it has it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'arkiviz-'));
  const dir = codeRepo(root);
  const contract = (field: string) => `components:\n  schemas:\n    Pay: { type: object, properties: { ${field}: { type: integer } } }\n`;
  writeFileSync(join(dir, 'openapi.yaml'), contract('amount'));
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'contract');
  git(dir, 'checkout', '-qb', 'feature/cents');
  writeFileSync(join(dir, 'openapi.yaml'), contract('cents'));
  git(dir, 'commit', '-qam', 'cents');
  git(dir, 'checkout', '-q', 'arkiviz');
  writeFileSync(
    join(dir, 'model.yaml'),
    'system: payments\ncontainers:\n  api: { desc: Takes payments }\n  db: {}\nrelations:\n  - { from: api, to: db, label: write, payload: { request: "../openapi.yaml#/components/schemas/Pay" } }\n',
  );
  git(dir, 'commit', '-qam', 'payload');
  git(dir, 'checkout', '-q', 'main');
  const ws = workspace(root, `  payments: { git: "file://${dir}" }`);

  const fields = async (branch?: string) => {
    const { graph, issues } = await load([ws], { branch });
    assert.deepEqual(issues.filter((i) => i.severity === 'error'), []);
    return Object.keys(graph.relations[0]!.payload!.request!.properties ?? {});
  };
  assert.deepEqual(await fields(), ['amount'], 'default branch');
  assert.deepEqual(await fields('feature/cents'), ['cents'], 'the branch being built');
});
