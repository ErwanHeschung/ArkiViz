/**
 * The filter against real pull requests: how many structural ones it lets through (misses) and how many others it calls on.
 *   node packages/cli/eval/corpus.ts           gate the last merged PRs of each repo below, write results.json, add new ids to labels.json as "?"
 *   node packages/cli/eval/corpus.ts --score   compare results.json with the labels you set (true: the map changes, false: it doesn't)
 * Repos are cloned without blobs into the temp folder and kept there between runs. Not part of the npm package.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gateGit } from '../agent/gate.ts';

const REPOS = ['open-telemetry/opentelemetry-demo', 'dotnet/eShop', 'spring-petclinic/spring-petclinic-microservices', 'saleor/saleor'];
const PER_REPO = 20;
const here = import.meta.dirname;
const RESULTS = join(here, 'results.json');
const LABELS = join(here, 'labels.json');

interface Result {
  id: string;
  title: string;
  url: string;
  structural: boolean;
  reasons: string[];
}
type Labels = Record<string, boolean | '?'>;

const run = (cmd: string, args: string[], cwd?: string) => execFileSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 256 << 20, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const json = <T>(file: string, empty: T): T => (existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as T) : empty);

function gather() {
  const results: Result[] = [];
  for (const repo of REPOS) {
    const dir = join(tmpdir(), 'arkiviz-corpus', repo.replace('/', '-'));
    if (!existsSync(dir)) run('git', ['clone', '-q', '--filter=blob:none', `https://github.com/${repo}.git`, dir]);
    else run('git', ['fetch', '-q', 'origin'], dir);
    const prs = JSON.parse(run('gh', ['pr', 'list', '-R', repo, '--state', 'merged', '--limit', String(PER_REPO), '--json', 'number,title,url,mergeCommit'])) as {
      number: number;
      title: string;
      url: string;
      mergeCommit: { oid: string } | null;
    }[];
    for (const pr of prs) {
      const sha = pr.mergeCommit?.oid;
      if (!sha) continue;
      try {
        run('git', ['cat-file', '-e', `${sha}^{commit}`], dir);
      } catch {
        run('git', ['fetch', '-q', 'origin', sha], dir);
      }
      const g = gateGit(dir, `${sha}^1`, sha, {});
      results.push({ id: `${repo}#${pr.number}`, title: pr.title, url: pr.url, structural: g.structural, reasons: g.reasons });
      console.log(`${g.structural ? 'S' : '.'} ${repo}#${pr.number} ${pr.title}`);
    }
  }
  writeFileSync(RESULTS, `${JSON.stringify(results, null, 2)}\n`);
  const labels = json<Labels>(LABELS, {});
  for (const r of results) labels[r.id] ??= '?';
  writeFileSync(LABELS, `${JSON.stringify(labels, null, 2)}\n`);
  console.log(`\n${results.length} PRs in ${RESULTS}; label the "?" in ${LABELS}, then run with --score`);
}

function score() {
  const results = json<Result[]>(RESULTS, []);
  const labels = json<Labels>(LABELS, {});
  const known = results.filter((r) => typeof labels[r.id] === 'boolean');
  const misses = known.filter((r) => labels[r.id] === true && !r.structural);
  const extra = known.filter((r) => labels[r.id] === false && r.structural);
  const hits = known.filter((r) => labels[r.id] === true && r.structural).length;
  const show = (rs: Result[]) => rs.map((r) => `  ${r.id} ${r.title}\n    ${r.url}${r.reasons.length ? `\n    ${r.reasons.slice(0, 5).join('\n    ')}` : ''}`).join('\n');
  console.log(`Missed (structural, filter said no): ${misses.length}\n${show(misses)}\n`);
  console.log(`Called for nothing (not structural, filter said yes): ${extra.length}\n${show(extra)}\n`);
  const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : '-');
  console.log(`${known.length} labelled of ${results.length}. Recall ${pct(hits, hits + misses.length)}, precision ${pct(hits, hits + extra.length)}.`);
}

if (process.argv.includes('--score')) score();
else gather();
