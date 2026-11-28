import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { init } from './init.ts';
import { load, loadModelFile } from './load.ts';
import { publish } from './publish.ts';

Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' });
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

function codeRepo(name = 'payments'): string {
  const dir = join(mkdtempSync(join(tmpdir(), 'arkiviz-')), name);
  mkdirSync(dir);
  git(dir, 'init', '-q');
  writeFileSync(join(dir, 'main.go'), 'package main\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'code');
  return dir;
}

test('init: orphan arkiviz branch in .arkiviz/, ignored by the code branch, loadable from the repo root', async () => {
  const repo = codeRepo();
  const said = await init(repo);
  assert.match(said.done[0]!, /created the orphan arkiviz branch/);
  assert.equal(git(join(repo, '.arkiviz'), 'branch', '--show-current'), 'arkiviz');
  assert.deepEqual(git(repo, 'ls-tree', '--name-only', 'arkiviz').split('\n'), ['model.yaml'], 'no code on the model branch');
  assert.equal(git(repo, 'branch', '--show-current'), 'main', 'the code checkout is untouched');
  assert.equal(git(repo, 'status', '--porcelain'), '?? .gitignore');
  assert.match(readFileSync(join(repo, '.gitignore'), 'utf8'), /^\.arkiviz\/$/m);

  const { graph, issues } = await load([repo]); // the repo root finds .arkiviz/model.yaml
  assert.deepEqual(issues, []);
  assert.equal(graph.elements.get('payments:api')?.kind, 'service');
  assert.deepEqual((await init(repo)).done, [`already set up: the model is in ${join(repo, '.arkiviz')}`]);
});

test('init: guesses the owner from the remote, asks only for a new model, and survives an unreachable remote', async () => {
  const repo = codeRepo();
  git(repo, 'remote', 'add', 'origin', join(tmpdir(), 'nowhere', 'acme', 'payments.git'));
  const guesses: unknown[] = [];
  await init(repo, async (guess) => (guesses.push(guess), { name: 'Payments API', owner: 'team-pay' }));
  assert.deepEqual(guesses, [{ name: 'payments', owner: 'acme' }]);
  const model = readFileSync(join(repo, '.arkiviz', 'model.yaml'), 'utf8');
  assert.match(model, /^system: payments-api$/m);
  assert.match(model, /^owner: team-pay$/m);
  await init(repo, async () => assert.fail('an existing model is not asked about'));

  rmSync(join(repo, '.arkiviz'), { recursive: true, force: true }); // deleted by hand: still registered as a worktree
  assert.deepEqual((await init(repo)).done, ['checked out the existing arkiviz branch in .arkiviz/']);
  assert.match(readFileSync(join(repo, '.arkiviz', 'model.yaml'), 'utf8'), /^owner: team-pay$/m, 'the model is back, as it was');
});

test("build for a branch: each repo's arkiviz-on/<branch> when it has one, arkiviz otherwise", async () => {
  const repo = codeRepo();
  await init(repo);
  const wt = join(repo, '.arkiviz');
  git(wt, 'switch', '-qc', 'arkiviz-on/feature/x');
  writeFileSync(join(wt, 'model.yaml'), 'system: payments\ncontainers:\n  api: { desc: Takes payments in two steps }\n');
  git(wt, 'commit', '-qam', 'two steps');
  git(wt, 'switch', '-q', 'arkiviz');

  const ws = join(mkdtempSync(join(tmpdir(), 'arkiviz-')), 'ws');
  mkdirSync(ws);
  writeFileSync(join(ws, 'arkiviz.yaml'), `repos:\n  payments: { git: "file://${repo}" }\n`);

  const feature = await loadModelFile([ws], { branch: 'feature/x' });
  assert.equal(feature.elements.find((e) => e.id === 'payments:api')?.desc, 'Takes payments in two steps');
  assert.equal(feature.meta.branch, 'feature/x');
  assert.equal(feature.meta.repos?.payments?.ref, 'arkiviz-on/feature/x');

  const other = await loadModelFile([ws], { branch: 'other' });
  assert.equal(other.elements.find((e) => e.id === 'payments:api')?.desc, 'What it is for, in one line');
  assert.equal(other.meta.repos?.payments?.ref, 'arkiviz');
});

test('publish: one folder per branch, branches.json with the default first, root redirects to it', () => {
  const root = mkdtempSync(join(tmpdir(), 'arkiviz-'));
  const built = (branch: string) => {
    const dir = join(root, `built-${branch.replace('/', '-')}`);
    mkdirSync(dir);
    writeFileSync(join(dir, 'model.json'), JSON.stringify({ meta: { builtAt: '2026-11-28T10:00:00Z', commit: 'abc1234', sources: [] } }));
    writeFileSync(join(dir, 'index.html'), branch);
    return dir;
  };
  const site = join(root, 'site');
  publish(site, 'feature/x', { built: built('feature/x') });
  const entries = publish(site, 'main', { built: built('main'), defaultBranch: 'main' });
  assert.deepEqual(entries.map((e) => [e.name, e.dir, !!e.default]), [['main', 'main', true], ['feature/x', 'feature-x', false]]);
  assert.equal(readFileSync(join(site, 'feature-x/index.html'), 'utf8'), 'feature/x');
  assert.match(readFileSync(join(site, 'index.html'), 'utf8'), /url=\.\/main\//);
  assert.ok(existsSync(join(site, '.nojekyll')));

  // Republishing keeps the default; removing drops the folder and the entry.
  publish(site, 'feature/x', { built: join(root, 'built-feature-x') });
  const left = publish(site, 'feature/x', { remove: true });
  assert.deepEqual(left.map((e) => e.name), ['main']);
  assert.ok(!existsSync(join(site, 'feature-x')));
  publish(site, 'feature-x', { built: join(root, 'built-main') });
  assert.throws(() => publish(site, 'feature x', { built: join(root, 'built-main') }), /would share the folder/);
});

test('draft: the first map from the committed code, one call, checked, never over a written map', async () => {
  const { runDraft } = await import('./agent/draft.ts');
  const repo = codeRepo('shop');
  mkdirSync(join(repo, 'api'));
  writeFileSync(join(repo, 'api', 'package.json'), JSON.stringify({ dependencies: { express: '^5', pg: '^8', stripe: '^17' } }));
  writeFileSync(join(repo, 'api', 'server.ts'), "import Stripe from 'stripe';\napp.post('/pay', pay);\n");
  writeFileSync(join(repo, 'docker-compose.yml'), 'services:\n  api: { build: ./api }\n  db: { image: postgres:17 }\n');
  mkdirSync(join(repo, 'admin'));
  writeFileSync(join(repo, 'admin', 'package.json'), JSON.stringify({ name: 'admin', dependencies: { react: '^19' } }));
  writeFileSync(join(repo, 'admin', 'refunds.ts'), "import { pay } from '../api/server.ts';\n");
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'api');
  await init(repo);

  const seen: string[] = [];
  const patch = {
    summary: 'A shop API that takes card payments.',
    ops: [
      { op: 'add_element', id: 'api', fields: { kind: 'service', tech: 'TypeScript', desc: 'Takes payments' } },
      { op: 'add_element', id: 'db', fields: { kind: 'database', tech: 'Postgres', desc: 'Orders' } },
      { op: 'add_element', id: 'stripe', external: true, fields: { desc: 'Card processor' } },
      { op: 'add_relation', from: 'api', to: 'db', label: 'SQL' },
      { op: 'add_relation', from: 'api', to: 'stripe', label: 'charge card' },
    ],
  } as const;
  const llm = {
    name: 'fake',
    ask: async (p: { cached: string; tail: string }) => {
      seen.push(p.tail, p.cached);
      return { patch: structuredClone(patch) as never, stop: 'done' as const, usage: { input: 1, output: 1, cacheWrite: 0, cacheRead: 0 }, raw: null };
    },
  };
  assert.match((await runDraft(repo, { dryRun: true, llm })).tokens!.toString(), /^\d+$/);
  assert.equal(seen.length, 0, 'a dry run makes no call');

  const d = await runDraft(repo, { llm });
  assert.equal(d.proposal!.patch.ops.length, 5);
  assert.match(seen[0]!, /api\/server\.ts: uses stripe; serves \/pay/);
  assert.match(seen[0]!, /--- docker-compose\.yml\nservices:/, 'deployment files go in whole');
  assert.match(seen[0]!, /- admin uses api: refunds\.ts/, "the repo's own parts and how they use each other");
  assert.doesNotMatch(seen[1]!, /What it is for/, "init's placeholders are not shown as the map");
  const model = readFileSync(join(repo, '.arkiviz', 'model.yaml'), 'utf8');
  assert.match(model, /^desc: A shop API that takes card payments\.$/m);
  assert.doesNotMatch(model, /What it is for, in one line|# relations:/, "no placeholder, no starter's commented example");
  const { issues } = await load([repo]);
  assert.deepEqual(issues, []);
  await assert.rejects(runDraft(repo, { llm }), /already has a map: arkiviz draft --replace/);
});
