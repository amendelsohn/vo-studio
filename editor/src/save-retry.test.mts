// A save where a library doc fails alongside the staging and script save, and the saves as the page is left or closes,
// against the real store and an in-memory server. Run:
//   node scripts/test.mjs editor/src/save-retry.test.mts
import './test-browser.ts';
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

const g = globalThis as Record<string, unknown>;
// The store saves as the page closes: keep the listeners to run them by hand.
const listeners: Record<string, (() => void)[]> = {};
g.addEventListener = (type: string, fn: () => void) => void (listeners[type] ??= []).push(fn);
const docListeners: Record<string, (() => void)[]> = {};
(g.document as Record<string, unknown>).addEventListener = (type: string, fn: () => void) => void (docListeners[type] ??= []).push(fn);
g.sessionStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };

type Doc = { id: string; kind: string; name: string; [k: string]: unknown };
const disk: Record<string, Doc> = {};
const hashOf = (d: Doc) => 'h' + Buffer.from(JSON.stringify(d)).toString('base64').slice(-12);
const hashes = () => Object.fromEntries(Object.entries(disk).map(([id, d]) => [`component:${id}`, hashOf(d)]));
const sent: string[] = [];
/** The requests that went with `keepalive`, by what `sent` calls them. */
const kept: string[] = [];
/** Library docs whose answer waits until let go (`release`), as on a page that is closing. */
const hangFor: Record<string, boolean> = {};
let release: (() => void)[] = [];
const failFor: Record<string, number> = {};
let lessonFail = 0;
let lessonConflict: unknown = null;
let lessonSays: { orphans: string[]; approvals: Record<string, Record<string, string>> } = { orphans: [], approvals: {} };
const json = (status: number, body: unknown) => ({ ok: status < 400, status, statusText: String(status), text: async () => JSON.stringify(body) });
g.fetch = async (url: string, init: { method?: string; body?: string; keepalive?: boolean } = {}) => {
  const method = init.method ?? 'GET';
  const u = new URL(url, 'http://x');
  const keep = (what: string) => init.keepalive && kept.push(what);
  if (u.pathname === '/api/lessons') return json(200, { lessons: [] });
  if (u.pathname === '/api/manifest') return json(200, []);
  if (u.pathname === '/api/info') return json(200, { locked: false, alignerReady: false });
  if (u.pathname === '/api/library') return json(200, { components: structuredClone(disk), layouts: {}, templates: {}, hashes: hashes(), refs: [] });
  if (/^\/api\/lesson\/[^/]+\/hashes$/.test(u.pathname)) return json(200, { scriptHash: 'S0', sidecarHash: null, library: hashes() });
  if (/^\/api\/lesson\/[^/]+$/.test(u.pathname) && method === 'PUT') {
    sent.push('PUT lesson');
    keep('PUT lesson');
    if (lessonFail) return json(lessonFail, { error: 'staging has an element with no id' });
    if (lessonConflict) {
      const lesson = lessonConflict;
      lessonConflict = null;
      return json(200, { sidecarStatus: 'conflict', lesson, sidecarHash: 'L2', scriptHash: 'S0', approvals: {}, orphans: [] });
    }
    return json(200, { sidecarStatus: 'written', sidecarHash: 'L1', scriptHash: 'S0', ...structuredClone(lessonSays) });
  }
  const m = /^\/api\/library\/component\/([^/]+)$/.exec(u.pathname);
  if (m) {
    const id = m[1];
    sent.push(`${method} ${id}`);
    keep(`${method} ${id}`);
    if (hangFor[id]) await new Promise<void>((r) => release.push(r));
    if (failFor[id]) return json(failFor[id], { error: failFor[id] === 422 ? 'not a component' : 'no space left on device' });
    disk[id] = JSON.parse(init.body!);
    return json(200, { ok: true, hash: hashOf(disk[id]) });
  }
  return json(404, { error: `no route ${method} ${u.pathname}` });
};

const S = await import('./store.ts');
const comp = (id: string, name = id): Doc => ({ version: 1, id, kind: 'component', name, size: { w: 100, h: 100 }, cues: [], params: [], elements: [] });
const lesson = (title: string) => ({ version: 1, id: 'L', title, scenes: {}, order: [] }) as never;
const st = () => S.useStore.getState();
await st().init();
S.useStore.setState({ lessonId: 'L', scriptHash: 'S0', ready: true, flash: () => undefined } as never);

// One mock clock for the lot: Node's mock timers lose the next timer after a reset with one still pending.
test('a library doc failing alongside the staging save', async () => {
  const settle = async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  };
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    // The staging refused, a library doc the server couldn't write: both named, and the doc tries again by itself.
    failFor.e = 503;
    lessonFail = 422;
    st().edit((d) => {
      d.library.components.e = comp('e', 'E one') as never;
      d.lesson = lesson('L, refused');
    });
    await st().saveNow();
    assert.match(st().saveError ?? '', /staging has an element with no id\. Library doc "E one" wasn't saved \(no space left on device\)\./);
    delete failFor.e;
    lessonFail = 0;
    sent.length = 0;
    mock.timers.tick(60000);
    await settle();
    assert.ok(sent.includes('PUT e'));
    assert.equal(disk.e.name, 'E one');

    // The file's staging changed meanwhile and merged, a library doc refused: the staging goes again by itself, and
    // the status doesn't say everything else went in.
    failFor.r = 422;
    lessonConflict = { ...(lesson('L, refused') as object), note: 'from the file' };
    st().edit((d) => {
      d.library.components.r = comp('r', 'R refused') as never;
      d.lesson = lesson('L, here');
    });
    await st().saveNow();
    assert.equal(st().conflict.sidecar, false);
    assert.doesNotMatch(st().saveError ?? '', /Everything else was/);
    sent.length = 0;
    mock.timers.tick(60000);
    await settle();
    assert.ok(sent.includes('PUT lesson'));
    assert.deepEqual([st().doc.lesson?.title, (st().doc.lesson as unknown as { note?: string }).note], ['L, here', 'from the file']);
  } finally {
    for (const k of Object.keys(failFor)) delete failFor[k];
    lessonFail = 0;
    mock.timers.reset();
  }
});

test('a save that holds nothing sets only its status; an orphan or an approval the server reports new still lands', async () => {
  const changed = new Set<string>();
  const watch = () => S.useStore.subscribe((s, prev) => Object.keys(s).forEach((k) => (s as never)[k] !== (prev as never)[k] && changed.add(k)));
  st().edit((d) => void (d.lesson = lesson('L, quiet')));
  let off = watch();
  await st().saveNow();
  off();
  assert.equal(st().save, 'saved');
  // A conflict, clash, orphan or approvals object made anew re-renders everything that reads it, for nothing.
  assert.deepEqual([...changed].filter((k) => ['conflict', 'clashes', 'orphans', 'approvals'].includes(k)), []);

  lessonSays = { orphans: ['gone'], approvals: { s1: { 'some words': 'approved' } } };
  changed.clear();
  st().edit((d) => void (d.lesson = lesson('L, told')));
  off = watch();
  await st().saveNow();
  off();
  assert.deepEqual(st().orphans, ['gone']);
  assert.deepEqual(st().approvals, { s1: { 'some words': 'approved' } });
  assert.equal(st().save, 'saved');
  lessonSays = { orphans: [], approvals: {} };
});

test('closing the page: saves go with keepalive while they fit, and the lesson goes without waiting on the library', async () => {
  const flushed = async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  };
  // A library doc whose answer never comes while the page closes.
  hangFor.h = true;
  sent.length = 0;
  kept.length = 0;
  st().edit((d) => {
    d.library.components.h = comp('h') as never;
    d.lesson = lesson('L, closing');
  });
  for (const f of listeners.pagehide ?? []) f();
  await flushed();
  assert.deepEqual(sent, ['PUT h', 'PUT lesson']);
  assert.deepEqual(kept, ['PUT h', 'PUT lesson']);
  for (const r of release) r();
  release = [];
  delete hangFor.h;
  await st().saveNow();
  assert.equal(st().save, 'saved');
  for (const f of listeners.pageshow ?? []) f();

  // Back open: a save too big to keep alive goes without.
  sent.length = 0;
  kept.length = 0;
  st().edit((d) => {
    d.library.components.h = comp('h', 'H again') as never;
    d.lesson = { ...(lesson('L, big') as object), pad: 'x'.repeat(70 * 1024) } as never;
  });
  await st().saveNow();
  assert.deepEqual([sent, kept], [['PUT h', 'PUT lesson'], ['PUT h']]);
});

test('leaving: what waits goes while the browser asks, beside the library docs; a hidden page saves at once, a shown one waits', async () => {
  const flushed = async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  };
  const letGo = () => {
    for (const r of release) r();
    release = [];
  };
  // Nothing waits: nothing goes.
  assert.equal(st().save, 'saved');
  sent.length = 0;
  for (const f of listeners.beforeunload ?? []) f();
  await flushed();
  assert.deepEqual(sent, []);

  // An edit the save timer (700 ms) hasn't sent: it goes as the browser asks, the lesson not waiting on a library doc's
  // answer, which can't come while the browser asks.
  hangFor.k = true;
  st().edit((d) => {
    d.library.components.k = comp('k') as never;
    d.lesson = lesson('L, asked');
  });
  assert.equal(st().save, 'dirty');
  for (const f of listeners.beforeunload ?? []) f();
  await flushed();
  assert.deepEqual(sent, ['PUT k', 'PUT lesson']);

  // Stay: the save settles, and the next goes as before, the lesson after the library docs' answers.
  letGo();
  await st().saveNow();
  assert.equal(st().save, 'saved');
  sent.length = 0;
  st().edit((d) => {
    d.library.components.k = comp('k', 'K again') as never;
    d.lesson = lesson('L, stayed');
  });
  const saving = st().saveNow();
  await flushed();
  assert.deepEqual(sent, ['PUT k']);
  letGo();
  await saving;
  assert.deepEqual(sent, ['PUT k', 'PUT lesson']);
  delete hangFor.k;

  // Shown again (back to the tab): what waits stays for the save timer.
  const doc = g.document as { visibilityState: string };
  sent.length = 0;
  st().edit((d) => void (d.lesson = lesson('L, hidden')));
  doc.visibilityState = 'visible';
  try {
    for (const f of docListeners.visibilitychange ?? []) f();
    await flushed();
    assert.deepEqual(sent, []);
    assert.equal(st().save, 'dirty');
  } finally {
    doc.visibilityState = 'hidden';
  }
  // Hidden (another tab, minimised): what waits goes at once.
  for (const f of docListeners.visibilitychange ?? []) f();
  await flushed();
  assert.deepEqual(sent, ['PUT lesson']);
  assert.equal(st().save, 'saved');
});
