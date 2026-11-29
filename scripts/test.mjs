#!/usr/bin/env node
/**
 * `npm test [pattern...]`: run the test files (node:test, through tsx). With patterns, only the files whose path
 * contains one of them.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(join(PKG, 'package.json'));
const TSX = pathToFileURL(join(dirname(req.resolve('tsx/package.json')), 'dist/loader.mjs')).href;
const HOOKS = pathToFileURL(join(PKG, 'bin/hooks.mjs')).href;

const SKIP = new Set(['node_modules', 'templates', 'out', '.git', '.cache', 'aligner']);
const files = [];
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP.has(e.name)) walk(join(dir, e.name));
    } else if (/\.test\.(ts|tsx|mts)$/.test(e.name)) files.push(relative(PKG, join(dir, e.name)));
  }
};
walk(PKG);

const want = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const flags = process.argv.slice(2).filter((a) => a.startsWith('-'));
const run = files.sort().filter((f) => !want.length || want.some((w) => f.includes(w)));
if (!run.length) {
  console.error('no test files match');
  process.exit(2);
}
const r = spawnSync(process.execPath, ['--import', TSX, '--import', HOOKS, '--test', ...flags, ...run], {
  cwd: PKG,
  stdio: 'inherit',
  env: { ...process.env, VO_STUDIO_PKG: PKG },
});
process.exit(r.status ?? 1);
