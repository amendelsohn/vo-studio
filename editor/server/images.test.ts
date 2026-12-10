// Pictures dropped on the stage, as the server takes them: saved in public/images/ under their name as a slug, the same
// picture twice kept once, a file that isn't a picture refused, and a commit that leaves out the ones nothing uses. A
// scratch project, a git repository with one video, and the editor API served on it unlocked.
// Run: node scripts/test.mjs editor/server/images
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { dirname, join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { scratchDir } from './test-scratch';

const SCRATCH = scratchDir('images');
const ROOT = SCRATCH.dir;
const IMAGES = join(ROOT, 'public/images');
const SIDECAR = 'content/videos/T1.json';

const git = (...args: string[]) => {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const write = (rel: string, data: unknown) => {
  mkdirSync(dirname(join(ROOT, rel)), { recursive: true });
  writeFileSync(join(ROOT, rel), typeof data === 'string' ? data : `${JSON.stringify(data, null, 2)}\n`);
};
const image = (src: string) => ({ id: `im-${src}`, type: 'image', src, x: 960, y: 540, w: 300, h: 160, rotation: 0, scale: 1, opacity: 1 });
const lesson = (srcs: string[]) => ({
  version: 3,
  id: 'T1',
  title: 'Test Video',
  script: 'scripts/T1 Test Video.md',
  scenes: { opening: { title: 'S1 · Opening', elements: srcs.map(image) } },
});

const PNG = (n: number) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`png ${n}`)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('jpeg')]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);
const SVG = Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>\n');

let srv: Server;
let base = '';
const url = (path: string) => `http://127.0.0.1:${(srv.address() as { port: number }).port}${path}`;

before(async () => {
  write('scripts/T1 Test Video.md', '# T1 Test Video\n\n## S1 · Opening %%scene:opening%%\n\nA line of VO.\n');
  write(SIDECAR, lesson([]));
  git('init', '-q');
  git('config', 'user.name', 'Author');
  git('config', 'user.email', 'author@example.com');
  git('config', 'commit.gpgsign', 'false');
  git('add', '-A');
  git('commit', '-q', '-m', 'author: start');
  base = git('rev-parse', 'HEAD');
  // The server takes its project, and the repository it is in, when its paths are first imported: after the init.
  process.env.VO_STUDIO_PROJECT = ROOT;
  process.env.VO_STUDIO_LOCKED = '0';
  const { handle } = await import('./api');
  srv = createServer((q, r) => void handle(q, r).then((ok: boolean) => ok || ((r.statusCode = 404), r.end())));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
});

after(() => {
  srv?.close();
  SCRATCH.remove();
});

beforeEach(() => {
  git('reset', '-q', '--hard', base);
  rmSync(IMAGES, { recursive: true, force: true });
});

const send = async (name: string, data: Buffer, type = 'image/png') => {
  const r = await fetch(url(`/api/images?name=${encodeURIComponent(name)}`), { method: 'POST', headers: { 'X-Vo-Studio-Editor': '1', 'Content-Type': type }, body: new Uint8Array(data) });
  return { status: r.status, ...(await r.json()) } as { status: number; src?: string; created?: boolean; error?: string };
};
const saved = () => (existsSync(IMAGES) ? readdirSync(IMAGES).sort() : []);

describe('a picture dropped on the stage', () => {
  test('is saved under its name as a slug, its kind by its bytes', async () => {
    assert.deepEqual(await send('Team Logo.PNG', PNG(1)), { status: 200, src: 'images/team-logo.png', created: true });
    assert.deepEqual(readFileSync(join(IMAGES, 'team-logo.png')), PNG(1));
    // A JPEG named .png is a .jpg; WebP and SVG by their bytes too.
    assert.equal((await send('Café Ölé!.png', JPEG, 'image/png')).src, 'images/cafe-ole.jpg');
    assert.equal((await send('board.webp', WEBP, 'image/webp')).src, 'images/board.webp');
    assert.equal((await send('icon.svg', SVG, 'image/svg+xml')).src, 'images/icon.svg');
    // No name, or nothing left of it: `image`.
    assert.equal((await send('', PNG(2))).src, 'images/image.png');
    assert.equal((await send('…!.png', PNG(3))).src, 'images/image-2.png');
  });

  test('again, under any name, is the file it was saved as', async () => {
    await send('logo.png', PNG(1));
    assert.deepEqual(await send('Copy of logo.png', PNG(1)), { status: 200, src: 'images/logo.png', created: false });
    assert.deepEqual(saved(), ['logo.png']);
  });

  test('another picture with a name already taken gets a number', async () => {
    await send('logo.png', PNG(1));
    assert.equal((await send('logo.png', PNG(2))).src, 'images/logo-2.png');
    assert.equal((await send('Logo.png', PNG(3))).src, 'images/logo-3.png');
    assert.deepEqual(readFileSync(join(IMAGES, 'logo.png')), PNG(1));
  });

  test("a file that isn't a picture is refused, and nothing is written", async () => {
    const text = await send('notes.png', Buffer.from('just some text'));
    assert.equal(text.status, 415);
    assert.match(text.error ?? '', /not a PNG, JPEG, WebP or SVG/);
    assert.equal((await send('empty.png', Buffer.alloc(0))).status, 400);
    assert.deepEqual(saved(), []);
  });

  test('an SVG is served with its scripts off', async () => {
    await send('icon.svg', SVG, 'image/svg+xml');
    const r = await fetch(url('/images/icon.svg'));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/svg+xml');
    assert.equal(r.headers.get('content-security-policy'), "script-src 'none'");
    assert.equal((await fetch(url('/images/team-logo.png'))).status, 404);
  });

  test('needs the editor page', async () => {
    const r = await fetch(url('/api/images?name=x.png'), { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: new Uint8Array(PNG(1)) });
    assert.equal(r.status, 403);
    assert.deepEqual(saved(), []);
  });
});

describe('a commit', () => {
  const H = { 'X-Vo-Studio-Editor': '1', 'Content-Type': 'application/json' };
  type Status = { files: string[]; hashes: Record<string, string | null>; becomeYours: unknown[] };
  const status = async () => (await (await fetch(url('/api/status/T1'), { headers: H })).json()) as Status;
  /** Commit as the editor does: sending back what the dialog showed. */
  const commit = async (message: string, st?: Status) => {
    const seen = st ?? (await status());
    return fetch(url('/api/commit/T1'), { method: 'POST', headers: H, body: JSON.stringify({ message, drop: [], seen: { files: seen.hashes, lines: seen.becomeYours } }) });
  };

  test('takes the pictures a video uses, and leaves the rest out, where they are', async () => {
    await send('used.png', PNG(1));
    await send('dropped then deleted.png', PNG(2));
    write(SIDECAR, lesson(['images/used.png']));
    const st = await status();
    assert.deepEqual([...st.files].sort(), [SIDECAR, 'public/images/used.png']);
    const r = await commit('content(T1): a picture', st);
    assert.equal(r.status, 200, (await r.clone().json()).error);
    assert.deepEqual(git('show', '--name-only', '--format=', 'HEAD').split('\n').sort(), [SIDECAR, 'public/images/used.png']);
    assert.equal(git('status', '--porcelain', '--untracked-files=all'), '?? public/images/dropped-then-deleted.png');
  });

  test("takes what else is new under public/, whichever video it is for, but not another video's takes", async () => {
    write('public/clips/intro.mp4', 'a clip');
    write('public/fonts/face.woff2', 'a font');
    write('public/vo/T1/opening.m4a', 'a take of this video');
    write('public/vo/T2/opening.m4a', "another video's take");
    const st = await status();
    assert.deepEqual([...st.files].sort(), ['public/clips/intro.mp4', 'public/fonts/face.woff2', 'public/vo/T1/opening.m4a']);
    const r = await commit('content(T1): files', st);
    assert.equal(r.status, 200, (await r.clone().json()).error);
    assert.equal(git('status', '--porcelain', '--untracked-files=all'), '?? public/vo/T2/opening.m4a');
    rmSync(join(ROOT, 'public/vo'), { recursive: true, force: true });
  });

  test('in a project that has not turned the review workflow on: no line is badged, and none is listed as becoming yours', async () => {
    const loaded = (await (await fetch(url('/api/lesson/T1'), { headers: H })).json()) as { approvals: Record<string, unknown> };
    assert.deepEqual(loaded.approvals, {});
    write('scripts/T1 Test Video.md', '# T1 Test Video\n\n## S1 · Opening %%scene:opening%%\n\nA line of VO.\n\nA line typed since.\n');
    const st = await status();
    assert.deepEqual(st.files, ['scripts/T1 Test Video.md']);
    assert.deepEqual(st.becomeYours, []);
    const r = await commit('content(T1): a line', st);
    assert.equal(r.status, 200, (await r.clone().json()).error);
  });

  test("takes a picture only the project's own code names, as a coded clip would", async () => {
    await send('end card.png', PNG(3));
    write('plugins/end-card.tsx', "export const src = staticFile(`images/end-card.png`);\n");
    const st = await status();
    assert.ok(st.files.includes('public/images/end-card.png'), st.files.join(', '));
    rmSync(join(ROOT, 'plugins'), { recursive: true, force: true });
    rmSync(join(IMAGES, 'end-card.png'));
  });

  test('of only an unused picture is nothing to commit', async () => {
    await send('stray.png', PNG(1));
    const r = await commit('content(T1): nothing');
    assert.equal(r.status, 409);
    assert.ok(existsSync(join(IMAGES, 'stray.png')));
  });
});
