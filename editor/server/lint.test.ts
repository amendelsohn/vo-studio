// What a render would draw as nothing, wherever it comes from. The lint checks a scratch project, with its own library
// and public folder, so a real project is never touched. The core has no assets of its own, so the asset cases are
// driven by a small plugin defined here. Run: node scripts/test.mjs editor/server/lint
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { ElementBase, LessonDoc } from '../../src/doc/types';
import { installProject } from '../../src/plugin/registry';
import { defineElement, definePlugin, type AssetKind, type CheckDef } from '../../src/plugin/types';
import { scratchDir } from './test-scratch';

const SCRATCH = scratchDir('lint');
// The project the lint reads is the one VO_STUDIO_PROJECT names when its paths are first imported: set here, before.
const R = SCRATCH.dir;
process.env.VO_STUDIO_PROJECT = R;
const base = { x: 200, y: 200, w: 200, h: 280, rotation: 0, scale: 1, opacity: 1 };

/* ------------------------------------------------------------ the test plugin */

const GOOD = 'good-pic';
const NAMED = 'named';
/** A special value: not an asset, and never missing. */
const BLANK = '__blank';
const PICS: Record<string, string> = { [GOOD]: GOOD, [NAMED]: 'Named Pic' };

const picKind: AssetKind = {
  kind: 'test.pic',
  label: 'Test picture',
  plural: 'Test pictures',
  has: (k) => Object.hasOwn(PICS, k),
  name: (k) => PICS[k] ?? k,
  specials: [{ value: BLANK, label: 'Blank' }],
};

/** One picture, in a slot or not. `sheet`: a file it draws. `runs`: frames it animates itself from its entrance. `n`: a count. */
interface PicEl extends ElementBase {
  type: 'test.pic';
  pic: string | null;
  sheet?: string;
  runs?: number;
  n?: number;
}

const picEl = defineElement<PicEl>({
  type: 'test.pic',
  label: 'Test picture',
  Body: () => null,
  create: () => ({ w: 200, h: 280, pic: null }),
  heightFor: (_el, w) => w * 1.4,
  slot: { field: 'pic', kind: 'test.pic' },
  picks: { kind: 'test.pic', targets: (el) => [{ key: '', value: el.pic, slot: el.slot, label: 'the picture' }] },
  name: (el, { args }) => {
    const shows = (el.slot ? args[el.slot] : undefined) ?? el.pic;
    return typeof shows === 'string' && Object.hasOwn(PICS, shows) ? PICS[shows] : shows === BLANK ? 'blank' : 'no picture';
  },
  files: (el) => (el.sheet ? [el.sheet] : []),
  spans: (el, cue) => (el.runs ? [[cue(el.enter?.cue ?? null), el.runs]] : []),
  counts: ['n'],
});

/** A row of pictures, each with a slot of its own or none. Its moves only lift them: which is which is the base's. */
interface RowEl extends ElementBase {
  type: 'test.row';
  pics: { pic: string | null; slot?: string }[];
}

const rowEl = defineElement<RowEl>({
  type: 'test.row',
  label: 'Test row',
  Body: () => null,
  create: () => ({ w: 600, h: 280, pics: [] }),
  slots: (el) => el.pics.flatMap((p) => (p.slot ? [{ name: p.slot, kind: 'test.pic', held: p.pic }] : [])),
  picks: { kind: 'test.pic', targets: (el) => el.pics.map((p, i) => ({ key: String(i), value: p.pic, slot: p.slot, label: `picture ${i + 1}` })) },
  applyProps: (el, props) => ({ ...el, ...props, pics: el.pics }),
});

/** An element whose assets are of a kind nothing registered: as a project is left with half a plugin. */
const looseEl = defineElement<PicEl & { type: string }>({
  type: 'test.loose',
  label: 'Loose',
  Body: () => null,
  create: () => ({ w: 200, h: 280, pic: null }),
  picks: { kind: 'test.unregistered', targets: (el) => [{ key: '', value: el.pic, label: 'the picture' }] },
});

/**
 * A check that reads marks in a text's words, counts the elements named zz-twin in a scene, and reads a library doc's
 * or a template's description.
 */
const shout: CheckDef = {
  id: 'test.shout',
  element: (el, ctx) => {
    const text = (el as { text?: unknown }).text;
    if (typeof text !== 'string') return [];
    if (text.includes('ZZ-THROW')) throw new Error('boom');
    const out: { level: 'error' | 'warn'; message: string }[] = [];
    if (text.includes('ZZ-LOUD')) out.push({ level: 'warn', message: `${ctx.name} shouts at ${ctx.path} with ${JSON.stringify(ctx.args)}` });
    // Where it is: placed in what is being checked, or drawn inside an instance there (which one, of which doc).
    if (text.includes('ZZ-WHERE'))
      out.push({ level: 'warn', message: `${ctx.name} is ${ctx.placed ? 'placed' : 'drawn'}${ctx.inside ? ` inside ${ctx.inside.el.id} of ${ctx.inside.doc.id} (${(ctx.inside.el as { ref?: string }).ref})` : ''}` });
    if (text.includes('ZZ-BAD')) out.push({ level: 'error', message: `${ctx.name} is bad` });
    const file = /ZZ-FILE:(\S+)/.exec(text)?.[1];
    if (file && !ctx.hasFile(file)) out.push({ level: 'error', message: `${ctx.name} needs public/${file}` });
    const ref = /ZZ-DOC:(\S+)/.exec(text)?.[1];
    if (ref && !ctx.docOf(ref)) out.push({ level: 'warn', message: `${ctx.name} names ${ref}, which is no doc` });
    return out;
  },
  scene: (scene, ctx) => {
    const twins = scene.elements.filter((e) => e.name === 'zz-twin');
    return twins.length > 1 ? [{ level: 'warn', message: `${twins.length} twins at ${ctx.fps} fps, the first a ${ctx.nameOf({ ...twins[0], name: undefined })}` }] : [];
  },
  doc: (d, ctx) => {
    const note = (d as { description?: string }).description ?? '';
    if (note.includes('ZZ-THROW')) throw new Error('doc boom');
    const out: { level: 'error' | 'warn'; message: string }[] = [];
    if (note.includes('ZZ-NOTE')) out.push({ level: 'warn', message: `${d.kind} "${d.name}" has a note, with ${d.elements.length} element(s)` });
    if (note.includes('ZZ-BAD')) out.push({ level: 'error', message: `${d.kind} "${d.name}" is bad` });
    const file = /ZZ-FILE:(\S+)/.exec(note)?.[1];
    if (file && !ctx.hasFile(file)) out.push({ level: 'error', message: `"${d.name}" needs public/${file}` });
    const ref = /ZZ-DOC:(\S+)/.exec(note)?.[1];
    if (ref && !ctx.docOf(ref)) out.push({ level: 'warn', message: `"${d.name}" names ${ref}, which is no doc` });
    return out;
  },
};

const testPlugin = definePlugin({
  name: 'test',
  elements: [picEl, rowEl, looseEl],
  assets: [picKind],
  checks: [shout],
  // An inline icon drawn from a file, and one drawn in code.
  symbols: { 'zz-coin': { w: 1, h: 1, render: () => null, files: ['symbols/zz-coin.png'] }, 'zz-dot': { w: 1, h: 1, render: () => null } },
  // A backdrop that draws a picture of its own choosing over a texture.
  backgrounds: [{ kind: 'test.wall', label: 'Wall', render: () => null, files: (bg) => ['walls/zz-texture.png', ...(typeof bg.art === 'string' ? [bg.art] : [])] }],
  // Coded clips: one that draws a file, one that draws none.
  clips: [
    { id: 'test.outro', label: 'Outro', component: () => null, durationInFrames: 90, files: ['clips/zz-outro-logo.png'] },
    { id: 'test.cold', label: 'Cold open', component: () => null, durationInFrames: 45 },
  ],
});

/* --------------------------------------------------------------------- setup */

type Lint = (l: LessonDoc, scenes?: string[]) => { errors: string[]; warnings: string[] };
let lint: Lint;
let lintLibrary: () => { errors: string[]; warnings: string[] };

const doc = (dir: string, d: Record<string, unknown>) => writeFileSync(join(R, 'content/library', dir, `${d.id}.json`), JSON.stringify(d));
/** A file under the project's `public/`. */
const pub = (rel: string) => {
  mkdirSync(dirname(join(R, 'public', rel)), { recursive: true });
  writeFileSync(join(R, 'public', rel), 'x');
};
/** A video of one scene, on the theme's backdrop, that plays no clip. */
const lesson = (elements: unknown[]): LessonDoc =>
  ({
    id: 'T',
    fps: 30,
    order: ['s'],
    scenes: { s: { title: 's', background: { kind: 'color' }, camera: [], cues: {}, timing: { source: 'clock', frames: { turn: 10 }, end: 100, words: 1 }, elements } },
    video: { defaultTransition: { kind: 'dip', dur: 24 }, transitions: {}, exclude: [], outro: null, inserts: [], endsFade: 12 },
  }) as unknown as LessonDoc;
const pic = (id: string, pic: string | null, extra: Record<string, unknown> = {}) => ({ ...base, id, type: 'test.pic', pic, ...extra });
const missing = (key: string) => `test picture "${key}", which the project doesn't have`;

before(async () => {
  for (const d of ['components', 'layouts', 'templates']) mkdirSync(join(R, 'content/library', d), { recursive: true });
  mkdirSync(join(R, 'public'), { recursive: true });
  const component = { version: 1, kind: 'component', size: { w: 400, h: 400 }, cues: [] };
  doc('components', { ...component, id: 'zz-hard', name: 'hard', params: [], elements: [pic('c1', 'NOT-A-PIC-in-library')] });
  doc('components', { ...component, id: 'zz-plain', name: 'plain', params: [], elements: [pic('c1', GOOD)] });
  doc('components', { ...component, id: 'zz-slot', name: 'slot', params: [{ name: 'c', kind: 'test.pic', default: GOOD }], elements: [pic('c1', null, { slot: 'c' })] });
  // Left of the frame by its w alone; scaled up, it reaches in. Scaled down, the other one is out.
  doc('components', { ...component, id: 'zz-scaled', name: 'scaled', params: [], elements: [pic('big', GOOD, { name: 'big', x: -60, w: 100, scale: 3 }), pic('small', GOOD, { name: 'small', x: -30, scale: 0.2 })] });
  // Filling a slot its doc has since renamed.
  doc('components', { ...component, id: 'zz-stale', name: 'stale', params: [], elements: [{ ...base, id: 'in', type: 'instance', ref: 'zz-slot', args: { old: GOOD } }] });
  // Asset slots with defaults (one the kind names, one a special value, one shown by nothing) and a text slot with one.
  doc('layouts', {
    ...component,
    kind: 'layout',
    id: 'zz-pair',
    name: 'pair',
    params: [
      { name: 'a', kind: 'test.pic', default: NAMED },
      { name: 'b', kind: 'test.pic', default: GOOD },
      { name: 'down', kind: 'test.pic', default: BLANK },
      { name: 'unseen', kind: 'test.pic', default: GOOD },
      { name: 't', kind: 'text', default: 'Sample words' },
    ],
    elements: [pic('ca', null, { slot: 'a' }), pic('cb', null, { slot: 'b' }), pic('cd', null, { slot: 'down' }), { ...base, id: 'tx', type: 'text', text: 'x', slot: 't' }],
  });
  // An instance of zz-slot it never fills, one it fills itself, and one hidden in the doc: zz-slot's own default shows
  // through the first only.
  doc('components', { ...component, id: 'zz-outer', name: 'outer', params: [], elements: [{ ...base, id: 'in', type: 'instance', ref: 'zz-slot', args: {} }] });
  doc('components', { ...component, id: 'zz-outer-set', name: 'outer set', params: [], elements: [{ ...base, id: 'in', type: 'instance', ref: 'zz-slot', args: { c: NAMED } }] });
  doc('components', { ...component, id: 'zz-outer-hid', name: 'outer hid', params: [], elements: [{ ...base, id: 'in', type: 'instance', ref: 'zz-slot', args: {}, hidden: true }] });
  // Its own slot, with a default, passed through to zz-slot's; and a slot picture hidden in the doc itself.
  doc('layouts', {
    ...component,
    kind: 'layout',
    id: 'zz-pass',
    name: 'pass',
    params: [{ name: 'x', kind: 'test.pic', default: NAMED }],
    elements: [{ ...base, id: 'i1', type: 'instance', ref: 'zz-slot', args: { c: { $param: 'x' } } }],
  });
  // An asset slot with no default: nothing shows in it until a use fills it.
  doc('components', { ...component, id: 'zz-bare', name: 'bare', params: [{ name: 'c', kind: 'test.pic' }], elements: [pic('c1', null, { slot: 'c' })] });
  doc('components', { ...component, id: 'zz-hid-pic', name: 'hid pic', params: [{ name: 'c', kind: 'test.pic', default: GOOD }], elements: [pic('c1', null, { slot: 'c', hidden: true })] });
  // Saved before params were kept: the editor and renders migrate it to `params: []`.
  doc('components', { id: 'zz-old', kind: 'component', name: 'old', elements: [pic('c1', GOOD)] });
  doc('layouts', {
    ...component,
    kind: 'layout',
    id: 'zz-layout',
    name: 'layout',
    params: [{ name: 'x', kind: 'test.pic' }],
    elements: [{ ...base, id: 'i1', type: 'instance', ref: 'zz-slot', args: { c: { $param: 'x' } } }],
  });
  // Its slot "y", with no default, passed through to zz-layout's "x", which has none either: zz-slot's default shows.
  doc('layouts', {
    ...component,
    kind: 'layout',
    id: 'zz-chain',
    name: 'chain',
    params: [{ name: 'y', kind: 'test.pic' }],
    elements: [{ ...base, id: 'j', type: 'instance', ref: 'zz-layout', args: { x: { $param: 'y' } } }],
  });
  // An instance of zz-layout it never fills, and one of zz-outer: zz-slot's default shows in each, one and two deep.
  doc('layouts', { ...component, kind: 'layout', id: 'zz-mid', name: 'mid', params: [], elements: [{ ...base, id: 'm', type: 'instance', ref: 'zz-layout', args: {} }] });
  doc('layouts', { ...component, kind: 'layout', id: 'zz-deep', name: 'deep', params: [], elements: [{ ...base, id: 'm', type: 'instance', ref: 'zz-outer', args: {} }] });
  // Its slot "gone" passed through to a slot zz-slot has since lost; "x" still reaches one.
  doc('layouts', {
    ...component,
    kind: 'layout',
    id: 'zz-dangling',
    name: 'dangling',
    params: [{ name: 'x', kind: 'test.pic' }, { name: 'gone', kind: 'test.pic', default: GOOD }],
    elements: [{ ...base, id: 'i1', type: 'instance', ref: 'zz-slot', args: { c: { $param: 'x' } } }],
  });
  // A row of two pictures, each in a slot of its own.
  doc('components', {
    ...component,
    id: 'zz-row',
    name: 'row',
    params: [{ name: 'p1', kind: 'test.pic' }, { name: 'p2', kind: 'test.pic', default: GOOD }],
    elements: [{ ...base, id: 'r', type: 'test.row', pics: [{ pic: null, slot: 'p1' }, { pic: null, slot: 'p2' }] }],
  });
  // A slot whose default the project doesn't have, and an element of a type nothing draws.
  doc('components', { ...component, id: 'zz-bad-default', name: 'bad default', params: [{ name: 'c', kind: 'test.pic', default: 'NOT-A-PIC-by-default' }], elements: [pic('c1', null, { slot: 'c' })] });
  doc('components', { ...component, id: 'zz-stranger', name: 'stranger', params: [], elements: [{ ...base, id: 'who', type: 'other.thing' }] });
  // A sum on a plate whose words a use fills, held back by reveal marks: its own @own, and the scene's cues.
  doc('components', { ...component, id: 'zz-sum', name: 'sum', cues: ['own'], params: [{ name: 'sum', kind: 'text' }], elements: [{ ...base, id: 't', type: 'text', text: 'sum', size: 60, slot: 'sum' }] });
  // Texts with a minH that is a height, and ones that aren't.
  const minH = (id: string, v: unknown) => ({ ...base, id, type: 'text', text: id, size: 40, minH: v });
  doc('layouts', { ...component, kind: 'layout', id: 'zz-minh', name: 'minh', params: [], elements: [minH('fine', 90), minH('word', 'abc'), minH('below', -5)] });
  // Words a use fills, and words of its own that the test plugin's check reads; a doc whose default does.
  doc('components', { ...component, id: 'zz-say', name: 'say', params: [{ name: 'w', kind: 'text', default: 'quiet' }], elements: [{ ...base, id: 't', type: 'text', text: 'x', size: 40, slot: 'w' }] });
  doc('components', { ...component, id: 'zz-says-loud', name: 'says loud', params: [{ name: 'w', kind: 'text', default: 'ZZ-LOUD by default' }], elements: [{ ...base, id: 't', type: 'text', text: 'x', size: 40, slot: 'w' }, { ...base, id: 'bad', type: 'text', text: 'ZZ-BAD in a doc', size: 40 }] });
  // A template: its elements go into a scene as they are.
  doc('templates', { version: 1, kind: 'template', id: 'zz-template', name: 'template', cues: [], elements: [pic('c1', 'NOT-A-PIC-in-template'), { ...base, id: 'who', type: 'other.thing' }, { ...base, id: 't', type: 'text', text: 'ZZ-LOUD in a template', size: 40 }] });
  // A doc and a template the plugin's check has something to say about as a whole, and one that breaks it.
  doc('components', { ...component, id: 'zz-noted', name: 'noted', description: 'ZZ-NOTE ZZ-FILE:notes/zz-gone.txt ZZ-DOC:zz-nope', params: [], elements: [{ ...base, id: 't', type: 'text', text: 'x', size: 40 }] });
  doc('layouts', { ...component, kind: 'layout', id: 'zz-noted-bad', name: 'noted bad', description: 'ZZ-BAD ZZ-DOC:zz-noted', params: [], elements: [] });
  doc('layouts', { ...component, kind: 'layout', id: 'zz-noted-throws', name: 'noted throws', description: 'ZZ-THROW', params: [], elements: [] });
  doc('templates', { version: 1, kind: 'template', id: 'zz-noted-template', name: 'noted template', description: 'ZZ-NOTE', cues: [], elements: [] });
  // Words that say where they are checked: in a doc of their own, and in one that holds an instance of it.
  doc('components', { ...component, id: 'zz-where', name: 'where', params: [], elements: [{ ...base, id: 't', type: 'text', text: 'ZZ-WHERE', size: 40, name: 'Inner' }] });
  doc('layouts', { ...component, kind: 'layout', id: 'zz-where-out', name: 'where out', params: [], elements: [{ ...base, id: 'in', type: 'instance', ref: 'zz-where', args: {} }] });
  ({ lint, lintLibrary } = (await import('./lint')) as { lint: Lint; lintLibrary: () => { errors: string[]; warnings: string[] } });
  installProject({ plugins: [testPlugin] });
});

after(() => SCRATCH.remove());

const errorsFor = (elements: unknown[]) => lint(lesson(elements)).errors;

describe('assets that render as nothing', () => {
  test('an asset the project lacks is said with its kind, by the element that shows it', () => {
    assert.deepEqual(errorsFor([pic('a', 'NOT-A-PIC', { name: 'Hero' })]), [`T/s: Hero shows ${missing('NOT-A-PIC')}`]);
  });

  test('an asset a step swaps in', () => {
    const e = errorsFor([pic('a', GOOD, { steps: [{ id: 'st', cue: 'turn', set: {}, props: { pic: 'NOT-A-PIC-via-step' } }] })]);
    // Called by the asset it shows first, as the plugin names it.
    assert.deepEqual(e, [`T/s: ${GOOD} shows ${missing('NOT-A-PIC-via-step')}`]);
  });

  test('an asset set inside a library component', () => {
    const e = errorsFor([{ ...base, id: 'b', type: 'instance', ref: 'zz-hard', args: {} }]);
    assert.deepEqual(e, [`T/s: hard > no picture shows ${missing('NOT-A-PIC-in-library')}`]);
    assert.ok(lintLibrary().errors.includes(`library/zz-hard: no picture shows ${missing('NOT-A-PIC-in-library')}`), lintLibrary().errors.join('\n'));
  });

  test('a child asset set through an instance\'s overrides', () => {
    const e = errorsFor([{ ...base, id: 'c', type: 'instance', ref: 'zz-plain', args: {}, overrides: { c1: { pic: 'NOT-A-PIC-via-override' } } }]);
    assert.ok(e.some((x) => x.includes('NOT-A-PIC-via-override')), JSON.stringify(e));
  });

  test('an asset passed down into a nested instance\'s slot', () => {
    const e = errorsFor([{ ...base, id: 'd', type: 'instance', ref: 'zz-layout', args: { x: 'NOT-A-PIC-nested' } }]);
    assert.deepEqual(e, [`T/s: layout fills slot "x" with ${missing('NOT-A-PIC-nested')}`]);
  });

  test('assets the project has, a special value, or one filled by default are fine', () => {
    assert.deepEqual(errorsFor([pic('a', GOOD), pic('b', BLANK), pic('n', null), { ...base, id: 'c', type: 'instance', ref: 'zz-slot', args: {} }]), []);
  });

  test('an element with several places: each one it shows, a slot\'s fill by who filled it, and not what a move leaves alone', () => {
    const row = (pics: unknown[], extra: Record<string, unknown> = {}) => ({ ...base, id: 'r', type: 'test.row', name: 'Row', pics, ...extra });
    assert.deepEqual(errorsFor([row([{ pic: GOOD }, { pic: 'NOT-A-PIC-in-row' }, { pic: BLANK }, { pic: null }])]), [`T/s: Row shows ${missing('NOT-A-PIC-in-row')}`]);
    // Its definition lays a move's props over it its own way (`applyProps`): a move can't swap its pictures.
    assert.deepEqual(errorsFor([row([{ pic: GOOD }], { steps: [{ id: 'st', cue: 'turn', set: {}, props: { pics: [{ pic: 'NOT-A-PIC-by-move' }] } }] })]), []);
    assert.deepEqual(errorsFor([{ ...base, id: 'i', type: 'instance', ref: 'zz-row', args: { p1: 'NOT-A-PIC-in-slot' } }]), [`T/s: row fills slot "p1" with ${missing('NOT-A-PIC-in-slot')}`]);
    assert.deepEqual(lint(lesson([{ ...base, id: 'i', type: 'instance', ref: 'zz-row', args: { p1: NAMED, p2: GOOD } }])), { errors: [], warnings: [] });
  });

  test('a default the project lacks is said in the library', () => {
    const e = lintLibrary().errors;
    assert.ok(e.includes(`library/zz-bad-default: slot "c" defaults to ${missing('NOT-A-PIC-by-default')}`), e.join('\n'));
  });

  test('assets of a kind nothing registered are left alone: its plugin is not here to ask', () => {
    assert.deepEqual(errorsFor([{ ...base, id: 'l', type: 'test.loose', pic: 'anything' }]), []);
  });
});

describe('an element of a type nothing draws', () => {
  test('in a scene, inside an instance, and in the library', () => {
    assert.deepEqual(errorsFor([{ ...base, id: 'x1', type: 'other.thing' }]), ['T/s: x1 is a "other.thing", which no plugin in this project draws']);
    assert.deepEqual(errorsFor([{ ...base, id: 'x1', type: 'other.thing', name: 'Thing' }]), ['T/s: Thing is a "other.thing", which no plugin in this project draws']);
    assert.deepEqual(errorsFor([{ ...base, id: 'i', type: 'instance', ref: 'zz-stranger', args: {} }]), ['T/s: stranger > who is a "other.thing", which no plugin in this project draws']);
    const lib = lintLibrary().errors;
    assert.ok(lib.includes('library/zz-stranger: who is a "other.thing", which no plugin in this project draws'), lib.join('\n'));
    assert.ok(lib.includes('library/zz-template: who is a "other.thing", which no plugin in this project draws'), lib.join('\n'));
    // The core's own and the plugin's are drawn.
    assert.deepEqual(errorsFor([{ ...base, id: 't', type: 'text', text: 'words', size: 40 }, pic('p', GOOD)]), []);
  });
});

describe('slots', () => {
  test('a slot left Empty on purpose (an explicit null) is not said: the render leaves it empty, as asked', () => {
    const r = lint(lesson([{ ...base, id: 'e', type: 'instance', ref: 'zz-slot', args: { c: null } }]));
    assert.deepEqual(r.warnings, []);
    // Nor when the doc's default is what it empties, nor along a chain.
    assert.deepEqual(lint(lesson([{ ...base, id: 'e', type: 'instance', ref: 'zz-chain', args: { y: null } }])).warnings, []);
    assert.deepEqual(lint(lesson([{ ...base, id: 'e', type: 'instance', ref: 'zz-bare', args: { c: null } }])).warnings, []);
  });

  test('an asset slot never filled, with no default to show, is said empty', () => {
    assert.deepEqual(lint(lesson([{ ...base, id: 'e', type: 'instance', ref: 'zz-bare', args: {} }])).warnings, ['T/s: bare has slot "c" empty']);
  });

  test("an asset slot the video never filled shows the doc's default, and is said with the instance, slot and asset", () => {
    assert.deepEqual(lint(lesson([{ ...base, id: 'e', type: 'instance', ref: 'zz-slot', args: {} }])).warnings, [
      `T/s: slot shows its default test picture in slot the video never filled: "c" ${GOOD}. Under Slots in the instance's inspector, pick it, empty it, or click Keep this test picture to keep it`,
    ]);
    // An instance's slots in one warning, an asset named as its kind names it; a default that is a special value, a
    // slot nothing shows and a text slot are left alone. A pass-through with nothing around it to read fills nothing.
    assert.deepEqual(lint(lesson([{ ...base, id: 'p', type: 'instance', ref: 'zz-pair', name: 'My pair', args: { b: { $param: 'x' } } }])).warnings, [
      `T/s: My pair shows pair's default test pictures in slots the video never filled: "a" Named Pic, "b" ${GOOD}. Under Slots in the instance's inspector, pick each, empty them, or click Keep these test pictures to keep them`,
    ]);
  });

  test('an asset the renderer leaves out is not said: an instance hidden in Layers, or a slot element hidden there or in its doc', () => {
    const w = (e: Record<string, unknown>) => lint(lesson([{ ...base, id: 'e', type: 'instance', args: {}, ...e }])).warnings;
    assert.deepEqual(w({ ref: 'zz-slot', hidden: true }), []);
    assert.deepEqual(w({ ref: 'zz-slot', overrides: { c1: { hidden: true } } }), []);
    assert.deepEqual(w({ ref: 'zz-hid-pic' }), []);
    // A pass-through to an instance hidden for this use shows nothing either.
    assert.deepEqual(w({ ref: 'zz-pass', overrides: { i1: { hidden: true } } }), []);
  });

  test("an instance inside a doc that nothing fills shows its own doc's default, said by its path with how to select it", () => {
    const w = (e: Record<string, unknown>) => lint(lesson([{ ...base, id: 'e', type: 'instance', args: {}, ...e }])).warnings;
    // The scene's instance has no slot for it: the one inside is picked on the stage.
    assert.deepEqual(w({ ref: 'zz-outer' }), [
      `T/s: outer > slot shows its default test picture in slot the video never filled: "c" ${GOOD}. Double-click into outer, select slot, and under Slots in its inspector pick it, empty it, or click Keep this test picture to keep it`,
    ]);
    // One inside that can't be selected in a scene: picked in the doc that holds it.
    assert.deepEqual(w({ ref: 'zz-deep' }), [
      `T/s: deep > outer > slot shows its default test picture in slot the video never filled: "c" ${GOOD}. Too deep to select in a scene: pick it or empty it in outer (Edit master), which changes every scene that uses outer`,
    ]);
    // Filled by the doc around it, by this use's override, or hidden: nothing to say.
    assert.deepEqual(w({ ref: 'zz-outer-set' }), []);
    assert.deepEqual(w({ ref: 'zz-outer', overrides: { in: { args: { c: NAMED } } } }), []);
    assert.deepEqual(w({ ref: 'zz-outer-hid' }), []);
    // Passed through from a slot of the doc around it on its default: said once, as that slot's.
    assert.deepEqual(w({ ref: 'zz-pass' }), [
      `T/s: pass shows its default test picture in slot the video never filled: "x" Named Pic. Under Slots in the instance's inspector, pick it, empty it, or click Keep this test picture to keep it`,
    ]);
    assert.deepEqual(w({ ref: 'zz-pass', args: { x: GOOD } }), []);
  });

  test('a slot passed through to one with no default shows the default inside, said as the slot the author can pick', () => {
    const w = (e: Record<string, unknown>) => lint(lesson([{ ...base, id: 'e', type: 'instance', args: {}, ...e }])).warnings;
    // The scene's own instance's slot, one or two pass-throughs up; it is not empty, the default inside shows.
    assert.deepEqual(w({ ref: 'zz-layout' }), [
      `T/s: layout shows its default test picture in slot the video never filled: "x" ${GOOD}. Under Slots in the instance's inspector, pick it, empty it, or click Keep this test picture to keep it`,
    ]);
    assert.deepEqual(w({ ref: 'zz-chain' }), [
      `T/s: chain shows its default test picture in slot the video never filled: "y" ${GOOD}. Under Slots in the instance's inspector, pick it, empty it, or click Keep this test picture to keep it`,
    ]);
    // An instance inside it that never fills its own: that one's slot.
    assert.deepEqual(w({ ref: 'zz-mid' }), [
      `T/s: mid > layout shows its default test picture in slot the video never filled: "x" ${GOOD}. Double-click into mid, select layout, and under Slots in its inspector pick it, empty it, or click Keep this test picture to keep it`,
    ]);
    // Filled, or emptied on purpose, anywhere along the way: nothing to say.
    assert.deepEqual(w({ ref: 'zz-chain', args: { y: NAMED } }), []);
    assert.deepEqual(w({ ref: 'zz-mid', overrides: { m: { args: { x: NAMED } } } }), []);
    assert.deepEqual(w({ ref: 'zz-chain', args: { y: null } }), []);
  });

  test("an asset slot filled here is not said, even with the doc's default picked again", () => {
    assert.deepEqual(lint(lesson([{ ...base, id: 'e', type: 'instance', ref: 'zz-slot', args: { c: GOOD } }])).warnings, []);
    assert.deepEqual(lint(lesson([{ ...base, id: 'p', type: 'instance', ref: 'zz-pair', args: { a: NAMED, b: BLANK } }])).warnings, []);
  });

  test('a fill or cue mapping under a name the doc no longer has', () => {
    // As a video that wasn't open was left when a slot and a cue were renamed in the doc.
    const w = lint(lesson([{ ...base, id: 'e', type: 'instance', ref: 'zz-slot', args: { c: GOOD, pic2: GOOD }, cueMap: { c3: 'turn' } }])).warnings;
    // Said plainly: there is no such slot to show a default, and nothing else changes.
    assert.ok(w.includes('T/s: slot fills slot "pic2", which slot doesn\'t have, so the fill does nothing: remove it in the instance\'s inspector'), w.join('\n'));
    assert.ok(w.includes('T/s: slot maps cue @c3, which slot doesn\'t have, so the mapping does nothing: remove it in the instance\'s inspector'), w.join('\n'));
    // What a scene's override gives the layout's own instance of the doc.
    const n = lint(lesson([{ ...base, id: 'l', type: 'instance', ref: 'zz-layout', args: {}, overrides: { i1: { args: { gone: GOOD } } } }])).warnings;
    assert.ok(n.some((x) => x.startsWith('T/s: layout > slot fills slot "gone"')), n.join('\n'));
    // A doc's own slots, one passed through to an instance inside it included, are fine.
    assert.deepEqual(lint(lesson([{ ...base, id: 'l', type: 'instance', ref: 'zz-layout', args: { x: GOOD } }])).warnings, []);
    // And in the library: a doc's instance of another.
    assert.ok(lintLibrary().warnings.some((x) => x.startsWith('library/zz-stale: slot fills slot "old"')), lintLibrary().warnings.join('\n'));
  });

  test('a slot that reaches nothing: no element shows it or passes it on', () => {
    // As a layout is left when the component slot it passed its own through to is deleted.
    const lib = lintLibrary().warnings;
    assert.ok(lib.includes('library/zz-dangling: slot "gone" reaches nothing: no element of dangling shows it or passes it on, so filling it does nothing'), lib.join('\n'));
    assert.ok(!lib.some((x) => x.startsWith('library/zz-dangling: slot "x"')), lib.join('\n'));
    // A slot an element holds beyond its own (a row's pictures) is reached.
    assert.ok(!lib.some((x) => x.startsWith('library/zz-row: slot')), lib.join('\n'));
    // A use that fills it is told so where it is.
    const w = lint(lesson([{ ...base, id: 'd', type: 'instance', ref: 'zz-dangling', args: { gone: GOOD, x: GOOD } }])).warnings;
    assert.deepEqual(w, ['T/s: dangling fills slot "gone", which reaches nothing in dangling: the fill does nothing']);
  });
});

describe('timing', () => {
  test('a move still playing when the scene ends is reported', () => {
    const late = lint(lesson([pic('k', GOOD, { steps: [{ id: 's', cue: 'turn', set: { x: 300 }, dur: 120 }] })])).warnings;
    assert.ok(late.some((w) => /still playing when the scene ends: move at @turn by 30 frames/.test(w)), late.join('\n'));
    assert.equal(lint(lesson([pic('k', GOOD, { steps: [{ id: 's', cue: 'turn', set: { x: 300 } }] })])).warnings.length, 0);
  });

  test('an unnamed text or pill is called by its words', () => {
    const slow = [{ id: 's', cue: 'turn', set: { x: 300 }, dur: 120 }];
    const pill = { ...base, id: 'pi6i00ls', type: 'pill', text: '7 {check} {@b}+ 3 = {good:4}', steps: slow };
    const w = lint(lesson([pill])).warnings;
    assert.ok(w.some((x) => x.startsWith('T/s: “7 check + 3 = 4” (pill) is still playing')), w.join('\n'));
    // An icon reads as its name, as it does in Layers.
    const icon = { ...base, id: 'ic0n', type: 'pill', text: '{check} +', steps: slow };
    assert.ok(lint(lesson([icon])).warnings.some((x) => x.startsWith('T/s: “check +” (pill)')));
  });

  test("a reveal mark in an instance's slot words waits on its cue; one naming the doc's own cue is the doc's", () => {
    const sum = { ...base, id: 'eq', type: 'instance', ref: 'zz-sum', args: { sum: '1 {@turn}+ 2 {@divide}= 3 {@own}!' } };
    const w = lint(lesson([sum])).warnings;
    assert.ok(w.includes('T/s: waits on cue(s) not in the VO yet: @divide'), w.join('\n'));
  });

  test("a pill's reveal mark waits on its cue, as a text's does", () => {
    const pill = { ...base, id: 'p', type: 'pill', text: 'GO {@divide}AGAIN' };
    const w = lint(lesson([pill])).warnings;
    assert.ok(w.includes('T/s: waits on cue(s) not in the VO yet: @divide'), w.join('\n'));
  });

  test('an unnamed instance is called by its doc', () => {
    const late = lint(lesson([{ ...base, id: 'i9', type: 'instance', ref: 'zz-plain', args: {}, steps: [{ id: 's', cue: 'turn', set: { x: 300 }, dur: 120 }] }])).warnings;
    assert.ok(late.some((w) => w.startsWith('T/s: plain (instance) is still playing')), late.join('\n'));
  });
  test('a count ticks a unit every 3 frames, however short the move', () => {
    const counter = { ...base, id: 'n', type: 'counter', value: 40, steps: [{ id: 's', cue: 'turn', set: {}, props: { value: 0 }, dur: 10 }] };
    const late = lint(lesson([counter])).warnings;
    // 40 units at 3 frames each from frame 10: 30 past the end at 100.
    assert.ok(late.some((w) => /move at @turn by 30 frames/.test(w)), late.join('\n'));
    // A prop a plugin's element counts ticks the same way; one it doesn't, eases with the move.
    const ticks = (prop: string) => lint(lesson([pic('k', GOOD, { [prop]: 40, steps: [{ id: 's', cue: 'turn', set: {}, props: { [prop]: 0 }, dur: 10 }] })])).warnings;
    assert.deepEqual(ticks('n'), [`T/s: ${GOOD} (test.pic) is still playing when the scene ends: move at @turn by 30 frames`]);
    assert.deepEqual(ticks('m'), []);
  });
  test('a snap, or an instant entrance, is done on its first frame', () => {
    const at90 = { ...lesson([]) };
    (at90.scenes.s.timing.frames as Record<string, number>).turn = 95;
    at90.scenes.s.elements = [pic('k', GOOD, { enter: { cue: 'turn', preset: 'none' }, steps: [{ id: 's', cue: 'turn', set: { x: 300 }, ease: 'snap' }] }) as never];
    assert.equal(lint(at90).warnings.length, 0, lint(at90).warnings.join('\n'));
  });
  test("what a plugin's element animates itself is still playing too; on a shelf cue it never plays", () => {
    // From the start of the scene for 120 frames: 20 past the end at 100. From @turn, at 10: 30 past.
    assert.deepEqual(lint(lesson([pic('k', GOOD, { runs: 120 })])).warnings, [`T/s: ${GOOD} (test.pic) is still playing when the scene ends: its own animation by 20 frames`]);
    assert.deepEqual(lint(lesson([pic('k', GOOD, { runs: 120, enter: { cue: 'turn', preset: 'none' } })])).warnings, [
      `T/s: ${GOOD} (test.pic) is still playing when the scene ends: its own animation by 30 frames`,
    ]);
    assert.deepEqual(lint(lesson([pic('k', GOOD, { runs: 80 })])).warnings, []);
    assert.deepEqual(lint(lesson([pic('k', GOOD, { runs: 120, enter: { cue: 'later', preset: 'none' } })])).warnings, ['T/s: waits on cue(s) not in the VO yet: @later']);
  });
});

describe("a text's minH", () => {
  const text = (id: string, minH: unknown) => ({ ...base, id, type: 'text', text: id, size: 40, minH });
  test("one that isn't a height (a number, 0 or more) is said, in a scene or the library; the editor ignores it", () => {
    const w = lint(lesson([text('ok', 90), text('zero', 0), text('word', 'abc'), text('none', null), text('below', -50), text('quoted', '300')])).warnings;
    assert.deepEqual(w.filter((x) => x.includes('minH')), [
      'T/s: “word” (text) has minH "abc", which isn\'t a height: the editor ignores it. Remove it, or make it a number of 0 or more',
      'T/s: “none” (text) has minH null, which isn\'t a height: the editor ignores it. Remove it, or make it a number of 0 or more',
      'T/s: “below” (text) has minH -50, which isn\'t a height: the editor ignores it. Remove it, or make it a number of 0 or more',
      'T/s: “quoted” (text) has minH "300", which isn\'t a height: the editor ignores it. Remove it, or make it a number of 0 or more',
    ]);
    const lib = lintLibrary().warnings.filter((x) => x.startsWith('library/zz-minh'));
    assert.deepEqual(lib.map((x) => x.split(' has minH')[0]), ['library/zz-minh: “word” (text)', 'library/zz-minh: “below” (text)']);
  });
});

describe('the library as the editor reads it', () => {
  test('a doc saved before params were kept is migrated, not a crash', () => {
    assert.deepEqual(errorsFor([{ ...base, id: 'f', type: 'instance', ref: 'zz-old', args: {} }]), []);
  });
  test("outside a component's frame is where it is drawn, its scale included", () => {
    const out = lintLibrary().warnings.filter((w) => w.startsWith('library/zz-scaled'));
    assert.deepEqual(out, ["library/zz-scaled: small (test.pic) is outside the 400x400 frame, so it can't be seen while editing"]);
  });
  test('a template is checked as its elements go into a scene', () => {
    const e = lintLibrary().errors;
    assert.ok(e.includes(`library/zz-template: no picture shows ${missing('NOT-A-PIC-in-template')}`), e.join('\n'));
  });
});

describe('pictures, clips and sounds', () => {
  const image = (id: string, src: string) => ({ ...base, id, type: 'image', src });
  test('a picture whose file is missing fails the render, so it is an error; one on disk is not', () => {
    mkdirSync(join(R, 'public/images'), { recursive: true });
    writeFileSync(join(R, 'public/images/zz-here.png'), 'png');
    assert.deepEqual(errorsFor([image('p1', 'images/zz-here.png')]), []);
    const e = errorsFor([image('p1', 'images/zz-gone.png')]);
    assert.ok(e.some((x) => /^T\/s: image zz-gone shows public\/images\/zz-gone\.png, which is missing$/.test(x)), JSON.stringify(e));
  });
  test('in a library doc the scene places, or filled into a slot', () => {
    const component = { version: 1, kind: 'component', size: { w: 400, h: 400 }, cues: [] };
    doc('components', { ...component, id: 'zz-pic', name: 'pic', params: [{ name: 'p', kind: 'text', default: 'images/zz-here.png' }], elements: [image('in', 'images/zz-gone-in-doc.png'), { ...image('filled', ''), slot: 'p' }] });
    const e = errorsFor([{ ...base, id: 'i', type: 'instance', ref: 'zz-pic', args: { p: 'images/zz-gone-by-slot.png' } }]);
    assert.ok(e.some((x) => x.includes('public/images/zz-gone-in-doc.png')), JSON.stringify(e));
    assert.ok(e.some((x) => x.includes('public/images/zz-gone-by-slot.png')), JSON.stringify(e));
    assert.deepEqual(errorsFor([{ ...base, id: 'i', type: 'instance', ref: 'zz-pic', args: {} }]).filter((x) => x.includes('zz-here')), []);
  });
  test('swapped in by a move, in the scene or a library doc, or set by an override', () => {
    // A picture dropped on an image while parked on a cue: the move's props.src, which the renderer draws from the cue on.
    const swap = (src: string) => [{ id: 'st', cue: 'turn', set: {}, props: { src } }];
    const e = errorsFor([{ ...image('p1', 'images/zz-here.png'), steps: swap('images/zz-gone-by-step.png') }]);
    assert.ok(e.includes('T/s: image zz-here shows public/images/zz-gone-by-step.png from @turn, which is missing'), JSON.stringify(e));
    assert.deepEqual(errorsFor([{ ...image('p1', 'images/zz-here.png'), steps: swap('images/zz-here.png') }]), []);
    const component = { version: 1, kind: 'component', size: { w: 400, h: 400 }, cues: ['go'] };
    doc('components', { ...component, id: 'zz-pic-step', name: 'pic step', params: [], elements: [{ ...image('in', 'images/zz-here.png'), steps: [{ id: 'st', cue: 'go', set: {}, props: { src: 'images/zz-gone-in-doc-step.png' } }] }] });
    const inDoc = errorsFor([{ ...base, id: 'i', type: 'instance', ref: 'zz-pic-step', args: {} }]);
    assert.ok(inDoc.some((x) => x.includes('public/images/zz-gone-in-doc-step.png')), JSON.stringify(inDoc));
    const over = errorsFor([{ ...base, id: 'i', type: 'instance', ref: 'zz-pic-step', args: {}, overrides: { in: { src: 'images/zz-gone-by-override.png' } } }]);
    assert.ok(over.some((x) => x.includes('public/images/zz-gone-by-override.png')), JSON.stringify(over));
  });
  test('a clip or a sound whose file is missing is an error too, in the scene, a slot or a move', () => {
    mkdirSync(join(R, 'public/clips'), { recursive: true });
    writeFileSync(join(R, 'public/clips/zz-here.mp4'), 'mp4');
    const clip = (src: string, extra: Record<string, unknown> = {}) => ({ ...base, id: 'v1', type: 'video', src, ...extra });
    const sound = (src: string, extra: Record<string, unknown> = {}) => ({ ...base, id: 'a1', type: 'audio', src, ...extra });
    assert.deepEqual(lint(lesson([clip('clips/zz-here.mp4'), sound('clips/zz-here.mp4')])), { errors: [], warnings: [] });
    assert.deepEqual(errorsFor([clip('clips/zz-gone.mp4')]), ['T/s: video zz-gone shows public/clips/zz-gone.mp4, which is missing']);
    assert.deepEqual(errorsFor([sound('audio/zz-bed.mp3')]), ['T/s: sound zz-bed plays public/audio/zz-bed.mp3, which is missing']);
    const swap = [{ id: 'st', cue: 'turn', set: {}, props: { src: 'audio/zz-sting.mp3' } }];
    assert.deepEqual(errorsFor([sound('clips/zz-here.mp4', { steps: swap })]), ['T/s: sound zz-here plays public/audio/zz-sting.mp3 from @turn, which is missing']);
    const component = { version: 1, kind: 'component', size: { w: 400, h: 400 }, cues: [] };
    doc('components', { ...component, id: 'zz-clip', name: 'clip', params: [{ name: 'c', kind: 'text' }], elements: [clip('', { slot: 'c' })] });
    assert.deepEqual(errorsFor([{ ...base, id: 'i', type: 'instance', ref: 'zz-clip', args: { c: 'clips/zz-gone-by-slot.mp4' } }]), ['T/s: clip > v1 shows public/clips/zz-gone-by-slot.mp4, which is missing']);
    assert.deepEqual(lint(lesson([{ ...base, id: 'i', type: 'instance', ref: 'zz-clip', args: { c: 'clips/zz-here.mp4' } }])), { errors: [], warnings: [] });
  });
  test('a clip or a sound with no file is a warning: it draws or plays nothing', () => {
    const none = (type: string, extra: Record<string, unknown> = {}) => ({ ...base, id: 'm1', type, src: '', ...extra });
    assert.deepEqual(lint(lesson([none('video')])), { errors: [], warnings: ['T/s: m1 (video) has no file: it draws nothing'] });
    assert.deepEqual(lint(lesson([none('audio', { name: 'Bed' })])), { errors: [], warnings: ['T/s: Bed (audio) has no file: it plays nothing'] });
    // In a doc's slot no use fills.
    assert.deepEqual(lint(lesson([{ ...base, id: 'i', type: 'instance', ref: 'zz-clip', args: {} }])).warnings, ['T/s: clip > v1 (video) has no file: it draws nothing']);
    // Hidden, given a file by a move, or a picture with none: nothing to say.
    assert.deepEqual(lint(lesson([none('video', { hidden: true }), none('audio', { steps: [{ id: 'st', cue: 'turn', set: {}, props: { src: 'clips/zz-here.mp4' } }] }), none('image')])), { errors: [], warnings: [] });
  });
  test("a file a plugin's element says it draws", () => {
    assert.deepEqual(errorsFor([pic('p', GOOD, { sheet: 'images/zz-here.png' })]), []);
    assert.deepEqual(errorsFor([pic('p', GOOD, { name: 'Hero', sheet: 'sheets/zz-gone.png' })]), ['T/s: Hero draws public/sheets/zz-gone.png, which is missing']);
    // One a move swaps in.
    const e = errorsFor([pic('p', GOOD, { name: 'Hero', sheet: 'images/zz-here.png', steps: [{ id: 'st', cue: 'turn', set: {}, props: { sheet: 'sheets/zz-gone-by-step.png' } }] })]);
    assert.deepEqual(e, ['T/s: Hero draws public/sheets/zz-gone-by-step.png, which is missing']);
  });
});

describe("the plugins' own checks", () => {
  const text = (id: string, words: string, extra: Record<string, unknown> = {}) => ({ ...base, id, type: 'text', text: words, size: 40, ...extra });
  test('each element is shown to them, and what they find is said where it is, by its level', () => {
    assert.deepEqual(lint(lesson([text('t1', 'ZZ-LOUD hello'), text('t2', 'calm')])), { errors: [], warnings: ['T/s: “ZZ-LOUD hello” shouts at t1 with {}'] });
    assert.deepEqual(lint(lesson([text('t1', 'ZZ-BAD words', { name: 'Title' })])), { errors: ['T/s: Title is bad'], warnings: [] });
  });
  test('a part of an instance, as drawn: its slot filled, with the fills in scope, its path and where it is', () => {
    const say = (args: Record<string, unknown>) => lint(lesson([{ ...base, id: 'i', type: 'instance', ref: 'zz-say', args }])).warnings;
    assert.deepEqual(say({}), []);
    assert.deepEqual(say({ w: 'ZZ-LOUD now' }), ['T/s: say > “x” shouts at i/t with {"w":"ZZ-LOUD now"}']);
    // A doc's default is a fill too, and its own parts are checked wherever it is used.
    const r = lint(lesson([{ ...base, id: 'i', type: 'instance', ref: 'zz-says-loud', name: 'Mine', args: {} }]));
    assert.deepEqual(r, { errors: ['T/s: Mine > “ZZ-BAD in a doc” is bad'], warnings: ['T/s: Mine > “x” shouts at i/t with {"w":"ZZ-LOUD by default"}'] });
  });
  test('they can ask for a file under public/ and for a library doc', () => {
    mkdirSync(join(R, 'public/images'), { recursive: true });
    writeFileSync(join(R, 'public/images/zz-asked.png'), 'png');
    assert.deepEqual(lint(lesson([text('t', 'ZZ-FILE:images/zz-asked.png ZZ-DOC:zz-say', { name: 'Asks' })])), { errors: [], warnings: [] });
    assert.deepEqual(lint(lesson([text('t', 'ZZ-FILE:images/zz-not.png ZZ-DOC:zz-nope', { name: 'Asks' })])), {
      errors: ['T/s: Asks needs public/images/zz-not.png'],
      warnings: ['T/s: Asks names zz-nope, which is no doc'],
    });
  });
  test('a scene is shown to them once, whole', () => {
    const twins = [text('a', 'one', { name: 'zz-twin' }), text('b', 'two', { name: 'zz-twin' })];
    assert.deepEqual(lint(lesson(twins)).warnings, ['T/s: 2 twins at 30 fps, the first a “one”']);
    assert.deepEqual(lint(lesson(twins.slice(1))).warnings, []);
  });
  test('a check that throws is an error of its own, and the rest of the check goes on', () => {
    const r = lint(lesson([text('t', 'ZZ-THROW'), pic('p', 'NOT-A-PIC', { name: 'Hero' })]));
    assert.deepEqual(r.errors, ['T/s: the check "test.shout" failed: boom', `T/s: Hero shows ${missing('NOT-A-PIC')}`]);
  });
  test('in the library: a doc drawn as it is open on its own, its defaults in its slots, and a template', () => {
    const lib = lintLibrary();
    assert.ok(lib.warnings.includes('library/zz-says-loud: “x” shouts at t with {"w":"ZZ-LOUD by default"}'), lib.warnings.join('\n'));
    assert.ok(lib.errors.includes('library/zz-says-loud: “ZZ-BAD in a doc” is bad'), lib.errors.join('\n'));
    assert.ok(lib.warnings.includes('library/zz-template: “ZZ-LOUD in a template” shouts at t with {}'), lib.warnings.join('\n'));
    assert.ok(!lib.warnings.some((x) => x.startsWith('library/zz-say:')), lib.warnings.join('\n'));
  });
});

describe('what a render of part of a video checks', () => {
  const two = (): LessonDoc => {
    const l = lesson([pic('a', 'NOT-A-PIC-in-s')]);
    l.order = ['s', 'other'];
    l.scenes.other = { ...l.scenes.s, elements: [pic('b', 'NOT-A-PIC-in-other') as never] };
    return l;
  };
  test('the scenes it draws, and only those', () => {
    assert.deepEqual(
      lint(two(), ['other']).errors.map((x) => x.split(':')[0]),
      ['T/other'],
    );
    assert.equal(lint(two()).errors.length, 2);
  });
});

describe('scene ids a composition id can hold', () => {
  const ids = (order: string[]): LessonDoc => {
    const l = lesson([]);
    l.order = order;
    l.scenes = Object.fromEntries(order.map((id) => [id, { ...l.scenes.s, title: id }]));
    return l;
  };
  test('two that come out as one composition, or one that is the whole video\'s, refuse every render', () => {
    const clash = lint(ids(['a_b', 'a-b'])).errors;
    assert.ok(clash.some((x) => /scene ids "a_b" and "a-b" both render as Ed-T-a-b/.test(x)), clash.join('\n'));
    for (const id of ['Video', 'Video_master']) {
      const e = lint(ids(['s', id])).errors;
      assert.ok(e.some((x) => x.includes(`scene id "${id}"`) && x.includes("the whole video's own id")), e.join('\n'));
    }
    // Even when the render is of another scene: Remotion refuses every composition.
    assert.ok(lint(ids(['s', 'a_b', 'a-b']), ['s']).errors.length > 0);
    assert.deepEqual(lint(ids(['s', 'video', 'A', 'a'])).errors, []);
  });
  test('the ids it names are the ones Remotion has, the video id made a composition id too', () => {
    const l = ids(['a_b', 'a-b', 'Video']);
    // The editor's server refuses a video id with a dot, but a script's file name can still give one ("T1.L2 Opening.md"),
    // and the check from the command line lints that video.
    l.id = 'T1.L2';
    const e = lint(l).errors;
    assert.ok(e.some((x) => x.includes('both render as Ed-T1-L2-a-b,')), e.join('\n'));
    assert.ok(e.some((x) => x.includes('renders as Ed-T1-L2-Video,')), e.join('\n'));
  });
});

describe("where a plugin's check finds an element", () => {
  const where = (id: string, name: string) => ({ ...base, id, type: 'text', text: 'ZZ-WHERE', size: 40, name });
  test('placed in the scene itself, or drawn inside an instance there: the nearest one, and the doc it is of', () => {
    assert.deepEqual(lint(lesson([where('t', 'Outer')])).warnings, ['T/s: Outer is placed']);
    assert.deepEqual(lint(lesson([{ ...base, id: 'i', type: 'instance', ref: 'zz-where', args: {} }])).warnings, ['T/s: where > Inner is drawn inside i of zz-where (zz-where)']);
    // Two deep: the instance it is a part of, not the one the scene places.
    assert.deepEqual(lint(lesson([{ ...base, id: 'o', type: 'instance', ref: 'zz-where-out', args: {} }])).warnings, ['T/s: where out > where > Inner is drawn inside in of zz-where (zz-where)']);
  });
  test('in the library a doc is checked itself: its own elements are placed, and what its instances draw is their own doc\'s to say', () => {
    const w = lintLibrary().warnings.filter((x) => x.includes('Inner is'));
    assert.deepEqual(w, ['library/zz-where: Inner is placed']);
  });
});

describe("a plugin's check of a library doc as a whole", () => {
  test('each doc and each template is shown to it once, and what it finds is said at the doc, by its level', () => {
    const lib = lintLibrary();
    const at = (id: string, list: string[]) => list.filter((x) => x.startsWith(`library/${id}: `)).map((x) => x.slice(`library/${id}: `.length));
    assert.deepEqual(at('zz-noted', lib.warnings), ['component "noted" has a note, with 1 element(s)', '"noted" names zz-nope, which is no doc']);
    assert.deepEqual(at('zz-noted', lib.errors), ['"noted" needs public/notes/zz-gone.txt']);
    // It can look a doc up, and a file: this one names a doc there is.
    assert.deepEqual(at('zz-noted-bad', lib.errors), ['layout "noted bad" is bad']);
    assert.deepEqual(at('zz-noted-bad', lib.warnings), []);
    assert.deepEqual(at('zz-noted-template', lib.warnings), ['template "noted template" has a note, with 0 element(s)']);
    pub('notes/zz-gone.txt');
    assert.deepEqual(at('zz-noted', lintLibrary().errors), []);
    rmSync(join(R, 'public/notes'), { recursive: true });
  });
  test('one that throws on a doc is an error at that doc, and the rest are still checked', () => {
    const lib = lintLibrary();
    assert.ok(lib.errors.includes('library/zz-noted-throws: the check "test.shout" failed: doc boom'), lib.errors.join('\n'));
    assert.ok(lib.errors.includes('library/zz-noted-bad: layout "noted bad" is bad'));
  });
  test('a scene that places the doc is not where it is said', () => {
    assert.deepEqual(lint(lesson([{ ...base, id: 'i', type: 'instance', ref: 'zz-noted', args: {} }])), { errors: [], warnings: [] });
  });
});

describe('the files a registered symbol draws', () => {
  const gone = (who: string) => [`T/s: ${who} draws public/symbols/zz-coin.png, which is missing`];
  const el = (type: string, extra: Record<string, unknown>) => ({ ...base, id: 'e', type, name: 'Price', ...extra });
  test('one named in a core element is checked wherever it can be named: its words, its label, its symbol field, a table\'s cells and header', () => {
    rmSync(join(R, 'public/symbols'), { recursive: true, force: true });
    for (const e of [
      el('text', { text: 'Pay 3 {zz-coin} now', size: 40 }),
      el('pill', { text: '{zz-coin}' }),
      el('pill', { text: 'PAY', symbol: 'zz-coin' }),
      el('pill', { text: 'PAY', label: 'in {zz-coin}' }),
      el('counter', { value: 3, label: 'LEFT', symbol: 'zz-coin' }),
      el('shape', { shape: 'rect', label: 'Vault {zz-coin}' }),
      el('table', { rows: [{ cells: ['One', '3 {zz-coin}'] }] }),
      el('table', { header: ['What', '{zz-coin}'], rows: [{ cells: ['One', '3'] }] }),
    ])
      assert.deepEqual(errorsFor([e]), gone('Price'), JSON.stringify(e));
    // Said once for an element that names it twice.
    assert.deepEqual(errorsFor([el('pill', { text: '{zz-coin} {zz-coin}', symbol: 'zz-coin' })]), gone('Price'));
  });
  test('words a move sets, and words a use fills a slot with, are drawn too', () => {
    const moved = el('text', { text: 'Free', size: 40, steps: [{ id: 'st', cue: 'turn', set: {}, props: { text: 'Now 3 {zz-coin}' } }] });
    assert.deepEqual(errorsFor([moved]), gone('Price'));
    assert.deepEqual(errorsFor([{ ...base, id: 'i', type: 'instance', ref: 'zz-say', args: { w: '3 {zz-coin}' } }]), gone('say > “x”'));
    assert.deepEqual(errorsFor([{ ...base, id: 'i', type: 'instance', ref: 'zz-say', args: {} }]), []);
  });
  test('nothing is said once the file is there, of a symbol drawn in code, of a name no plugin registered, or of a plugin\'s own element', () => {
    assert.deepEqual(errorsFor([el('text', { text: '{zz-dot} {zz-nobody} {good:3} {@turn}later', size: 40 })]), []);
    // A plugin's element says its own files (`ElementDef.files`): its fields are not read for symbols.
    assert.deepEqual(errorsFor([pic('p', GOOD, { text: '{zz-coin}', symbol: 'zz-coin' })]), []);
    pub('symbols/zz-coin.png');
    assert.deepEqual(lint(lesson([el('text', { text: 'Pay 3 {zz-coin} now', size: 40 }), el('counter', { id: 'c', value: 3, label: 'LEFT', symbol: 'zz-coin' })])), { errors: [], warnings: [] });
  });
});

describe("the files a scene's background draws", () => {
  const on = (background: Record<string, unknown>): LessonDoc => {
    const l = lesson([]);
    l.scenes.s.background = background as never;
    return l;
  };
  test("a plugin's backdrop says its files, by the scene's own settings; one missing fails the render", () => {
    assert.deepEqual(lint(on({ kind: 'test.wall', art: 'walls/zz-art.png' })).errors, [
      'T/s: its background draws public/walls/zz-texture.png, which is missing',
      'T/s: its background draws public/walls/zz-art.png, which is missing',
    ]);
    pub('walls/zz-texture.png');
    assert.deepEqual(lint(on({ kind: 'test.wall', art: 'walls/zz-art.png' })).errors, ['T/s: its background draws public/walls/zz-art.png, which is missing']);
    assert.deepEqual(lint(on({ kind: 'test.wall' })), { errors: [], warnings: [] });
  });
  test('the core\'s own, and a kind no plugin in the project has (drawn as the theme\'s), have none', () => {
    for (const bg of [{ kind: 'color' }, { kind: 'color', color: '#123456' }, { kind: 'none' }, { kind: 'other.wall', art: 'walls/zz-art.png' }]) assert.deepEqual(lint(on(bg)), { errors: [], warnings: [] }, JSON.stringify(bg));
  });
});

describe('the coded clips a video plays', () => {
  const playing = (video: Partial<LessonDoc['video']>): LessonDoc => {
    const l = lesson([]);
    Object.assign(l.video, video);
    return l;
  };
  test('one whose file is missing fails the render; with its file, or with none to draw, nothing is said', () => {
    assert.deepEqual(lint(playing({ outro: 'test.outro' })), { errors: ['T: the clip "test.outro" draws public/clips/zz-outro-logo.png, which is missing'], warnings: [] });
    pub('clips/zz-outro-logo.png');
    assert.deepEqual(lint(playing({ outro: 'test.outro' })), { errors: [], warnings: [] });
    assert.deepEqual(lint(playing({ inserts: [{ id: 'i1', ref: 'comp:test.cold', before: 's' }] })), { errors: [], warnings: [] });
    rmSync(join(R, 'public/clips/zz-outro-logo.png'));
  });
  test('one no plugin in the project has is left out of the video, and said so once however often it plays', () => {
    assert.deepEqual(lint(playing({ outro: 'gone.outro' })).warnings, ['T: the video plays the clip "gone.outro", which no plugin in this project has: it is left out']);
    const twice = playing({ inserts: [{ id: 'i1', ref: 'comp:gone.cold', before: 's' }, { id: 'i2', ref: 'comp:gone.cold', before: 'end' }] });
    assert.deepEqual(lint(twice).warnings, ['T: the video plays the clip "gone.cold", which no plugin in this project has: it is left out']);
  });
  test("only the clips in the running order: not an insert before a scene the script no longer has, and none for a render of some scenes", () => {
    assert.deepEqual(lint(playing({ inserts: [{ id: 'i1', ref: 'comp:gone.cold', before: 'no-such-scene' }] })), { errors: [], warnings: [] });
    assert.deepEqual(lint(playing({ outro: 'gone.outro' }), ['s']), { errors: [], warnings: [] });
    assert.deepEqual(lint(playing({ outro: 'test.outro' }), ['s']), { errors: [], warnings: [] });
  });
});

describe('fonts', () => {
  test("one whose file under public/ is missing fails every render; a URL's, or one that is there, says nothing", () => {
    pub('fonts/zz-here.woff2');
    installProject({ plugins: [testPlugin], fonts: [{ family: 'Gone', src: 'fonts/zz-gone.woff2' }, { family: 'Here', src: 'fonts/zz-here.woff2' }, { family: 'Web', src: 'https://example.com/x.woff2' }] });
    try {
      assert.deepEqual(lint(lesson([])).errors, ['fonts: Gone loads public/fonts/zz-gone.woff2, which is missing']);
    } finally {
      installProject({ plugins: [testPlugin] });
      rmSync(join(R, 'public/fonts'), { recursive: true });
    }
  });
});

describe("a library file's name and its id", () => {
  test('a file whose id is not its name, and two files with one id, are said: the editor saves and deletes by file name, and shows one doc an id', () => {
    const d = { version: 1, kind: 'layout', size: { w: 1920, h: 1080 }, cues: [], params: [], elements: [], name: 'n' };
    writeFileSync(join(R, 'content/library/layouts/zz-renamed.json'), JSON.stringify({ ...d, id: 'zz-was' }));
    writeFileSync(join(R, 'content/library/layouts/zz-copy.json'), JSON.stringify({ ...d, id: 'zz-minh' }));
    try {
      const w = lintLibrary().warnings.filter((x) => /zz-renamed|zz-copy/.test(x));
      assert.deepEqual(w, [
        'library/layouts/zz-copy.json: its id is zz-minh, not zz-copy, so the editor can\'t save or delete it: give the file and the id one name',
        'library/layouts/zz-minh.json: library/layouts/zz-copy.json has its id, zz-minh, too, so the editor shows only one of them',
        'library/layouts/zz-renamed.json: its id is zz-was, not zz-renamed, so the editor can\'t save or delete it: give the file and the id one name',
      ]);
    } finally {
      for (const f of ['zz-renamed', 'zz-copy']) rmSync(join(R, `content/library/layouts/${f}.json`));
    }
  });
});
