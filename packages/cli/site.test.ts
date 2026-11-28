import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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
