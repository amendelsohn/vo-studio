// A scene merge the locked server refuses, against the real store and an in-memory server that refuses the way the
// locked one does: the merge's staging goes to disk with its script or not at all, and the editor undoes it or says
// how. Run:
//   node scripts/test.mjs editor/src/structural-save.test.mts
import './test-browser.ts';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { DocElement, LessonDoc } from '../../src/doc/types.ts';

const g = globalThis as Record<string, unknown>;
// The store checks the disk on focus: keep the listener to run it by hand.
const listeners: Record<string, (() => void)[]> = {};
g.addEventListener = (type: string, fn: () => void) => void (listeners[type] ??= []).push(fn);
g.sessionStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };

const MD = await import('../shared/script-md.ts');
const SY = await import('../shared/sync.ts');

const SCRIPT = `# L

## S1 · Pricing a part %%scene:one%%

Here is a %%cue:kit%%kit of four. It costs three.

## S2 · Swinging math %%scene:two%%

Now the pendulum %%cue:swings%%swings for four.

## S3 · Last %%scene:three%%

Three %%cue:words%%words here.
`;
const HEADING = '## S2 · Swinging math';
const txt = (id: string, enter?: string) =>
  ({ id, type: 'text', x: 960, y: 540, w: 400, h: 80, rotation: 0, scale: 1, opacity: 1, text: id, ...(enter ? { enter: { cue: enter, preset: 'rise' } } : {}) }) as unknown as DocElement;
const staged = (): LessonDoc => {
  const l = SY.newLesson({ id: 'L', title: 'L', script: 'x.md' });
  const script = MD.parseScript(SCRIPT);
  SY.syncLesson(l, script, () => undefined);
  l.scenes.one.elements.push(txt('h', 'kit'));
  l.scenes.two.elements.push(txt('w', 'swings'), txt('t2'));
  SY.syncLesson(l, script, () => undefined);
  return l;
};

/** The files as the server has them, and what it was last sent. */
// `stale`: staging sent from a copy older than the file is a conflict, as another tab's save makes it. `gone`: the
// staging file is deleted, and the server reads the script's scenes with nothing staged in its place.
// `reject`: any change to the script is refused outright with this message (a 422), as an untagged new VO line is.
const disk = { md: SCRIPT, lesson: staged(), n: 0, refuse: false, refuseAll: false, reject: '', eol: false, frozen: false, stale: false, gone: false, sent: [] as { script: boolean; lesson: boolean; paired: boolean }[] };
const hashes = () => ({ scriptHash: `S${disk.md.length}`, sidecarHash: disk.gone ? null : `L${JSON.stringify(disk.lesson).length}` });
const shown = () => {
  if (!disk.gone) return disk.lesson;
  const l = SY.newLesson({ id: 'L', title: 'L', script: 'x.md' });
  SY.syncLesson(l, MD.parseScript(disk.md), () => undefined);
  return l;
};
const json = (status: number, body: unknown) => ({ ok: status < 400, status, statusText: String(status), text: async () => JSON.stringify(body) });
// Its approvals know nothing kept, as a check made before the author's edit landed would: only the save finds out.
const approvals = { '#protected': {}, '#kept': {} };
g.fetch = async (url: string, init: { method?: string; body?: string } = {}) => {
  const method = init.method ?? 'GET';
  const u = new URL(url, 'http://x');
  if (u.pathname === '/api/lessons') return json(200, { lessons: [] });
  if (u.pathname === '/api/info') return json(200, { locked: true, alignerReady: false });
  if (u.pathname === '/api/library') return json(200, { components: {}, layouts: {}, templates: {}, hashes: {}, refs: [] });
  if (u.pathname === '/api/lesson/L/hashes') return json(200, { ...hashes(), library: {} });
  if (u.pathname === '/api/lesson/L' && method === 'GET') return json(200, { lesson: shown(), script: MD.parseScript(disk.md), ...hashes(), approvals, orphans: [] });
  if (u.pathname === '/api/lesson/L' && method === 'PUT') {
    const b = JSON.parse(init.body!) as { script?: unknown; lesson?: LessonDoc; paired?: boolean; baseSidecar?: string | null };
    // Between tests: what the last one left unsaved goes nowhere.
    if (disk.frozen) return json(200, { lesson: disk.lesson, script: MD.parseScript(disk.md), ...hashes(), approvals, orphans: [], scriptStatus: b.script ? 'unchanged' : 'none', sidecarStatus: b.lesson ? 'written' : 'none' });
    disk.sent.push({ script: !!b.script, lesson: !!b.lesson, paired: !!b.paired });
    let scriptStatus = 'none';
    let sidecarStatus = 'none';
    const conflict = (disk.stale || disk.gone) && !!b.lesson && b.baseSidecar !== hashes().sidecarHash;
    if (disk.reject && b.script && MD.serializeScript(b.script as never) !== disk.md) return json(422, { error: disk.reject });
    if (b.script) {
      const next = MD.serializeScript(b.script as never);
      // The locked server: the author's uncommitted heading must stay.
      // Or every change: a marker the author added, say, that the edit would move.
      if ((disk.refuse && !next.includes(`${HEADING} %%scene:two%%`)) || (disk.refuseAll && next !== disk.md)) scriptStatus = 'locked';
      // Staging paired with it is a conflict: the script waits with it.
      else if (conflict && b.paired) scriptStatus = 'held';
      else {
        scriptStatus = next === disk.md ? 'unchanged' : 'written';
        disk.md = next;
      }
    }
    if (b.lesson) {
      if (conflict) sidecarStatus = 'conflict';
      else if (b.paired && scriptStatus === 'locked') sidecarStatus = 'held';
      else {
        disk.lesson = b.lesson;
        disk.gone = false;
        sidecarStatus = 'written';
      }
    }
    const why = scriptStatus !== 'locked' ? {} : disk.eol ? { lockedLines: [], lockedEol: true } : disk.refuseAll ? { lockedLines: [], lockedMarkers: true } : { lockedLines: [HEADING] };
    return json(200, { lesson: shown(), script: MD.parseScript(disk.md), ...hashes(), approvals, orphans: [], scriptStatus, sidecarStatus, ...why });
  }
  return json(404, { error: `no route ${method} ${u.pathname}` });
};

const S = await import('./store.ts');
const SO = await import('./scene-ops.ts');
const st = () => S.useStore.getState();
const flashes: string[] = [];
/** The author changes the script on disk, and the editor takes it in (its undo history carried over it). */
const write = async (md: string) => {
  disk.md = md;
  for (const f of listeners.focus ?? []) f();
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};
await st().init();

beforeEach(async () => {
  Object.assign(disk, { md: SCRIPT, lesson: staged(), refuse: false, refuseAll: false, reject: '', eol: false, frozen: true, stale: false, gone: false, sent: [] });
  await st().openLesson('L');
  disk.frozen = false;
  S.useStore.setState({ flash: (m: string) => void flashes.push(m) } as never);
  await st().saveNow();
  disk.sent.length = 0;
  flashes.length = 0;
  disk.refuse = true;
});

const els = (id: string) => (disk.lesson.scenes[id]?.elements ?? []).map((e) => e.id);
/** The same, as this tab has it. */
const here = (id: string) => (st().doc.lesson!.scenes[id]?.elements ?? []).map((e) => e.id);

test('a merge whose script the lock refuses: its staging is not written, and the merge is undone, both parts', async () => {
  const before = st().doc;
  SO.mergeScene('two');
  await st().saveNow();
  // Sent together, paired: the server held the staging with the script.
  assert.deepEqual(disk.sent, [{ script: true, lesson: true, paired: true }]);
  assert.deepEqual([els('one'), els('two')], [['h'], ['w', 't2']]);
  assert.equal(disk.md, SCRIPT);
  // Undone whole, as if it never happened, and nothing waits.
  assert.equal(st().doc.script, before.script);
  assert.deepEqual(MD.scenesOf(st().doc.script!).map((s) => s.id), ['one', 'two', 'three']);
  assert.deepEqual(st().doc.lesson!.scenes.two.elements.map((e) => e.id), ['w', 't2']);
  assert.equal(st().conflict.script, null);
  assert.equal(st().paired, false);
  assert.equal(st().future.length, 0);
  assert.equal(flashes.at(-1), `The locked editor refused the merge: it changes “${HEADING}”, a line the lock keeps. It is undone, staging and all; nothing of it was saved.`);
  await st().saveNow();
  assert.equal(st().save, 'saved');
});

test('a take put in use between the merge and its refusal: the merge is still undone whole, and the take stays', async () => {
  const before = st().doc;
  SO.mergeScene('two');
  st().setTake('three', { src: 'vo/three.wav', duration: 9, take: 't1' }, null);
  await st().saveNow();
  assert.equal(st().doc.script, before.script);
  assert.deepEqual(st().doc.lesson!.scenes.two.elements.map((e) => e.id), ['w', 't2']);
  assert.deepEqual([st().doc.lesson!.scenes.three.audio?.take, st().conflict.script], ['t1', null]);
  assert.match(flashes.at(-1)!, /^The locked editor refused the merge: .*It is undone, staging and all/);
});

test("edited since, it waits: the staging stays off disk until the script goes in, and Drop all my script edits takes the merge's staging too", async () => {
  SO.mergeScene('two');
  st().edit((d) => void (d.lesson!.scenes.three.wpm = 150));
  await st().saveNow();
  assert.equal(st().conflict.script, 'locked');
  assert.deepEqual([els('one'), els('two')], [['h'], ['w', 't2']]);
  // Not undone, and the banner says the staging waits with the script.
  assert.match(flashes.at(-1)!, /^S2 · Swinging math is the end of S1 now\./);
  assert.equal(st().paired, true);
  // Another staging edit doesn't go on its own: the merge's staging would go with it.
  st().edit((d) => void (d.lesson!.scenes.one.wpm = 120));
  await st().saveNow();
  assert.ok(disk.sent.slice(1).every((x) => !x.lesson), JSON.stringify(disk.sent));
  assert.equal(disk.lesson.scenes.one.wpm, undefined);

  await st().reloadScript();
  assert.deepEqual(MD.scenesOf(st().doc.script!).map((s) => s.id), ['one', 'two', 'three']);
  assert.deepEqual(st().doc.lesson!.scenes.two.elements.map((e) => e.id), ['w', 't2']);
  assert.deepEqual(st().doc.lesson!.scenes.one.elements.map((e) => e.id), ['h']);
  assert.equal(st().past.length, 0);
  assert.match(flashes.at(-1)!, /^Dropped your script edits, and the merge, split or staging move among them/);
  await st().saveNow();
  assert.deepEqual([els('one'), els('two')], [['h'], ['w', 't2']]);
  assert.equal(st().save, 'saved');
});

test('Put the protected lines back puts a renumbered heading back, and says a merged one can only come back by undo', async () => {
  // The merge renumbered S3, and took S2's heading out.
  SO.mergeScene('two');
  st().edit((d) => void (d.lesson!.scenes.three.wpm = 150));
  await st().saveNow();
  S.useStore.setState({ lockedLines: [HEADING, '## S3 · Last'] } as never);
  st().restoreProtected();
  assert.deepEqual(MD.scenesOf(st().doc.script!).map((s) => s.heading), ['S1 · Pricing a part', 'S3 · Last']);
  assert.equal(
    flashes.at(-1),
    "Put back 1 protected heading. “S2 · Swinging math” can't come back this way: a merge or delete here took it out. Ctrl+Z back past that, or Drop all my script edits.",
  );
});

test("a saved merge undone after the author's edit on disk, and refused: its staging waits with the script, so the files still agree", async () => {
  disk.refuse = false;
  SO.mergeScene('two');
  await st().saveNow();
  assert.deepEqual([els('one'), MD.scenesOf(MD.parseScript(disk.md)).map((s) => s.id)], [['h', 'w', 't2'], ['one', 'three']]);
  // The author signs off on disk: the merge's step is carried over the marker, and the lock now refuses to move what is above it.
  await write(`${disk.md}\n--- reviewed at 10/10/26\n`);
  disk.refuseAll = true;
  disk.sent.length = 0;
  st().undo();
  await st().saveNow();
  assert.equal(st().conflict.script, 'locked');
  assert.deepEqual(disk.sent, [{ script: true, lesson: true, paired: true }]);
  // Still the merged staging, as the merged script on disk wants: S1 keeps what came in, and no orphan comes back.
  assert.deepEqual([els('one'), Object.keys(disk.lesson.scenes).sort()], [['h', 'w', 't2'], ['one', 'three']]);
  assert.equal(st().paired, true);
  // The redo is the file again: nothing waits.
  st().redo();
  await st().saveNow();
  assert.deepEqual([st().conflict.script, st().paired, st().save], [null, false, 'saved']);
  assert.deepEqual([els('one'), MD.scenesOf(MD.parseScript(disk.md)).map((s) => s.id)], [['h', 'w', 't2'], ['one', 'three']]);
  // Undone again, a staging edit made since waits with it too.
  st().undo();
  st().edit((d) => void (d.lesson!.scenes.three.wpm = 150));
  await st().saveNow();
  assert.equal(st().conflict.script, 'locked');
  assert.deepEqual([els('one'), disk.lesson.scenes.three.wpm], [['h', 'w', 't2'], undefined]);
});

test('a merge undone and saved, then redone over a change on disk and refused: its staging waits, so S2 keeps its staging and take', async () => {
  disk.refuse = false;
  disk.lesson.scenes.two.audio = { src: 'vo/L/two-1.m4a', duration: 3, take: 'two-1' };
  await st().reloadStaging();
  SO.mergeScene('two');
  await st().saveNow();
  st().undo();
  await st().saveNow();
  assert.deepEqual([els('one'), els('two'), disk.lesson.scenes.two.audio?.take], [['h'], ['w', 't2'], 'two-1']);
  await write(disk.md.replace('Three %%cue:words%%words here.', 'Three %%cue:words%%words here, and more.'));
  disk.refuseAll = true;
  disk.sent.length = 0;
  st().redo();
  await st().saveNow();
  assert.equal(st().conflict.script, 'locked');
  assert.deepEqual(disk.sent, [{ script: true, lesson: true, paired: true }]);
  assert.deepEqual([els('one'), els('two'), disk.lesson.scenes.two.audio?.take], [['h'], ['w', 't2'], 'two-1']);
});

test('an ordinary script edit refused: the staging keeps saving on its own', async () => {
  disk.refuseAll = true;
  st().edit((d) => void (MD.scenesOf(d.script!)[2].blocks.find((b) => b.kind === 'vo')!.text += ' Again.'));
  st().edit((d) => void (d.lesson!.scenes.three.wpm = 150));
  await st().saveNow();
  assert.equal(st().conflict.script, 'locked');
  assert.deepEqual(disk.sent, [{ script: true, lesson: true, paired: false }]);
  assert.equal(disk.lesson.scenes.three.wpm, 150);
  assert.equal(st().paired, false);
});

test("while a refused script edit waits, a merge, split or staging move doesn't start, so its refusal isn't blamed on them", async () => {
  // The author's heading typed over: refused, and waiting.
  st().edit((d) => void (MD.scenesOf(d.script!)[1].heading = 'S2 · Swinging maths'));
  await st().saveNow();
  assert.deepEqual([st().conflict.script, st().lockedLines], ['locked', [HEADING]]);
  const before = st().doc;
  SO.mergeScene('three');
  assert.equal(st().doc, before);
  assert.equal(
    flashes.at(-1),
    'Your last script edit was refused: settle it first (Put the protected lines back, or Drop all my script edits, in the banner), then merge S3 into S2. Until then the merge would only wait with it.',
  );
  SO.splitSceneAt('one', 1, { id: 'later', title: 'Later' });
  assert.equal(st().doc, before);
  assert.match(flashes.at(-1)!, /^Your last script edit was refused: .*, then split S1 here\. Until then the split would only wait with it\.$/);
  await st().saveNow();
  assert.ok(!flashes.some((f) => /refused the merge|refused the split/.test(f)), flashes.join('\n'));
  // Settled, they start again.
  await st().reloadScript();
  SO.mergeScene('three');
  assert.deepEqual(MD.scenesOf(st().doc.script!).map((s) => s.id), ['one', 'two']);
});

test('Drop all my script edits after a change on disk carried the history over: the steps before the merge stay', async () => {
  // A staging edit saved, then a merge refused but edited since, so it waits.
  st().edit((d) => void (d.lesson!.scenes.one.wpm = 100));
  await st().saveNow();
  SO.mergeScene('two');
  st().edit((d) => void (d.lesson!.scenes.three.wpm = 150));
  await st().saveNow();
  assert.equal(st().conflict.script, 'locked');
  await write(disk.md.replace('Three %%cue:words%%words here.', 'Three %%cue:words%%words here, and more.'));
  assert.equal(st().past.length, 3);
  await st().reloadScript();
  // Back to the step before the merge, the wpm edit in it; the step before that is still there to undo to.
  assert.deepEqual(MD.scenesOf(st().doc.script!).map((s) => s.id), ['one', 'two', 'three']);
  assert.deepEqual([st().doc.lesson!.scenes.one.wpm, st().doc.lesson!.scenes.two.elements.map((e) => e.id)], [100, ['w', 't2']]);
  assert.equal(st().past.length, 1);
  assert.match(flashes.at(-1)!, /^Dropped your script edits, and the merge, split or staging move among them: its staging is back as it was before it, and staging edits since then went too\.$/);
  st().undo();
  assert.equal(st().doc.lesson!.scenes.one.wpm, undefined);
  // With the file's script: undo never brings the dropped text back.
  assert.match(MD.serializeScript(st().doc.script!), /words here, and more\./);
  await st().saveNow();
  assert.deepEqual([st().save, disk.lesson.scenes.one.wpm, els('two')], ['saved', undefined, ['w', 't2']]);
});

test("Drop all my script edits when no undo step's staging fits the file's scenes: the file's staging, and the flash says the history went", async () => {
  disk.refuse = false;
  SO.mergeScene('two');
  await st().saveNow();
  await write(`${disk.md}\n--- reviewed at 10/10/26\n`);
  disk.refuseAll = true;
  st().undo();
  await st().saveNow();
  assert.equal(st().conflict.script, 'locked');
  await st().reloadScript();
  assert.deepEqual(MD.scenesOf(st().doc.script!).map((s) => s.id), ['one', 'three']);
  assert.deepEqual(st().doc.lesson!.scenes.one.elements.map((e) => e.id), ['h', 'w', 't2']);
  assert.deepEqual([st().past.length, st().future.length], [0, 0]);
  assert.equal(
    flashes.at(-1),
    "Dropped your script edits. Their staging fit only them, and no undo step's staging fits the file's scenes: the staging is the file's, and the undo history went.",
  );
});

test('Drop all my script edits keeps the undo steps whose staging fits, and drops older ones that would bring back a saved merge', async () => {
  disk.refuse = false;
  SO.mergeScene('two');
  await st().saveNow();
  st().edit((d) => void (d.lesson!.scenes.one.wpm = 100));
  disk.refuseAll = true;
  st().edit((d) => void (MD.scenesOf(d.script!)[1].blocks.find((b) => b.kind === 'vo')!.text += ' Again.'));
  await st().saveNow();
  assert.equal(st().conflict.script, 'locked');
  assert.equal(st().past.length, 3);
  await st().reloadScript();
  // The typing goes, the wpm edit stays, and so does the step before it; the one before the merge goes.
  assert.deepEqual([st().doc.lesson!.scenes.one.wpm, st().past.length], [100, 2]);
  assert.equal(flashes.at(-1), "Dropped your script edits. Undo steps whose staging doesn't fit the file's scenes went too.");
});

test('the top bar says what the lock refused: a heading, a reviewed marker, the line endings', async () => {
  const type = (t: string) => st().edit((d) => void (MD.scenesOf(d.script!)[2].blocks.find((b) => b.kind === 'vo')!.text += t));
  st().edit((d) => void (MD.scenesOf(d.script!)[1].heading = 'S2 · Swinging maths'));
  await st().saveNow();
  assert.equal(st().saveError, 'a script edit changes a protected heading');
  await st().reloadScript();
  disk.refuseAll = true;
  type(' Again.');
  await st().saveNow();
  assert.equal(st().saveError, 'a script edit changes a reviewed marker or the text above it');
  disk.eol = true;
  type(' And again.');
  await st().saveNow();
  assert.equal(st().saveError, 'the script mixes CRLF and LF line endings');
  // Right after a merge, its flash says why too.
  await st().reloadScript();
  SO.mergeScene('two');
  await st().saveNow();
  assert.equal(flashes.at(-1), 'The locked editor refused the merge: the script mixes CRLF and LF line endings. It is undone, staging and all; nothing of it was saved.');
});

test('Drop all my script edits keeps what the last step did outside this video (a slot renamed in others): undo still undoes it there', async () => {
  disk.refuseAll = true;
  st().edit((d) => void (MD.scenesOf(d.script!)[1].blocks.find((b) => b.kind === 'vo')!.text += ' Again.'));
  await st().saveNow();
  assert.equal(st().conflict.script, 'locked');
  st().edit((d) => void (d.lesson!.scenes.one.wpm = 100));
  let undone = 0;
  S.markOutside(st().doc, { undo: async () => void undone++, redo: async () => undefined });
  await st().reloadScript();
  assert.equal(st().doc.lesson!.scenes.one.wpm, 100);
  st().undo();
  assert.deepEqual([st().doc.lesson!.scenes.one.wpm, undone], [undefined, 1]);
});

test("Use the file's staging, then the same field typed in again straight away: that is an undo step of its own", async () => {
  st().edit((d) => void (d.lesson!.scenes.one.wpm = 120), 'wpm');
  await st().reloadStaging();
  assert.equal(st().doc.lesson!.scenes.one.wpm, undefined);
  st().edit((d) => void (d.lesson!.scenes.one.wpm = 130), 'wpm');
  assert.equal(st().past.length, 1);
  st().undo();
  assert.equal(st().doc.lesson!.scenes.one.wpm, undefined);
});

test('the video opened again (Back, then its row), then the same field typed in again straight away: an undo step of its own', async () => {
  st().edit((d) => void (d.lesson!.scenes.one.wpm = 120), 'wpm');
  await st().openLesson('L');
  assert.equal(st().past.length, 0);
  st().edit((d) => void (d.lesson!.scenes.one.wpm = 130), 'wpm');
  assert.equal(st().past.length, 1);
});

/** Another tab edits the staging and saves; this tab hasn't looked at the disk since. */
const otherTab = (fn: (l: LessonDoc) => void) => {
  disk.stale = true;
  disk.lesson = structuredClone(disk.lesson);
  fn(disk.lesson);
};
const ids = (l: LessonDoc) => Object.values(l.scenes).flatMap((sc) => sc.elements.map((e) => e.id));
const scenes = () => MD.scenesOf(MD.parseScript(disk.md)).map((s) => s.id);

test("a merge whose staging clashes with another tab's: the script waits with it, and Keep mine keeps the other tab's element too", async () => {
  disk.refuse = false;
  otherTab((l) => void l.scenes.two.elements.push(txt('b9')));
  SO.mergeScene('two');
  await st().saveNow();
  // Neither file changed: the merged script didn't go in without its staging.
  assert.deepEqual(disk.sent, [{ script: true, lesson: true, paired: true }]);
  assert.deepEqual([disk.md, els('one'), els('two')], [SCRIPT, ['h'], ['w', 't2', 'b9']]);
  assert.deepEqual(
    st().clashes.sidecar.map((c) => [c.name, c.detail]),
    [['S2 · Swinging math', 'deleted here; the file added “b9”']],
  );
  // Here, what moved is in S1 once, and what the other tab added is staging for a scene the script no longer has.
  assert.deepEqual([here('one'), here('two')], [['h', 'w', 't2'], ['b9']]);
  // Nothing more goes while the clash waits, the script included.
  await st().saveNow();
  assert.equal(disk.sent.length, 1);
  st().resolveClash('sidecar', st().clashes.sidecar[0].key, 'mine');
  await st().saveNow();
  assert.deepEqual(disk.sent.at(-1), { script: true, lesson: true, paired: true });
  assert.deepEqual([scenes(), els('one'), els('two')], [['one', 'three'], ['h', 'w', 't2'], ['b9']]);
  assert.equal(st().save, 'saved');
});

test("the same, Use the file's: the other tab's element is kept, and what the merge moved isn't doubled", async () => {
  disk.refuse = false;
  otherTab((l) => void l.scenes.two.elements.push(txt('b9')));
  SO.mergeScene('two');
  await st().saveNow();
  st().resolveClash('sidecar', st().clashes.sidecar[0].key, 'theirs');
  await st().saveNow();
  assert.deepEqual([scenes(), els('one'), els('two')], [['one', 'three'], ['h', 'w', 't2'], ['b9']]);
  assert.equal(ids(disk.lesson).filter((x) => x === 'w').length, 1);
  assert.equal(st().save, 'saved');
});

test('a merge while another tab moved an element it moves: no clash, and the move goes where the element went', async () => {
  disk.refuse = false;
  otherTab((l) => void (l.scenes.two.elements.find((e) => e.id === 'w')!.x = 1234));
  SO.mergeScene('two');
  await st().saveNow();
  assert.deepEqual([disk.md, st().clashes.sidecar], [SCRIPT, []]);
  await st().saveNow();
  assert.deepEqual([scenes(), els('one'), Object.keys(disk.lesson.scenes).sort()], [['one', 'three'], ['h', 'w', 't2'], ['one', 'three']]);
  assert.equal(disk.lesson.scenes.one.elements.find((e) => e.id === 'w')!.x, 1234);
});

test('a merge while the staging file is gone: the script waits with it, and Put it back writes both', async () => {
  disk.refuse = false;
  disk.gone = true;
  SO.mergeScene('two');
  await st().saveNow();
  assert.deepEqual(disk.sent, [{ script: true, lesson: true, paired: true }]);
  assert.deepEqual([disk.md, st().conflict.sidecar], [SCRIPT, 'gone']);
  // Nothing more goes until the author chooses, the script included.
  await st().saveNow();
  assert.equal(disk.sent.length, 1);
  st().resolveClash('sidecar', '*', 'mine');
  await st().saveNow();
  assert.deepEqual(disk.sent.at(-1), { script: true, lesson: true, paired: true });
  assert.deepEqual([scenes(), els('one'), Object.keys(disk.lesson.scenes).sort()], [['one', 'three'], ['h', 'w', 't2'], ['one', 'three']]);
  assert.equal(st().save, 'saved');
});

test('a script the lock refuses outright (a 422): it waits with a banner giving the reason, a merge right before it is undone, and the staging still saves', async () => {
  disk.refuse = false;
  disk.reject = 'Nothing saved: new VO words would be heard with no [NEW VO tag outside the %% comments (“Three words here.”). Close the comment above that line, or take out its %%.';
  const why = 'new VO words would be heard with no [NEW VO tag outside the %% comments (“Three words here.”). Close the comment above that line, or take out its %%.';
  // An ordinary edit: it stays on screen and waits, as one refused for a protected line does.
  st().edit((d) => void (MD.scenesOf(d.script!)[2].blocks.find((b) => b.kind === 'vo')!.text += ' Again.'));
  st().edit((d) => void (d.lesson!.scenes.three.wpm = 150));
  await st().saveNow();
  assert.deepEqual([st().conflict.script, st().lockedRefusal, st().lockedLines], ['locked', why, []]);
  assert.deepEqual([st().save, st().saveError], ['error', why]);
  // Nothing was written with it; the staging then went alone, and the script isn't sent again until it changes.
  assert.deepEqual(disk.sent, [{ script: true, lesson: true, paired: false }]);
  await st().saveNow();
  assert.deepEqual(disk.sent.slice(1), [{ script: false, lesson: true, paired: false }]);
  assert.deepEqual([disk.md, disk.lesson.scenes.three.wpm], [SCRIPT, 150]);
  // Undone back to the file, nothing waits.
  st().undo();
  st().undo();
  await st().saveNow();
  assert.deepEqual([st().conflict.script, st().save], [null, 'saved']);
  // A merge right before it: undone whole, staging and all, and the flash gives the server's reason.
  SO.mergeScene('two');
  await st().saveNow();
  assert.deepEqual(MD.scenesOf(st().doc.script!).map((s) => s.id), ['one', 'two', 'three']);
  assert.deepEqual([els('one'), els('two')], [['h'], ['w', 't2']]);
  assert.deepEqual([st().conflict.script, st().save], [null, 'saved']);
  assert.equal(flashes.at(-1), `The locked editor refused the merge: ${why.replace(/\.$/, '')}. It is undone, staging and all; nothing of it was saved.`);
});
