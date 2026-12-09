// `vo-studio` imported from a project's file is the package that is running, whatever version the project has
// installed (or none), so there is one plugin registry, and a package the project doesn't have (react) is this
// package's: for a project whose files are ES modules, and for one whose files are CommonJS (a require() resolves from
// the file that made it).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TSX = pathToFileURL(join(dirname(createRequire(join(PKG, 'package.json')).resolve('tsx/package.json')), 'dist/loader.mjs')).href;
const HOOKS = pathToFileURL(join(PKG, 'bin/hooks.mjs')).href;
const DIR = mkdtempSync(join(tmpdir(), 'vo-studio-hooks-'));
after(() => rmSync(DIR, { recursive: true, force: true }));

for (const type of ['module', 'commonjs']) {
  test(`a project whose files are ${type === 'module' ? 'ES modules' : 'CommonJS'} gets the running package's vo-studio, not its own install`, () => {
    const project = join(DIR, type);
    const installed = join(project, 'node_modules/vo-studio');
    mkdirSync(installed, { recursive: true });
    writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'project', type }));
    writeFileSync(join(installed, 'package.json'), JSON.stringify({ name: 'vo-studio', type: 'module', exports: { './plugin': './plugin.ts' } }));
    writeFileSync(join(installed, 'plugin.ts'), 'export const installed = true;\n');
    writeFileSync(join(project, 'probe.ts'), "import * as plugin from 'vo-studio/plugin';\nconsole.log('installed' in plugin ? 'installed' : 'running');\n");
    const r = spawnSync(process.execPath, ['--import', TSX, '--import', HOOKS, join(project, 'probe.ts')], { cwd: project, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), 'running');
  });
}

for (const type of ['module', 'commonjs']) {
  test(`a project whose files are ${type === 'module' ? 'ES modules' : 'CommonJS'}, with nothing installed, gets vo-studio and react from the running package`, () => {
    const project = join(DIR, `${type}-bare`);
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'project', type }));
    writeFileSync(join(project, 'probe.ts'), "import * as plugin from 'vo-studio/plugin';\nimport React from 'react';\nconsole.log(typeof plugin.definePlugin, typeof React.createElement);\n");
    const r = spawnSync(process.execPath, ['--import', TSX, '--import', HOOKS, join(project, 'probe.ts')], { cwd: project, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), 'function function');
  });
}

test('a package neither the project nor the running package has fails as the project file would', () => {
  const project = join(DIR, 'missing');
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'project', type: 'commonjs' }));
  writeFileSync(join(project, 'probe.ts'), "import 'no-such-package';\n");
  const r = spawnSync(process.execPath, ['--import', TSX, '--import', HOOKS, join(project, 'probe.ts')], { cwd: project, encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /Cannot find module 'no-such-package'/);
  assert.match(r.stderr, /probe\.ts/);
});

test("a file only the project's own vo-studio has fails naming it, from a CommonJS project", () => {
  const project = join(DIR, 'only-installed');
  const installed = join(project, 'node_modules/vo-studio');
  mkdirSync(installed, { recursive: true });
  writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'project', type: 'commonjs' }));
  writeFileSync(join(installed, 'package.json'), JSON.stringify({ name: 'vo-studio', exports: { './*': './*' } }));
  writeFileSync(join(installed, 'extra.js'), 'exports.extra = true;\n');
  writeFileSync(join(project, 'probe.ts'), "import 'vo-studio/extra.js';\n");
  const r = spawnSync(process.execPath, ['--import', TSX, '--import', HOOKS, join(project, 'probe.ts')], { cwd: project, encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /extra\.js/);
});
