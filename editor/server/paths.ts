import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { onInstall, projectConfig } from '../../src/plugin/registry';

/**
 * Where things are. Two roots:
 *
 *   PKG      this package: the editor's own code, the Remotion entry, the aligner.
 *   PROJECT  the project being edited: the folder with `vo-studio.config.ts`. `VO_STUDIO_PROJECT`, else where the
 *            command was run.
 *
 * A project keeps its scripts in `scripts/` (or wherever its config says), staging in `content/videos/`, the library in
 * `content/library/`, what videos draw from in `public/`, and renders in `out/`.
 */
// `VO_STUDIO_PKG` first: the launcher and the server name the package for the scripts they start, and the tests name a
// stand-in for it.
export const PKG = process.env.VO_STUDIO_PKG ? resolve(process.env.VO_STUDIO_PKG) : resolve(dirname(fileURLToPath(import.meta.url)), '../..');
// Through any link, as git names it: a project reached by a link (or by /tmp on macOS, really /private/tmp) had every
// path in the repository read as ../../link/…, so Commit… found nothing to commit, and staging named its script so.
const named = resolve(process.env.VO_STUDIO_PROJECT || process.cwd());
export const PROJECT = existsSync(named) ? realpathSync(named) : named;

/** The git work tree the project is in, or null when it is in none: approvals and Commit need one. */
export const GIT_ROOT: string | null = (() => {
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: existsSync(PROJECT) ? PROJECT : process.cwd(), encoding: 'utf8' });
  const top = r.status === 0 ? r.stdout.trim() : '';
  return top ? realpathSync(top) : null;
})();

/**
 * What paths kept in documents and given to git are relative to: the git work tree when there is one (the project may
 * be a folder of a bigger repository), else the project.
 */
export const REPO = GIT_ROOT ?? PROJECT;
export const CONTENT = join(PROJECT, 'content');
export const LESSONS_DIR = join(CONTENT, 'videos');
export const LIBRARY_DIR = join(CONTENT, 'library');
export const PUBLIC = join(PROJECT, 'public');
export const OUT = join(PROJECT, 'out');
/** The aligner's folder: this package's, or one named by `VO_STUDIO_ALIGNER` (a copy kept outside `node_modules`, so its multi-GB environment survives a reinstall). */
export const ALIGNER = process.env.VO_STUDIO_ALIGNER ? resolve(process.env.VO_STUDIO_ALIGNER) : join(PKG, 'aligner');
/**
 * The aligner's Python environment, several GB, made by `vo-studio aligner install`. The package's aligner keeps it in
 * the user's cache folder, not in the package: a reinstall of the package leaves it in place, and every project shares
 * it. A folder named by `VO_STUDIO_ALIGNER` keeps its own, in its `.venv`, as uv would.
 */
export const ALIGNER_ENV = process.env.VO_STUDIO_ALIGNER
  ? join(ALIGNER, '.venv')
  : join(process.env.XDG_CACHE_HOME && isAbsolute(process.env.XDG_CACHE_HOME) ? process.env.XDG_CACHE_HOME : join(homedir(), '.cache'), 'vo-studio', 'aligner');
/** What a `uv` run needs in its environment to use that one. */
export const ALIGNER_UV_ENV = { UV_PROJECT_ENVIRONMENT: ALIGNER_ENV };
/** Installed means the environment is made (several GB, never done on a click). */
export const alignerInstalled = () =>
  existsSync(join(ALIGNER, 'align.py')) && (existsSync(join(ALIGNER_ENV, 'bin', 'python')) || existsSync(join(ALIGNER_ENV, 'Scripts', 'python.exe')));
const pkgRequire = createRequire(join(PKG, 'package.json'));
/** tsx's loader (to run a script of this package as TypeScript), by file: a child process's folder isn't this one. */
export const TSX = pathToFileURL(join(dirname(pkgRequire.resolve('tsx/package.json')), 'dist/loader.mjs')).href;
/** The flags that run one of this package's scripts as TypeScript, resolving a project's imports as bin/hooks.mjs does. */
export const NODE_TS = ['--import', TSX, '--import', pathToFileURL(join(PKG, 'bin/hooks.mjs')).href];

/** The project's config file, if it has one. */
export const CONFIG_FILE = ['vo-studio.config.ts', 'vo-studio.config.tsx', 'vo-studio.config.mts', 'vo-studio.config.js', 'vo-studio.config.mjs'].map((f) => join(PROJECT, f)).find((f) => existsSync(f)) ?? null;

/** The scripts folder and which of its files are scripts: set from the project's config once it is loaded (`configurePaths`). */
export let SCRIPTS_DIR = join(PROJECT, 'scripts');
let scriptPattern = /\.md$/i;

/** Take the project's config: where its scripts are, and which files there are scripts. */
export const configurePaths = (config: { scripts?: string; scriptPattern?: string }) => {
  SCRIPTS_DIR = resolve(PROJECT, config.scripts ?? 'scripts');
  scriptPattern = config.scriptPattern ? new RegExp(config.scriptPattern, 'i') : /\.md$/i;
};

// Every copy of this module follows the project once it is installed, however the copy was loaded.
onInstall(() => configurePaths(projectConfig() as { scripts?: string; scriptPattern?: string }));

/** Whether a file name in the scripts folder is a script. A README, and a file whose name starts with `_` or `.`, never is. */
export const isScriptName = (name: string) => scriptPattern.test(name) && !/^[_.]/.test(name) && !/^readme\.md$/i.test(name);

export const repoRel = (abs: string) => relative(REPO, abs);
export const fromRepo = (rel: string) => join(REPO, rel);
/** A path as a message shows it: from the project folder. */
export const projectRel = (abs: string) => relative(PROJECT, abs) || '.';

/** Write via a temp file and rename, so a crash never leaves half a file. */
export const writeAtomic = (file: string, data: string | Buffer) => {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, data);
  renameSync(tmp, file);
};

/** How JSON is written: two-space, literal Unicode, trailing newline. */
export const jsonText = (data: unknown) => JSON.stringify(data, null, 2) + '\n';
export const writeJson = (file: string, data: unknown) => writeAtomic(file, jsonText(data));

export const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;

export const listJson = (dir: string): string[] =>
  existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => join(dir, f)) : [];

/**
 * Every script under the scripts folder: the files `isScriptName` takes, in any folder but one whose name starts with
 * `_` or `.` (an archive, a tool's own). A save elsewhere (another editor) can take a file or folder away while this
 * reads: it is skipped, not an error.
 */
export const findScripts = (dir = SCRIPTS_DIR): string[] => {
  const out: string[] = [];
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return out;
    throw e;
  }
  for (const name of names) {
    // A save in flight (`writeAtomic`'s temp file, about to be renamed over its script) is no script.
    if (/\.tmp-\d+$/.test(name)) continue;
    const p = join(dir, name);
    const st = statSync(p, { throwIfNoEntry: false });
    if (!st) continue;
    if (st.isDirectory()) {
      if (skippedDir(name)) continue;
      out.push(...findScripts(p));
    } else if (isScriptName(name)) out.push(p);
  }
  return out.sort();
};

/** A folder under the scripts folder that is never looked in: an archive (`_old`), a tool's own (`.obsidian`), installed packages. */
export const skippedDir = (name: string) => name.startsWith('_') || name.startsWith('.') || name === 'node_modules';

/** A path inside `base`, or null if `rel` tries to climb out. */
export const inside = (base: string, rel: string): string | null => {
  const p = resolve(base, rel);
  return p === base || p.startsWith(base + sep) ? p : null;
};

/**
 * The folder a new video's script is made in, `rel` under `base` (the scripts folder), or why it can't be. Never
 * outside it: not by a climb, nor through a link in it that leads out (or nowhere), checked on the nearest part of the
 * path already there. Nor where findScripts never looks (an archive `_…`), where the script would be made and never
 * listed.
 */
export const newScriptDir = (base: string, rel: unknown): { dir: string } | { why: string } => {
  const out = { why: `the folder must be under ${projectRel(base)}` };
  const r = rel === undefined ? '' : rel;
  if (typeof r !== 'string' || r.includes('\0')) return out;
  const dir = inside(base, r);
  if (!dir) return out;
  const skipped = relative(base, dir)
    .split('/')
    .find(skippedDir);
  if (skipped) return { why: `a script in ${skipped} is never listed: the editor skips folders whose names start with _ or .` };
  // No scripts folder yet (a new project): nothing in it can lead out.
  if (!existsSync(base)) return { dir };
  // Not there, or under a file (ENOTDIR): its folder, then.
  const has = (p: string) => {
    try {
      return !!lstatSync(p);
    } catch {
      return false;
    }
  };
  let there = dir;
  while (!has(there)) there = dirname(there);
  let real: string;
  try {
    real = realpathSync(there);
  } catch {
    return out;
  }
  const realBase = realpathSync(base);
  if (real !== realBase && !real.startsWith(realBase + '/')) return out;
  if (!statSync(real).isDirectory()) return { why: `${relative(base, there)} is a file, not a folder` };
  return { dir };
};
