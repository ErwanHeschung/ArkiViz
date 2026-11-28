import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseDocument } from 'yaml';
import { EMPTY_TREE, gateGit } from './gate.ts';
import { estimate, propose, type Proposal } from './propose.ts';
import { fromEnv, type LLM } from './llm.ts';
import { repo } from './run.ts';

/** What `arkiviz init` writes: a placeholder to be replaced, not a map someone wrote. */
const STARTER = 'What it is for, in one line';

const TASK = `This repo has no map yet. Below is what its committed code says about its architecture: per file, the services
and clients it uses, the routes it serves and calls, its dependencies and settings, then its deployment files and API contracts.
Return the ops that build its first map:
- one container per part that runs on its own (a service, a worker, a web or mobile app, a function), named after its folder;
  a single app is one container;
- the databases, caches, queues and storage they use, as containers of those kinds;
- the outside systems they call (a payment provider, an email API, a cloud service), as externals;
- the relations between them, labelled with what travels (one per route or event, "POST /refund", "order placed"),
  with payloads where a contract or the code shows the fields.
Only what the code shows. The summary: one sentence on what this repo does, for the map's description.`;

const MANIFEST = /(^|\/)(package\.json|go\.mod|pom\.xml|build\.gradle(\.kts)?|pyproject\.toml|Cargo\.toml|[^/]*\.csproj|Gemfile|Dockerfile)$/;
const gitText = (root: string, args: string[]) => {
  try {
    return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return ''; // git grep exits 1 when nothing matches
  }
};
const NOT_A_PART = /(^|\/)(tests?|e2e|fixtures|examples?|docs?|scripts|tools)(\/|$)/;
const escape = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * How the repo's own parts use each other, which no dependency or route shows. A part is a folder with a manifest
 * (not inside another part, not tests or docs); it uses another when it imports that part's package
 * (an import, a require, a package.json dependency) or names a relative path into its folder ("../viewer").
 */
export function parts(root: string): string[] {
  const all = [...new Set(gitText(root, ['ls-files']).split('\n').filter((f) => MANIFEST.test(f)).map((f) => f.slice(0, f.lastIndexOf('/'))))];
  const dirs = all.filter((d) => d && !NOT_A_PART.test(d) && !all.some((o) => o && o !== d && d.startsWith(`${o}/`)));
  if (dirs.length < 2) return [];
  const owner = (file: string) => dirs.find((d) => file.startsWith(`${d}/`));
  const lines: string[] = [];
  // ponytail: one git grep per part; fine up to a few hundred parts.
  for (const to of dirs) {
    const base = escape(to.slice(to.lastIndexOf('/') + 1));
    let pkg: string | undefined;
    try {
      pkg = JSON.parse(gitText(root, ['show', `HEAD:${to}/package.json`])).name;
    } catch {}
    const q = `['"\`]`;
    const names = [`\\.\\./([^'"\`]*/)?${base}(${q}|/)`];
    if (pkg) names.push(`(from|import|require\\()\\s*${q}${escape(pkg)}(/[^'"\`]*)?${q}`, `"${escape(pkg)}"\\s*:`);
    const hits = gitText(root, ['grep', '-l', '-E', ...names.flatMap((n) => ['-e', n]), 'HEAD', '--', ...dirs.filter((d) => d !== to), ':!*.md', ':!*lock*', ':!*.test.*', ':!**/test/**', ':!**/tests/**'])
      .split('\n')
      .filter(Boolean)
      .map((l) => l.replace(/^HEAD:/, ''));
    const by = new Map<string, string[]>();
    for (const file of hits) {
      const from = owner(file);
      if (from && from !== to) by.set(from, [...(by.get(from) ?? []), file.slice(from.length + 1)]);
    }
    for (const [from, files] of by) lines.push(`- ${from} uses ${to}${pkg ? ` (${pkg})` : ''}: ${files.slice(0, 3).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}`);
  }
  return lines;
}

/** The repo as the free filter reads it, from an empty tree: facts per file, then deployment files and contracts in full. */
function context(root: string, reasons: string[], files: string[], budget = 120_000): string {
  const byFile = new Map<string, string[]>();
  for (const r of reasons) {
    const at = r.indexOf(': ');
    if (at < 0) continue;
    const fact = r
      .slice(at + 2)
      .replace(/^serves a new route /, 'serves ')
      .replace(/^adds dependency /, 'depends on ')
      .replace(/^starts using /, 'uses ')
      .replace(/^new setting /, 'setting ')
      .replace(/ changed$/, '');
    byFile.set(r.slice(0, at), [...(byFile.get(r.slice(0, at)) ?? []), fact]);
  }
  const folders = reasons.filter((r) => r.startsWith('new top-level folder')).map((r) => r.replace('new top-level folder ', ''));
  const uses = parts(root);
  let text = `Top-level folders: ${folders.join(' ') || '(none)'}\n\n${uses.length ? `How this repo's own parts use each other (draw these as relations):\n${uses.join('\n')}\n\n` : ''}Per file:\n`;
  for (const [file, facts] of byFile) {
    const line = `- ${file}: ${facts.join('; ')}\n`;
    if (text.length + line.length > budget / 2) {
      text += `- … ${byFile.size} files in all; the rest left out\n`;
      break;
    }
    text += line;
  }
  // Deployment files and contracts say what runs and what travels: the model reads them, trimmed per file.
  const whole = files.filter((f) => (byFile.get(f) ?? []).some((x) => x === 'deployment file' || x === 'API contract'));
  for (const f of whole) {
    const body = execFileSync('git', ['-C', root, 'show', `HEAD:${f}`], { encoding: 'utf8', maxBuffer: 64 << 20 }).slice(0, 6000);
    const block = `\n--- ${f}\n${body}\n`;
    if (text.length + block.length > budget) {
      text += `\n[left out for size: ${whole.slice(whole.indexOf(f)).join(', ')}]\n`;
      break;
    }
    text += block;
  }
  return text;
}

export interface Draft {
  proposal?: Proposal;
  /** Dry run: what would be sent. */
  tokens?: number;
  files: number;
}

/**
 * The first map of a repo, from its committed code: the free filter reads it all, one call writes the map,
 * checked like any proposal. Replaces init's starter; a map someone already wrote needs `replace`.
 */
export async function runDraft(dir: string, o: { replace?: boolean; dryRun?: boolean; llm?: LLM } = {}): Promise<Draft> {
  const r = await repo(dir);
  const file = join(r.model, 'model.yaml');
  const text = await readFile(file, 'utf8');
  if (!text.includes(STARTER) && !o.replace) throw new Error(`${file} already has a map: arkiviz draft --replace writes a new one over it`);
  const g = gateGit(r.root, EMPTY_TREE, 'HEAD', { ...r.rules, referenced: [] });
  if (!g.structural) throw new Error('nothing to map in the committed code: no dependencies, routes, services or deployment files found');

  // A blank map of this system: what init asked (system, name, owner) stays, the placeholders go.
  const doc = parseDocument(text);
  for (const k of ['containers', 'externals', 'relations']) doc.delete(k);
  if (String(doc.get('desc') ?? '').startsWith('What ')) doc.delete('desc');
  doc.comment = null; // the starter's commented-out example
  const blank = doc.toString();
  const tail = `${TASK}\n\n${context(r.root, g.reasons, g.files)}`;
  if (o.dryRun) return { tokens: estimate(blank, { reasons: [], diff: tail }).tokens, files: g.files.length };

  const proposal = await propose(o.llm ?? fromEnv(), r.model, g, { yaml: blank, tail });
  const out = parseDocument(proposal.yaml);
  if (!out.get('desc') && proposal.patch.summary) out.set('desc', proposal.patch.summary);
  await writeFile(file, out.toString());
  return { proposal, files: g.files.length };
}
