// Commit… as the server does it, on scratch git repositories, each holding a project in one of its folders, with the
// editor API from a copy of this code beside it, served unlocked (and locked, for an agent's saves). What the dialog
// lists: every file the commit takes, the library's marked when the video places none of it, and every VO line that
// becomes the author's, with an AI draft's words and a reviewed marker's sign-off marked. What a commit takes: those
// files as the dialog showed them, or nothing (a file written since, a merge or rebase under way, a detached HEAD, a
// failing or hung hook), and never another session's staging. And the repository's index after it: as they left it but
// for the files committed, even when the editor is stopped or killed mid-commit.
// Run: node scripts/test.mjs editor/server/commit.test
// VO_STUDIO_TEST_CODE=<dir> copies the code from another checkout.
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { scratchDir } from './test-scratch';

const HERE = dirname(fileURLToPath(import.meta.url));
const CODE = process.env.VO_STUDIO_TEST_CODE ?? join(HERE, '../..');
/** The project's folder in the repository: the paths git and the dialog go by are from the repository, so they start with it. */
const R = 'video';
const LIB = `${R}/content/library`;
const H = { 'X-Vo-Studio-Editor': '1', 'Content-Type': 'application/json' };
const AI = 'Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>';
const TAG = '[NEW VO: not approved]';
/** The folder under public/ of the project's asset library, whose downloads a commit prunes. */
const PICS = `${R}/public/pics`;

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
type Status = {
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
type Reply = { status: number; error: string; [k: string]: unknown };

const nul = (s: string) => s.split('\0').filter(Boolean);

/**
 * A scratch repository with a project in its folder `R`, and beside the repository (out of git's sight) a copy of this
 * code, whose editor API serves that project: a copy takes its project when it is first imported, so each repository
 * here has its own.
 */
const scratch = (name: string) => {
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

const call = async (url: string, method: string, path: string, body?: unknown): Promise<Reply> => {
  const r = await fetch(`${url}${path}`, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
};
/** What the dialog shows; `keep`: unused downloads the page still holds. */
const statusOf = async (url: string, lesson: string, keep: string[] = []) =>
  (await call(url, 'GET', `/api/status/${lesson}${keep.length ? `?keep=${keep.join(',')}` : ''}`)) as unknown as Status;
/** Commit as the editor does: sending back what the dialog showed (`st`, or what it shows now). */
const commitOf = async (url: string, lesson: string, drop: string[] = [], st?: Status) => {
  const seen = st ?? (await statusOf(url, lesson));
  return call(url, 'POST', `/api/commit/${lesson}`, { message: `content(${lesson}): edit in VO Studio`, drop, seen: { files: seen.hashes, lines: seen.becomeYours } });
};

/* ------------------------------------------------- a video's VO, an author's and an agent's commits */

// A script's name with a space and a letter outside ASCII in it: git quotes such a path unless it is asked not to.
const DIR = `${R}/scripts/S1`;
const SCRIPT = `${DIR}/T1 Test Vidéo.md`;
const RENAMED = `${DIR}/T1 Renamed Vidéo.md`;
const SIDECAR = `${R}/content/videos/T1.json`;
const OWNER_LINE = 'Author line one, their words.';
const AI_LINE = 'AI draft line, committed with a trailer.';
const SCRIPT_V1 = `# T1 Test Vidéo

**Status:** draft

---

## S1 · Opening %%scene:opening%%

${OWNER_LINE}

## S2 · Middle %%scene:middle%%

Second author paragraph here.
`;
const SCRIPT_V2 = SCRIPT_V1.replace('Second author paragraph here.\n', `Second author paragraph here.\n\n${AI_LINE}\n`);
const sidecar = (n: number) => ({ version: 1, id: 'T1', title: 'T1', script: SCRIPT, scenes: { opening: { title: `S1 · Opening ${n}`, elements: [] } } });
const comp = (id: string, name: string) => ({ version: 1, id, kind: 'component', name, size: { w: 600, h: 600 }, cues: [], params: [], elements: [] });

describe('one video, written by the author and an agent', () => {
  const repo = scratch('commit');
  const { git, run, write, read } = repo;
  let url = '';
  let lockedUrl = '';
  let base = '';
  let ap: { lineStatus: (file: string, text: string) => Map<number, string> };

  before(async () => {
    repo.init([`${R}/public/vo/*/takes/`]);
    write(`${LIB}/components/cp-a.json`, comp('cp-a', 'A'));
    write(SIDECAR, sidecar(0));
    write(SCRIPT, SCRIPT_V1);
    write('docs/notes.md', 'notes v1\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'author: start');
    write(SCRIPT, SCRIPT_V2);
    git('commit', '-q', '-am', 'agent: a draft line', '-m', AI);
    base = git('rev-parse', 'HEAD');
    url = await repo.serve({ VO_STUDIO_LOCKED: '0' });
    lockedUrl = await repo.serve({ VO_STUDIO_LOCKED: '1' }, '?locked');
    ap = await repo.load('approvals.ts');
  });

  after(() => repo.close());

  beforeEach(() => {
    for (const a of [['merge', '--abort'], ['rebase', '--abort'], ['cherry-pick', '--abort']]) run(...a);
    rmSync(join(repo.root, '.git/index.lock'), { force: true });
    rmSync(join(repo.root, '.git/hooks/pre-commit'), { force: true });
    run('checkout', '-q', '-f', 'main');
    git('reset', '-q', '--hard', base);
    git('clean', '-qfd');
    rmSync(join(repo.root, R, 'public/vo'), { recursive: true, force: true });
    for (const b of git('branch', '--format=%(refname:short)').split('\n')) if (b && b !== 'main') git('branch', '-q', '-D', b);
  });

  const status = (keep: string[] = []) => statusOf(url, 'T1', keep);
  const commit = (drop: string[] = [], st?: Status) => commitOf(url, 'T1', drop, st);
  const texts = (st: Status) => st.becomeYours.map((l) => l.text);
  /** A save from the locked (agent) editor: the whole script as its text. */
  const lockedSave = async (text: string) => {
    const baseHash = createHash('sha1').update(read(SCRIPT)).digest('hex');
    return call(lockedUrl, 'PUT', '/api/lesson/T1', { script: { preamble: text, sections: [], noPreamble: false }, baseHash });
  };
  /** Approval of the `nth` line containing `needle` in the working-tree script `rel`, as the editor computes it. */
  const lineOf = (rel: string, needle: string, nth = 0) => {
    const text = read(rel);
    const n = text.split('\n').flatMap((l, i) => (l.includes(needle) ? [i + 1] : []))[nth];
    assert.ok(n, `no line with ${needle}`);
    return ap.lineStatus(join(repo.root, rel), text).get(n);
  };

  test("the locked editor doesn't delete a take: the recording is the author's, kept nowhere else", async () => {
    const take = `${R}/public/vo/T1/takes/opening.2026-01-01T00-00-00-000Z.m4a`;
    write(take, 'a take');
    const r = await call(lockedUrl, 'DELETE', '/api/takes/T1/opening/2026-01-01T00-00-00-000Z');
    assert.equal(r.status, 423);
    assert.ok(existsSync(join(repo.root, take)));
  });

  describe('the VO lines that become theirs', () => {
    test('to start with, the AI line is a draft and the author line approved', () => {
      assert.equal(lineOf(SCRIPT, AI_LINE), 'draft');
      assert.equal(lineOf(SCRIPT, OWNER_LINE), 'approved');
    });

    test('a tagged agent line is not listed, and stays a draft once they commit', async () => {
      write(SCRIPT, read(SCRIPT).replace(`${AI_LINE}\n`, `${AI_LINE}\n\n${TAG} Tagged agent line.\n`));
      const st = await status();
      assert.deepEqual(st.becomeYours, []);
      assert.equal((await commit([], st)).status, 200);
      assert.equal(lineOf(SCRIPT, 'Tagged agent line'), 'draft');
    });

    test('a cue put inside the AI draft: not listed, and still a draft once they commit', async () => {
      write(SCRIPT, read(SCRIPT).replace(AI_LINE, AI_LINE.replace('committed', '%%cue:x%%committed')));
      const st = await status();
      assert.deepEqual(st.becomeYours, []);
      assert.equal((await commit([], st)).status, 200);
      assert.equal(lineOf(SCRIPT, 'AI draft line'), 'draft');
    });

    test('an untagged line written straight into the file is listed', async () => {
      write(SCRIPT, read(SCRIPT).replace(`${AI_LINE}\n`, `${AI_LINE}\n\nUntagged agent line.\n`));
      assert.deepEqual((await status()).becomeYours, [{ text: 'Untagged agent line.', scene: 'S2 · Middle', sceneId: 'middle' }]);
    });

    test("each line says its scene's heading and id: two scenes with one heading are told apart, and a heading cleared is empty", async () => {
      const more = `## S2 · Middle %%scene:middle-2%%\n\nA line in a second Middle.\n\n## %%scene:intro%%\n\nA line in the untitled scene.\n`;
      write(SCRIPT, `${read(SCRIPT).replace(`${AI_LINE}\n`, `${AI_LINE}\n\nA new line in the first Middle.\n`)}\n${more}`);
      assert.deepEqual((await status()).becomeYours, [
        { text: 'A new line in the first Middle.', scene: 'S2 · Middle', sceneId: 'middle' },
        { text: 'A line in a second Middle.', scene: 'S2 · Middle', sceneId: 'middle-2' },
        { text: 'A line in the untitled scene.', scene: '', sceneId: 'intro' },
      ]);
    });

    test('a script renamed since the AI commit: the commit records the rename, so the AI draft stays a draft', async () => {
      renameSync(join(repo.root, SCRIPT), join(repo.root, RENAMED));
      const st = await status();
      assert.deepEqual(st.becomeYours, []);
      assert.deepEqual([...st.files].sort(), [RENAMED, SCRIPT]);
      assert.equal(st.hashes[SCRIPT], null, 'the old name, listed as deleted');
      const r = await commit([], st);
      assert.equal(r.status, 200, r.error);
      assert.notEqual(run('cat-file', '-e', `HEAD:${SCRIPT}`).status, 0, 'the old name is still in HEAD');
      assert.equal(lineOf(RENAMED, AI_LINE), 'draft');
      assert.equal(lineOf(RENAMED, OWNER_LINE), 'approved');
    });

    test('a script renamed and rewritten past what git follows: the AI draft is listed, as the commit then makes it theirs', async () => {
      renameSync(join(repo.root, SCRIPT), join(repo.root, RENAMED));
      const more = Array.from({ length: 30 }, (_, i) => `A new line of the author's, number ${i + 1}.`);
      write(RENAMED, `${read(RENAMED)}\n${more.join('\n\n')}\n`);
      const st = await status();
      assert.deepEqual(st.becomeYours[0], { text: AI_LINE, scene: 'S2 · Middle', sceneId: 'middle', draft: 'moved' });
      assert.deepEqual(texts(st).slice(1), more);
      assert.equal((await commit([], st)).status, 200);
      assert.equal(lineOf(RENAMED, AI_LINE), 'approved', 'what the dialog said');
      assert.equal(lineOf(RENAMED, OWNER_LINE), 'approved');
    });

    test('the locked editor copies the AI draft into another scene: the copy stays a draft once they commit', async () => {
      const s = await lockedSave(read(SCRIPT).replace(`${OWNER_LINE}\n`, `${OWNER_LINE}\n\n${AI_LINE}\n`));
      assert.equal(s.scriptStatus, 'written');
      const st = await status();
      assert.deepEqual(st.becomeYours, []);
      assert.equal((await commit([], st)).status, 200);
      assert.equal(lineOf(SCRIPT, 'AI draft line', 0), 'draft', 'the copy in S1');
      assert.equal(lineOf(SCRIPT, 'AI draft line', 1), 'draft', 'the original in S2');
    });

    test('a short AI line (under blame -M10) copied or moved by the locked editor is listed as a Claude draft', async () => {
      write(SCRIPT, read(SCRIPT).replace(`${AI_LINE}\n`, `${AI_LINE}\n\nOnce more.\n`));
      git('commit', '-q', '-am', 'agent: short line', '-m', AI);
      assert.equal(lineOf(SCRIPT, 'Once more.'), 'draft');
      const short = read(SCRIPT);
      await lockedSave(short.replace(`${OWNER_LINE}\n`, `${OWNER_LINE}\n\nOnce more.\n`));
      assert.deepEqual((await status()).becomeYours, [{ text: 'Once more.', scene: 'S1 · Opening', sceneId: 'opening', draft: 'moved' }], 'copied');
      write(SCRIPT, short);
      await lockedSave(short.replace('\nOnce more.\n', '').replace(`${OWNER_LINE}\n`, `${OWNER_LINE}\n\nOnce more.\n`));
      const st = await status();
      assert.deepEqual(st.becomeYours, [{ text: 'Once more.', scene: 'S1 · Opening', sceneId: 'opening', draft: 'moved' }], 'moved');
      // Blame can't follow it, so committed it is theirs, as the dialog said.
      assert.equal((await commit([], st)).status, 200);
      assert.equal(lineOf(SCRIPT, 'Once more.'), 'approved');
    });

    test('a NEW VO tag taken off a Claude draft: listed as one', async () => {
      write(SCRIPT, read(SCRIPT).replace(`${AI_LINE}\n`, `${AI_LINE}\n\n${TAG} Tagged in HEAD.\n`));
      git('commit', '-q', '-am', 'agent: a tagged line', '-m', AI);
      write(SCRIPT, read(SCRIPT).replace(`${TAG} Tagged in HEAD.`, 'Tagged in HEAD.'));
      assert.deepEqual((await status()).becomeYours, [{ text: 'Tagged in HEAD.', scene: 'S2 · Middle', sceneId: 'middle', draft: 'tag' }]);
    });

    test('the locked editor rewords the AI draft: tagged, and a draft once they commit', async () => {
      const s = await lockedSave(read(SCRIPT).replace(AI_LINE, 'AI draft line, reworded by the agent.'));
      assert.equal(s.scriptStatus, 'written');
      assert.equal((await commit()).status, 200);
      assert.equal(lineOf(SCRIPT, 'reworded by the agent'), 'draft');
    });

    test('a reviewed marker added outside the locked editor: the AI lines it signs off are listed, with the marker', async () => {
      write(SCRIPT, `${read(SCRIPT)}\n--- reviewed at 10/11/26\n`);
      assert.equal(lineOf(SCRIPT, AI_LINE), 'approved');
      assert.deepEqual((await status()).becomeYours, [{ text: AI_LINE, scene: 'S2 · Middle', sceneId: 'middle', marker: '--- reviewed at 10/11/26' }]);
    });
  });

  describe('only what the dialog showed', () => {
    test('a line written after they read the dialog: nothing is committed, and they are asked to look again', async () => {
      write(SCRIPT, read(SCRIPT).replace(`${AI_LINE}\n`, `${AI_LINE}\n\nThe author typed this.\n`));
      const st = await status();
      assert.deepEqual(texts(st), ['The author typed this.']);
      // An agent (or another editor, or the locked editor) writes while they read.
      write(SCRIPT, `${read(SCRIPT)}\nAgent line written after the dialog.\n`);
      const r = await commit([], st);
      assert.equal(r.status, 409);
      assert.match(r.error, /changed since you looked: T1 Test Vidéo\.md and the VO lines that become yours; look again/);
      assert.equal(r.committed, false, 'the dialog can say nothing was committed');
      assert.equal(git('rev-parse', 'HEAD'), base);
      assert.deepEqual(repo.staged(), []);
    });

    test('a library doc written after the dialog: nothing is committed', async () => {
      write(SIDECAR, sidecar(1));
      const st = await status();
      write(`${LIB}/components/cp-late.json`, comp('cp-late', 'Late'));
      const r = await commit([], st);
      assert.equal(r.status, 409);
      assert.match(r.error, /cp-late\.json/);
      assert.equal(git('rev-parse', 'HEAD'), base);
    });

    test('a request that says nothing of what the dialog showed is refused', async () => {
      write(SIDECAR, sidecar(1));
      const r = await call(url, 'POST', '/api/commit/T1', { message: 'content(T1): edit', drop: [] });
      assert.equal(r.status, 400);
      assert.equal(git('rev-parse', 'HEAD'), base);
    });

    test('a download a page still holds: listed, with the manifest, and committed', async () => {
      write(`${PICS}/manifest.json`, [{ file: 'zz-pic', ext: 'png', name: 'ZZ Pic' }]);
      write(`${PICS}/zz-pic.png`, Buffer.from('fake png'));
      write(SIDECAR, sidecar(1));
      const st = await status(['zz-pic']);
      assert.deepEqual(st.unusedAssets, []);
      const r = await commit([], st);
      assert.equal(r.status, 200, r.error);
      assert.deepEqual(repo.committed(), [...st.files].sort());
      assert.ok(repo.committed().includes(`${PICS}/zz-pic.png`));
    });

    test('a download nothing holds: not listed, left out and deleted', async () => {
      write(`${PICS}/manifest.json`, [{ file: 'zz-pic', ext: 'png', name: 'ZZ Pic' }]);
      write(`${PICS}/zz-pic.png`, Buffer.from('fake png'));
      write(SIDECAR, sidecar(1));
      const st = await status();
      assert.deepEqual(st.files, [SIDECAR]);
      assert.deepEqual(st.unusedAssets.map((c) => c.file), ['zz-pic']);
      const r = await commit(['zz-pic'], st);
      assert.equal(r.status, 200, r.error);
      assert.deepEqual(repo.committed(), [SIDECAR]);
      assert.ok(!existsSync(join(repo.root, PICS, 'zz-pic.png')));
      assert.deepEqual(repo.changed(), []);
    });

    test('a file another session staged outside the video stays out, and stays staged', async () => {
      write('docs/notes.md', 'notes by another session\n');
      git('add', 'docs/notes.md');
      write(SIDECAR, sidecar(1));
      const r = await commit();
      assert.equal(r.status, 200, r.error);
      assert.equal(r.branch, 'main');
      assert.deepEqual(repo.committed(), [SIDECAR]);
      assert.deepEqual(repo.staged(), ['docs/notes.md']);
    });

    test('a library doc another session staged, left out by them, stays out and staged', async () => {
      write(`${LIB}/components/cp-a.json`, comp('cp-a', 'A by another session'));
      git('add', `${LIB}/components/cp-a.json`);
      write(SIDECAR, sidecar(1));
      const r = await commit([`${LIB}/components/cp-a.json`]);
      assert.equal(r.status, 200, r.error);
      assert.deepEqual(repo.committed(), [SIDECAR]);
      assert.deepEqual(repo.staged(), [`${LIB}/components/cp-a.json`]);
    });

    test("another session's staging in the video's files, its working copy as HEAD has it: not listed, and kept", async () => {
      write(SIDECAR, sidecar(7));
      git('add', SIDECAR);
      write(SIDECAR, sidecar(0));
      const st = await status();
      assert.deepEqual(st.files, []);
      assert.equal((await commit([], st)).status, 409);
      assert.deepEqual(repo.staged(), [SIDECAR]);
    });

    test('a picture dropped and taken off again does not block the commit', async () => {
      write(`${R}/public/images/loose.png`, Buffer.from('fake png'));
      write(SIDECAR, sidecar(1));
      const r = await commit();
      assert.equal(r.status, 200, r.error);
      assert.deepEqual(repo.committed(), [SIDECAR]);
    });

    test('a video whose vo folder holds only takes (gitignored) still commits', async () => {
      write(`${R}/public/vo/T1/takes/opening.2026-10-11T08-00-00-000Z.m4a`, Buffer.from('fake'));
      write(SIDECAR, sidecar(1));
      const r = await commit();
      assert.equal(r.status, 200, r.error);
    });

    test('takes deleted with their folder: listed as deleted, and the deletion committed, alone too', async () => {
      write(`${R}/public/vo/T1/opening.m4a`, Buffer.from('fake take'));
      git('add', '-A');
      git('commit', '-q', '-m', 'author: a take');
      rmSync(join(repo.root, R, 'public/vo/T1'), { recursive: true });
      const st = await status();
      assert.deepEqual(st.files, [`${R}/public/vo/T1/opening.m4a`]);
      assert.equal(st.hashes[`${R}/public/vo/T1/opening.m4a`], null);
      const r = await commit([], st);
      assert.equal(r.status, 200, r.error);
      assert.notEqual(run('cat-file', '-e', `HEAD:${R}/public/vo/T1/opening.m4a`).status, 0, 'the deleted take is still in HEAD');
    });

    test('a library doc another session renamed with git mv: both names listed, and left out, the rename stays out and staged', async () => {
      const [a, b] = [`${LIB}/components/cp-a.json`, `${LIB}/components/cp-b.json`];
      git('mv', a, b);
      write(SIDECAR, sidecar(1));
      const st = await status();
      assert.deepEqual(st.library.map((f) => f.path).sort(), [a, b]);
      assert.equal(st.hashes[a], null);
      const r = await commit([a, b], st);
      assert.equal(r.status, 200, r.error);
      assert.deepEqual(repo.committed(), [SIDECAR]);
      assert.deepEqual(repo.staged(), [a, b]);
    });

    test('a symlink in the library commits, as a symlink', async () => {
      const link = `${LIB}/components/cp-link.json`;
      symlinkSync('cp-a.json', join(repo.root, link));
      write(SIDECAR, sidecar(1));
      const st = await status();
      assert.ok(st.files.includes(link) || st.library.some((f) => f.path === link), 'the symlink is listed');
      const r = await commit([], st);
      assert.equal(r.status, 200, r.error);
      assert.match(git('ls-tree', 'HEAD', '--', link), /^120000 /);
      assert.deepEqual(repo.changed(), []);
    });
  });

  describe('one look, one commit', () => {
    test('the first commit of a new video: every VO line listed, and it commits', async () => {
      const script = `${DIR}/T2 New Vidéo.md`;
      const side = `${R}/content/videos/T2.json`;
      write(script, '# T2 New Vidéo\n\n## S1 · Opening %%scene:opening%%\n\nA brand new line.\n\nAnother new line here.\n');
      write(side, { ...sidecar(0), id: 'T2', title: 'T2', script });
      const st = await statusOf(url, 'T2');
      assert.equal(st.blocked, null);
      assert.deepEqual(texts(st), ['A brand new line.', 'Another new line here.']);
      const r = await commitOf(url, 'T2', [], st);
      assert.equal(r.status, 200, r.error);
      assert.deepEqual(repo.committed(), [script, side].sort());
    });

    test('a download alone (an asset the committed video places, its file downloaded since) commits', async () => {
      write(SIDECAR, { ...sidecar(0), scenes: { opening: { title: 'S1', elements: [{ id: 'c1', type: 'pics.tile', pic: 'zz-pic', x: 0, y: 0, w: 1, h: 1 }] } } });
      git('commit', '-q', '-am', 'author: a picture');
      write(`${PICS}/manifest.json`, [{ file: 'zz-pic', ext: 'png', name: 'ZZ Pic' }]);
      write(`${PICS}/zz-pic.png`, Buffer.from('fake png'));
      const st = await status();
      assert.deepEqual([...st.files].sort(), [`${PICS}/manifest.json`, `${PICS}/zz-pic.png`]);
      const r = await commit([], st);
      assert.equal(r.status, 200, r.error);
      assert.deepEqual(repo.committed(), [...st.files].sort());
    });

    test('a library doc alone commits', async () => {
      write(`${LIB}/components/cp-a.json`, comp('cp-a', 'A restyled'));
      const r = await commit();
      assert.equal(r.status, 200, r.error);
      assert.deepEqual(repo.committed(), [`${LIB}/components/cp-a.json`]);
    });
  });

  describe('when the repo or git says no', () => {
    test('a failing pre-commit hook: they see why, nothing is staged, and the next agent commit takes none of their lines', async () => {
      write('.git/hooks/pre-commit', '#!/bin/sh\necho "hook says no" >&2\nexit 1\n');
      chmodSync(join(repo.root, '.git/hooks/pre-commit'), 0o755);
      write(SCRIPT, read(SCRIPT).replace(`${OWNER_LINE}\n`, `${OWNER_LINE}\nA new line the author typed.\n`));
      write(`${LIB}/components/cp-new.json`, comp('cp-new', 'New'));
      const r = await commit();
      assert.equal(r.status, 500);
      assert.match(r.error, /hook says no/);
      assert.equal(r.committed, false);
      assert.deepEqual(repo.staged(), []);
      rmSync(join(repo.root, '.git/hooks/pre-commit'));
      // Another session commits its own file the usual way: add it, commit with a trailer.
      write('docs/notes.md', 'agent notes\n');
      git('add', 'docs/notes.md');
      git('commit', '-q', '-m', 'agent: notes', '-m', AI);
      assert.deepEqual(repo.committed(), ['docs/notes.md']);
      assert.equal(lineOf(SCRIPT, 'A new line the author typed'), 'uncommitted');
    });

    test("index.lock held: they are told, nothing is staged, and the lock is left to whoever holds it", async () => {
      write('.git/index.lock', '');
      write(SIDECAR, sidecar(1));
      const r = await commit();
      assert.equal(r.status, 500);
      assert.match(r.error, /index\.lock/);
      assert.equal(r.committed, false);
      assert.ok(existsSync(join(repo.root, '.git/index.lock')));
      rmSync(join(repo.root, '.git/index.lock'));
      assert.deepEqual(repo.staged(), []);
      assert.equal(git('rev-parse', 'HEAD'), base);
    });

    test('a merge with the script in conflict: the dialog and the commit refuse, and the conflict stays', async () => {
      git('checkout', '-q', '-b', 'other');
      write(SCRIPT, read(SCRIPT).replace(OWNER_LINE, 'Author line one, theirs.'));
      git('commit', '-q', '-am', 'author: theirs');
      git('checkout', '-q', 'main');
      write(SCRIPT, read(SCRIPT).replace(OWNER_LINE, 'Author line one, ours.'));
      git('commit', '-q', '-am', 'author: ours');
      assert.notEqual(run('merge', '-q', 'other').status, 0);
      const st = await status();
      assert.match(st.blocked ?? '', /a merge is under way/);
      const r = await commit([], st);
      assert.equal(r.status, 409);
      assert.match(r.error, /merge --abort/);
      assert.equal(r.committed, false);
      assert.ok(git('ls-files', '-u', '--', SCRIPT).length > 0, 'the conflicted script was marked resolved');
    });

    test('files left in conflict with no merge under way: the refusal names them, a few and how many more', async () => {
      // A merge whose MERGE_HEAD is gone (a `git merge --abort` gone wrong, a hand-edited .git) leaves unmerged entries.
      const fed = (input: string, ...args: string[]) => {
        const r = spawnSync('git', args, { cwd: repo.root, input, encoding: 'utf8' });
        assert.equal(r.status, 0, r.stderr);
        return r.stdout.trim();
      };
      const names = ['a.md', 'b.md', 'c.md', 'd.md', 'e.md'].map((f) => `docs/notes/${f}`);
      const conflict = (paths: string[]) =>
        fed(paths.flatMap((p) => [1, 2, 3].map((n) => `100644 ${fed(`${p} ${n}\n`, 'hash-object', '-w', '--stdin')} ${n}\t${p}`)).join('\n') + '\n', 'update-index', '--index-info');
      conflict(names.slice(0, 1));
      write(SIDECAR, sidecar(1));
      const st = await status();
      assert.equal(st.blocked, 'a.md is in conflict. Resolve it, then commit.');
      conflict(names.slice(1));
      const r = await commit([], st);
      assert.equal(r.status, 409);
      assert.equal(r.error, "Can't commit: a.md, b.md, c.md and 2 more are in conflict. Resolve them, then commit.");
      assert.equal(r.committed, false);
      assert.equal(git('rev-parse', 'HEAD'), base);
    });

    test('two files in conflict with one name: each named by as much of its path as tells them apart', async () => {
      const fed = (input: string, ...args: string[]) => {
        const r = spawnSync('git', args, { cwd: repo.root, input, encoding: 'utf8' });
        assert.equal(r.status, 0, r.stderr);
        return r.stdout.trim();
      };
      const paths = ['docs/a/notes.md', 'docs/b/notes.md', 'docs/b/other.md'];
      fed(paths.flatMap((p) => [1, 2, 3].map((n) => `100644 ${fed(`${p} ${n}\n`, 'hash-object', '-w', '--stdin')} ${n}\t${p}`)).join('\n') + '\n', 'update-index', '--index-info');
      write(SIDECAR, sidecar(1));
      assert.equal((await status()).blocked, 'a/notes.md, b/notes.md and other.md are in conflict. Resolve them, then commit.');
    });

    test('a rebase stopped part way: refused', async () => {
      git('checkout', '-q', '-b', 'feature');
      write('docs/notes.md', 'notes, feature\n');
      git('commit', '-q', '-am', 'feature notes');
      git('checkout', '-q', 'main');
      write('docs/notes.md', 'notes, main\n');
      git('commit', '-q', '-am', 'main notes');
      git('checkout', '-q', 'feature');
      assert.notEqual(run('rebase', 'main').status, 0);
      write(SIDECAR, sidecar(1));
      const r = await commit();
      assert.equal(r.status, 409);
      assert.match(r.error, /rebase is under way/);
    });

    test('a detached HEAD: refused', async () => {
      git('checkout', '-q', '--detach');
      write(SIDECAR, sidecar(1));
      const r = await commit();
      assert.equal(r.status, 409);
      assert.match(r.error, /detached/);
    });
  });
});

/* ------------------------------------------------------------ the repo's index, and a commit cut short */

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const until = async (what: string, ok: () => boolean, ms = 8000) => {
  for (const t = Date.now(); !ok(); await sleep(50)) if (Date.now() - t > ms) throw new Error(`waited ${ms} ms for ${what}`);
};

/** A scratch repo with the video as its author committed it. */
const committed = (name: string) => {
  const repo = scratch(name);
  repo.init();
  repo.write(`${LIB}/components/cp-a.json`, comp('cp-a', 'A'));
  repo.write(SIDECAR, sidecar(0));
  repo.write(SCRIPT, SCRIPT_V1);
  repo.write('docs/notes.md', 'notes v1\n');
  repo.git('add', '-A');
  repo.git('commit', '-q', '-m', 'author: start');
  return { repo, base: repo.git('rev-parse', 'HEAD') };
};
const hook = (repo: ReturnType<typeof scratch>, name: string, body: string) => {
  repo.write(`.git/hooks/${name}`, `#!/bin/sh\n${body}\n`);
  chmodSync(join(repo.root, '.git/hooks', name), 0o755);
};
/** What a commit leaves in the git dir that it shouldn't: locks, and the editor's temporary indexes and journals. */
const junk = (repo: ReturnType<typeof scratch>) => readdirSync(join(repo.root, '.git')).filter((f) => /vo-studio-|\.lock$/.test(f));
const MANIFEST = `${PICS}/manifest.json`;
const ZZ = { file: 'zz-pic', ext: 'png', name: 'ZZ Pic' };
/** Their edit, and the file of an asset they placed nowhere, which their commit drops. */
const withDownload = (repo: ReturnType<typeof scratch>) => {
  repo.write(SIDECAR, sidecar(1));
  repo.write(MANIFEST, [ZZ]);
  repo.write(`${PICS}/zz-pic.png`, Buffer.from('fake png'));
};
const downloads = (repo: ReturnType<typeof scratch>) => ({
  manifest: (JSON.parse(repo.read(MANIFEST)) as { file: string }[]).map((e) => e.file),
  art: existsSync(join(repo.root, PICS, 'zz-pic.png')),
});
/** How a server exited, or that it is still running 5 s on. */
const stops = (ed: { gone: Promise<unknown> }) => Promise.race([ed.gone, sleep(5000).then(() => 'still running')]);

/** The editor API in a process of its own, which a test stops as Ctrl+C or kill -9 would. */
const APART = `import { createServer } from 'node:http';
// As Vite 8 has it: signal-exit (in its bundle) on SIGINT, SIGTERM and SIGHUP, which acts only when it is the only
// listener, by raising the signal again with none left; and Vite's own SIGTERM listener, which shuts the server down.
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  const l = () => process.listeners(sig).length === 1 && (process.off(sig, l), process.kill(process.pid, sig));
  process.on(sig, l);
}
process.once('SIGTERM', () => (console.log('SHUTTING DOWN'), setTimeout(() => process.exit(0), 300)));
const { handle } = await import('./api.ts');
const srv = createServer((q, r) => void handle(q, r).then((ok: boolean) => ok || ((r.statusCode = 404), r.end())));
srv.listen(0, '127.0.0.1', () => console.log('PORT ' + (srv.address() as { port: number }).port));
`;
const apart: ChildProcess[] = [];
const serveApart = async (repo: ReturnType<typeof scratch>, env: Record<string, string> = {}) => {
  const file = join(repo.code, 'editor/server/serve-apart.mts');
  writeFileSync(file, APART);
  const loader = pathToFileURL(join(HERE, '../../node_modules/tsx/dist/loader.mjs')).href;
  const hooks = pathToFileURL(join(HERE, '../../bin/hooks.mjs')).href;
  const child = spawn(process.execPath, ['--import', loader, '--import', hooks, file], {
    cwd: repo.project,
    env: { ...process.env, VO_STUDIO_PROJECT: repo.project, VO_STUDIO_LOCKED: '0', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  apart.push(child);
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (err += d));
  const gone = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((done) => child.on('exit', (code, signal) => done({ code, signal })));
  await Promise.race([until('the server', () => /PORT \d+/.test(out), 20_000), gone.then(() => Promise.reject(new Error(`the server exited: ${err}`)))]);
  return { url: `http://127.0.0.1:${/PORT (\d+)/.exec(out)?.[1]}`, child, gone, out: () => out };
};

describe("the repo's index, and a commit cut short", () => {
  // A server a failed test left running.
  after(() => apart.forEach((c) => c.exitCode === null && c.signalCode === null && c.kill('SIGKILL')));

  test('a hook that never finishes is stopped after the time limit: they are told why, nothing is committed or staged or left behind', async () => {
    const { repo, base } = committed('commit-hung');
    try {
      const url = await repo.serve({ VO_STUDIO_LOCKED: '0', VO_STUDIO_COMMIT_TIMEOUT_MS: '1500' });
      hook(repo, 'pre-commit', 'sleep 30');
      repo.write(SIDECAR, sidecar(1));
      const r = await commitOf(url, 'T1');
      assert.equal(r.status, 500);
      assert.match(r.error, /git commit was still running after 2 s and was stopped/);
      assert.equal(r.committed, false);
      assert.equal(repo.git('rev-parse', 'HEAD'), base);
      assert.deepEqual(repo.staged(), []);
      assert.deepEqual(junk(repo), []);
      rmSync(join(repo.root, '.git/hooks/pre-commit'));
      assert.equal((await commitOf(url, 'T1')).status, 200);
    } finally {
      repo.close();
    }
  });

  test('a post-commit hook that never finishes is stopped, and their commit, in before it, is theirs: named, and the index caught up', async () => {
    const { repo, base } = committed('commit-hung-post');
    try {
      const url = await repo.serve({ VO_STUDIO_LOCKED: '0', VO_STUDIO_COMMIT_TIMEOUT_MS: '1500' });
      hook(repo, 'post-commit', 'sleep 30');
      repo.write(SIDECAR, sidecar(1));
      const r = await commitOf(url, 'T1');
      assert.equal(r.status, 200, r.error);
      assert.equal(r.sha, repo.git('rev-parse', '--short', 'HEAD'));
      assert.match(String(r.warning), /was stopped .* The commit had gone in before that\./);
      assert.equal(repo.git('rev-parse', 'HEAD~1'), base);
      assert.deepEqual(repo.committed(), [SIDECAR]);
      assert.deepEqual(repo.staged(), []);
      assert.deepEqual(junk(repo), []);
    } finally {
      repo.close();
    }
  });

  test('a post-commit hook hangs and they kill that git from a terminal: their commit, in before it, is theirs, the index caught up and the download dropped', async () => {
    const { repo, base } = committed('commit-killed-after');
    try {
      const url = await repo.serve({ VO_STUDIO_LOCKED: '0' });
      // Stand-in for them killing the hung git (htop, kill): the hook sends its git SIGTERM.
      hook(repo, 'post-commit', 'kill -TERM $PPID\nsleep 1');
      withDownload(repo);
      const r = await commitOf(url, 'T1', ['zz-pic']);
      assert.equal(r.status, 200, r.error);
      assert.equal(r.sha, repo.git('rev-parse', '--short', 'HEAD'));
      assert.equal(repo.git('log', '-1', '--format=%s'), 'content(T1): edit in VO Studio');
      assert.equal(repo.git('rev-parse', 'HEAD~1'), base);
      assert.match(String(r.warning), /^git commit ended by SIGTERM\. The commit had gone in before that\./);
      assert.deepEqual(repo.staged(), []);
      assert.equal(repo.run('diff', '--quiet', 'HEAD', '--', MANIFEST).status, 0, 'the manifest is as committed');
      assert.equal(downloads(repo).art, false);
      assert.deepEqual(junk(repo), []);
    } finally {
      repo.close();
    }
  });

  test("an error after their commit went in (the editor's journal can't be cleared): they are told it went in, not that nothing was, and keeps the warning before it", async () => {
    const { repo, base } = committed('commit-after');
    try {
      const url = await repo.serve({ VO_STUDIO_LOCKED: '0' });
      // The journal turned into a folder, so catching the index up (which writes it) and clearing it up both throw.
      hook(repo, 'post-commit', 'for f in .git/index.vo-studio-journal-*.json; do rm -f "$f"; mkdir "$f"; done');
      repo.write(SIDECAR, sidecar(1));
      const r = await commitOf(url, 'T1');
      assert.equal(r.status, 500);
      assert.equal(r.committed, true, r.error);
      assert.match(String(r.warning), new RegExp(`Run git reset -q -- '${SIDECAR}' first\\.$`), JSON.stringify(r));
      assert.equal(repo.git('rev-parse', 'HEAD~1'), base);
      assert.deepEqual(repo.committed(), [SIDECAR]);
    } finally {
      repo.close();
    }
  });

  test("another session's commit while their hook runs (their lock deleted, as git's message invites): git refuses theirs, and they are told, the downloads as they were", async () => {
    const { repo } = committed('commit-lock-taken');
    try {
      const url = await repo.serve({ VO_STUDIO_LOCKED: '0' });
      // Only the editor's commit, of an index of its own, waits in the hook.
      hook(repo, 'pre-commit', 'case "$GIT_INDEX_FILE" in *vo-studio-commit*) touch .git/hook-ran; sleep 1;; esac');
      withDownload(repo);
      const reply = commitOf(url, 'T1', ['zz-pic']);
      await until('the hook', () => existsSync(join(repo.root, '.git/hook-ran')));
      rmSync(join(repo.root, '.git/index.lock'));
      repo.write('docs/notes.md', 'notes by an agent\n');
      repo.git('add', 'docs/notes.md');
      repo.git('commit', '-q', '-m', 'agent: notes', '-m', AI);
      const agent = repo.git('rev-parse', 'HEAD');
      const r = await reply;
      assert.equal(r.status, 500, JSON.stringify(r));
      assert.match(r.error, /git commit failed/);
      assert.equal(r.committed, false);
      assert.equal(r.sha, undefined);
      assert.equal(repo.git('rev-parse', 'HEAD'), agent);
      assert.deepEqual(downloads(repo), { manifest: ['zz-pic'], art: true });
      assert.deepEqual(junk(repo), []);
    } finally {
      repo.close();
    }
  });

  test("a commit that fails while an agent's download writes the manifest: the manifest keeps what the agent wrote", async () => {
    const { repo } = committed('commit-download-meanwhile');
    try {
      const url = await repo.serve({ VO_STUDIO_LOCKED: '0' });
      hook(repo, 'pre-commit', 'touch .git/hook-ran\nsleep 1\nexit 1');
      withDownload(repo);
      const reply = commitOf(url, 'T1', ['zz-pic']);
      await until('the hook', () => existsSync(join(repo.root, '.git/hook-ran')));
      assert.deepEqual(downloads(repo).manifest, [], 'the commit took the entry out of the manifest');
      repo.write(MANIFEST, [ZZ, { file: 'new-pic', ext: 'png', name: 'New Pic' }]);
      const r = await reply;
      assert.equal(r.status, 500);
      assert.deepEqual(downloads(repo), { manifest: ['zz-pic', 'new-pic'], art: true });
    } finally {
      repo.close();
    }
  });

  test("another session's unstaged change, made in the second the index was written, is still one after their commit", async () => {
    const { repo } = committed('commit-racy');
    // Nothing rewrites the index between the change and the commit, as when the editor's last `git status` came before.
    process.env.GIT_OPTIONAL_LOCKS = '0';
    try {
      const url = await repo.serve({ VO_STUDIO_LOCKED: '0' });
      // Staged, then changed again within the same second at the same size: racily clean, so git reads it to tell.
      for (;;) {
        while (Date.now() % 1000 > 300) await sleep(20);
        repo.write('docs/notes.md', 'aaaa staged\n');
        repo.git('add', 'docs/notes.md');
        repo.write('docs/notes.md', 'bbbb unstag\n');
        const f = statSync(join(repo.root, 'docs/notes.md'));
        const ix = statSync(join(repo.root, '.git/index'));
        if (Math.floor(f.mtimeMs / 1000) === Math.floor(ix.mtimeMs / 1000) && Math.floor(f.ctimeMs / 1000) === Math.floor(ix.mtimeMs / 1000)) break;
      }
      assert.deepEqual(nul(repo.run('diff-files', '--name-only', '-z').stdout), ['docs/notes.md'], 'git sees the change to start with');
      await sleep(1300);
      repo.write(SIDECAR, sidecar(1));
      const r = await commitOf(url, 'T1');
      assert.equal(r.status, 200, r.error);
      assert.deepEqual(repo.committed(), [SIDECAR]);
      assert.equal(repo.git('cat-file', '-p', ':docs/notes.md'), 'aaaa staged');
      assert.deepEqual(nul(repo.run('diff-files', '--name-only', '-z').stdout), ['docs/notes.md']);
    } finally {
      delete process.env.GIT_OPTIONAL_LOCKS;
      repo.close();
    }
  });

  // The editor runs git's maintenance itself after a commit, in the foreground when the repository says so
  // (`git maintenance run --no-detach`, which git has from 2.47): on an older git there is no such run to test.
  const detaches = /--\[no-\]detach/.test(spawnSync('git', ['maintenance', 'run', '-h'], { encoding: 'utf8' }).stderr + spawnSync('git', ['maintenance', 'run', '-h'], { encoding: 'utf8' }).stdout);
  test("git's auto gc after their commit keeps a blob only the repo's index stages", { skip: detaches ? false : 'this git has no `maintenance run --no-detach` (2.47 on)' }, async () => {
    const { repo } = committed('commit-gc');
    try {
      // Two packs of about one size and a limit of one, so the commit's auto maintenance repacks, in the foreground.
      repo.git('repack', '-d', '-q');
      for (let i = 0; i < 14; i++) repo.write(`docs/bulk/f${i}.md`, `bulk ${i}\n`);
      repo.git('add', '-A');
      repo.git('commit', '-q', '-m', 'author: other');
      repo.git('repack', '-d', '-q');
      const packDir = join(repo.root, '.git/objects/pack');
      const packs = readdirSync(packDir).filter((f) => f.endsWith('.pack'));
      assert.equal(packs.length, 2);
      repo.git('config', 'gc.autoPackLimit', '1');
      repo.git('config', 'gc.autoDetach', 'false');
      repo.git('config', 'maintenance.autoDetach', 'false');
      // Staged three weeks ago by another session and never committed, then packed by a gc since.
      repo.write('docs/notes.md', 'staged weeks ago, only in the index\n');
      repo.git('add', 'docs/notes.md');
      const blob = repo.git('rev-parse', ':docs/notes.md');
      repo.git('repack', '-d', '-q');
      const old = new Date(Date.now() - 21 * 86400e3);
      for (const f of readdirSync(packDir)) if (f.endsWith('.pack') && !packs.includes(f)) utimesSync(join(packDir, f), old, old);
      const url = await repo.serve({ VO_STUDIO_LOCKED: '0' });
      repo.write(SIDECAR, sidecar(1));
      const r = await commitOf(url, 'T1');
      assert.equal(r.status, 200, r.error);
      assert.ok(!existsSync(join(packDir, packs[0])), 'auto maintenance repacked');
      assert.equal(repo.run('cat-file', '-e', blob).status, 0, 'the staged blob is still there');
      const c = repo.run('commit', '-q', '-m', 'agent: notes', '-m', AI);
      assert.equal(c.status, 0, c.stderr);
    } finally {
      repo.close();
    }
  });

  describe('hooks', () => {
    const { repo, base } = committed('commit-hooks');
    let url = '';
    before(async () => (url = await repo.serve({ VO_STUDIO_LOCKED: '0', VO_STUDIO_COMMIT_TIMEOUT_MS: '6000' })));
    beforeEach(() => {
      for (const h of ['pre-commit', 'post-commit']) rmSync(join(repo.root, '.git/hooks', h), { force: true });
      repo.git('reset', '-q', '--hard', base);
    });
    after(() => repo.close());

    test('a post-commit hook that leaves a job running: the commit is over, index.lock let go, as soon as git exits', async () => {
      hook(repo, 'post-commit', '(sleep 20) &\nexit 0');
      repo.write(SIDECAR, sidecar(1));
      const st = await statusOf(url, 'T1');
      const t = Date.now();
      const r = await commitOf(url, 'T1', [], st);
      assert.equal(r.status, 200, r.error);
      assert.ok(Date.now() - t < 3000, `the commit took ${Date.now() - t} ms`);
      assert.deepEqual(junk(repo), []);
    });

    test('a post-commit hook that commits again: the flash names their commit, not the one after it', async () => {
      hook(repo, 'post-commit', "git -c core.hooksPath=/dev/null commit -q --allow-empty -m 'hook: after'");
      repo.write(SIDECAR, sidecar(1));
      const r = await commitOf(url, 'T1');
      assert.equal(r.status, 200, r.error);
      assert.equal(repo.git('log', '-1', '--format=%s', 'HEAD'), 'hook: after');
      assert.equal(r.sha, repo.git('rev-parse', '--short', 'HEAD~1'));
      assert.equal(repo.git('log', '-1', '--format=%s', 'HEAD~1'), 'content(T1): edit in VO Studio');
      assert.deepEqual(repo.staged(), []);
    });

    test('another git holding index.lock for a moment is waited for', async () => {
      repo.write('.git/index.lock', '');
      setTimeout(() => rmSync(join(repo.root, '.git/index.lock'), { force: true }), 300);
      repo.write(SIDECAR, sidecar(1));
      const r = await commitOf(url, 'T1');
      assert.equal(r.status, 200, r.error);
      assert.deepEqual(repo.committed(), [SIDECAR]);
    });
  });

  for (const [sig, as] of [
    ['SIGINT', 'Ctrl+C'],
    ['SIGHUP', 'its terminal closed'],
  ] as const) {
    test(`the editor stopped (${as}) while a hook runs: it exits as it would have, with no commit landing after it and nothing left behind`, async () => {
      const { repo, base } = committed(`commit-${sig.toLowerCase()}`);
      try {
        const ed = await serveApart(repo);
        hook(repo, 'pre-commit', 'touch .git/hook-ran\nsleep 2');
        withDownload(repo);
        void commitOf(ed.url, 'T1', ['zz-pic']).catch(() => {});
        await until('the hook', () => existsSync(join(repo.root, '.git/hook-ran')));
        assert.ok(existsSync(join(repo.root, '.git/index.lock')), 'the editor holds index.lock while the hook runs');
        ed.child.kill(sig);
        assert.deepEqual(await stops(ed), { code: null, signal: sig });
        assert.deepEqual(junk(repo), []);
        await sleep(2500);
        assert.equal(repo.git('rev-parse', 'HEAD'), base, 'a commit landed after the editor stopped');
        assert.equal(repo.run('add', 'docs/notes.md').status, 0);
        assert.deepEqual(repo.staged(), []);
        assert.deepEqual(downloads(repo), { manifest: ['zz-pic'], art: true });
      } finally {
        repo.close();
      }
    });
  }

  test("the editor stopped (SIGTERM) while a hook runs: the server's own shutdown goes on, and the commit is settled", async () => {
    const { repo, base } = committed('commit-sigterm');
    try {
      const ed = await serveApart(repo);
      hook(repo, 'pre-commit', 'touch .git/hook-ran\nsleep 2');
      repo.write(SIDECAR, sidecar(1));
      void commitOf(ed.url, 'T1').catch(() => {});
      await until('the hook', () => existsSync(join(repo.root, '.git/hook-ran')));
      ed.child.kill('SIGTERM');
      assert.deepEqual(await stops(ed), { code: 0, signal: null });
      assert.match(ed.out(), /SHUTTING DOWN/);
      assert.deepEqual(junk(repo), []);
      assert.equal(repo.git('rev-parse', 'HEAD'), base);
    } finally {
      repo.close();
    }
  });

  test('the editor killed (kill -9) and its commit landing after: the next editor to start gives the index the committed files', async () => {
    const { repo, base } = committed('commit-kill-landed');
    try {
      const ed = await serveApart(repo);
      hook(repo, 'pre-commit', 'touch .git/hook-ran\nsleep 1');
      // Another session's staging, which the commit leaves as it is.
      repo.write('docs/notes.md', 'notes by another session\n');
      repo.git('add', 'docs/notes.md');
      repo.write(SIDECAR, sidecar(1));
      void commitOf(ed.url, 'T1').catch(() => {});
      await until('the hook', () => existsSync(join(repo.root, '.git/hook-ran')));
      ed.child.kill('SIGKILL');
      await ed.gone;
      await until('the commit', () => repo.git('rev-parse', 'HEAD') !== base);
      assert.ok(existsSync(join(repo.root, '.git/index.lock')), 'the killed editor left its lock');
      // As git left it, the next commit would put the sidecar back as it was.
      assert.deepEqual(repo.staged(), ['docs/notes.md', SIDECAR].sort());
      await repo.serve({ VO_STUDIO_LOCKED: '0' });
      assert.deepEqual(junk(repo), []);
      assert.deepEqual(repo.committed(), [SIDECAR]);
      assert.deepEqual(repo.staged(), ['docs/notes.md']);
      assert.equal(repo.git('cat-file', '-p', ':docs/notes.md'), 'notes by another session');
    } finally {
      repo.close();
    }
  });

  test('the editor killed (kill -9) while a hook runs: the next editor to start stops that commit, and nothing lands', async () => {
    const { repo, base } = committed('commit-kill-running');
    try {
      const ed = await serveApart(repo);
      hook(repo, 'pre-commit', 'touch .git/hook-ran\nsleep 2');
      repo.write(SIDECAR, sidecar(1));
      void commitOf(ed.url, 'T1').catch(() => {});
      await until('the hook', () => existsSync(join(repo.root, '.git/hook-ran')));
      ed.child.kill('SIGKILL');
      await ed.gone;
      await repo.serve({ VO_STUDIO_LOCKED: '0' });
      assert.deepEqual(junk(repo), []);
      await sleep(2500);
      assert.equal(repo.git('rev-parse', 'HEAD'), base, 'the commit landed after the editor started again');
      assert.deepEqual(repo.staged(), []);
    } finally {
      repo.close();
    }
  });

  test('the editor killed (kill -9), its commit refused after, and another commit made since: the next editor to start counts their as not made', async () => {
    const { repo, base } = committed('commit-kill-refused');
    try {
      const ed = await serveApart(repo);
      hook(repo, 'pre-commit', 'touch .git/hook-ran\nsleep 1\nexit 1');
      withDownload(repo);
      void commitOf(ed.url, 'T1', ['zz-pic']).catch(() => {});
      await until('the hook', () => existsSync(join(repo.root, '.git/hook-ran')));
      ed.child.kill('SIGKILL');
      await ed.gone;
      await sleep(1500);
      assert.equal(repo.git('rev-parse', 'HEAD'), base, 'the hook refused their commit');
      // They deletes the stale lock, as git's message says, and commits something else.
      rmSync(join(repo.root, '.git/index.lock'));
      rmSync(join(repo.root, '.git/hooks/pre-commit'));
      repo.write('docs/notes.md', 'notes v2\n');
      repo.git('add', 'docs/notes.md');
      repo.git('commit', '-q', '-m', 'author: notes');
      await repo.serve({ VO_STUDIO_LOCKED: '0' });
      assert.deepEqual(downloads(repo), { manifest: ['zz-pic'], art: true });
      assert.deepEqual(junk(repo), []);
      assert.deepEqual(repo.staged(), []);
    } finally {
      repo.close();
    }
  });
});

/* ------------------------------------------------------------- two videos sharing the library */

const script = (id: string) => `# ${id} Test Vidéo\n\n## S1 · Opening %%scene:opening%%\n\nA line of VO.\n`;
const inst = (ref: string) => ({ id: `i-${ref}`, type: 'instance', ref, x: 960, y: 540, w: 400, h: 400, rotation: 0, scale: 1, opacity: 1 });
const lesson = (id: string, refs: string[]) => ({ version: 1, id, title: id, script: `${DIR}/${id} Test Vidéo.md`, scenes: { opening: { title: 'S1 · Opening', elements: refs.map(inst) } } });
const doc = (kind: 'component' | 'layout', id: string, name: string, refs: string[] = []) => ({ version: 1, id, kind, name, size: { w: 600, h: 600 }, cues: [], params: [], elements: refs.map(inst) });
const compPath = (id: string) => `${LIB}/components/${id}.json`;

describe('two videos sharing the library', () => {
  const repo = scratch('commit-lib');
  const { git, write } = repo;
  let url = '';
  let base = '';

  before(async () => {
    repo.init();
    for (const id of ['T1', 'T2']) write(`${DIR}/${id} Test Vidéo.md`, script(id));
    // Committed: both videos, and a component only T1 places.
    write(`${R}/content/videos/T1.json`, lesson('T1', ['cp-shared']));
    write(`${R}/content/videos/T2.json`, lesson('T2', []));
    write(compPath('cp-shared'), doc('component', 'cp-shared', 'Shared'));
    write(compPath('cp-gone'), doc('component', 'cp-gone', 'Gone soon'));
    git('add', '-A');
    git('commit', '-q', '-m', 'author: start');
    base = git('rev-parse', 'HEAD');
    url = await repo.serve({ VO_STUDIO_LOCKED: '0' });
  });

  after(() => repo.close());

  /**
   * T1 changed the shared component, made one of its own and deleted another; T2 placed a layout that nests a
   * component, and a component of its own; a template is new. All uncommitted, in one working tree.
   */
  beforeEach(() => {
    git('reset', '-q', '--hard', base);
    git('clean', '-qfd', '--', `${R}/content`);
    write(compPath('cp-shared'), doc('component', 'cp-shared', 'Shared, restyled'));
    write(compPath('cp-l1'), doc('component', 'cp-l1', 'Only T1'));
    rmSync(join(repo.root, compPath('cp-gone')));
    write(`${R}/content/videos/T1.json`, lesson('T1', ['cp-shared', 'cp-l1']));
    write(compPath('cp-l2'), doc('component', 'cp-l2', 'Only T2'));
    write(compPath('cp-nested'), doc('component', 'cp-nested', 'Nested'));
    write(`${LIB}/layouts/ly-l2.json`, doc('layout', 'ly-l2', 'Holds nested', ['cp-nested']));
    write(`${LIB}/templates/tp-new.json`, { id: 'tp-new', name: 'New template', background: { kind: 'color' }, camera: [], cues: [], elements: [] });
    write(`${R}/content/videos/T2.json`, lesson('T2', ['cp-l2', 'ly-l2']));
  });

  const commit = (drop: string[]) => commitOf(url, 'T2', drop);

  test('the dialog lists every changed file, the library marked where this video places nothing of it', async () => {
    const st = await statusOf(url, 'T2');
    // All of them, not a first few: the library's changes from T1 are in it.
    assert.equal(st.files.length, 8);
    assert.equal(st.hashes[compPath('cp-gone')], null);
    const lib = Object.fromEntries(st.library.map((f) => [f.path.slice(LIB.length + 1), f]));
    assert.deepEqual(Object.keys(lib).sort(), ['components/cp-gone.json', 'components/cp-l1.json', 'components/cp-l2.json', 'components/cp-nested.json', 'components/cp-shared.json', 'layouts/ly-l2.json', 'templates/tp-new.json']);
    // Placed by T2, directly or inside its layout: used. T1's: not. A template is copied, not placed, so nothing
    // says whose it is: marked too.
    assert.deepEqual(
      Object.entries(lib).filter(([, f]) => f.unused).map(([p]) => p).sort(),
      ['components/cp-gone.json', 'components/cp-l1.json', 'components/cp-shared.json', 'templates/tp-new.json'],
    );
    assert.equal(lib['components/cp-shared.json'].name, 'Shared, restyled');
    assert.equal(lib['templates/tp-new.json'].kind, 'template');
    // From T1's side, its own docs are used and T2's are not.
    const other = await statusOf(url, 'T1');
    assert.deepEqual(other.library.filter((f) => f.unused).map((f) => f.path.slice(LIB.length + 1)).sort(), ['components/cp-gone.json', 'components/cp-l2.json', 'components/cp-nested.json', 'layouts/ly-l2.json', 'templates/tp-new.json']);
  });

  test("a file in the library that isn't a component, layout or template is listed, and marked", async () => {
    write(`${LIB}/agent-notes.json`, { note: 'an agent wrote this' });
    const st = await statusOf(url, 'T2');
    assert.deepEqual(
      st.library.find((f) => f.path === `${LIB}/agent-notes.json`),
      { path: `${LIB}/agent-notes.json`, name: 'agent-notes.json', unused: true },
    );
  });

  test('library docs left out: the rest is committed, and those stay as they are, uncommitted', async () => {
    const leave = [compPath('cp-shared'), compPath('cp-l1'), compPath('cp-gone')];
    const r = await commit(leave);
    assert.equal(r.status, 200, r.error);
    assert.deepEqual(r.left, leave);
    assert.deepEqual(repo.committed(), [compPath('cp-l2'), compPath('cp-nested'), `${R}/content/videos/T2.json`, `${LIB}/layouts/ly-l2.json`, `${LIB}/templates/tp-new.json`].sort());
    // Modified, new and deleted: each still so in the working tree, and HEAD has the shared doc as it was. T1's
    // staging was never this video's to commit.
    assert.deepEqual(repo.changed(), [...leave, `${R}/content/videos/T1.json`].sort());
    assert.match(git('show', `HEAD:${compPath('cp-shared')}`), /"name": "Shared"/);
    assert.match(repo.read(compPath('cp-shared')), /Shared, restyled/);
    assert.ok(existsSync(join(repo.root, compPath('cp-l1'))));
    assert.ok(!existsSync(join(repo.root, compPath('cp-gone'))));
  });

  test('nothing left out by default: the whole library goes in', async () => {
    const r = await commit([]);
    assert.equal(r.status, 200, r.error);
    assert.deepEqual(repo.changed(), [`${R}/content/videos/T1.json`]);
    assert.ok(repo.committed().includes(compPath('cp-l1')));
    assert.ok(repo.committed().includes(compPath('cp-gone')));
  });

  test("drop can't leave out the video's own files, or anything outside the library and the Sound settings", async () => {
    const own = `${R}/content/videos/T2.json`;
    const r = await commit([own, `${LIB}/../videos/T2.json`, `${R}/content/library`]);
    assert.equal(r.status, 200, r.error);
    assert.deepEqual(r.left, []);
    assert.ok(repo.committed().includes(own));
  });

  test('everything left out is nothing to commit', async () => {
    git('add', '-A');
    git('commit', '-q', '-m', 'author: all but the library');
    write(compPath('cp-shared'), doc('component', 'cp-shared', 'Shared again'));
    const r = await commit([compPath('cp-shared')]);
    assert.equal(r.status, 409);
    assert.deepEqual(repo.changed(), [compPath('cp-shared')]);
  });

  describe('the Sound settings (content/vo-chain.json, shared by every video)', () => {
    const SOUND = `${R}/content/vo-chain.json`;
    const settings = (gain: number) => ({ chain: { gain }, presets: [{ name: 'Booth', chain: { gain } }] });
    const own = `${R}/content/videos/T2.json`;

    test('changed: listed apart from the library, and committed with the video when ticked', async () => {
      assert.equal((await statusOf(url, 'T2')).sound, null, 'not changed, not listed');
      write(SOUND, settings(2));
      const st = await statusOf(url, 'T2');
      assert.equal(st.sound, SOUND);
      assert.ok(st.files.includes(SOUND));
      assert.ok(!st.library.some((f) => f.path === SOUND));
      const r = await commitOf(url, 'T2', [], st);
      assert.equal(r.status, 200, r.error);
      assert.deepEqual(r.left, []);
      assert.ok(repo.committed().includes(SOUND));
      assert.ok(!repo.changed().includes(SOUND));
    });

    test('left out: the rest is committed, and they stay as they are, uncommitted', async () => {
      write(SOUND, settings(1));
      git('add', SOUND);
      git('commit', '-q', '-m', 'author: sound');
      write(SOUND, settings(3));
      const r = await commit([SOUND]);
      assert.equal(r.status, 200, r.error);
      assert.deepEqual(r.left, [SOUND]);
      assert.ok(!repo.committed().includes(SOUND));
      assert.ok(repo.committed().includes(own));
      assert.ok(repo.changed().includes(SOUND));
      assert.deepEqual(JSON.parse(git('show', `HEAD:${SOUND}`)), settings(1));
      assert.deepEqual(JSON.parse(repo.read(SOUND)), settings(3));
    });

    test('changed since the dialog: ticked, nothing is committed; left out, the rest goes in and they stay as now', async () => {
      write(SOUND, settings(2));
      const st = await statusOf(url, 'T2');
      // Saved again from the Sound dialog while they read the Commit dialog.
      write(SOUND, settings(4));
      const refused = await commitOf(url, 'T2', [], st);
      assert.equal(refused.status, 409);
      assert.match(refused.error, /changed since you looked: vo-chain\.json; look again/);
      assert.equal(refused.committed, false);
      assert.equal(git('rev-parse', 'HEAD'), base);
      const r = await commitOf(url, 'T2', [SOUND], st);
      assert.equal(r.status, 200, r.error);
      assert.deepEqual(r.left, [SOUND]);
      assert.ok(repo.committed().includes(own));
      assert.ok(!repo.committed().includes(SOUND));
      assert.deepEqual(JSON.parse(repo.read(SOUND)), settings(4));
    });

    test("with takes of this video they made: the status counts them, but not when their chain is HEAD's", async () => {
      const { chainHash } = await repo.load<{ chainHash: (c: unknown) => string }>('vo-chain.ts');
      const chain = (db: number) => ({ denoise: { on: true, db } });
      // A take records the hash of the settings that made it beside it.
      const take = (id: string, at: string, db: number) => {
        const stem = `${R}/public/vo/${id}/takes/opening.2026-10-11T${at}-00-000Z`;
        write(`${stem}.m4a`, Buffer.from('fake take'));
        write(`${stem}.chain`, `${chainHash(chain(db))}\n`);
      };
      const takes = async (id = 'T2') => (await statusOf(url, id)).soundTakes;
      try {
        take('T2', '08-00', 25);
        take('T2', '08-05', 25);
        take('T2', '08-10', 10);
        take('T1', '08-00', 10);
        // None at HEAD, which a checkout reads as the built-in settings (20 dB of denoise).
        write(SOUND, { chain: chain(25), presets: [] });
        assert.equal(await takes(), 2);
        assert.equal(await takes('T1'), 0, "another video's takes, made with other settings");
        write(SOUND, { chain: chain(10), presets: [] });
        git('add', SOUND);
        git('commit', '-q', '-m', 'author: sound');
        write(SOUND, { chain: chain(25), presets: [] });
        assert.equal(await takes(), 2);
        // Only a preset changed: the chain is HEAD's, so a checkout reads every take as it reads now.
        write(SOUND, { chain: chain(10), presets: [{ name: 'Booth', chain: chain(30) }] });
        const st = await statusOf(url, 'T2');
        assert.equal(st.sound, SOUND);
        assert.equal(st.soundTakes, 0);
        // Not changed: not listed, so nothing to count.
        git('checkout', '--', SOUND);
        assert.deepEqual(await statusOf(url, 'T2').then((s) => [s.sound, s.soundTakes]), [null, 0]);
      } finally {
        rmSync(join(repo.root, R, 'public/vo'), { recursive: true, force: true });
      }
    });

    test('unticked, then saved back as HEAD has them since the dialog, a library doc too: not refused, and the rest goes in', async () => {
      write(SOUND, settings(1));
      git('add', SOUND);
      git('commit', '-q', '-m', 'author: sound');
      const head = git('rev-parse', 'HEAD');
      write(SOUND, settings(2));
      const st = await statusOf(url, 'T2');
      assert.ok(st.files.includes(compPath('cp-shared')));
      // Both put back since they read the dialog: the Sound dialog's Reset, a library edit undone.
      write(SOUND, settings(1));
      write(compPath('cp-shared'), doc('component', 'cp-shared', 'Shared'));
      const r = await commitOf(url, 'T2', [SOUND, compPath('cp-shared')], st);
      assert.equal(r.status, 200, r.error);
      assert.notEqual(git('rev-parse', 'HEAD'), head);
      assert.ok(repo.committed().includes(own));
      assert.ok(!repo.committed().includes(SOUND));
      assert.ok(!repo.committed().includes(compPath('cp-shared')));
      assert.ok(!repo.changed().includes(SOUND));
    });

    test('unticked, and read as HEAD has them at one look but as the dialog showed them at the next: still left out', async () => {
      write(SOUND, settings(1));
      git('add', SOUND);
      git('commit', '-q', '-m', 'author: sound');
      write(SOUND, settings(2));
      const st = await statusOf(url, 'T2');
      // A git that, the first time it is asked what changed among paths naming the Sound settings, finds them as HEAD
      // has them, and leaves them as the dialog showed them after: a save back and forth landing between two reads.
      const bin = mkdtempSync(join(tmpdir(), 'vo-studio-git-'));
      const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
      const once = join(bin, 'once');
      writeFileSync(once, '');
      writeFileSync(join(bin, 'head.json'), repo.run('show', `HEAD:${SOUND}`).stdout);
      writeFileSync(join(bin, 'now.json'), repo.read(SOUND));
      writeFileSync(
        join(bin, 'git'),
        [
          '#!/bin/sh',
          `if [ "$1" = diff ] && [ -e '${once}' ]; then`,
          `  case " $* " in *'${SOUND}'*)`,
          `    rm -f '${once}'; cp '${join(bin, 'head.json')}' '${join(repo.root, SOUND)}'`,
          `    '${real}' "$@"; s=$?; cp '${join(bin, 'now.json')}' '${join(repo.root, SOUND)}'; exit $s;;`,
          '  esac',
          'fi',
          `exec '${real}' "$@"`,
          '',
        ].join('\n'),
      );
      chmodSync(join(bin, 'git'), 0o755);
      const path = process.env.PATH;
      process.env.PATH = `${bin}:${path}`;
      let r: Reply;
      try {
        r = await commitOf(url, 'T2', [SOUND], st);
      } finally {
        process.env.PATH = path;
      }
      const raced = !existsSync(once);
      rmSync(bin, { recursive: true, force: true });
      assert.ok(raced, 'the git stand-in read them as HEAD has them once');
      assert.equal(r.status, 200, r.error);
      assert.ok(repo.committed().includes(own));
      assert.ok(!repo.committed().includes(SOUND), 'unticked, so not committed');
      assert.deepEqual(JSON.parse(repo.read(SOUND)), settings(2));
    });
  });
});
