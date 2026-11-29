// Where an element's edits go, said one way: the element editor's chip and its tooltip, the Timing hint, and whether a
// pulse or a camera shot at the cue has it on screen. Run: node scripts/test.mjs editor/src/edits-where
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DocElement } from '../../src/doc/types';
import type { Clock } from './doc-ops';
import { editsWhere, entranceGhost, notOnAtCue } from './edits-where';

const frames: Record<string, number> = { first: 60, deals: 86, paid: 566, worth: 1039 };
const t: Clock = { cueOrder: Object.keys(frames), cueFrame: (c) => (c === null ? 0 : (frames[c] ?? 1e9)), duration: 1170 };
const el = (extra: Partial<DocElement> = {}) => ({ id: 'e', type: 'text', x: 960, y: 540, w: 400, h: 100, rotation: 0, scale: 1, opacity: 1, text: 'hi', ...extra }) as DocElement;
const at = (e: DocElement, cue: string | null, o: { parked?: string | null; baseEdit?: boolean; child?: boolean } = {}) =>
  editsWhere(e, { cue, parked: o.parked === undefined ? cue : o.parked, baseEdit: !!o.baseEdit, child: o.child, t });
const said = (w: ReturnType<typeof editsWhere>) => ({ kind: w.kind, chip: w.chip, title: w.title, hint: w.hint });

test('at Start: the base, in the transport\'s words; one that comes on later says its base is how it comes on', () => {
  assert.deepEqual(said(at(el(), null)), { kind: 'start', chip: 'at Start', title: 'Before the first cue: edits change the base state', hint: 'Park on a cue to record a move.' });
  const later = el({ enter: { cue: 'worth', preset: 'none' } } as Partial<DocElement>);
  assert.equal(at(later, null).title, 'Before the first cue: edits change the base state, which is how it looks as it comes on at @worth');
});

test('base mode: the base, wherever the playhead is', () => {
  assert.deepEqual(said(at(el(), null, { baseEdit: true })), {
    kind: 'base', chip: 'base mode', title: 'Base mode (B): edits change the base state', hint: 'Edits change the base state. Press B, then park on a cue to record a move.',
  });
});

test('on at the parked cue: a move at it, said as the transport says Editing @deals', () => {
  const w = at(el(), 'deals');
  assert.deepEqual(said(w), { kind: 'cue', chip: 'editing', title: 'Parked on @deals: edits record a move at @deals', hint: '' });
  assert.equal(w.at, 'deals');
  // Past the cue, not parked: the same move, said so.
  assert.equal(at(el(), 'deals', { parked: null }).title, 'The playhead is past @deals: edits record a move at @deals');
  assert.equal(notOnAtCue(el(), 'deals', t), undefined);
});

test('comes on later than the parked cue: its entrance, named by the cue it comes on at, not the one parked on', () => {
  const later = el({ enter: { cue: 'worth', preset: 'none' } } as Partial<DocElement>);
  const w = at(later, 'deals');
  assert.deepEqual(said(w), {
    kind: 'entrance',
    chip: 'edits its entrance',
    title: 'It comes on at @worth, after @deals: edits change how it looks as it comes on, not a move at @deals',
    // @worth is the last cue: nowhere after it to record a move, so no advice to park somewhere.
    hint: 'Not on yet at @deals.',
  });
  assert.equal(w.at, 'worth');
  // Not on screen at @deals: nothing to pulse or frame there.
  assert.equal(notOnAtCue(later, 'deals', t), 'Not on screen at @deals: it comes on at @worth. Park on a cue it is on at');
  // A cue after its entrance to record at is named.
  const mid = el({ enter: { cue: 'paid', preset: 'fade' } } as Partial<DocElement>);
  assert.equal(at(mid, 'deals').hint, 'Not on yet at @deals. Park on @worth or later to record a move.');
});

test('comes on at the parked cue: its entrance, at this cue, and on screen there', () => {
  const here = el({ enter: { cue: 'deals', preset: 'fade' } } as Partial<DocElement>);
  const w = at(here, 'deals');
  assert.deepEqual(said(w), {
    kind: 'entrance',
    chip: 'edits its entrance',
    title: 'It comes on at @deals: edits change how it looks as it comes on, not a move',
    hint: 'It comes on at @deals. Park on @paid or later to record a move.',
  });
  assert.equal(notOnAtCue(here, 'deals', t), undefined);
});

test('a move recorded before its entrance\'s stretch ends makes the cue\'s edits a move, as editsBase has it', () => {
  const moved = el({ enter: { cue: 'deals', preset: 'fade' }, steps: [{ id: 's', cue: 'deals', set: { x: 100 } }] } as Partial<DocElement>);
  assert.equal(at(moved, 'deals').kind, 'cue');
});

test('gone by the cue: off for a pulse or a shot; a part of an instance is its override', () => {
  const gone = el({ exit: { cue: 'first', preset: 'fade' } } as Partial<DocElement>);
  assert.equal(notOnAtCue(gone, 'paid', t), 'Not on screen at @paid: it has left by then. Park on a cue it is on at');
  // Its edits are still a move there; the line under the chip says why Pulse and Frame it are off.
  assert.deepEqual([at(gone, 'paid').kind, at(gone, 'paid').hint], ['cue', 'Not on screen at @paid: it has left by then.']);
  assert.equal(at(el(), 'deals', { child: true }).chip, 'override in instance');
});

test('the stage draws as a ghost only the one selected element whose entrance it edits at a cue it is not on at', () => {
  const later = el({ id: 'late', enter: { cue: 'worth', preset: 'fade' } } as Partial<DocElement>);
  const here = el({ id: 'here', enter: { cue: 'deals', preset: 'fade' } } as Partial<DocElement>);
  const now = el({ id: 'now' });
  const els = [later, here, now];
  const g = (sel: string[], cue: string | null, o: { baseEdit?: boolean; elements?: DocElement[] } = {}) =>
    entranceGhost(sel, o.elements ?? els, { cue, parked: cue, baseEdit: !!o.baseEdit, t });
  assert.equal(g(['late'], 'deals'), 'late');
  // On at the cue (comes on at it, or before it): drawn as it is, so no ghost.
  assert.equal(g(['here'], 'deals'), undefined);
  assert.equal(g(['now'], 'deals'), undefined);
  // At Start, in base mode, two selected, a part inside an instance, or hidden: none.
  assert.equal(g(['late'], null), undefined);
  assert.equal(g(['late'], 'deals', { baseEdit: true }), undefined);
  assert.equal(g(['late', 'now'], 'deals'), undefined);
  assert.equal(g(['late/part'], 'deals'), undefined);
  assert.equal(g(['late'], 'deals', { elements: [{ ...later, hidden: true }] }), undefined);
  // Parked on its own cue it is on: none.
  assert.equal(g(['late'], 'worth'), undefined);
});
