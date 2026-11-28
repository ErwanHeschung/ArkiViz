import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Anthropic from '@anthropic-ai/sdk';
import { anthropic, openaiCompatible } from './agent/llm.ts';
import type { Patch } from '@arkiviz/core';
import { gate } from './agent/gate.ts';
import { propose } from './agent/propose.ts';
import { readState, render } from './agent/comment.ts';
import { runApply, runPropose, runSweep } from './agent/run.ts';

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
  yes(diff('src/config.py', ['WALLET_URL = os.environ["WALLET_URL"]']), /new setting WALLET_URL/);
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
