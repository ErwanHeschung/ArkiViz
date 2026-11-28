import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Anthropic from '@anthropic-ai/sdk';
import { anthropic, openaiCompatible } from './agent/llm.ts';
import type { Patch } from '@arkiviz/core';
import { dependencies, deploymentShape, gate, parseDiff, serviceFamilies } from './agent/gate.ts';
import { propose, redact } from './agent/propose.ts';
import { readState, render } from './agent/comment.ts';
import { runApply, runPropose, runSweep } from './agent/run.ts';
import { missingLines } from './agent/draft.ts';

Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' });
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

const diff = (path: string, added: string[], removed: string[] = []) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,3 +1,3 @@\n${removed.map((l) => `-${l}`).join('\n')}\n${added.map((l) => `+${l}`).join('\n')}\n`;
const dirs = { before: ['src'], after: ['src'] };

test('gate: dependencies, clients, settings, deploy files, folders; not bumps, moves, tests or docs', () => {
  const no = (d: string, rules = {}) => assert.equal(gate(d, dirs, rules).structural, false, d);
  const yes = (d: string, reason: RegExp, rules = {}) => {
    const g = gate(d, dirs, rules);
    assert.ok(g.reasons.some((r) => reason.test(r)), `${reason} in ${g.reasons.join(' | ')}`);
    assert.ok(g.diff.includes('diff --git'), 'the hunks travel with it');
  };
  no(diff('package.json', ['    "zod": "^4.7.0",'], ['    "zod": "^4.6.7",']));
  yes(diff('package.json', ['    "kafkajs": "^2.2.4",']), /adds dependency kafkajs/);
  yes(diff('go.mod', [], ['\tgithub.com/redis/go-redis/v9 v9.5.1']), /removes dependency github.com\/redis/);
  yes(diff('src/pay.ts', ["import { Kafka } from 'kafkajs';"]), /starts using kafkajs/);
  no(diff('src/pay.ts', ["import { Kafka } from 'kafkajs';", 'const x = 1;'], ["import { Kafka } from 'kafkajs';", 'const x = 2;']));
  no(diff('src/pay.ts', ["import { helper } from './redisHelpers';"]));
  const hint = gate(diff('src/config.py', ['WALLET_URL = os.environ["WALLET_URL"]']), dirs);
  assert.deepEqual([hint.reasons, hint.structural], [['src/config.py: new setting WALLET_URL'], false], 'a setting name is a hint, kept for the draft');
  yes(diff('deploy/k8s/wallet.yaml', ['kind: Deployment']), /deployment file/);
  no(diff('src/pay.test.ts', ["import { Kafka } from 'kafkajs';"]));
  no(diff('README.md', ['Uses https://api.stripe.com']));
  no(diff('src/pay.ts', ["import { Kafka } from 'kafkajs';"]), { ignore: ['src/**'] });
  yes(diff('src/routes.ts', ['app.get("/x")']), /matches src\/routes\.ts/, { structural: ['src/routes.ts'] });
  assert.deepEqual(gate('', { before: ['src'], after: ['src', 'wallet'] }).reasons, ['new top-level folder wallet/']);
});

test('gate: routes served and called, and contracts the model does not already point at', () => {
  const reasons = (d: string, rules = {}) => gate(d, dirs, rules).reasons;
  assert.deepEqual(reasons(diff('src/app.ts', ["router.post('/refund', refund);"])), ['src/app.ts: serves a new route /refund']);
  assert.deepEqual(reasons(diff('src/app.ts', ["router.post('/refund', refundV2);"], ["router.post('/refund', refund);"])), [], 'same route, new handler');
  assert.deepEqual(reasons(diff('Pay.java', ['    @PostMapping("/pay")'])), ['Pay.java: serves a new route /pay']);
  assert.deepEqual(reasons(diff('api/main.py', ['@app.get("/orders/{id}")'])), ['api/main.py: serves a new route /orders/{id}']);
  assert.deepEqual(reasons(diff('config/routes.rb', ["  post '/webhooks/stripe'"])), ['config/routes.rb: serves a new route /webhooks/stripe']);
  assert.deepEqual(reasons(diff('cmd/main.go', ['\tmux.HandleFunc("POST /pay", pay)'])), ['cmd/main.go: serves a new route POST /pay']);
  assert.deepEqual(reasons(diff('src/cart.ts', ['  await fetch(`${PAYMENTS}/refund`, { method: "POST" });'])), ['src/cart.ts: calls ${PAYMENTS}/refund']);
  assert.deepEqual(reasons(diff('src/cart.ts', [], ["  const r = await axios.post('/api/pay', body);"])), ['src/cart.ts: stops calling /api/pay']);
  assert.deepEqual(reasons(diff('openapi.yaml', ['    post:'])), ['openapi.yaml: API contract changed']);
  assert.deepEqual(reasons(diff('openapi.yaml', ['    post:']), { referenced: ['openapi.yaml'] }), [], 'the model reads it live');
});

/** A repo's model dir: the shop's payments slice, a repo flow through stripe. */
function modelDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'arkiviz-model-'));
  writeFileSync(join(dir, 'model.yaml'), readFileSync(join(import.meta.dirname, '../../examples/shop/payments/model.yaml'), 'utf8'));
  mkdirSync(join(dir, 'flows'));
  writeFileSync(join(dir, 'flows', 'charge.yaml'), 'name: Charge\nsteps:\n  - { from: api.checkout, to: stripe, label: charge }\n');
  return dir;
}

/** Stands in for the API: answers in order, remembers what it was sent. */
function fake(answers: Patch[]) {
  const sent: any[] = [];
  const usage = { input_tokens: 1000, output_tokens: 200, cache_creation_input_tokens: 0, cache_read_input_tokens: 3000 };
  const message = (p: Patch) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(p) }], usage, parsed_output: p });
  const client = {
    beta: { messages: { parse: async (params: any) => (sent.push(JSON.parse(JSON.stringify(params))), message(answers.shift()!)) } },
    messages: {
      batches: {
        create: async (b: any) => (sent.push(b), { id: 'b1' }),
        retrieve: async () => ({ processing_status: 'ended' }),
        results: async () => [{ custom_id: 'sweep', result: { type: 'succeeded', message: message(answers.shift()!) } }],
      },
    },
  };
  return { client: anthropic(client as unknown as Anthropic), sent };
}

const wallet: Patch = {
  summary: 'Checkout can pay with a saved card through the new wallet service.',
  ops: [
    { op: 'add_element', id: 'wallet', fields: { kind: 'service', tech: 'Kotlin', desc: 'Stored cards' } },
    { op: 'add_relation', from: 'api.checkout', to: 'wallet', label: 'pay with saved card' },
  ],
};

test('propose: one cached, structured, low-effort call; a patch that does not fit gets one retry with the errors', async () => {
  const dir = modelDir();
  const bad: Patch = { summary: 'x', ops: [{ op: 'update_element', id: 'walet', fields: { desc: 'typo' } }] };
  const { client, sent } = fake([bad, wallet]);
  const p = await propose(client, dir, { reasons: ['src/pay.ts: starts using wallet-client'], diff: 'diff --git a/src/pay.ts b/src/pay.ts\n+import w' });
  assert.equal(p.calls, 2);
  const first = sent[0];
  assert.equal(first.model, 'claude-opus-5-5');
  assert.equal(first.output_config.effort, 'low');
  assert.equal(first.fallbacks, 'default');
  const [slice, change] = first.messages[0].content;
  assert.ok(slice.cache_control && slice.text.includes('system: payments'), 'the model is the cached prefix');
  assert.ok(!change.cache_control && change.text.includes('diff --git'), 'the diff comes last, uncached');
  const retry = sent[1].messages;
  assert.equal(retry.length, 3);
  assert.match(retry[2].content, /no element walet/);
  assert.match(p.yaml, /wallet:/);
  assert.ok(p.usage.cacheRead > 0 && p.usage.dollars! > 0);
});

test('propose: breaking a flow is kept and reported, not retried', async () => {
  const dir = modelDir();
  const { client, sent } = fake([{ summary: 'No more Stripe.', ops: [{ op: 'remove_relation', from: 'api.checkout', to: 'stripe' }] }]);
  const p = await propose(client, dir, { reasons: ['x'], diff: 'd' });
  assert.equal(sent.length, 1);
  assert.equal(p.alerts.length, 1);
  assert.match(p.alerts[0]!, /flow .*charge.*no relation/i);
});

test('comment: state survives the round trip, and the comment says what changes', () => {
  const s = { sha: 'abc1234def', files: { 'src/pay.ts': 'f00' }, patch: wallet, alerts: [], calls: 1 };
  const body = render(s, { preview: 'https://x/feature-wallet/', reasons: ['src/pay.ts: starts using wallet-client'], dollars: 0.08 });
  assert.match(body, /^<!-- arkiviz -->/);
  assert.match(body, /\*\*Adds\*\* `wallet` \(service · Kotlin\)/);
  assert.match(body, /\*\*New line\*\* `api.checkout` → `wallet`/);
  assert.deepEqual(readState(body), s);
});

/** A code repo with its model in .arkiviz/ and one commit on main. */
function codeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'arkiviz-code-'));
  git(dir, 'init', '-q');
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src', 'pay.ts'), 'export const pay = 1;\n');
  writeFileSync(join(dir, '.gitignore'), '.arkiviz/\n');
  git(dir, 'add', '.');
  execFileSync('git', ['commit', '-qm', 'code'], { cwd: dir, env: { ...process.env, GIT_AUTHOR_DATE: '2020-01-01T00:00:00', GIT_COMMITTER_DATE: '2020-01-01T00:00:00' } });
  mkdirSync(join(dir, '.arkiviz'));
  writeFileSync(join(dir, '.arkiviz', 'model.yaml'), readFileSync(join(import.meta.dirname, '../../examples/shop/payments/model.yaml'), 'utf8'));
  return dir;
}

test('runPropose: no call for a change that is not structural; one for one that is', async () => {
  const repo = codeRepo();
  git(repo, 'switch', '-qc', 'feature');
  writeFileSync(join(repo, 'src', 'pay.ts'), 'export const pay = 2;\n');
  git(repo, 'commit', '-qam', 'tweak');
  const quiet = fake([]);
  assert.match((await runPropose(repo, { base: 'main', llm: quiet.client })).text, /nothing for the map/);
  assert.equal(quiet.sent.length, 0);

  writeFileSync(join(repo, 'src', 'pay.ts'), "import { Wallet } from 'stripe';\nexport const pay = 2;\n");
  git(repo, 'commit', '-qam', 'wallet');
  const busy = fake([wallet]);
  const out = await runPropose(repo, { base: 'main', llm: busy.client });
  assert.equal(busy.sent.length, 1);
  assert.deepEqual(Object.keys(out.state!.files), ['src/pay.ts']);
  assert.match(out.text, /Adds/);
  assert.match((await runPropose(repo, { base: 'main', dryRun: true })).text, /Dry run/);
});

test('runApply from a patch file, and runSweep through the batch API', async () => {
  const repo = codeRepo();
  const file = join(repo, 'patch.json');
  writeFileSync(file, JSON.stringify(wallet));
  assert.equal((await runApply(repo, { patchFile: file })).changed, true);
  assert.match(readFileSync(join(repo, '.arkiviz', 'model.yaml'), 'utf8'), /pay with saved card/);

  const quiet = fake([]);
  assert.match((await runSweep(repo, { since: '1 day ago', llm: quiet.client })).text, /No commits/);
  writeFileSync(join(repo, 'src', 'pay.ts'), 'export const pay = 3;\n');
  git(repo, 'commit', '-qam', 'tweak');
  assert.match((await runSweep(repo, { since: '1 day ago', llm: quiet.client })).text, /none structural/);
  writeFileSync(join(repo, 'src', 'pay.ts'), "import Redis from 'ioredis';\n");
  git(repo, 'commit', '-qam', 'cache');
  const batch = fake([{ summary: 'Checkout caches in Redis.', ops: [{ op: 'add_relation', from: 'api.checkout', to: 'cache', label: 'idempotency keys' }] }]);
  const out = await runSweep(repo, { since: '1 day ago', llm: batch.client, pollMs: 1 });
  assert.equal(out.changed, true);
  assert.equal(batch.sent[0].requests[0].params.output_config.format.type, 'json_schema');
  assert.equal(batch.sent[0].requests[0].params.fallbacks, undefined, 'batches take no fallbacks');
  assert.match(out.body!, /nightly sweep/);
  assert.match(readFileSync(join(repo, '.arkiviz', 'model.yaml'), 'utf8'), /idempotency keys/);
});

test('openaiCompatible: chat completions with a JSON schema, a fenced answer accepted, the retry replays the answer', async () => {
  const dir = modelDir();
  const sent: any[] = [];
  const replies = ['```json\n{"summary":"x","ops":[{"op":"remove_element","id":"nope"}]}\n```', JSON.stringify(wallet)];
  const fetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, headers: init.headers, body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify({ choices: [{ message: { content: replies.shift() }, finish_reason: 'stop' }], usage: { prompt_tokens: 900, completion_tokens: 80 } }));
  }) as typeof globalThis.fetch;
  const llm = openaiCompatible({ url: 'http://localhost:11434/v1/', model: 'qwen3', fetch });
  const p = await propose(llm, dir, { reasons: ['x'], diff: 'd' });
  assert.equal(p.calls, 2);
  assert.equal(sent[0].url, 'http://localhost:11434/v1/chat/completions');
  assert.equal((sent[0].headers as Record<string, string>).authorization, undefined, 'no key, no header (local servers)');
  assert.equal(sent[0].body.response_format.type, 'json_schema');
  assert.equal(sent[1].body.messages.length, 4);
  assert.match(sent[1].body.messages[3].content, /no element nope/);
  assert.equal(p.usage.dollars, undefined, 'no price given, no cost claimed');
  assert.match(p.yaml, /wallet:/);
});

test('runPropose: a contract the model points at needs no call; a ref it breaks is reported, still without a call', async () => {
  const repo = codeRepo();
  writeFileSync(join(repo, 'openapi.yaml'), 'components:\n  schemas:\n    Pay: { type: object, properties: { amount: { type: integer } } }\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'contract');
  const model = join(repo, '.arkiviz', 'model.yaml');
  writeFileSync(model, readFileSync(model, 'utf8').replace('    to: stripe\n', '    to: stripe\n    payload: { request: "../openapi.yaml#/components/schemas/Pay" }\n').replace(/\n    payload:\n      request: \{ amount[^\n]*\n      response:[^\n]*\n/, '\n'));
  git(repo, 'switch', '-qc', 'feature');
  const none = fake([]);
  writeFileSync(join(repo, 'openapi.yaml'), 'components:\n  schemas:\n    Pay: { type: object, properties: { amount: { type: integer }, currency: { type: string } } }\n');
  git(repo, 'commit', '-qam', 'currency');
  const ok = await runPropose(repo, { base: 'main', llm: none.client });
  assert.match(ok.text, /no call made/);
  assert.deepEqual(ok.state!.alerts, []);

  writeFileSync(join(repo, 'openapi.yaml'), 'components:\n  schemas:\n    Payment: { type: object }\n');
  git(repo, 'commit', '-qam', 'rename');
  const broken = await runPropose(repo, { base: 'main', llm: none.client });
  assert.equal(none.sent.length, 0);
  assert.equal(broken.state!.alerts.length, 1);
  assert.match(broken.state!.alerts[0]!, /payload of api\.checkout -> stripe request/);
});

test('setup: saves the chosen AI; fromEnv reads it, and the environment wins', async () => {
  const { setup, writeConfig, readConfig } = await import('./agent/setup.ts');
  const { fromEnv } = await import('./agent/llm.ts');
  // Answers in order; a text question left empty takes its initial value, as on the terminal.
  const ui = (...a: string[]) => ({
    choose: async (_m: string, _o: unknown, initial: string) => a.shift() || initial,
    text: async (_m: string, o: { initial?: string } = {}) => a.shift() || o.initial || '',
    secret: async () => a.shift() ?? '',
  });
  const claude = await setup(ui('', '', 'sk-ant-test'));
  assert.deepEqual(claude, { ANTHROPIC_API_KEY: 'sk-ant-test' });
  assert.equal(fromEnv(claude).name, 'claude-opus-5-5');
  assert.throws(() => fromEnv({}), /arkiviz setup/);
  assert.deepEqual(await setup(ui('', '', ''), claude), claude, 'Enter keeps the saved key');

  const other = await setup(ui('other', 'http://localhost:11434/v1', 'qwen3', '', '0.1, 0.4'), claude);
  assert.deepEqual(other, { ARKIVIZ_LLM_URL: 'http://localhost:11434/v1', ARKIVIZ_LLM_MODEL: 'qwen3', ARKIVIZ_LLM_PRICE: '0.1,0.4' }, 'the Claude key is not carried over');
  assert.equal(fromEnv({ ...other, ARKIVIZ_LLM_MODEL: 'llama4' }).name, 'llama4', 'the environment wins');
  assert.deepEqual(await setup(ui('', '', '', '', ''), other), other, 'Enter keeps every answer');

  const { direct } = await import('./agent/setup.ts');
  assert.deepEqual(direct({ key: 'sk-ant-2' }, other), { ANTHROPIC_API_KEY: 'sk-ant-2' }, 'a key without --url is a Claude key');
  assert.deepEqual(direct({ model: 'llama4' }, other), { ...other, ARKIVIZ_LLM_MODEL: 'llama4' }, '--model alone keeps the saved server');
  assert.deepEqual(direct({ key: 'sk-ant-2' }, claude), { ANTHROPIC_API_KEY: 'sk-ant-2' });
  assert.deepEqual(direct({ model: 'claude-sonnet-5-5' }, claude), { ARKIVIZ_LLM_MODEL: 'claude-sonnet-5-5', ANTHROPIC_API_KEY: 'sk-ant-test' }, 'the saved key stays');
  assert.deepEqual(direct({ url: 'https://api.openai.com/v1', model: 'gpt-5', key: 'sk-o' }, claude), { ARKIVIZ_LLM_URL: 'https://api.openai.com/v1', ARKIVIZ_LLM_MODEL: 'gpt-5', ARKIVIZ_LLM_KEY: 'sk-o' });
  assert.throws(() => direct({ url: 'https://x/v1' }), /--model/);
  assert.throws(() => direct({ url: 'ftp://x' , model: 'm' }), /http/);
  assert.throws(() => direct({ price: '1,2' }), /--url/);

  const path = join(mkdtempSync(join(tmpdir(), 'arkiviz-config-')), 'arkiviz', 'config.json');
  writeConfig(other, path);
  assert.deepEqual(readConfig(path), other);
  assert.equal((await import('node:fs')).statSync(path).mode & 0o777, 0o600);
});

test('setup: finds the AI this computer already has, sending no key anywhere', async () => {
  const { detect, ready, setup } = await import('./agent/setup.ts');
  const asked: string[] = [];
  const ollama = (async (url: string) => {
    asked.push(url);
    return new Response(JSON.stringify({ models: [{ name: 'qwen3' }] }));
  }) as typeof fetch;
  const noClaudeCode = async () => null;
  const found = await detect({ ANTHROPIC_API_KEY: 'sk-ant-env', OPENAI_API_KEY: 'sk-o' }, ollama, noClaudeCode);
  assert.deepEqual(asked, ['http://localhost:11434/api/tags'], 'only Ollama on this computer is asked');
  assert.deepEqual(found.map((f) => [f.label, ready(f)]), [['Claude', true], ['OpenAI', false], ['Ollama · qwen3', true]]);
  assert.deepEqual(found[2]!.config, { ARKIVIZ_LLM_URL: 'http://localhost:11434/v1', ARKIVIZ_LLM_MODEL: 'qwen3' });

  const none = await detect({}, (async () => { throw new Error('refused'); }) as typeof fetch, noClaudeCode);
  assert.deepEqual(none, [], 'no keys, no Ollama');

  const ui = (...a: string[]) => ({
    choose: async (_m: string, _o: unknown, initial: string) => a.shift() || initial,
    text: async () => a.shift() ?? '',
    secret: async () => a.shift() ?? '',
  });
  assert.deepEqual(await setup(ui(''), {}, found), { ANTHROPIC_API_KEY: 'sk-ant-env' }, 'one Enter: the found Claude key');
  assert.deepEqual(await setup(ui('found:1', 'gpt-5'), {}, found), { ARKIVIZ_LLM_URL: 'https://api.openai.com/v1', ARKIVIZ_LLM_KEY: 'sk-o', ARKIVIZ_LLM_MODEL: 'gpt-5' }, 'a found key without a model asks only the model');
});

test('setup: the Claude key can only be skipped when a saved or environment key stands behind it', async () => {
  const { setup } = await import('./agent/setup.ts');
  const skippable: boolean[] = [];
  const ui = { choose: async (_m: string, _o: unknown, i: string) => i, text: async (_m: string, o: { initial?: string } = {}) => o.initial ?? '', secret: async (_m: string, optional: boolean) => (skippable.push(optional), optional ? '' : 'sk-typed') };
  assert.deepEqual(await setup(ui), { ANTHROPIC_API_KEY: 'sk-typed' }, 'nothing to fall back on: asked until given');
  await setup(ui, { ANTHROPIC_API_KEY: 'sk-saved' });
  await setup(ui, {}, [{ label: 'Claude', hint: '', config: { ANTHROPIC_API_KEY: 'sk-env' } }]);
  assert.deepEqual(skippable, [false, true], 'a found key is picked from the menu: no key question at all');
});

test('Claude Code: found when logged in, called with no tools or settings, used on a subscription', async () => {
  const { detect, setup } = await import('./agent/setup.ts');
  const { claudeCode, fromEnv } = await import('./agent/llm.ts');
  const offline = (async () => { throw new Error('no Ollama'); }) as typeof fetch;
  const found = await detect({ ANTHROPIC_API_KEY: 'sk-ant' }, offline, async () => ({ loggedIn: true, authMethod: 'claude.ai' }));
  assert.deepEqual(found.map((f) => [f.label, f.hint]), [['Claude Code', 'your Claude subscription, no API key'], ['Claude', 'key found in ANTHROPIC_API_KEY']], 'the subscription comes first');
  assert.deepEqual(await detect({}, offline, async () => ({ loggedIn: false })), []);
  const pick = async (choice: string) => setup({ choose: async () => choice, text: async () => '', secret: async () => '' });
  assert.deepEqual(await pick('claude-code'), { ARKIVIZ_LLM_PROVIDER: 'claude-code' }, 'offered even before logging in');

  const patch: Patch = { summary: 'Adds the refund route', ops: [{ op: 'add_relation', from: 'api', to: 'stripe', label: 'POST /refunds' }] };
  const calls: { args: string[]; input: string }[] = [];
  const llm = claudeCode({
    model: 'opus',
    run: async (args, input) => {
      calls.push({ args, input });
      return JSON.stringify({ type: 'result', subtype: 'success', is_error: false, structured_output: patch, usage: { input_tokens: 900, output_tokens: 60 }, total_cost_usd: 0.02 });
    },
  });
  const answer = await llm.ask({ system: ['rules', 'format'], cached: 'the model', tail: 'the diff' });
  assert.deepEqual(answer.patch, patch);
  assert.equal(answer.usage.dollars, undefined, 'a subscription has no per-call price');
  const flag = (name: string) => calls[0]!.args[calls[0]!.args.indexOf(name) + 1];
  assert.equal(flag('--tools'), '', 'no tools: it only answers');
  assert.equal(flag('--setting-sources'), '', "none of the developer's settings, hooks or CLAUDE.md");
  assert.equal(flag('--model'), 'opus');
  assert.equal(flag('--system-prompt'), 'rules\n\nformat');
  assert.ok(calls[0]!.args.includes('--strict-mcp-config') && calls[0]!.args.includes('--no-session-persistence'));
  assert.equal(calls[0]!.input, 'the model\n\nthe diff', 'the prompt goes in on stdin, not in the arguments');
  await assert.rejects(claudeCode({ run: async () => JSON.stringify({ is_error: true, result: 'usage limit reached' }) }).ask({ system: [], cached: '', tail: '' }), /usage limit reached/);

  assert.equal(fromEnv({ ARKIVIZ_LLM_PROVIDER: 'claude-code', ANTHROPIC_API_KEY: 'sk-ant' }).name, 'Claude Code', 'the saved choice beats a key lying in the environment');
  assert.throws(() => fromEnv({ CLAUDE_CODE_OAUTH_TOKEN: 'tok' }), /arkiviz setup/, 'a subscription token is never picked up on its own: no subscription in CI');
  assert.equal(fromEnv({ ARKIVIZ_LLM_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant' }).name, 'claude-opus-5-5');
});

test('gate: paths with spaces, accents or quotes in them', () => {
  const quoted = `diff --git "a/test/fixtures/caf\\303\\251.txt" "b/test/fixtures/caf\\303\\251.txt"\nnew file mode 100644\n--- /dev/null\n+++ "b/test/fixtures/caf\\303\\251.txt"\n@@ -0,0 +1 @@\n+hello\n`;
  const plain = `diff --git a/docs/my notes.md b/docs/my notes.md\nnew file mode 100644\n--- /dev/null\n+++ b/docs/my notes.md\n@@ -0,0 +1 @@\n+hi\n`;
  assert.deepEqual(parseDiff(quoted + plain).map((f) => f.path), ['test/fixtures/caf\\303\\251.txt', 'docs/my notes.md']);
  assert.doesNotThrow(() => gate(quoted + plain, dirs));
});

test('gate, from real repos: version bumps, hidden folders, specs, whole manifests, more frameworks', () => {
  const reasons = (d: string, read?: Parameters<typeof gate>[4]) => gate(d, dirs, {}, undefined, read).reasons;
  // Image, runtime and provider bumps (Online Boutique, petclinic, Terraform) are not a change of shape; a new service is.
  assert.deepEqual(reasons(diff('src/cart/Dockerfile', ['FROM node:24.4-alpine@sha256:0123456789abcdef0123'], ['FROM node:22.1-alpine@sha256:fedcba9876543210fedc'])), []);
  assert.deepEqual(reasons(diff('terraform/providers.tf', ['      version = "7.46.1"'], ['      version = "7.45.0"'])), []);
  assert.deepEqual(reasons(diff('docker-compose.yml', ['  redis:', '    image: redis:8'])), ['docker-compose.yml: deployment file changed']);
  // Hidden folders are skipped like any other (eShop's .github/skills/*.md), and so are specs and e2e (Mastodon, Plausible).
  assert.deepEqual(reasons(diff('.github/skills/aspire/notes.md', ['Set ASPIRE_DASHBOARD_URL first'])), []);
  assert.deepEqual(reasons(diff('spec/requests/auth_spec.rb', ["  get '/auth/edit'"])), []);
  assert.deepEqual(reasons(diff('e2e/package.json', ['    "@modelcontextprotocol/client": "^1.0.0",'])), []);
  // Manifests read whole: dev dependencies, the repo's own packages and tool settings are not dependencies.
  const before = '[package]\nname = "api"\n[dependencies]\nserde = "1"\n[dev-dependencies]\nserial_test = "3"\n';
  const after = '[package]\nname = "api"\n[dependencies]\nserde = "1"\nlemmy_db = { path = "../db" }\nreqwest = { version = "0.12" }\n[dev-dependencies]\nserial_test = "3"\nmockito = "1"\n';
  const read = (_p: string, side: 'before' | 'after') => (side === 'before' ? before : after);
  assert.deepEqual(reasons(diff('crates/api/Cargo.toml', ['reqwest = { version = "0.12" }']), read), ['crates/api/Cargo.toml: adds dependency reqwest']);
  assert.deepEqual([...dependencies('pyproject.toml', '[project]\nname = "app"\ndependencies = [\n  "fastapi[standard]>=0.115",\n  "SQLModel<1",\n]\n[tool.uv]\nrequired-version = ">=0.5"\n[tool.poetry.dependencies]\ncelery = "^5"\n[tool.poetry.group.dev.dependencies]\npytest = "^8"\n')], ['fastapi', 'sqlmodel', 'celery']);
  assert.deepEqual([...dependencies('package.json', JSON.stringify({ dependencies: { pg: '^8', '@acme/core': 'workspace:*' }, devDependencies: { vitest: '^3' } }))], ['pg']);
  assert.deepEqual([...dependencies('build.gradle', "implementation 'org.postgresql:postgresql:42'\ntestImplementation 'org.junit:junit:5'\n")], ['org.postgresql:postgresql']);
  // Routes in ASP.NET, Laravel and Django.
  assert.deepEqual(reasons(diff('src/Catalog.API/Apis/CatalogApi.cs', ['        api.MapGet("/items/{id:int}", GetItemById);'])), ['src/Catalog.API/Apis/CatalogApi.cs: serves a new route /items/{id:int}']);
  assert.deepEqual(reasons(diff('Controllers/OrdersController.cs', ['    [HttpPost("cancel")]'])), ['Controllers/OrdersController.cs: serves a new route cancel']);
  assert.deepEqual(reasons(diff('routes/api.php', ["Route::get('songs/{song}', SongController::class);"])), ['routes/api.php: serves a new route songs/{song}']);
  assert.deepEqual(reasons(diff('shop/urls.py', ['    path("checkout/", views.checkout, name="checkout"),'])), ['shop/urls.py: serves a new route checkout/']);
});

test('gate: Dockerfile build steps, Maven test scope and the repo’s own packages are not architecture', () => {
  const reasons = (d: string, rules = {}, read?: Parameters<typeof gate>[4]) => gate(d, dirs, rules, undefined, read).reasons;
  assert.deepEqual(reasons(diff('docker/Dockerfile', ['RUN java -Djarmode=tools -jar app.jar extract --layers'], ['RUN java -Djarmode=layertools -jar app.jar extract'])), []);
  assert.deepEqual(reasons(diff('api/Dockerfile', ['FROM eclipse-temurin:21-jre'], ['FROM openjdk:17-jre-alpine'])), [], 'a new base image changes no line');
  assert.deepEqual(reasons(diff('api/Dockerfile', ['EXPOSE 9090'])), []);
  assert.deepEqual(reasons(`diff --git a/wallet/Dockerfile b/wallet/Dockerfile\nnew file mode 100644\n@@ -0,0 +1 @@\n+FROM node:24\n`), ['wallet/Dockerfile: deployment file changed'], 'a new one is');
  const pom = (deps: string) => `<project><dependencies>${deps}</dependencies></project>`;
  const dep = (id: string, scope = '') => `<dependency>\n  <artifactId>${id}</artifactId>\n  ${scope && `<scope>${scope}</scope>`}\n</dependency>`;
  assert.deepEqual([...dependencies('pom.xml', pom(dep('spring-boot-starter-web') + dep('thymeleaf-test', 'test') + dep('lombok', 'provided') + dep('spring-boot-starter-webflux-test')))], ['spring-boot-starter-web']);
  const read = (_p: string, side: 'before' | 'after') => (side === 'before' ? '{"dependencies":{}}' : '{"dependencies":{"@acme/db":"^1.0.0","pg":"^8"}}');
  assert.deepEqual(reasons(diff('api/package.json', ['"pg": "^8"']), { own: new Set(['@acme/db']) }, read), ['api/package.json: adds dependency pg']);
});

test('gate: service addresses, events and the Aspire app host', () => {
  const reasons = (d: string) => gate(d, dirs).reasons;
  assert.deepEqual(reasons(diff('src/WebApp/Extensions.cs', ['builder.Services.AddHttpClient<CatalogService>(o => o.BaseAddress = new("https+http://catalog-api"));'])), ['src/WebApp/Extensions.cs: calls catalog-api']);
  assert.deepEqual(reasons(diff('app/deepl.rb', ['  BASE = "https://api.deepl.com/v2"'])), ['app/deepl.rb: calls api.deepl.com']);
  assert.deepEqual(reasons(diff('src/Footer.tsx', ['<a href="https://github.com/acme">', 'const svg = "http://www.w3.org/2000/svg";', '// see "http://localhost:3000"', 'fetchFrom("https://api.example.com")'])), [], 'links, namespaces, comments and examples are not');
  assert.deepEqual(reasons(diff('src/Basket.API/Extensions.cs', ['builder.AddRabbitMqEventBus("eventbus").AddSubscription<OrderStartedIntegrationEvent, OrderStartedHandler>();'])), ['src/Basket.API/Extensions.cs: consumes OrderStartedIntegrationEvent']);
  assert.deepEqual(reasons(diff('app/lib/feed.rb', ["redis.publish(\"timeline:#{account.id}\", payload)"])), ['app/lib/feed.rb: publishes timeline:']);
  assert.deepEqual(reasons(diff('src/Listener.java', ['@KafkaListener(topics = "orders")'])), ['src/Listener.java: consumes orders']);
  assert.deepEqual(reasons(diff('src/eShop.AppHost/Program.cs', ['builder.AddProject<Projects.Basket_API>("basket-api").WithReference(redis);'])), ['src/eShop.AppHost/Program.cs: deployment file changed']);
});

test('gate: a library its part already uses, in one more file, is not a change', () => {
  const inPart = (lib: string, path: string) => lib === 'typeorm' && path.startsWith('server/');
  const reasons = (d: string) => gate(d, dirs, {}, undefined, undefined, inPart).reasons;
  assert.deepEqual(reasons(diff('server/src/users.ts', ["import { Repository } from 'typeorm';"])), []);
  assert.deepEqual(reasons(diff('server/src/old.ts', [], ["import { Repository } from 'typeorm';"])), [], 'other files still use it');
  assert.deepEqual(reasons(diff('worker/src/jobs.ts', ["import { Repository } from 'typeorm';"])), ['worker/src/jobs.ts: starts using typeorm'], 'a new part using it is');
});

test('redact: secret values go, the names and what points at them stay', () => {
  const r = (t: string) => redact(t);
  assert.equal(r('      - POSTGRES_PASSWORD=hunter2'), '      - POSTGRES_PASSWORD=***');
  assert.equal(r('SECRET_KEY_BASE: abc123def'), 'SECRET_KEY_BASE: ***');
  assert.equal(r('  - name: STRIPE_API_KEY\n    value: "sk_live_x"'), '  - name: STRIPE_API_KEY\n    value: ***');
  assert.equal(r('spring.datasource.password=petclinic'), 'spring.datasource.password=***');
  assert.equal(r('DATABASE_URL: postgres://app:s3cret@db:5432/app'), 'DATABASE_URL: postgres://***@db:5432/app');
  assert.equal(r('const k = "AKIAABCDEFGHIJKLMNOP"'), 'const k = "***"');
  assert.equal(r('-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----'), '-----PRIVATE KEY (hidden)-----');
  for (const kept of ['POSTGRES_PASSWORD: ${DB_PASSWORD}', 'API_KEY: {{ .Values.apiKey }}', 'inputTokens: Int', 'tokenCount: Int', 'ACCESS_TOKEN_EXPIRES_IN: 7d', 'PORT: 8080', 'name: STRIPE_API_KEY', 'secretKeyRef:'])
    assert.equal(r(kept), kept, kept);
});

test('gate: publishers, discovery addresses, manifests folders, and the setup lines of a deployment file', () => {
  const reasons = (d: string) => gate(d, dirs).reasons;
  assert.deepEqual(reasons(diff('src/Ordering/Handler.cs', ['await svc.AddAndSaveEventAsync(new OrderStartedIntegrationEvent(userId));'])), ['src/Ordering/Handler.cs: publishes OrderStartedIntegrationEvent']);
  assert.deepEqual(reasons(diff('src/Billing/Pay.cs', ['await bus.Publish<PaymentAccepted>(msg);'])), ['src/Billing/Pay.cs: publishes PaymentAccepted']);
  assert.deepEqual(reasons(diff('gateway/src/main/resources/application.yml', ['          uri: lb://vets-service'])), ['gateway/src/main/resources/application.yml: calls vets-service']);
  assert.deepEqual(reasons(diff('kubernetes-manifests/frontend.yaml', ['  - name: CART_SERVICE_ADDR'])), ['kubernetes-manifests/frontend.yaml: deployment file changed']);
  assert.equal(deploymentShape('api/Dockerfile', 'FROM node:24\nRUN npm ci\nCOPY . .\nEXPOSE 8080\nCMD ["node", "main.js"]'), 'FROM node:24\nEXPOSE 8080\nCMD ["node", "main.js"]');
  const k8s = ['kind: Deployment', 'spec:', '  template:', '      containers:', '        - name: server', '          image: frontend', '          resources:', '            limits:', '              cpu: 200m', '          env:', '            - name: CART_SERVICE_ADDR', '              value: "cartservice:7070"', '          readinessProbe:', '            initialDelaySeconds: 10', '{{- if .Values.x }}'];
  assert.equal(deploymentShape('k8s/frontend.yaml', k8s.join('\n')), ['kind: Deployment', 'spec:', '  template:', '        - name: server', '          image: frontend', '          env:', '            - name: CART_SERVICE_ADDR', '              value: "cartservice:7070"'].join('\n'));
});

test('gate: tuning env vars, tooling dependencies and hosting settings are not architecture', () => {
  const reasons = (d: string, read?: Parameters<typeof gate>[4]) => gate(d, dirs, {}, undefined, read).reasons;
  assert.deepEqual(reasons(diff('docker-compose.yml', [], ['      - JAVA_OPTS=-XX:+UseContainerSupport'])), []);
  assert.deepEqual(reasons(diff('k8s/api.yaml', ['            - name: LOG_LEVEL', '              value: debug'])), []);
  assert.deepEqual(reasons(diff('docker-compose.yml', ['      - PAYMENTS_URL=http://payments:8080'])), ['docker-compose.yml: deployment file changed']);
  assert.deepEqual(reasons(diff('vercel.json', ['{ "source": "/old", "destination": "/new" }'])), []);
  const read = (_p: string, side: 'before' | 'after') => (side === 'before' ? '[project]\ndependencies = []' : '[project]\ndependencies = ["opentelemetry-instrumentation-celery>=0.5", "types-requests", "stripe>=9"]');
  assert.deepEqual(reasons(diff('pyproject.toml', ['  "stripe>=9",']), read), ['pyproject.toml: adds dependency stripe']);
});

test('draft review: clues from the code with no line on the map', () => {
  const yaml = [
    'system: shop',
    'containers:',
    '  genai-service: { kind: service }',
    '  vets-service: { kind: service }',
    '  ordering-api: { kind: service }',
    '  payment-processor: { kind: worker }',
    '  eventbus: { kind: queue }',
    'externals:',
    '  stripe: {}',
    'relations:',
    '  - { from: eventbus, to: payment-processor, label: stock confirmed, kind: async }',
    '  - { from: ordering-api, to: stripe, label: charge }',
  ].join('\n');
  assert.deepEqual(
    missingLines([
      'spring-petclinic-genai-service/src/VectorStore.java: calls vets-service',
      'src/Ordering.API/Pay.cs: calls api.stripe.com',
      'src/Ordering.API/Handler.cs: publishes OrderStartedIntegrationEvent',
      'src/PaymentProcessor/Program.cs: consumes OrderStatusChangedToStockConfirmedIntegrationEvent',
      'src/PaymentProcessor/Handler.cs: publishes OrderPaymentSucceededIntegrationEvent',
      'lib/unknown/thing.ts: calls vets-service',
      'src/Ordering.API/Api.cs: calls /api/orders',
    ], yaml),
    [
      'genai-service → vets-service: spring-petclinic-genai-service/src/VectorStore.java calls vets-service',
      'ordering-api → the queue: src/Ordering.API/Handler.cs publishes OrderStartedIntegrationEvent',
      'payment-processor → the queue: src/PaymentProcessor/Handler.cs publishes OrderPaymentSucceededIntegrationEvent',
    ],
  );
});

test('propose: a map that misses clues gets the one retry with them; if that answer does not fit, the first map stays', async () => {
  const dir = modelDir();
  const g = { reasons: ['x'], diff: '' };
  const review = (y: string) => (y.includes('pay with saved card') ? [] : ['api → wallet: src/pay.ts calls wallet']);
  const partial: Patch = { summary: 'Wallet added.', ops: [wallet.ops[0]!] };
  const a = fake([partial, wallet]);
  const p = await propose(a.client, dir, g, { review });
  assert.equal(p.calls, 2);
  assert.match(a.sent[1].messages[2].content, /These clues from the code have no line[\s\S]*api → wallet/);
  assert.ok(p.yaml.includes('pay with saved card'));
  const b = fake([partial, { summary: 'broken', ops: [{ op: 'add_relation', from: 'nowhere', to: 'wallet', label: 'x' }] }]);
  const q = await propose(b.client, dir, g, { review });
  assert.equal(q.patch.summary, 'Wallet added.');
});

test('gate: what generalized from a second batch of repos', () => {
  const g = (d: string, read?: Parameters<typeof gate>[4]) => gate(d, dirs, {}, undefined, read);
  // A library that talks to nothing is a hint; a client of another process isn't; a client swapped for its family's is a hint.
  const pkg = (before: string, after: string) => (_p: string, side: 'before' | 'after') => (side === 'before' ? before : after);
  const ui = g(diff('package.json', ['"cropperjs": "^2"']), pkg('{"dependencies":{}}', '{"dependencies":{"cropperjs":"^2"}}'));
  assert.deepEqual([ui.reasons, ui.structural], [['package.json: adds dependency cropperjs'], false]);
  assert.equal(g(diff('package.json', ['"meilisearch": "^0.4"']), pkg('{"dependencies":{}}', '{"dependencies":{"meilisearch":"^0.4"}}')).structural, true);
  const swap = g(diff('go.mod', ['github.com/rabbitmq/amqp091-go v1'], ['github.com/streadway/amqp v1']), pkg('require (\n\tgithub.com/streadway/amqp v1.0.0\n)', 'require (\n\tgithub.com/rabbitmq/amqp091-go v1.9.0\n)'));
  assert.equal(swap.structural, false, 'same family');
  assert.deepEqual(serviceFamilies('Npgsql.EntityFrameworkCore.PostgreSQL'), ['postgres', 'entityframeworkcore']);
  assert.deepEqual(['spring-boot-starter-restclient', 'spring-boot-starter-zipkin', 'caffeine'].map(serviceFamilies), [['restclient'], ['zipkin'], []]);
  // Compose and manifests compared whole: healthchecks, ports, affinity are not; a new depends_on or address is.
  const compose = (extra: string) => `services:\n  vote:\n    image: \${REPO}/vote:\${TAG}\n    ports: ["8080:80"]\n${extra}  redis:\n    image: redis:alpine\n`;
  const same = g(diff('docker-compose.yml', ['    healthcheck:'], []), pkg(compose(''), compose('    healthcheck:\n      test: ["CMD", "curl", "-f", "http://localhost"]\n')));
  assert.equal(same.structural, false);
  const dep = g(diff('docker-compose.yml', ['    depends_on: [redis]'], []), pkg(compose(''), compose('    depends_on: [redis]\n')));
  assert.deepEqual(dep.reasons, ['docker-compose.yml: deployment file changed']);
  const k8s = (env: string) => `kind: Deployment\nmetadata: { name: cart }\nspec:\n  template:\n    spec:\n      affinity: {}\n      containers:\n        - name: cart\n          image: ghcr.io/x/cart:1.2\n          env:\n            - { name: LOG_LEVEL, value: info }\n${env}`;
  assert.equal(g(diff('k8s/cart.yaml', ['x']), pkg(k8s(''), k8s('            - { name: JAVA_OPTS, value: "-Xmx1g" }\n'))).structural, false);
  assert.equal(g(diff('k8s/cart.yaml', ['x']), pkg(k8s(''), k8s('            - { name: CATALOGUE_HOST, value: catalogue }\n'))).structural, true);
  // Narrower paths and imports.
  assert.deepEqual(g(diff('src/components/charts/Chart.tsx', ['export const Chart = () => null;'])).reasons, []);
  assert.deepEqual(g(diff('grafana/dashboards/valkey.json', ['        "redis"'])).reasons, [], 'a JSON string is not a Go import');
  assert.deepEqual(g(diff('.nuke/build.schema.json', ['{"type": "object"}'])).reasons, []);
  assert.deepEqual(g(diff('svc/src/component-test/java/Mother.java', ['String RESTAURANT_ADDRESS = "x";'])).reasons, []);
  assert.deepEqual(g(diff('src/main.kt', ['import org.apache.kafka.common.KafkaException'])).reasons, ['src/main.kt: starts using org.apache.kafka']);
});

test('gate: moved dependencies, tool folders and Helm values', () => {
  const read = (p: string, side: 'before' | 'after') =>
    ({ 'a/A.csproj': ['<PackageReference Include="Dapper" />', ''], 'b/B.csproj': ['', '<PackageReference Include="Dapper" />'] })[p]?.[side === 'before' ? 0 : 1];
  const moved = gate(diff('a/A.csproj', [], ['<PackageReference Include="Dapper" />']) + diff('b/B.csproj', ['<PackageReference Include="Dapper" />']), dirs, {}, undefined, read);
  assert.equal(moved.structural, false, 'moved between two manifests');
  assert.deepEqual(gate('', { before: ['src'], after: ['src', '.vscode', 'tests', 'docs'] }).reasons, []);
  assert.deepEqual(gate(diff('K8s/helm/values.yaml', ['affinity: {}', 'storageClassName: fast']), dirs).reasons, []);
  assert.deepEqual(gate(diff('K8s/helm/values.yaml', ['  repository: robotshop/rs-cart']), dirs).reasons, ['K8s/helm/values.yaml: deployment file changed']);
});
