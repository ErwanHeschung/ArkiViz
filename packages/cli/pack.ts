// The npm package, in packages/cli/npm/: the CLI bundled to JavaScript, the built viewer, and a package.json for the registry.
// node packages/cli/pack.ts <version>     (the release workflow runs it on a v* tag)
import { execFileSync } from 'node:child_process';
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) throw new Error('usage: node packages/cli/pack.ts <version, like 0.1.0>');
const cli = import.meta.dirname;
const root = join(cli, '../..');
const out = join(cli, 'npm');
const run = (cmd: string, args: string[], cwd = root) => execFileSync(cmd, args, { cwd, stdio: 'inherit' });

run('npm', ['run', 'build', '-w', '@arkiviz/viewer']);
run('npx', ['vite', 'build', '--config', 'bundle.config.ts', '--logLevel', 'warn'], cli);
rmSync(out, { recursive: true, force: true });
// dist/arkiviz.js finds the viewer at ../viewer/dist, as main.ts does in the repo.
cpSync(join(cli, 'dist'), join(out, 'dist'), { recursive: true });
cpSync(join(root, 'packages/viewer/dist'), join(out, 'viewer/dist'), { recursive: true });
cpSync(join(root, 'README.md'), join(out, 'README.md'));
cpSync(join(root, 'LICENSE'), join(out, 'LICENSE'));

const json = (f: string) => JSON.parse(readFileSync(join(root, f), 'utf8'));
const { '@arkiviz/core': _, ...deps } = json('packages/cli/package.json').dependencies;
writeFileSync(
  join(out, 'package.json'),
  `${JSON.stringify(
    {
      name: 'arkiviz',
      version,
      description: 'Architecture maps for humans, kept current by agents',
      keywords: ['architecture', 'diagram', 'c4', 'documentation', 'agent'],
      license: 'MIT',
      homepage: 'https://github.com/ErwanHeschung/ArkiViz#readme',
      repository: { type: 'git', url: 'git+https://github.com/ErwanHeschung/ArkiViz.git' },
      type: 'module',
      bin: { arkiviz: 'dist/arkiviz.js' },
      engines: json('package.json').engines,
      dependencies: { ...json('packages/core/package.json').dependencies, ...deps },
    },
    null,
    2,
  )}\n`,
);
console.log(`npm package ${version} in ${out}`);
