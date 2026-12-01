/**
 * `vo-studio aligner [install]`: where the aligner and its environment are, and whether it is installed. `install` makes
 * the environment with uv, from the aligner's lockfile.
 */
import { spawnSync } from 'node:child_process';
import { ALIGNER, ALIGNER_ENV, ALIGNER_UV_ENV, alignerInstalled } from '../editor/server/paths';

const [sub, ...extra] = process.argv.slice(2);

const status = () => {
  console.log(`aligner      ${ALIGNER}
environment  ${ALIGNER_ENV}
installed    ${alignerInstalled() ? 'yes' : 'no: run `npx vo-studio aligner install`'}`);
};

if (sub === undefined && !extra.length) {
  status();
} else if (sub === 'install' && !extra.length) {
  if (spawnSync('uv', ['--version'], { stdio: 'ignore' }).error) {
    console.error('vo-studio: the aligner installs with uv, which is not on your PATH: https://docs.astral.sh/uv/getting-started/installation/');
    process.exit(1);
  }
  console.log(`Installing the aligner's environment in ${ALIGNER_ENV}: about 7.5 GB. Its models, 2.2 GB more, download on the first alignment.\n`);
  const r = spawnSync('uv', ['sync', '--frozen', '--project', ALIGNER], { stdio: 'inherit', env: { ...process.env, ...ALIGNER_UV_ENV } });
  if (r.status !== 0) process.exit(r.status ?? 1);
  console.log('\nThe aligner is installed. Reload the editor page and Align is ready in the Voiceover step.');
} else {
  console.error('usage: vo-studio aligner [install]');
  process.exit(2);
}
