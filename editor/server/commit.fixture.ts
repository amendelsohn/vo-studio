// What the commit tests (editor/server/commit*.test.ts) share: scratch git repositories, each holding a project in one
// of its folders, with the editor API from a copy of this code beside it, and the calls the dialog makes. Tests only.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { scratchDir } from './test-scratch';

export const HERE = dirname(fileURLToPath(import.meta.url));
const CODE = process.env.VO_STUDIO_TEST_CODE ?? join(HERE, '../..');
/** The project's folder in the repository: the paths git and the dialog go by are from the repository, so they start with it. */
export const R = 'video';
export const LIB = `${R}/content/library`;
const H = { 'X-Vo-Studio-Editor': '1', 'Content-Type': 'application/json' };
export const AI = 'Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>';
export const TAG = '[NEW VO: not approved]';
/** The folder under public/ of the project's asset library, whose downloads a commit prunes. */
export const PICS = `${R}/public/pics`;

// The project tracks approvals, and has a plugin whose server half keeps an asset library with a simple manifest.
const CONFIG = `export default {
  review: { approvals: true },
  plugins: [{ name: 'pics', server: './plugins/pics.server.mjs' }],
};
`;
const PICS_SERVER = `export default {
  assets: { 'pics.pic': { ensure: async (id) => ({ key: id, entry: { file: id, name: id }, created: false }), manifest: { dir: 'pics' } } },
};
`;

type Line = { text: string; scene?: string; sceneId?: string; draft?: 'moved' | 'tag'; marker?: string };
type LibFile = { path: string; name: string; kind?: string; unused?: true };
export type Status = {
  files: string[];
  hashes: Record<string, string | null>;
  library: LibFile[];
  sound: string | null;
  soundTakes: number;
  unusedAssets: { file: string }[];
  becomeYours: Line[];
  branch: string | null;
  blocked: string | null;
};
/** A route's answer. `error` is there only when it refused, but typed as always so it can be an assert's message. */
export type Reply = { status: number; error: string; [k: string]: unknown };

export const nul = (s: string) => s.split('\0').filter(Boolean);

/**
 * A scratch repository with a project in its folder `R`, and beside the repository (out of git's sight) a copy of this
 * code, whose editor API serves that project: a copy takes its project when it is first imported, so each repository
 * here has its own.
 */
export const scratch = (name: string) => {
  const dir = scratchDir(name);
  const root = join(dir.dir, 'repo');
  const code = join(dir.dir, 'code');
  mkdirSync(root);
  const run = (...args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  const git = (...args: string[]) => {
    const r = run(...args);
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}${r.stdout}`);
    return r.stdout.trim();
  };
  const write = (rel: string, data: unknown) => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), typeof data === 'string' || Buffer.isBuffer(data) ? data : `${JSON.stringify(data, null, 2)}\n`);
  };
  const servers: Server[] = [];
  return {
    root,
    /** The project's folder. */
    project: join(root, R),
    /** The copy of the code that serves it. */
    code,
    run,
    git,
    write,
    read: (rel: string) => readFileSync(join(root, rel), 'utf8'),
    /** The code copied beside it, the project's config and its plugin, and an empty repo, its author's commits signed by no one. */
    init(ignore: string[] = []) {
      for (const d of ['editor', 'src']) cpSync(join(CODE, d), join(code, d), { recursive: true });
      symlinkSync(join(HERE, '../../node_modules'), join(code, 'node_modules'));
      // As this package says: its files are ES modules. Without it a second copy of a module, loaded by a query, is read as CommonJS.
      writeFileSync(join(code, 'package.json'), '{ "type": "module" }\n');
      write('.gitignore', [`${R}/out/`, ...ignore, ''].join('\n'));
      write(`${R}/vo-studio.config.ts`, CONFIG);
      write(`${R}/plugins/pics.server.mjs`, PICS_SERVER);
      write(`${PICS}/manifest.json`, '[]\n');
      git('init', '-q', '-b', 'main');
      git('config', 'user.name', 'Author');
      git('config', 'user.email', 'author@example.com');
      git('config', 'commit.gpgsign', 'false');
    },
    /** The editor API (`module`: api.ts, or approvals.ts to call it), loaded for this project with `env` set; served, its URL. */
    async load<T>(module: string, more: Record<string, string> = {}, query = ''): Promise<T> {
      const env: Record<string, string> = { VO_STUDIO_PROJECT: join(root, R), ...more };
      const was = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
      Object.assign(process.env, env);
      try {
        return (await import(`${pathToFileURL(join(code, 'editor/server')).href}/${module}${query}`)) as T;
      } finally {
        for (const [k, v] of Object.entries(was)) v === undefined ? delete process.env[k] : (process.env[k] = v);
      }
    },
    async serve(env: Record<string, string>, query = '') {
      const { handle } = await this.load<{ handle: (q: unknown, r: unknown) => Promise<boolean> }>('api.ts', env, query);
      // A handler that fails outside its own error handling answers with why, so a test says so instead of waiting.
      const failed = (e: unknown) => ((r: { statusCode: number; end: (s: string) => void }) => ((r.statusCode = 500), r.end(JSON.stringify({ error: `the handler failed: ${(e as Error).stack ?? e}` }))));
      const srv = createServer((q, r) => void handle(q, r).then((ok: boolean) => ok || ((r.statusCode = 404), r.end()), (e: unknown) => failed(e)(r)));
      await new Promise<void>((done) => srv.listen(0, '127.0.0.1', done));
      servers.push(srv);
      return `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
    },
    close() {
      for (const s of servers) s.close();
      dir.remove();
    },
    committed: () => nul(run('show', '--name-only', '--no-renames', '-z', '--format=', 'HEAD').stdout).sort(),
    staged: () => nul(run('diff', '--cached', '--name-only', '--no-renames', '-z').stdout).sort(),
    changed: () => nul(run('status', '--porcelain', '-z', '--untracked-files=all', '--no-renames').stdout).map((l) => l.slice(3)).sort(),
  };
};

export const call = async (url: string, method: string, path: string, body?: unknown): Promise<Reply> => {
  const r = await fetch(`${url}${path}`, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
};
/** What the dialog shows; `keep`: unused downloads the page still holds. */
export const statusOf = async (url: string, lesson: string, keep: string[] = []) =>
  (await call(url, 'GET', `/api/status/${lesson}${keep.length ? `?keep=${keep.join(',')}` : ''}`)) as unknown as Status;
/** Commit as the editor does: sending back what the dialog showed (`st`, or what it shows now). */
export const commitOf = async (url: string, lesson: string, drop: string[] = [], st?: Status) => {
  const seen = st ?? (await statusOf(url, lesson));
  return call(url, 'POST', `/api/commit/${lesson}`, { message: `content(${lesson}): edit in VO Studio`, drop, seen: { files: seen.hashes, lines: seen.becomeYours } });
};

/* ------------------------------------------------- a video's VO, an author's and an agent's commits */

// A script's name with a space and a letter outside ASCII in it: git quotes such a path unless it is asked not to.
export const DIR = `${R}/scripts/S1`;
export const SCRIPT = `${DIR}/T1 Test Vidéo.md`;
export const RENAMED = `${DIR}/T1 Renamed Vidéo.md`;
export const SIDECAR = `${R}/content/videos/T1.json`;
export const OWNER_LINE = 'Author line one, their words.';
export const AI_LINE = 'AI draft line, committed with a trailer.';
export const SCRIPT_V1 = `# T1 Test Vidéo

**Status:** draft

---

## S1 · Opening %%scene:opening%%

${OWNER_LINE}

## S2 · Middle %%scene:middle%%

Second author paragraph here.
`;
export const SCRIPT_V2 = SCRIPT_V1.replace('Second author paragraph here.\n', `Second author paragraph here.\n\n${AI_LINE}\n`);
export const sidecar = (n: number) => ({ version: 1, id: 'T1', title: 'T1', script: SCRIPT, scenes: { opening: { title: `S1 · Opening ${n}`, elements: [] } } });
export const comp = (id: string, name: string) => ({ version: 1, id, kind: 'component', name, size: { w: 600, h: 600 }, cues: [], params: [], elements: [] });
