// Ctrl+K and a cue dropped on a word: inline at the word in any paragraph, approved or protected too, with no
// question. A cue is staging, not words. The real store and the real dialog, against an in-memory server.
// Run: node scripts/test.mjs editor/src/cue-place
import './test-browser.ts';
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

const g = globalThis as Record<string, unknown>;
// The store checks the file on focus: keep the listener so a test can run it.
const listeners: Record<string, (() => void)[]> = {};
g.addEventListener = (type: string, fn: () => void) => void (listeners[type] ??= []).push(fn);
g.sessionStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };

const MD = await import('../shared/script-md.ts');
const SY = await import('../shared/sync.ts');

const LONG =
  '[NEW VO: not approved] A long agent paragraph that goes on and on about framing, lighting, sound, ' +
  'the edit and what each of them costs you on a shoot, so that it has many more words in it than any line it might take in.';
const P = {
  approved: 'The fundamental resource in a short video is time.',
  draft: '[NEW VO: not approved] An agent line to type in.',
  author: 'A line the author typed and never committed.',
  changed: 'A reviewed line the author changed since.',
  long: LONG,
  short: "That's 11 seconds.",
  last: '[NEW VO: not approved] The last line here.',
};
const SCRIPT = `# L\n\n## S1 · One %%scene:one%%\n\n${Object.values(P).join('\n\n')}\n`;
const k = (t: string) => MD.voKey(t);
// As the server has them: the locked editor keeps the approved lines, the changed one and the author's uncommitted one.
const BASE: Record<string, string> = { [k(P.approved)]: 'approved', [k(P.draft)]: 'draft', [k(P.author)]: 'uncommitted', [k(P.changed)]: 'changed', [k(P.long)]: 'draft', [k(P.short)]: 'approved', [k(P.last)]: 'draft' };
const KEPT = new Set([P.approved, P.author, P.changed, P.short].map(k));
/** The approvals of a script as the server reads them: a paragraph of other words is the author's, uncommitted, and kept by the locked editor. */
const approvalsOf = (md: string) => {
  const one: Record<string, string> = {};
  const kept: Record<string, string> = {};
  for (const b of MD.scenesOf(MD.parseScript(md))[0].blocks) {
    const key = k(b.text);
    if (b.kind !== 'vo' || !key) continue;
    one[key] = BASE[key] ?? 'uncommitted';
    if (BASE[key] ? KEPT.has(key) : !b.text.includes('[NEW VO')) kept[key] = one[key];
  }
  return { one, '#protected': kept, '#kept': {} };
};
const json = (status: number, body: unknown) => ({ ok: status < 400, status, statusText: String(status), text: async () => JSON.stringify(body) });
const lesson = () => {
  const l = SY.newLesson({ id: 'L', title: 'L', script: 'x.md' });
  SY.syncLesson(l, MD.parseScript(SCRIPT), () => undefined);
  return l;
};
// The file. Saves land only where a test lets them (`saves`); the rest run before their autosave would.
const disk = { md: SCRIPT, n: 0, saves: false };
const hashes = () => ({ scriptHash: `S${disk.n}`, sidecarHash: 'L' });
g.fetch = async (url: string, init: { method?: string; body?: string } = {}) => {
  const u = new URL(url, 'http://x');
  const method = init.method ?? 'GET';
  if (u.pathname === '/api/lessons') return json(200, { lessons: [] });
  if (u.pathname === '/api/project') return json(200, { name: 'Demo', plugins: [], importers: [], exporters: [], approvals: true, obsidian: null, locked: false, git: true });
  if (u.pathname === '/api/info') return json(200, { locked: false, alignerReady: false });
  if (u.pathname === '/api/library') return json(200, { components: {}, layouts: {}, templates: {}, hashes: {}, refs: [] });
  if (u.pathname === '/api/lesson/L/hashes') return json(200, { ...hashes(), library: {} });
  if (u.pathname === '/api/lesson/L' && method === 'GET') return json(200, { lesson: lesson(), script: MD.parseScript(disk.md), ...hashes(), approvals: approvalsOf(disk.md), orphans: [] });
  if (u.pathname === '/api/lesson/L' && method === 'PUT' && disk.saves) {
    const b = JSON.parse(init.body!) as { script?: unknown; lesson?: unknown };
    if (b.script) {
      disk.md = MD.serializeScript(b.script as never);
      disk.n++;
    }
    const body = { lesson: b.lesson ?? lesson(), script: MD.parseScript(disk.md), ...hashes(), approvals: approvalsOf(disk.md), orphans: [] };
    return json(200, { ...body, scriptStatus: b.script ? 'written' : 'none', sidecarStatus: b.lesson ? 'written' : 'none' });
  }
  return json(500, { error: `not in this test: ${method} ${u.pathname}` });
};
/** The file changed outside the editor, and the editor looks (as on focus). */
const write = async (md: string) => {
  disk.md = md;
  disk.n++;
  for (const f of listeners.focus ?? []) f();
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};

const S = await import('./store.ts');
const D = await import('./dialog.tsx');
const VO = await import('./vo-ops.ts');
const { putCue } = await import('./cue-place.ts');
const LK = await import('../shared/lock.ts');
const st = () => S.useStore.getState();
await st().init();

const flashes: string[] = [];
const asked: string[] = [];
D.useDialog.subscribe((s) => {
  const c = s.current;
  if (c?.kind !== 'choice') return;
  asked.push(c.title);
  D.useDialog.setState({ current: null });
  (c.resolve as (v: unknown) => void)(null);
});

beforeEach(async () => {
  disk.md = SCRIPT;
  disk.n++;
  disk.saves = false;
  await st().openLesson('L');
  S.useStore.setState({ flash: (m: string) => void flashes.push(m), locked: false } as never);
  flashes.length = 0;
  asked.length = 0;
});

const blocks = () => VO.sceneSection(st().doc.script, 'one')!.blocks;
const at = (i: number) => blocks()[i].text;
/** Paragraph `i` typed in: `from` replaced with `to`. */
const type = (i: number, from: string, to: string) =>
  st().edit((d) => {
    const b = VO.sceneSection(d.script, 'one')!.blocks[i];
    b.text = b.text.replace(from, to);
  });
/** Ctrl+K before the first `word` of paragraph `i`. */
const cueAt = (i: number, word: string) => putCue('one', i, at(i).indexOf(word));
const iOf = (t: string) => blocks().findIndex((b) => b.text === t);

for (const locked of [false, true])
  describe(locked ? 'the locked editor' : "the author's editor", () => {
    beforeEach(() => void S.useStore.setState({ locked } as never));

    test('an approved, changed or protected paragraph takes the cue inline at the word, with no question and no flash', async () => {
      const i = iOf(P.approved);
      assert.equal(await cueAt(i, 'resource'), 'resource');
      assert.equal(at(i), 'The fundamental %%cue:resource%%resource in a short video is time.');
      const j = iOf(P.changed);
      assert.equal(await cueAt(j, 'author'), 'author');
      assert.equal(at(j), 'A reviewed line the %%cue:author%%author changed since.');
      const o = iOf(P.author);
      assert.equal(await cueAt(o, 'typed'), 'typed');
      assert.equal(at(o), 'A line the author %%cue:typed%%typed and never committed.');
      assert.deepEqual([asked, flashes], [[], []]);
    });

    test('typed in since the last save, a paragraph still takes it inline', async () => {
      const i = iOf(P.approved);
      type(i, 'is time', 'is your time');
      assert.equal(await cueAt(i, 'resource'), 'resource');
      assert.equal(at(i), 'The fundamental %%cue:resource%%resource in a short video is your time.');
      const j = iOf(P.draft);
      assert.equal(await cueAt(j, 'agent'), 'agent');
      assert.equal(at(j), '[NEW VO: not approved] An %%cue:agent%%agent line to type in.');
      assert.deepEqual([asked, flashes], [[], []]);
    });

    test('a cue moved from one word to another moves inline', async () => {
      const i = iOf(P.approved);
      await cueAt(i, 'resource');
      assert.equal(await putCue('one', i, at(i).indexOf('time'), 'resource'), 'resource');
      assert.equal(at(i), 'The fundamental resource in a short video is %%cue:resource%%time.');
    });
  });

describe('what the lock keeps of a protected line', () => {
  const line = P.approved;
  test('cue markers added, moved or taken out change nothing it keeps', () => {
    const cued = 'The fundamental %%cue:resource%%resource in a short video is %%cue:time%%time.';
    assert.ok(LK.lessComments(line, cued));
    assert.ok(LK.lessComments(cued, 'The %%cue:resource%%fundamental resource in a short video is time.'));
    assert.ok(LK.lessComments(cued, line));
  });
  test('words changed, or a comment that is not a cue added or moved, still do', () => {
    assert.ok(!LK.lessComments(line, 'The fundamental %%cue:resource%%resource in a short video is your time.'));
    assert.ok(!LK.lessComments(line, 'The fundamental %%note%%resource in a short video is time.'));
    const noted = 'The %%note%%fundamental resource in a short video is time.';
    assert.ok(LK.lessComments(noted, line));
    assert.ok(!LK.lessComments(noted, 'The fundamental %%note%%resource in a short video is time.'));
    assert.ok(!LK.lessComments(line, 'The fundamental %%scene:x%%resource in a short video is time.'));
  });
});
