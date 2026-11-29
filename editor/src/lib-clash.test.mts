// Library docs deleted on one side or both, against the real store and an in-memory server.
// Run: node scripts/test.mjs editor/src/lib-clash
import './test-browser.ts';
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

const g = globalThis as Record<string, unknown>;
// The store checks the disk on focus: keep the listener so a test can run it.
const listeners: Record<string, (() => void)[]> = {};
g.addEventListener = (type: string, fn: () => void) => void (listeners[type] ??= []).push(fn);
g.sessionStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };

type Doc = { id: string; kind: string; name: string; [k: string]: unknown };
const disk: Record<string, Doc> = {};
const hashOf = (d: Doc) => 'h' + Buffer.from(JSON.stringify(d)).toString('base64').slice(-12);
const hashes = () => Object.fromEntries(Object.entries(disk).map(([id, d]) => [`component:${id}`, hashOf(d)]));
const sent: string[] = [];
let failWith = 0;
const failFor: Record<string, number> = {};
const json = (status: number, body: unknown) => ({ ok: status < 400, status, statusText: String(status), text: async () => JSON.stringify(body) });
g.fetch = async (url: string, init: { method?: string; body?: string } = {}) => {
  const method = init.method ?? 'GET';
  const u = new URL(url, 'http://x');
  if (u.pathname === '/api/lessons') return json(200, { lessons: [] });
  if (u.pathname === '/api/project') return json(200, { name: 'Demo', plugins: [], importers: [], exporters: [], approvals: false, obsidian: null, locked: false, git: true });
  if (u.pathname === '/api/info') return json(200, { locked: false, alignerReady: false });
  if (u.pathname === '/api/library') return json(200, { components: structuredClone(disk), layouts: {}, templates: {}, hashes: hashes(), refs: [] });
  if (/^\/api\/lesson\/[^/]+\/hashes$/.test(u.pathname)) return json(200, { scriptHash: 'S0', sidecarHash: null, library: hashes() });
  if (/^\/api\/lesson\/[^/]+$/.test(u.pathname) && method === 'PUT') return json(200, {});
  const m = /^\/api\/library\/component\/([^/]+)$/.exec(u.pathname);
  if (m) {
    const id = m[1];
    sent.push(`${method} ${id}`);
    const fail = failFor[id] ?? failWith;
    if (fail) return json(fail, { error: fail === 422 ? 'not a component' : 'no space left on device' });
    const base = u.searchParams.get('base');
    const now = disk[id] ? hashOf(disk[id]) : null;
    if (base !== null && (base === 'none' ? null : base) !== now) return json(409, { error: `component:${id} changed on disk`, kind: 'library', tag: `component:${id}` });
    if (method === 'PUT') {
      disk[id] = JSON.parse(init.body!);
      return json(200, { ok: true, hash: hashOf(disk[id]) });
    }
    delete disk[id];
    return json(200, { ok: true, hash: null });
  }
  return json(404, { error: `no route ${method} ${u.pathname}` });
};

const S = await import('./store.ts');
const comp = (id: string, name = id): Doc => ({ version: 1, id, kind: 'component', name, size: { w: 100, h: 100 }, cues: [], params: [], elements: [] });
const checkDisk = async () => {
  for (const f of listeners.focus ?? []) f();
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};
const st = () => S.useStore.getState();
const view = (id: string) => ({ here: !!st().doc.library.components[id], held: st().conflict.library.includes(`component:${id}`), save: st().save });

for (const id of ['a', 'b', 'c', 'keep']) disk[id] = comp(id);
await st().init();
S.useStore.setState({ lessonId: 'L', scriptHash: 'S0', ready: true, flash: () => undefined } as never);

test('deleted here and in the file before a save: nothing to send, nothing held', async () => {
  st().edit((d) => void delete d.library.components.a);
  delete disk.a;
  await checkDisk();
  sent.length = 0;
  await st().saveNow();
  assert.deepEqual(sent, []);
  assert.deepEqual(view('a'), { here: false, held: false, save: 'saved' });
});

test('held as deleted here, then the file deletes it too: settled and saved', async () => {
  st().edit((d) => void delete d.library.components.b);
  disk.b = comp('b', 'B edited elsewhere');
  await st().saveNow();
  assert.deepEqual(view('b'), { here: false, held: true, save: 'error' });
  delete disk.b;
  await checkDisk();
  assert.deepEqual(view('b'), { here: false, held: false, save: 'saved' });
});

test('held as deleted in the file, then deleted here too: settled, and no delete is sent', async () => {
  st().edit((d) => void (d.library.components.c.name = 'C renamed here'));
  delete disk.c;
  await checkDisk();
  assert.deepEqual(view('c'), { here: true, held: true, save: 'error' });
  st().edit((d) => void delete d.library.components.c);
  sent.length = 0;
  await st().saveNow();
  assert.deepEqual(sent, []);
  assert.deepEqual(view('c'), { here: false, held: false, save: 'saved' });
  assert.ok(st().doc.library.components.keep);
});

test('made here and in the file, then dropped here: still held, and the file keeps its doc', async () => {
  st().edit((d) => void (d.library.components.x = comp('x', 'X made here') as never));
  disk.x = { ...comp('x', 'X made elsewhere'), description: 'the other editor' };
  await st().saveNow();
  assert.deepEqual(view('x'), { here: true, held: true, save: 'error' });
  st().edit((d) => void delete d.library.components.x);
  sent.length = 0;
  await st().saveNow();
  await checkDisk();
  assert.deepEqual(sent, []);
  assert.equal(view('x').held, true);
  assert.equal(disk.x.description, 'the other editor');
});

test('held as deleted in the file, then the file has it back: merged, not a crash', async () => {
  disk.d = comp('d');
  await checkDisk();
  st().edit((d) => void (d.library.components.d.name = 'D renamed here'));
  delete disk.d;
  await checkDisk();
  assert.deepEqual(view('d'), { here: true, held: true, save: 'error' });
  disk.d = { ...comp('d'), description: 'back' };
  await checkDisk();
  assert.equal(st().doc.library.components.d.name, 'D renamed here');
  assert.equal((st().doc.library.components.d as unknown as Doc).description, 'back');
  assert.equal(view('d').held, false);
});

test('a library doc the server failed to write tries again by itself; one it refused waits for the next edit', async () => {
  const settle = async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  };
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    failWith = 500;
    st().edit((d) => void (d.library.components.keep.name = 'Keep, once'));
    await st().saveNow();
    assert.equal(st().save, 'error');
    failWith = 0;
    mock.timers.tick(2000);
    await settle();
    assert.equal(disk.keep.name, 'Keep, once');
    // (Still "error" for the doc an earlier test left held.)
    assert.doesNotMatch(st().saveError ?? '', /wasn't saved/);

    failWith = 422;
    st().edit((d) => void (d.library.components.keep.name = 'Keep, twice'));
    await st().saveNow();
    sent.length = 0;
    mock.timers.tick(60000);
    await settle();
    assert.deepEqual(sent, []);

    // Two fail at once, one refused and one the server couldn't write: both named, and the second still tries again.
    failWith = 0;
    failFor.keep = 422;
    failFor.e2 = 500;
    st().edit((d) => {
      d.library.components.keep.name = 'Keep, thrice';
      d.library.components.e2 = comp('e2', 'E two') as never;
    });
    await st().saveNow();
    assert.match(st().saveError ?? '', /Library docs weren't saved: "(Keep, thrice|E two)" \(.+\), "(Keep, thrice|E two)" \(.+\)\./);
    delete failFor.e2;
    mock.timers.tick(2000);
    await settle();
    assert.equal(disk.e2?.name, 'E two');
  } finally {
    failWith = 0;
    for (const k of Object.keys(failFor)) delete failFor[k];
    mock.timers.reset();
  }
});

test("Use the file's for one library doc keeps what the last step did outside this tab (a slot renamed in other videos): undo still undoes it there", async () => {
  disk.z = comp('z', 'Z on disk');
  const was = st().doc.library.components.keep.name;
  st().edit((d) => void (d.library.components.keep.name = 'Keep, renamed'));
  let undone = 0;
  S.markOutside(st().doc, { undo: async () => void undone++, redo: async () => undefined });
  await st().reloadLibraryDoc('component:z');
  assert.equal(st().doc.library.components.z?.name, 'Z on disk');
  st().undo();
  assert.deepEqual([st().doc.library.components.keep.name, undone], [was, 1]);
});
