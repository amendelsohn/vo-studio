#!/usr/bin/env node
/**
 * The `vo-studio` command. It runs this package's scripts (which are TypeScript, run through tsx) against the project in
 * the current folder, or the one `--project <dir>` or `VO_STUDIO_PROJECT` names.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(join(PKG, 'package.json'));
const TSX = pathToFileURL(join(dirname(req.resolve('tsx/package.json')), 'dist/loader.mjs')).href;
const HOOKS = pathToFileURL(join(PKG, 'bin/hooks.mjs')).href;
const VITE = join(dirname(req.resolve('vite/package.json')), 'bin/vite.js');

const argv = process.argv.slice(2);
let project = process.env.VO_STUDIO_PROJECT || process.cwd();
const at = argv.indexOf('--project');
if (at >= 0) {
  project = resolve(argv[at + 1] ?? '.');
  argv.splice(at, 2);
}
const [cmd, ...rest] = argv;

const HELP = `vo-studio: script-first video editor

  vo-studio init [dir]            start a project in dir (default: here)
  vo-studio editor [--port n]     open the editor on this project (http://localhost:5180)
  vo-studio editor --locked       the agents' editor (port 5181): it won't change approved lines, and doesn't commit
  vo-studio list                  the project's videos, their scenes and lengths
  vo-studio check [video]         is each video's staging in step with its script? is anything missing?
  vo-studio sync [video]          re-time staging after a script changed outside the editor
  vo-studio render <video>        render the video (preview); --master for the publish render; --scene <id> for one scene
  vo-studio storyboard <video>    one page with a still per cue, for review
  vo-studio export <video> [id]   subtitles and other data (ids: vo-studio export --list)
  vo-studio vo <video>            make every take again with the current sound settings
  vo-studio specimens             render every library doc to out/specimens
  vo-studio library add <pack>    copy a pack of layouts into the project (core, or a plugin's name)
  vo-studio plugins               the project's plugins and what each adds
  vo-studio <plugin> <command>    a plugin's own command

  --project <dir>               the project folder, when it isn't the current one
`;

/** Run a Node script of this package under tsx, in this package's folder, for the project. */
const run = (script, args, extraEnv = {}) =>
  new Promise((done) => {
    const child = spawn(process.execPath, ['--import', TSX, '--import', HOOKS, isAbsolute(script) ? script : join(PKG, script), ...args], {
      cwd: PKG,
      stdio: 'inherit',
      env: { ...process.env, VO_STUDIO_PKG: PKG, VO_STUDIO_PROJECT: project, VO_STUDIO_CWD: process.cwd(), ...extraEnv },
    });
    for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
    child.on('exit', (code, signal) => done(code ?? (signal ? 1 : 0)));
  });

const needsProject = () => {
  if (existsSync(project)) return;
  console.error(`vo-studio: no such folder: ${project}`);
  process.exit(2);
};

const flag = (args, name) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const has = (args, name) => {
  const i = args.indexOf(name);
  if (i < 0) return false;
  args.splice(i, 1);
  return true;
};

let code = 0;
switch (cmd) {
  case undefined:
  case 'help':
  case '--help':
  case '-h':
    console.log(HELP);
    break;
  case 'init':
    code = await run('scripts/init.ts', rest, { VO_STUDIO_PROJECT: resolve(rest.find((a) => !a.startsWith('--')) ?? '.') });
    break;
  case 'editor': {
    needsProject();
    const args = [...rest];
    const port = flag(args, '--port');
    const locked = has(args, '--locked');
    if (args.some((x) => x === '--host' || x.startsWith('--host='))) {
      console.error('vo-studio: the editor reads and writes your project and runs on this machine only: --host is not supported.');
      process.exit(2);
    }
    code = await run(VITE, ['--config', join(PKG, 'editor/vite.config.ts'), ...args], { ...(port ? { VO_STUDIO_PORT: port } : {}), ...(locked ? { VO_STUDIO_LOCKED: '1' } : {}) });
    break;
  }
  case 'check':
  case 'sync':
  case 'list':
    needsProject();
    code = await run('scripts/doc.ts', [cmd, ...rest]);
    break;
  case 'render':
    needsProject();
    code = await run('scripts/render.ts', rest);
    break;
  case 'storyboard':
    needsProject();
    code = await run('scripts/storyboard.mjs', rest);
    break;
  case 'specimens':
    needsProject();
    code = await run('scripts/specimens.mjs', rest);
    break;
  case 'vo':
    needsProject();
    code = await run('scripts/vo.ts', rest);
    break;
  case 'export':
  case 'library':
  case 'plugins':
    needsProject();
    code = await run('scripts/project.ts', [cmd, ...rest]);
    break;
  default:
    // A plugin's own command: `vo-studio <plugin> <command> ...`.
    needsProject();
    code = await run('scripts/project.ts', ['plugin', cmd, ...rest]);
}
process.exit(code);
