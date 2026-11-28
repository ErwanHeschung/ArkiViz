import { execFile } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import * as p from '@clack/prompts';

/**
 * The AI the agent uses, saved once by `arkiviz setup`. It holds the same names as the environment variables
 * (ANTHROPIC_API_KEY, ARKIVIZ_LLM_*), and the environment wins over it: CI and one-off runs need no change.
 */
export type Config = Record<string, string>;

export const configPath = (env = process.env) =>
  env.ARKIVIZ_CONFIG || join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'arkiviz', 'config.json');

export function readConfig(path = configPath()): Config {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as Config;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new Error(`can't read ${path} (run arkiviz setup again): ${(e as Error).message}`);
  }
}

/** Only the user can read it: it may hold an API key. */
export function writeConfig(config: Config, path = configPath()): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
}

/** The three kinds of question setup asks; the terminal's are below, tests answer them directly. */
export interface Prompts {
  choose(message: string, options: { value: string; label: string; hint?: string }[], initial: string): Promise<string>;
  text(message: string, o?: { initial?: string; placeholder?: string; optional?: boolean; check?: (v: string) => string | undefined }): Promise<string>;
  /** A hidden answer; Enter (empty) is only accepted when `optional`. */
  secret(message: string, optional: boolean): Promise<string>;
}

const PRICE = /^\d+(\.\d+)?,\d+(\.\d+)?$/;

/** An AI this computer already has: a key in the environment, or a local Ollama. Without a model when it can't tell. */
export interface Found {
  label: string;
  hint: string;
  config: Config;
}

const KEYS: [env: string, label: string, url?: string][] = [
  ['ANTHROPIC_API_KEY', 'Claude'],
  ['OPENAI_API_KEY', 'OpenAI', 'https://api.openai.com/v1'],
  ['MISTRAL_API_KEY', 'Mistral', 'https://api.mistral.ai/v1'],
  ['OPENROUTER_API_KEY', 'OpenRouter', 'https://openrouter.ai/api/v1'],
];

/** Claude Code's login, from `claude auth status` (no model call); null when it isn't installed or answers oddly. */
export type ClaudeStatus = () => Promise<{ loggedIn?: boolean; authMethod?: string } | null>;
const claudeStatus: ClaudeStatus = () =>
  new Promise((resolve) =>
    execFile('claude', ['auth', 'status', '--json'], { timeout: 10_000 }, (err, stdout) => {
      try {
        resolve(err ? null : JSON.parse(stdout));
      } catch {
        resolve(null);
      }
    }),
  );

/** The setting that sends the agent through Claude Code. */
const CLAUDE_CODE: Config = { ARKIVIZ_LLM_PROVIDER: 'claude-code' };

/**
 * Look, without sending any key anywhere: a logged-in Claude Code first (a subscription costs nothing more),
 * then API keys in the environment, then Ollama's model list on localhost.
 */
export async function detect(env: Record<string, string | undefined> = process.env, get: typeof fetch = fetch, status: ClaudeStatus = claudeStatus): Promise<Found[]> {
  const cc = await status();
  const found: Found[] = cc?.loggedIn
    ? [{ label: 'Claude Code', hint: cc.authMethod === 'claude.ai' ? 'your Claude subscription, no API key' : 'your Claude Code login', config: CLAUDE_CODE }]
    : [];
  found.push(...KEYS.filter(([name]) => env[name]).map(([name, label, url]): Found => ({
    label,
    hint: `key found in ${name}`,
    config: url ? { ARKIVIZ_LLM_URL: url, ARKIVIZ_LLM_KEY: env[name]! } : { ANTHROPIC_API_KEY: env[name]! },
  })));
  const ollama = (env.OLLAMA_HOST ? (/^https?:/.test(env.OLLAMA_HOST) ? env.OLLAMA_HOST : `http://${env.OLLAMA_HOST}`) : 'http://localhost:11434').replace(/\/+$/, '');
  try {
    const res = await get(`${ollama}/api/tags`, { signal: AbortSignal.timeout(500) });
    const { models } = (await res.json()) as { models?: { name: string }[] };
    for (const m of models ?? []) found.push({ label: `Ollama · ${m.name}`, hint: 'running on this computer, free', config: { ARKIVIZ_LLM_URL: `${ollama}/v1`, ARKIVIZ_LLM_MODEL: m.name } });
  } catch {
    // no Ollama here
  }
  return found;
}

/** A found AI is ready when it names its model (Claude has a default). */
export const ready = (f: Found) => !f.config.ARKIVIZ_LLM_URL || !!f.config.ARKIVIZ_LLM_MODEL;

/** The questions. What this computer already has comes first; answers saved before are offered again. */
export async function setup(ui: Prompts, old: Config = {}, found: Found[] = []): Promise<Config> {
  const wasClaude = !old.ARKIVIZ_LLM_URL;
  const pick = await ui.choose(
    'Which AI should the agent use?',
    [
      ...found.map((f, i) => ({ value: `found:${i}`, label: f.label, hint: f.hint })),
      ...(found.some((f) => f.config.ARKIVIZ_LLM_PROVIDER)
        ? []
        : [{ value: 'claude-code', label: 'Claude Code', hint: 'your Claude subscription: install Claude Code, then claude auth login' }]),
      { value: 'claude', label: 'Claude, with an API key', hint: 'billed per call by the Anthropic API' },
      { value: 'other', label: 'Another AI', hint: 'any OpenAI-compatible API: OpenAI, Mistral, OpenRouter, Ollama, vLLM…' },
    ],
    found.length ? 'found:0' : wasClaude ? 'claude' : 'other',
  );
  if (pick === 'claude-code') return CLAUDE_CODE;
  if (pick.startsWith('found:')) {
    const f = found[Number(pick.slice(6))]!;
    if (ready(f)) return f.config;
    return { ...f.config, ARKIVIZ_LLM_MODEL: await ui.text(`Model name on ${f.label}`, { placeholder: 'the model to call' }) };
  }
  const claude = pick === 'claude';
  const keep = claude === wasClaude ? old : {};
  const saved = keep[claude ? 'ANTHROPIC_API_KEY' : 'ARKIVIZ_LLM_KEY'];
  // Enter can skip the key only when something stands behind it: a saved key, the environment's, or a server without keys.
  const key = async (message: string, optional: boolean) => (await ui.secret(saved ? 'API key (Enter keeps the saved one)' : message, !!saved || optional)) || undefined;

  if (claude) {
    const model = await ui.text('Model', { initial: keep.ARKIVIZ_LLM_MODEL ?? 'claude-opus-5-5' });
    const inEnv = found.some((f) => f.config.ANTHROPIC_API_KEY);
    const apiKey =
      (await key(inEnv ? 'API key (Enter to use ANTHROPIC_API_KEY from the environment)' : 'API key, from console.anthropic.com → API keys', inEnv)) ?? keep.ANTHROPIC_API_KEY;
    return clean({ ARKIVIZ_LLM_MODEL: model === 'claude-opus-5-5' ? undefined : model, ANTHROPIC_API_KEY: apiKey });
  }
  const url = await ui.text('Server URL, up to /v1', {
    initial: keep.ARKIVIZ_LLM_URL,
    placeholder: 'https://api.openai.com/v1 · http://localhost:11434/v1 for Ollama',
    check: (v) => (/^https?:\/\/\S+$/.test(v) ? undefined : 'An http:// or https:// address'),
  });
  const model = await ui.text('Model name', { initial: keep.ARKIVIZ_LLM_MODEL, placeholder: 'gpt-5 · mistral-large · qwen3' });
  const apiKey = (await key('API key (Enter if the server needs none)', true)) ?? keep.ARKIVIZ_LLM_KEY;
  const price = await ui.text('Price in $ per million tokens, input,output (optional: shows what each call costs)', {
    initial: keep.ARKIVIZ_LLM_PRICE,
    placeholder: '0.5,1.5',
    optional: true,
    check: (v) => (PRICE.test(v.replace(/\s/g, '')) ? undefined : 'Two numbers: input,output'),
  });
  return clean({ ARKIVIZ_LLM_URL: url, ARKIVIZ_LLM_MODEL: model, ARKIVIZ_LLM_KEY: apiKey, ARKIVIZ_LLM_PRICE: price.replace(/\s/g, '') });
}

/**
 * `arkiviz setup --key … [--model …] [--url … --price …]`: no questions. What isn't given stays as saved,
 * when it was for the same kind of AI (--url: an OpenAI-compatible server; none: Claude).
 */
export function direct(o: { key?: string; model?: string; url?: string; price?: string }, old: Config = {}): Config {
  // A key without --url is a Claude key; --model or --price alone change whatever was saved.
  const url = o.url ?? (o.key === undefined ? old.ARKIVIZ_LLM_URL : undefined);
  if (!url) {
    if (o.price) throw new Error('--price is for an OpenAI-compatible server (--url); Claude prices are known');
    const keep = old.ARKIVIZ_LLM_URL ? {} : old;
    const model = o.model ?? keep.ARKIVIZ_LLM_MODEL;
    return clean({ ARKIVIZ_LLM_MODEL: model === 'claude-opus-5-5' ? undefined : model, ANTHROPIC_API_KEY: o.key ?? keep.ANTHROPIC_API_KEY });
  }
  if (!/^https?:\/\/\S+$/.test(url)) throw new Error(`--url needs an http:// or https:// address, got ${url}`);
  const keep = old.ARKIVIZ_LLM_URL ? old : {};
  const model = o.model ?? keep.ARKIVIZ_LLM_MODEL;
  if (!model) throw new Error('--url needs --model (the model name on that server)');
  const price = (o.price ?? keep.ARKIVIZ_LLM_PRICE)?.replace(/\s/g, '');
  if (price && !PRICE.test(price)) throw new Error(`--price needs two numbers, input,output in $ per million tokens; got ${price}`);
  return clean({ ARKIVIZ_LLM_URL: url, ARKIVIZ_LLM_MODEL: model, ARKIVIZ_LLM_KEY: o.key ?? keep.ARKIVIZ_LLM_KEY, ARKIVIZ_LLM_PRICE: price });
}

const clean = (o: Record<string, string | undefined>): Config => Object.fromEntries(Object.entries(o).filter(([, v]) => v)) as Config;

/** Ctrl+C or Esc at any question: nothing is saved. */
function answered(v: string | symbol): string {
  if (typeof v === 'symbol' || p.isCancel(v)) {
    p.cancel('Setup cancelled: nothing saved.');
    process.exit(130);
  }
  return v;
}

/** The questions on the terminal: an arrow-key menu, editable answers, a hidden key. */
export const terminal: Prompts = {
  choose: async (message, options, initialValue) => answered(await p.select({ message, options, initialValue })),
  text: async (message, o = {}) =>
    answered(
      await p.text({
        message,
        initialValue: o.initial,
        placeholder: o.placeholder,
        validate: (v) => (!v?.trim() ? (o.optional ? undefined : 'Needed') : o.check?.(v.trim())),
      }),
    ).trim(),
  secret: async (message, optional) =>
    answered(await p.password({ message, mask: '•', validate: (v) => (optional || v?.trim() ? undefined : 'Needed: paste the key') })).trim(),
};
