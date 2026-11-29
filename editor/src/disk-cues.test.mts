// Cues a change on disk takes out of a scene's VO, against the real store and an in-memory server.
// Run: node scripts/test.mjs editor/src/disk-cues
import './test-browser.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DocElement } from '../../src/doc/types.ts';
import { PIC_KIND, installTestProject } from './test-plugin.ts';

// The test plugin's pictures: an asset kind whose tile, dropped on empty stage, makes an element of its own.
installTestProject();

const g = globalThis as Record<string, unknown>;
// The store checks the disk on focus: keep the listener so a test can run it.
const listeners: Record<string, (() => void)[]> = {};
g.addEventListener = (type: string, fn: () => void) => void (listeners[type] ??= []).push(fn);
g.sessionStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };

const MD = await import('../shared/script-md.ts');
const SY = await import('../shared/sync.ts');

const SCRIPT = `# L

## S1 · Pricing a shot %%scene:one%%

Here is a %%cue:set%%set of four. It costs three.

## S2 · Framing math %%scene:two%%

Now the camera %%cue:pans%%pans for %%cue:four%%four.
`;
const txt = (id: string, enter: string) => ({ id, type: 'text', x: 960, y: 540, w: 400, h: 80, rotation: 0, scale: 1, opacity: 1, text: id, enter: { cue: enter, preset: 'rise' } }) as unknown as DocElement;
const lesson = SY.newLesson({ id: 'L', title: 'L', script: 'x.md' });
SY.syncLesson(lesson, MD.parseScript(SCRIPT), () => undefined);
lesson.scenes.one.elements.push(txt('h', 'set'));
lesson.scenes.two.elements.push(txt('w', 'pans'));
// A cue the author left on S1's shelf on purpose, with nothing on it yet.
lesson.scenes.one.cues.later = {};

const disk = { md: SCRIPT, n: 0 };
// A picture's file: no server to download it from unless a test says otherwise.
let ensure = async () => json(500, { error: 'offline' });
const hashes = () => ({ scriptHash: `S${disk.n}`, sidecarHash: 'L0' });
const json = (status: number, body: unknown) => ({ ok: status < 400, status, statusText: String(status), text: async () => JSON.stringify(body) });
g.fetch = async (url: string, init: { method?: string } = {}) => {
  const method = init.method ?? 'GET';
  const u = new URL(url, 'http://x');
  if (u.pathname === '/api/lessons') return json(200, { lessons: [] });
  if (u.pathname === '/api/project') return json(200, { name: 'Demo', plugins: [{ name: 'test' }], importers: [], exporters: [], approvals: false, obsidian: null, locked: false, git: true });
  if (u.pathname === '/api/info') return json(200, { locked: false, alignerReady: false });
  if (u.pathname === '/api/library') return json(200, { components: {}, layouts: {}, templates: {}, hashes: {}, refs: [] });
  if (u.pathname === '/api/lesson/L/hashes') return json(200, { ...hashes(), library: {} });
  if (u.pathname === '/api/lesson/L' && method === 'GET') return json(200, { lesson, script: MD.parseScript(disk.md), ...hashes(), approvals: {}, orphans: [] });
  if (u.pathname === `/api/assets/${PIC_KIND}/ensure`) return ensure();
  if (u.pathname === '/api/lesson/L' && method === 'PUT') return json(200, { lesson, script: MD.parseScript(disk.md), ...hashes(), approvals: {}, orphans: [], scriptStatus: 'unchanged', sidecarStatus: 'written' });
  return json(404, { error: `no route ${method} ${u.pathname}` });
};

const S = await import('./store.ts');
const A = await import('./actions.ts');
const st = () => S.useStore.getState();
const flashes: string[] = [];
const write = async (md: string) => {
  disk.md = md;
  disk.n++;
  for (const f of listeners.focus ?? []) f();
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};
await st().init();
await st().openLesson('L');
S.useStore.setState({ flash: (m: string) => void flashes.push(m) } as never);
await st().saveNow();

test("a heading deleted in the file and put back: the scene before doesn't keep the dropped scene's cues on its shelf", async () => {
  await write(SCRIPT.replace('\n## S2 · Framing math %%scene:two%%\n', '\n'));
  assert.deepEqual(st().doc.lesson!.order, ['one']);
  assert.ok('four' in st().doc.lesson!.scenes.one.cues);
  await write(SCRIPT);
  assert.deepEqual(st().doc.lesson!.order, ['one', 'two']);
  const one = st().doc.lesson!.scenes.one;
  // @pans and @four came only with S2's paragraphs and nothing in S1 waits on them; @later was on the shelf already.
  assert.deepEqual(Object.keys(one.cues).sort(), ['later', 'set']);
  assert.deepEqual(Object.keys(st().doc.lesson!.scenes.two.cues).sort(), ['four', 'pans']);
});

test('a change on disk to two scenes headed alike names the heading once', async () => {
  await write(SCRIPT.replace('## S1 · Pricing a shot', '## S2 · Framing math').replace('It costs three.', 'It costs three now.').replace('pans for', 'pans in for'));
  assert.equal(flashes.at(-1), 'Changed on disk; taken in: S2 · Framing math.');
});

test('an asset dropped on the stage whose download fails while a change on disk comes in: redo after it never takes the change back out', async () => {
  await write(SCRIPT);
  S.useStore.setState({ mode: 'stage', sceneId: 'one', parked: null, selection: [], assetPick: null, lastCoalesce: null } as never);
  // A step undone before the drop: Ctrl+Shift+Z would redo it.
  st().edit((d) => void (d.lesson!.scenes.one.elements[0].opacity = 0.6));
  st().undo();
  assert.equal(st().future.length, 1);
  let fail: (() => void) | undefined;
  ensure = () => new Promise((r) => (fail = () => r(json(500, { error: 'offline' }))));
  const dropped = A.dropAsset(PIC_KIND, 'slow-art', null, 800, 400);
  while (!fail) await new Promise((r) => setTimeout(r, 0));
  // Its place is held on the stage while the file comes: an element of the kind's own type.
  assert.deepEqual(st().doc.lesson!.scenes.one.elements.map((e) => e.type), ['text', 'test.tile']);
  const line = '[NEW VO: not approved] Written in the file meanwhile.';
  const has = () => MD.serializeScript(st().doc.script!).includes(line);
  await write(`${SCRIPT}\n${line}\n`);
  assert.ok(has());
  fail();
  assert.equal(await dropped, false);
  assert.deepEqual([has(), st().doc.lesson!.scenes.one.elements.map((e) => e.id)], [true, ['h']]);
  st().redo();
  assert.ok(has());
  st().undo();
  st().redo();
  assert.ok(has());
});
