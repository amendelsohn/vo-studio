#!/usr/bin/env node
/**
 * The `vo-studio` command. It runs this package's scripts (which are TypeScript, run through tsx) against the project in
 * the current folder, or the one `--project <dir>` or `VO_STUDIO_PROJECT` names.
 */
import { spawn, spawnSync } from 'node:child_process';
import { X509Certificate, createPrivateKey } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import * as nodeModule from 'node:module';
import { createServer } from 'node:net';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Every command runs through hooks.mjs, which needs `registerHooks` (Node 22.15): on an older Node it dies with a
// SyntaxError that doesn't say why, and npm only warns of the package's `engines`.
if (!nodeModule.registerHooks) {
  console.error(`vo-studio needs Node 22.15 or newer (23.5 or newer on Node 23); this is Node ${process.version}.`);
  process.exit(1);
}

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const req = nodeModule.createRequire(join(PKG, 'package.json'));
const TSX = pathToFileURL(join(dirname(req.resolve('tsx/package.json')), 'dist/loader.mjs')).href;
const HOOKS = pathToFileURL(join(PKG, 'bin/hooks.mjs')).href;
const VITE = join(dirname(req.resolve('vite/package.json')), 'bin/vite.js');

const argv = process.argv.slice(2);
let project = resolve(process.env.VO_STUDIO_PROJECT || process.cwd());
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
  vo-studio editor --host         open to other machines on your network (--allow-host, --cert, --key): see docs/self-hosting.md
  vo-studio list [video]          the project's videos, their scenes and lengths
  vo-studio check [video]         is each video's staging in step with its script? is anything missing?
  vo-studio sync [video]          re-time staging after a script changed outside the editor
  vo-studio render <video>        render the video (preview); --master for the publish render; --scene <id> for one scene
  vo-studio storyboard <video>    one page with a still per cue, for review
  vo-studio export <video> [id]   subtitles and other data (ids: vo-studio export --list)
  vo-studio vo <video>            make every take again with the current sound settings
  vo-studio specimens             render every library doc to out/specimens
  vo-studio library add <pack>    copy a pack of layouts into the project (core, or a plugin's name)
  vo-studio plugins               the project's plugins and what each adds
  vo-studio aligner [install]     is the aligner installed? install installs it (about 7.5 GB)
  vo-studio <plugin> <command>    a plugin's own command
  vo-studio --version             this vo-studio's version

  --project <dir>               the project folder, when it isn't the current one
`;

/** Run a Node script of this package under tsx, in this package's folder, for the project. */
const run = (script, args, extraEnv = {}) =>
  new Promise((done) => {
    const child = spawn(process.execPath, ['--import', TSX, '--import', HOOKS, isAbsolute(script) ? script : join(PKG, script), ...args], {
      cwd: PKG,
      stdio: 'inherit',
      // Node keeps what it compiled of each module (Remotion, webpack, this package's code) beside webpack's cache, so
      // the next command starts 0.05 to 0.1 s sooner. NODE_DISABLE_COMPILE_CACHE turns it off.
      env: { NODE_COMPILE_CACHE: join(PKG, 'node_modules/.cache/node-compile-cache'), ...process.env, VO_STUDIO_PKG: PKG, VO_STUDIO_PROJECT: project, VO_STUDIO_CWD: process.cwd(), ...extraEnv },
    });
    for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
    child.on('exit', (code, signal) => done(code ?? (signal ? 1 : 0)));
  });

/**
 * A command that works on a project needs one: a folder with a config, documents or scripts (a project with no config
 * runs on the defaults). Without this, an editor started in the wrong folder makes its videos there.
 */
const needsProject = () => {
  if (!existsSync(project)) {
    console.error(`vo-studio: no such folder: ${project}`);
    process.exit(2);
  }
  const marks = ['vo-studio.config.ts', 'vo-studio.config.tsx', 'vo-studio.config.mts', 'vo-studio.config.js', 'vo-studio.config.mjs', 'content', 'scripts'];
  if (marks.some((m) => existsSync(join(project, m)))) return;
  console.error(`vo-studio: ${project} is not a VO Studio project (it has no vo-studio.config.ts, content/ or scripts/).
cd into your project or name it with --project <dir>, or start one with: vo-studio init <dir>`);
  process.exit(2);
};

/** Every value of a flag, given as `--name value` or `--name=value`, as many times as it is given. */
const values = (args, name) => {
  const out = [];
  for (let i; (i = args.findIndex((x) => x === name || x.startsWith(`${name}=`))) >= 0; ) {
    const joined = args[i] !== name;
    const v = joined ? args[i].slice(name.length + 1) : args[i + 1];
    if (!v || (!joined && v.startsWith('-'))) usage(`${name} needs a value`);
    out.push(v);
    args.splice(i, joined ? 1 : 2);
  }
  return out;
};
const flag = (args, name) => {
  const v = values(args, name);
  if (v.length > 1) usage(`${name} is given more than once`);
  return v[0];
};
/** Every value of a flag given more than once, each of which may be a comma-separated list. */
const flags = (args, name) => values(args, name).flatMap((v) => v.split(',').map((x) => x.trim()).filter(Boolean));
/** `--host` (every address), `--host <address>` or `--host=<address>`: 'true' for every address, or the address. */
const hostFlag = (args) => {
  const i = args.findIndex((x) => x === '--host' || x.startsWith('--host='));
  if (i < 0) return undefined;
  if (args[i].startsWith('--host=')) return args.splice(i, 1)[0].slice('--host='.length) || 'true';
  const next = args[i + 1];
  if (next !== undefined && !next.startsWith('-')) return args.splice(i, 2)[1];
  args.splice(i, 1);
  return 'true';
};
const usage = (problem) => {
  console.error(`vo-studio: ${problem}`);
  process.exit(2);
};
const has = (args, name) => {
  const i = args.indexOf(name);
  if (i < 0) return false;
  args.splice(i, 1);
  return true;
};

// A command's --help is this list: `init --help` made a project in the folder, and `editor --help` printed Vite's.
const BUILT_IN = ['init', 'editor', 'list', 'check', 'sync', 'render', 'storyboard', 'export', 'vo', 'specimens', 'library', 'plugins', 'aligner'];
if (BUILT_IN.includes(cmd) && rest.some((a) => a === '--help' || a === '-h')) {
  console.log(HELP);
  process.exit(0);
}

let code = 0;
switch (cmd) {
  case undefined:
  case 'help':
  case '--help':
  case '-h':
    console.log(HELP);
    break;
  case 'version':
  case '--version':
  case '-v':
    console.log(req('./package.json').version);
    break;
  case 'init':
    code = await run('scripts/init.ts', rest, { VO_STUDIO_PROJECT: resolve(rest.find((a) => !a.startsWith('--')) ?? project) });
    break;
  case 'editor': {
    needsProject();
    const args = [...rest];
    // The flags, or the environment variables they set (docs/configuration.md), which the port check goes by too.
    const portFlag = flag(args, '--port');
    const port = portFlag ?? (process.env.VO_STUDIO_PORT || undefined);
    if (port !== undefined && !(/^\d+$/.test(port) && +port >= 1 && +port <= 65535))
      usage(`${portFlag === undefined ? 'VO_STUDIO_PORT' : '--port'} is "${port}": a port is a number from 1 to 65535`);
    const locked = has(args, '--locked') || process.env.VO_STUDIO_LOCKED === '1';
    // On the network: see docs/self-hosting.md. The names it answers to beyond localhost, and https.
    const host = hostFlag(args);
    if (hostFlag(args) !== undefined) usage('--host is given more than once');
    const allow = flags(args, '--allow-host');
    const cert = flag(args, '--cert');
    const key = flag(args, '--key');
    if (!cert !== !key) usage('--cert and --key go together: a certificate and its private key');
    for (const f of [cert, key]) if (f && !existsSync(resolve(f))) usage(`no such file: ${f}`);
    if (cert) {
      // Vite reads both as PEM, and a key that isn't the certificate's fails only once a browser connects.
      const [pem, keyPem] = [cert, key].map((f) => readFileSync(resolve(f)));
      let x509, pk;
      try {
        if (!pem.toString('latin1').includes('-----BEGIN CERTIFICATE-----')) throw 0;
        x509 = new X509Certificate(pem);
      } catch {
        usage(`--cert ${cert} is not a certificate (a PEM file)`);
      }
      try {
        pk = createPrivateKey(keyPem);
      } catch {
        usage(`--key ${key} is not a private key (a PEM file without a passphrase)`);
      }
      if (!x509.checkPrivateKey(pk)) usage(`--key ${key} is not the private key of --cert ${cert}`);
    }
    // --open goes on to Vite, which opens a browser tab. Anything else went there too, and Vite threw its own stack trace
    // for a mistyped flag, or served another folder.
    const open = has(args, '--open');
    if (args.length) usage(`unknown flag ${args.join(' ')}: vo-studio editor [--port n] [--locked] [--host [address]] [--allow-host name] [--cert file --key file] [--open]`);
    if (open) args.push('--open');
    // `--host 127.0.0.1` is still this machine only: for a proxy on it (docs/self-hosting.md).
    if (host && !['localhost', '127.0.0.1', '::1', '[::1]'].includes(host.toLowerCase())) {
      const where = `port ${port ?? (locked ? 5181 : 5180)}`;
      console.log(`The editor is open to your network. Anyone who can reach this machine on ${where} can read and change this project,
record and delete takes, render and commit. Use it on a network you trust; see docs/self-hosting.md.${cert ? '' : `
Over http, other machines can edit and upload takes but not record: a browser allows the microphone only over https
or on localhost. --cert and --key serve https.`}
`);
    }
    // A port in use is most often an editor already running: say so, rather than Vite's stack trace.
    const listenPort = Number(port ?? (locked ? 5181 : 5180));
    const free = await new Promise((done) => {
      const probe = createServer()
        .once('error', (e) => done(e.code !== 'EADDRINUSE'))
        .once('listening', () => probe.close(() => done(true)));
      probe.listen(listenPort, host === 'true' ? undefined : (host ?? 'localhost').replace(/^\[(.*)\]$/, '$1'));
    });
    if (!free) {
      console.error(`vo-studio: port ${listenPort} is in use. Is the editor already running? Open http://localhost:${listenPort}, or start this one with --port ${listenPort + 2}.`);
      process.exit(1);
    }
    // The editor runs without ffmpeg, but a take can't be saved nor a video rendered: said now, not at the first recording.
    if (spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).error)
      console.warn('vo-studio: ffmpeg is not on the PATH. The editor opens, but saving a take and rendering need it: see docs/quick-start.md.');
    // Without git it can't tell an approved line from an uncommitted one, so every line it didn't write is kept.
    if (locked && spawnSync('git', ['--version'], { stdio: 'ignore' }).error)
      console.warn('vo-studio: git is not on the PATH. The locked editor needs it to know which lines are approved: until it can run git, it changes only lines it wrote itself.');
    // Stopped (Ctrl+C, or SIGTERM from a service manager such as systemd) is how the editor ends, not a failure.
    let stopped = false;
    for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => (stopped = true));
    // VITE_CONFIG_NATIVE_IGNORE_WARNING: Vite's note on the package's own config file is for this package's
    // maintainers, not for the person starting the editor.
    // An installed copy serves React's production build: about half the work a frame while the video plays. A git
    // checkout is someone working on the editor, who keeps hot reload and React's checks, as does VO_STUDIO_DEV=1. A
    // NODE_ENV of their own is theirs.
    const dev = existsSync(join(PKG, '.git')) || process.env.VO_STUDIO_DEV === '1';
    code = await run(VITE, ['--config', join(PKG, 'editor/vite.config.ts'), ...args], {
      VITE_CONFIG_NATIVE_IGNORE_WARNING: 'true',
      ...(dev || process.env.NODE_ENV ? {} : { NODE_ENV: 'production' }),
      ...(port ? { VO_STUDIO_PORT: port } : {}),
      ...(locked ? { VO_STUDIO_LOCKED: '1' } : {}),
      ...(host ? { VO_STUDIO_HOST: host } : {}),
      ...(allow.length ? { VO_STUDIO_ALLOWED_HOSTS: allow.join(',') } : {}),
      ...(cert ? { VO_STUDIO_CERT: resolve(cert), VO_STUDIO_KEY: resolve(key) } : {}),
    });
    if (stopped) code = 0;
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
  case 'aligner':
    code = await run('scripts/aligner.ts', rest);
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
