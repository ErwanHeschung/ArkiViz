import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { Patch } from '@arkiviz/core';
import { readConfig } from './setup.ts';

/** What the agent asks: stable instructions, the repo's model (same on every call: cacheable), then this change. */
export interface Prompt {
  system: string[];
  cached: string;
  tail: string;
}
export interface Usage {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
  /** Undefined when the provider's prices aren't known (see ARKIVIZ_LLM_PRICE). */
  dollars?: number;
}
export interface Answer {
  /** Null when the answer wasn't a patch, or when another shape was asked for. */
  patch: Patch | null;
  /** The answer in the shape asked for (`schema`), parsed when the provider did; the caller checks it. */
  value?: unknown;
  stop: 'done' | 'refused' | 'cut';
  usage: Usage;
  /** The provider's own reply, replayed on the retry. */
  raw: unknown;
}

/** Any model that can answer a prompt with a patch. */
export interface LLM {
  name: string;
  /** `schema`: answer in this shape instead of a patch (`value`), like the flows' passes. */
  ask(p: Prompt, retry?: { answer: Answer; errors: string }, schema?: z.ZodType): Promise<Answer>;
  /** A slower, cheaper run for the nightly sweep, where the provider has one. */
  askLater?(p: Prompt, opts?: { waitMs?: number; pollMs?: number }): Promise<Answer>;
}

const retryText = (errors: string) => `${errors}\nReturn the corrected answer, whole.`;

/** Claude through the Anthropic SDK: server-side fallbacks, a cached prefix, and the Batch API (half price) for the sweep. */
export function anthropic(client: Anthropic = new Anthropic(), model = 'claude-opus-5-5'): LLM {
  // $ per million tokens: input, output, cache write, cache read. Known for the default model only.
  const price = model === 'claude-opus-5-5' ? [4, 20, 5, 0.2] : undefined;
  const usage = (u: Anthropic.Usage | Anthropic.Beta.BetaUsage, share = 1): Usage => {
    const t = [u.input_tokens, u.output_tokens, u.cache_creation_input_tokens ?? 0, u.cache_read_input_tokens ?? 0] as const;
    return { input: t[0], output: t[1], cacheWrite: t[2], cacheRead: t[3], dollars: price && (share * t.reduce((s, n, i) => s + n * price[i]!, 0)) / 1e6 };
  };
  const stop = (r: string | null): Answer['stop'] => (r === 'refusal' ? 'refused' : r === 'max_tokens' ? 'cut' : 'done');
  const params = (p: Prompt) => ({
    model,
    max_tokens: 16000,
    system: p.system.map((text) => ({ type: 'text' as const, text })),
    messages: [
      {
        role: 'user' as const,
        content: [
          { type: 'text' as const, text: p.cached, cache_control: { type: 'ephemeral' as const } },
          { type: 'text' as const, text: p.tail },
        ],
      },
    ],
  });
  return {
    name: model,
    async ask(p, retry, schema) {
      const base = params(p);
      const messages: Anthropic.Beta.BetaMessageParam[] = [...base.messages];
      if (retry) messages.push({ role: 'assistant', content: retry.answer.raw as Anthropic.Beta.BetaContentBlockParam[] }, { role: 'user', content: retryText(retry.errors) });
      const res = await client.beta.messages.parse({
        ...base,
        messages,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'low', format: betaZodOutputFormat(schema ?? Patch) },
      });
      const out = res.parsed_output ?? null;
      return { patch: schema ? null : (out as Patch | null), value: out, stop: stop(res.stop_reason), usage: usage(res.usage), raw: res.content };
    },
    async askLater(p, opts = {}) {
      const format = zodOutputFormat(Patch);
      const batch = await client.messages.batches.create({
        requests: [{ custom_id: 'sweep', params: { ...params(p), output_config: { effort: 'low', format: { type: format.type, schema: format.schema } } } }],
      });
      const until = Date.now() + (opts.waitMs ?? 3 * 3600_000);
      while ((await client.messages.batches.retrieve(batch.id)).processing_status !== 'ended') {
        if (Date.now() > until) throw new Error(`batch ${batch.id} still running; it stays billable, look it up in the Console`);
        await new Promise((r) => setTimeout(r, opts.pollMs ?? 30_000));
      }
      for await (const r of await client.messages.batches.results(batch.id)) {
        if (r.result.type !== 'succeeded') throw new Error(`batch request ${r.result.type}`);
        const m = r.result.message;
        const text = m.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
        return { patch: parsePatch(text), stop: stop(m.stop_reason), usage: usage(m.usage, 0.5), raw: m.content };
      }
      throw new Error(`batch ${batch.id} returned nothing`);
    },
  };
}

/**
 * Any server speaking the OpenAI chat completions API: OpenAI, Mistral, Groq, OpenRouter, Gemini's compatible endpoint,
 * Azure, or a local Ollama / LM Studio / vLLM. JSON schema output where the server supports it; the patch is checked either way.
 */
export function openaiCompatible(o: { url: string; model: string; key?: string; price?: [number, number]; fetch?: typeof fetch }): LLM {
  const endpoint = `${o.url.replace(/\/+$/, '')}/chat/completions`;
  return {
    name: o.model,
    async ask(p, retry, shape) {
      const messages: { role: string; content: string }[] = [
        { role: 'system', content: p.system.join('\n\n') },
        { role: 'user', content: `${p.cached}\n\n${p.tail}` },
      ];
      if (retry) messages.push({ role: 'assistant', content: String(retry.answer.raw ?? '') }, { role: 'user', content: retryText(retry.errors) });
      const res = await (o.fetch ?? fetch)(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(o.key ? { authorization: `Bearer ${o.key}` } : {}) },
        body: JSON.stringify({ model: o.model, messages, response_format: { type: 'json_schema', json_schema: { name: shape ? 'answer' : 'patch', schema: z.toJSONSchema(shape ?? Patch) } } }),
      });
      if (!res.ok) throw new Error(`${endpoint}: ${res.status} ${(await res.text()).slice(0, 300)}`);
      const data = (await res.json()) as {
        choices: { message: { content: string | null; refusal?: string | null }; finish_reason: string }[];
        usage?: { prompt_tokens: number; completion_tokens: number; prompt_tokens_details?: { cached_tokens?: number } };
      };
      const choice = data.choices[0]!;
      const u = data.usage;
      const input = u?.prompt_tokens ?? 0;
      const output = u?.completion_tokens ?? 0;
      // Ollama cuts a prompt longer than its context without a word: the answer would be about half the repo.
      const sent = messages.reduce((n, m) => n + m.content.length, 0);
      if (input && input < sent / 8)
        throw new Error(`${o.model} read ${input} tokens of a ~${Math.round(sent / 4)} token prompt: the server cut it. Raise its context (Ollama: OLLAMA_CONTEXT_LENGTH=65536, or a model with PARAMETER num_ctx 65536)`);
      return {
        patch: shape ? null : parsePatch(choice.message.content ?? ''),
        value: shape ? parseJson(choice.message.content ?? '') : undefined,
        stop: choice.message.refusal ? 'refused' : choice.finish_reason === 'length' ? 'cut' : 'done',
        usage: { input, output, cacheWrite: 0, cacheRead: u?.prompt_tokens_details?.cached_tokens ?? 0, dollars: o.price && (input * o.price[0] + output * o.price[1]) / 1e6 },
        raw: choice.message.content,
      };
    },
  };
}

/** Runs `claude` with these arguments and this stdin; resolves with stdout. */
export type RunClaude = (args: string[], input: string) => Promise<string>;

const runClaude: RunClaude = (args, input) =>
  new Promise((resolve, reject) => {
    // Without the API key variables, Claude Code uses its own login: the developer's subscription.
    const { ANTHROPIC_API_KEY: _k, ANTHROPIC_AUTH_TOKEN: _t, ...env } = process.env;
    const child = execFile('claude', args, { cwd: tmpdir(), env, maxBuffer: 64 << 20, timeout: 10 * 60_000 }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout);
      // A failed run still prints its JSON result: its text says why (a usage limit, a schema the answer missed).
      let said: { result?: string; subtype?: string; errors?: unknown[] } = {};
      try {
        said = JSON.parse(stdout);
      } catch {}
      const why =
        (err as NodeJS.ErrnoException).code === 'ENOENT'
          ? 'Claude Code is not installed (npm install -g @anthropic-ai/claude-code)'
          : (said.result || (said.errors?.length ? said.errors.map(String).join('; ') : said.subtype) || stderr || stdout || err.message).trim().slice(0, 400);
      reject(new Error(`claude -p failed: ${why}`));
    });
    child.stdin!.end(input);
  });

/**
 * Claude through the developer's own Claude Code (`claude -p`): their subscription login, no API key.
 * One call per question, in an empty folder, with no tools, no settings, hooks, MCP servers or skills: only the prompt.
 * For developers on their own machine; CI uses an API key or another provider.
 */
export function claudeCode(o: { model?: string; run?: RunClaude } = {}): LLM {
  // Claude Code validates --json-schema as draft-07, and refuses the 2020-12 `$schema` zod writes by default.
  const jsonSchema = (s: z.ZodType) => {
    const { $schema: _, ...draft7 } = z.toJSONSchema(s, { target: 'draft-7' });
    return JSON.stringify(draft7);
  };
  return {
    name: o.model ? `${o.model} through Claude Code` : 'Claude Code',
    async ask(p, retry, shape) {
      const args = [
        '-p', '--output-format', 'json', '--json-schema', jsonSchema(shape ?? Patch), '--system-prompt', p.system.join('\n\n'),
        '--tools', '', '--strict-mcp-config', '--disable-slash-commands', '--setting-sources', '', '--no-session-persistence',
        '--effort', 'low', ...(o.model ? ['--model', o.model] : []),
      ];
      const input = [`${p.cached}\n\n${p.tail}`, ...(retry ? [`Your answer was:\n${JSON.stringify(retry.answer.raw)}`, retryText(retry.errors)] : [])].join('\n\n');
      const out = JSON.parse(await (o.run ?? runClaude)(args, input)) as {
        is_error?: boolean;
        subtype?: string;
        result?: string;
        structured_output?: unknown;
        stop_reason?: string;
        usage?: { input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number };
      };
      if (out.is_error) throw new Error(`Claude Code: ${out.result ?? out.subtype ?? 'error'}`);
      const parsed = Patch.safeParse(out.structured_output);
      const u = out.usage ?? {};
      return {
        patch: shape ? null : parsed.success ? parsed.data : parsePatch(out.result ?? ''),
        value: shape ? (out.structured_output ?? parseJson(out.result ?? '')) : undefined,
        stop: out.stop_reason === 'refusal' ? 'refused' : out.stop_reason === 'max_tokens' ? 'cut' : 'done',
        // No dollars: it counts against the subscription's limits, not a bill.
        usage: { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0 },
        raw: out.structured_output ?? out.result,
      };
    },
  };
}

/** JSON out of a model's text, tolerating a ```json fence around it. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
  } catch {
    return null;
  }
}
/** A patch out of a model's text. */
function parsePatch(text: string): Patch | null {
  const r = Patch.safeParse(parseJson(text));
  return r.success ? r.data : null;
}

/**
 * The AI to use: the environment, else what `arkiviz setup` saved.
 * - ARKIVIZ_LLM_URL: an OpenAI-compatible server (ARKIVIZ_LLM_MODEL, ARKIVIZ_LLM_KEY, ARKIVIZ_LLM_PRICE="in,out" $/M tokens).
 * - ARKIVIZ_LLM_PROVIDER=claude-code: the developer's Claude Code, on their subscription.
 * - Otherwise Claude through the API (ANTHROPIC_API_KEY). ARKIVIZ_LLM_PROVIDER=anthropic forces it.
 */
export function fromEnv(env: Record<string, string | undefined> = { ...readConfig(), ...process.env }): LLM {
  if (env.ARKIVIZ_LLM_PROVIDER === 'claude-code' && !env.ARKIVIZ_LLM_URL) return claudeCode({ model: env.ARKIVIZ_LLM_MODEL || undefined });
  if (!env.ARKIVIZ_LLM_URL) {
    if (!env.ANTHROPIC_API_KEY && !env.ANTHROPIC_AUTH_TOKEN) throw new Error('no AI set up: run arkiviz setup (it finds Claude Code, an API key or Ollama on this computer)');
    return anthropic(new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }), env.ARKIVIZ_LLM_MODEL || undefined);
  }
  if (!env.ARKIVIZ_LLM_MODEL) throw new Error('ARKIVIZ_LLM_URL is set: name the model in ARKIVIZ_LLM_MODEL');
  const price = env.ARKIVIZ_LLM_PRICE?.split(',').map(Number);
  return openaiCompatible({
    url: env.ARKIVIZ_LLM_URL,
    model: env.ARKIVIZ_LLM_MODEL,
    key: env.ARKIVIZ_LLM_KEY,
    price: price?.length === 2 && price.every((n) => n >= 0) ? (price as [number, number]) : undefined,
  });
}
