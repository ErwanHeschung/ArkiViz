import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BranchEntry, ModelFile } from '@arkiviz/core';

export const slug = (branch: string) => branch.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+/, '') || 'branch';

/**
 * Put a built site for `branch` into `site/<slug>/` and list it in `site/branches.json`; the root redirects to the default branch.
 * With `remove`, take the branch out instead (its code branch was deleted).
 */
export function publish(site: string, branch: string, opts: { built?: string; defaultBranch?: string; remove?: boolean }): BranchEntry[] {
  const index = join(site, 'branches.json');
  let entries: BranchEntry[] = existsSync(index) ? JSON.parse(readFileSync(index, 'utf8')) : [];
  const dir = slug(branch);
  // A different branch with the same folder name would overwrite this one.
  const clash = entries.find((e) => e.dir === dir && e.name !== branch);
  if (clash && !opts.remove) throw new Error(`${branch} and ${clash.name} would share the folder ${dir}; rename one`);
  rmSync(join(site, dir), { recursive: true, force: true });
  entries = entries.filter((e) => e.name !== branch);

  if (!opts.remove) {
    if (!opts.built) throw new Error('publish needs the built site');
    mkdirSync(site, { recursive: true });
    cpSync(opts.built, join(site, dir), { recursive: true });
    const meta = (JSON.parse(readFileSync(join(opts.built, 'model.json'), 'utf8')) as ModelFile).meta;
    entries.push({ name: branch, dir, builtAt: meta.builtAt, ...(meta.commit ? { commit: meta.commit } : {}) });
  }
  const main = opts.defaultBranch ?? entries.find((e) => e.default)?.name;
  entries = entries
    .map(({ default: _, ...e }): BranchEntry => (e.name === main ? { ...e, default: true } : e))
    .sort((a, b) => Number(!!b.default) - Number(!!a.default) || a.name.localeCompare(b.name));
  writeFileSync(index, `${JSON.stringify(entries, null, 2)}\n`);
  writeFileSync(join(site, '.nojekyll'), '');
  const home = entries.find((e) => e.default) ?? entries[0];
  writeFileSync(
    join(site, 'index.html'),
    home
      ? `<!doctype html><meta charset="utf-8"><title>ArkiViz</title><meta http-equiv="refresh" content="0; url=./${home.dir}/"><a href="./${home.dir}/">${home.name}</a>\n`
      : '<!doctype html><meta charset="utf-8"><title>ArkiViz</title><p>No branch published yet.</p>\n',
  );
  return entries;
}
