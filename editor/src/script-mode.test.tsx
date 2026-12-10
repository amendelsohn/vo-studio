// Script mode's scene list and scene editor, run with stand-in hooks against the real store. Run:
//   node scripts/test.mjs editor/src/script-mode.test.tsx
import './test-browser';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type React from 'react';
import { parseScript, scenesOf, serializeScript, voKey } from '../shared/script-md';
import { newLesson, syncLesson } from '../shared/sync';
import { fillNewLesson, ScriptMode } from './modes/ScriptMode';
import { useDialog } from './dialog';
import { approvalOf, useStore } from './store';
import { elementsIn, mountComponent, runComponent } from './test-hooks';
import { HOP, hopFrom, VoEditable } from './vo/VoEditable';

/** The video open in Script on its first scene, with this script. */
const open = (md: string, at: Record<string, unknown> = {}) => {
  const script = parseScript(md);
  const lesson = newLesson({ id: 'L', title: 'L', script: 'x.md' });
  syncLesson(lesson, script, () => undefined);
  useStore.setState({
    doc: { lesson, script, library: { components: {}, layouts: {}, templates: {} } },
    lessonId: 'L',
    sceneId: scenesOf(script)[0]?.id ?? null,
    mode: 'script',
    past: [],
    future: [],
    approvals: {},
    locked: false,
    lastCoalesce: null,
    ...at,
  } as never);
};
const text = (n: React.ReactNode): string =>
  elementsIn(n)
    .flatMap((e) => [e.props.children].flat())
    .filter((c) => typeof c === 'string' || typeof c === 'number')
    .join('');
const headings = () => scenesOf(useStore.getState().doc.script!).map((s) => s.heading);

test('the scene count under the list: 1 scene, 2 scenes', () => {
  open('# L\n\n## S1 · One %%scene:one%%\n\nA word.\n');
  assert.match(text(runComponent(ScriptMode, {}).out), /\D1 scene ·/);
  open('# L\n\n## S1 · One %%scene:one%%\n\nA word.\n\n## S2 · Two %%scene:two%%\n\nB word.\n');
  assert.match(text(runComponent(ScriptMode, {}).out), /\D2 scenes ·/);
});

test("each scene's row in the list counts its cues as 1 cue, 2 cues (dogfood104)", () => {
  open('# L\n\n## S1 · One %%scene:one%%\n\nA %%cue:a%%word.\n\n## S2 · Two %%scene:two%%\n\nB %%cue:b%%word %%cue:c%%more.\n');
  const metas = elementsIn(runComponent(ScriptMode, {}).out)
    .filter((e) => e.props.className === 'meta')
    .map((e) => text(e))
    .filter((t) => /cue/.test(t));
  assert.equal(metas.length, 2);
  assert.match(metas[0], /· 1 cue$/);
  assert.match(metas[1], /· 2 cues$/);
});

test("staging kept for a scene whose marker changed, with a take: the panel says the old marker keeps the take, which Move doesn't", () => {
  open('# L\n\n## S1 · One %%scene:one%%\n\nA %%cue:a%%word %%cue:b%%more.\n');
  const l = useStore.getState().doc.lesson!;
  const el = { id: 'h', type: 'text', x: 960, y: 540, w: 400, h: 80, rotation: 0, scale: 1, opacity: 1, text: 'h', enter: { cue: 'a', preset: 'rise' } };
  const old = { ...structuredClone(l.scenes.one), title: 'S1 · One', cues: { a: {}, b: {} }, elements: [el], audio: { src: 'vo/L/old.m4a', duration: 2 } };
  useStore.setState({ doc: { ...useStore.getState().doc, lesson: { ...l, scenes: { ...l.scenes, old } } } } as never);
  const said = elementsIn(runComponent(ScriptMode, {}).out)
    .filter((e) => e.props.className === 'hint')
    .map((e) => text(e));
  // The marker is in a <code> of its own, read after the words around it.
  assert.ok(said.includes("It has a take. If S1's marker was changed from , change it back to keep the take; Move keeps only the staging.%%scene:old%%"), said.join('\n'));
});

test("beside the scene list, Home's link that opens the whole script in Obsidian, when the project names a vault", () => {
  open('# L\n\n## S1 · One %%scene:one%%\n\nA word.\n');
  const { doc } = useStore.getState();
  useStore.setState({ doc: { ...doc, lesson: { ...doc.lesson!, script: 'notes/scripts/Sandbox/T1 Try it.md' } } });
  const link = () => elementsIn(runComponent(ScriptMode, {}).out).find((e) => e.type === 'a');
  // No vault named (the default): no link.
  useStore.setState({ project: null } as never);
  assert.equal(link(), undefined);
  useStore.setState({ project: { obsidian: null } } as never);
  assert.equal(link(), undefined);
  // The note's path is from the vault's root, which is a folder of the repository here.
  useStore.setState({ project: { obsidian: { vault: 'My Notes', root: 'notes' } } } as never);
  const a = link();
  assert.ok(a);
  assert.equal(a.props.href, 'obsidian://open?vault=My%20Notes&file=scripts%2FSandbox%2FT1%20Try%20it');
  assert.match(text(a), /Open the script in Obsidian/);
  // The vault is the repository's top folder: the path as the staging has it.
  useStore.setState({ project: { obsidian: { vault: 'My Notes', root: '.' } } } as never);
  assert.equal(link()!.props.href, 'obsidian://open?vault=My%20Notes&file=notes%2Fscripts%2FSandbox%2FT1%20Try%20it');
  useStore.setState({ project: null } as never);
});

test('a VO paragraph typed since the last save is badged uncommitted only while the review workflow is on', () => {
  const typed = { kind: 'vo' as const, text: 'New words here.' };
  useStore.setState({ project: { approvals: false } } as never);
  assert.equal(approvalOf({}, 'opening', typed), undefined);
  useStore.setState({ project: { approvals: true } } as never);
  assert.equal(approvalOf({}, 'opening', typed), 'uncommitted');
  useStore.setState({ project: null } as never);
});

test('a scene dropped on the lower half of another goes after it, so a drag reaches the last slot', async () => {
  open('# L\n\n## S1 · One %%scene:one%%\n\nA.\n\n## S2 · Two %%scene:two%%\n\nB.\n\n## S3 · Three %%scene:three%%\n\nC.\n\n---\n\n## Open flags\n\n- none\n');
  const m = mountComponent(ScriptMode, {});
  const item = (id: string) => elementsIn(m.out).find((e) => e.key === id)!;
  const on = (id: string, h: string, lower: boolean) =>
    m.act(() => (item(id).props[h] as (e: unknown) => void)({
      preventDefault: () => undefined,
      dataTransfer: {},
      clientY: lower ? 30 : 10,
      currentTarget: { getBoundingClientRect: () => ({ top: 0, height: 40 }) },
    }));
  const drag = async (from: string, to: string, lower: boolean) => {
    on(from, 'onDragStart', false);
    on(to, 'onDragOver', lower);
    const cls = item(to).props.className as string;
    on(to, 'onDrop', lower);
    await new Promise((r) => setImmediate(r));
    return cls;
  };
  assert.match(await drag('one', 'three', true), /\bdrop-after\b/);
  assert.deepEqual(headings(), ['S1 · Two', 'S2 · Three', 'S3 · One']);
  // Above the rule over Open flags, which stays where it was.
  assert.match(serializeScript(useStore.getState().doc.script!), /One %%scene:one%%\n\nA\.\n\n---\n\n## Open flags/);
  assert.match(await drag('one', 'two', false), /\bdrop-before\b/);
  assert.deepEqual(headings(), ['S1 · One', 'S2 · Two', 'S3 · Three']);
  // Next to where it is already: no edit.
  const depth = useStore.getState().past.length;
  await drag('two', 'one', true);
  await drag('two', 'three', false);
  assert.equal(useStore.getState().past.length, depth);
});

/** The scene editor ScriptMode draws for the open scene, run once. */
const sceneEditor = () => {
  const el = elementsIn(runComponent(ScriptMode, {}).out).find((e) => typeof e.type === 'function' && 'sec' in e.props);
  assert.ok(el);
  return runComponent(el.type as React.FC<object>, el.props).out;
};
const blocks = () => scenesOf(useStore.getState().doc.script!)[0].blocks.map((b) => [b.kind, b.text]);

test('a paste with `> ` lines in it, as the script file has them: a visual note where they were, VO around it', () => {
  open('# L\n\n## S1 · One %%scene:one%%\n\nAlpha beta.\n');
  const vo = elementsIn(sceneEditor()).find((e) => e.props.onPasteParagraphs);
  assert.ok(vo);
  const at = 'Alpha '.length;
  (vo.props.onPasteParagraphs as (a: number, z: number, p: unknown[]) => void)(at, at, ['One.', { note: 'A plan of four.' }, 'Two.']);
  assert.deepEqual(blocks(), [
    ['vo', 'Alpha One.'],
    ['note', 'A plan of four.'],
    ['vo', 'Two. beta.'],
  ]);
  // One undo step.
  useStore.getState().undo();
  assert.deepEqual(blocks(), [['vo', 'Alpha beta.']]);
  // A note first, at the paragraph's start: the note goes above it.
  const again = elementsIn(sceneEditor()).find((e) => e.props.onPasteParagraphs)!;
  (again.props.onPasteParagraphs as (a: number, z: number, p: unknown[]) => void)(0, 0, [{ note: 'N.' }, 'One.']);
  assert.deepEqual(blocks(), [
    ['note', 'N.'],
    ['vo', 'One. Alpha beta.'],
  ]);
});

/** What the next dialog asks is answered with `v`. */
const answer = async (v: unknown) => {
  while (!useDialog.getState().current) await new Promise((r) => setImmediate(r));
  const d = useDialog.getState().current as { resolve: (x: unknown) => void };
  useDialog.setState({ current: null });
  d.resolve(v);
};

test('+ Scene refuses a title the script keeps for a section of its own (Open flags, Notes), with a flash saying where to edit it', async () => {
  for (const title of ['Open flags', 'Notes', 'TODO: later']) {
    open('# L\n\n## S1 · One %%scene:one%%\n\nA word.\n', { toast: null });
    const add = elementsIn(runComponent(ScriptMode, {}).out).find((e) => e.type === 'button' && text(e) === '+ Scene');
    assert.ok(add);
    const done = (add.props.onClick as () => Promise<void>)();
    await answer(title);
    await done;
    assert.deepEqual(headings(), ['S1 · One'], title);
    assert.match(useStore.getState().toast ?? '', /names a section the script keeps apart from its scenes.*open the script's file in a text editor/, title);
  }
  // A title that only starts with one of the names is a scene's.
  open('# L\n\n## S1 · One %%scene:one%%\n\nA word.\n', { toast: null });
  const add = elementsIn(runComponent(ScriptMode, {}).out).find((e) => e.type === 'button' && text(e) === '+ Scene')!;
  const done = (add.props.onClick as () => Promise<void>)();
  await answer('Notes on stacking');
  await done;
  assert.deepEqual(headings(), ['S1 · One', 'S2 · Notes on stacking']);
});

test('a heading renamed to one of those names: the field holds it, the file never gets it, and leaving the field goes back with the flash and no undo step that brings it back', () => {
  open('# L\n\n## S1 · One %%scene:one%%\n\nA word.\n', { toast: null });
  const el = elementsIn(runComponent(ScriptMode, {}).out).find((e) => typeof e.type === 'function' && 'sec' in e.props)!;
  const m = mountComponent(el.type as React.FC<Record<string, unknown>>, el.props);
  // As React draws it again after a store change.
  const act = (f: () => void) => {
    m.act(f);
    m.rerender({ sec: scenesOf(useStore.getState().doc.script!)[0] });
  };
  const field = () => elementsIn(m.out).find((e) => e.type === 'input' && e.props.onBlur)!.props as Record<string, (e?: unknown) => void> & { value: string };
  const type = (value: string) => act(() => field().onChange({ target: { value }, nativeEvent: { inputType: 'insertText' } }));
  const file = () => serializeScript(useStore.getState().doc.script!);
  act(() => field().onFocus());
  // "Note" on the way to "Notebook" is held in the field while it is typed, and the file keeps the heading it had.
  type('N');
  type('Note');
  assert.equal(field().value, 'Note');
  assert.deepEqual(headings(), ['S1 · N']);
  type('Notebook');
  assert.deepEqual(headings(), ['S1 · Notebook']);
  act(() => field().onBlur());
  assert.equal(useStore.getState().toast, null);
  const steps = useStore.getState().past.length;
  // Select all and type "Open flags", with a pause partway (a step of its own), then leave the field.
  act(() => field().onFocus());
  type('O');
  type('Open');
  useStore.getState().endCoalesce();
  type('Open f');
  type('Open flags');
  assert.equal(field().value, 'Open flags');
  assert.deepEqual(headings(), ['S1 · Open f']);
  assert.ok(!file().includes('## S1 · Open flags'));
  act(() => field().onBlur());
  assert.deepEqual(headings(), ['S1 · Notebook']);
  assert.equal(field().value, 'Notebook');
  assert.match(useStore.getState().toast ?? '', /^“Open flags” names a section/);
  // The steps typed are undone: none is left above the one before the field took focus.
  assert.equal(useStore.getState().past.length, steps);
  useStore.getState().undo();
  assert.deepEqual(headings(), ['S1 · One']);
});

test('a heading field holding one of those names says so; Enter and Esc leave it; a rename made earlier in the visit stays', () => {
  open('# L\n\n## S1 · One %%scene:one%%\n\nA word.\n', { toast: null });
  const el = elementsIn(runComponent(ScriptMode, {}).out).find((e) => typeof e.type === 'function' && 'sec' in e.props)!;
  const m = mountComponent(el.type as React.FC<Record<string, unknown>>, el.props);
  const act = (f: () => void) => {
    m.act(f);
    m.rerender({ sec: scenesOf(useStore.getState().doc.script!)[0] });
  };
  const field = () => elementsIn(m.out).find((e) => e.type === 'input' && e.props.onBlur)!.props as Record<string, (e?: unknown) => void> & { value: string; className?: string };
  const type = (value: string) => act(() => field().onChange({ target: { value }, nativeEvent: { inputType: 'insertText' } }));
  const heldLine = () => text(elementsIn(m.out).filter((e) => e.props.className === 'hint warn heading-held'));
  /** A key in the field; its stand-in blur runs the field's onBlur, as the browser's does. Says whether it left. */
  const press = (key: string) => {
    let left = false;
    act(() =>
      field().onKeyDown({
        key,
        nativeEvent: { isComposing: false },
        preventDefault: () => undefined,
        currentTarget: { closest: () => null, blur: () => ((left = true), field().onBlur()) },
      }),
    );
    return left;
  };
  act(() => field().onFocus());
  // A rename, then a pause (a step of its own), then select all and type "Notes".
  type('One more');
  useStore.getState().endCoalesce();
  type('N');
  type('Not');
  assert.equal(field().className, undefined);
  assert.equal(heldLine(), '');
  type('Notes');
  // Held: outlined, and the line under the heading says why.
  assert.equal(field().className, 'held');
  assert.match(heldLine(), /^Held, not saved: “Notes” names a section/);
  assert.deepEqual(headings(), ['S1 · Not']);
  // Enter leaves: the title goes back to the rename, not to the one from when the field took focus.
  assert.equal(press('Enter'), true);
  assert.deepEqual(headings(), ['S1 · One more']);
  assert.equal(field().value, 'One more');
  assert.equal(field().className, undefined);
  assert.match(useStore.getState().toast ?? '', /^“Notes” names a section/);
  useStore.getState().undo();
  assert.deepEqual(headings(), ['S1 · One']);
  // Esc leaves too, keeping what is typed when it isn't held.
  act(() => field().onFocus());
  type('Two');
  useStore.setState({ toast: null });
  assert.equal(press('Escape'), true);
  assert.deepEqual(headings(), ['S1 · Two']);
  assert.equal(useStore.getState().toast, null);
  // Deleting down to the name: back to the title the field had, not one on the way.
  act(() => field().onFocus());
  type('Notes on tempo');
  useStore.getState().endCoalesce();
  act(() => field().onBlur());
  act(() => field().onFocus());
  type('Notes on temp');
  type('Notes o');
  type('Notes ');
  type('Notes');
  assert.deepEqual(headings(), ['S1 · Notes o']);
  assert.equal(press('Escape'), true);
  assert.deepEqual(headings(), ['S1 · Notes on tempo']);
  // Other keys stay in the field.
  assert.equal(press('a'), false);
});

test('an add bar above the first block puts a note or VO above it', () => {
  open('# L\n\n## S1 · One %%scene:one%%\n\nA word.\n');
  const top = () => {
    const bars = elementsIn(sceneEditor()).filter((e) => e.props.className === 'addbar top');
    assert.equal(bars.length, 1);
    return elementsIn(bars[0].props.children as React.ReactNode).filter((e) => e.type === 'button');
  };
  (top().find((b) => text(b) === '+ note')!.props.onClick as () => void)();
  assert.deepEqual(blocks(), [
    ['note', ''],
    ['vo', 'A word.'],
  ]);
  (top().find((b) => text(b) === '+ VO')!.props.onClick as () => void)();
  assert.deepEqual(blocks()[0], ['vo', '']);
  // None in a scene with no blocks: its own buttons add the first.
  open('# L\n\n## S1 · One %%scene:one%%\n');
  assert.equal(elementsIn(sceneEditor()).filter((e) => e.props.className === 'addbar top').length, 0);
});

test('the add bar under the rule the last scene ends in, over Open flags: the block goes above the rule, in the scene', () => {
  open('# L\n\n## S1 · One %%scene:one%%\n\nA word.\n\n---\n\n## Open flags\n\n- none\n');
  const last = (label: string) => {
    const bars = elementsIn(sceneEditor()).filter((e) => e.props.className === 'addbar');
    return elementsIn(bars.at(-1)!.props.children as React.ReactNode).find((e) => e.type === 'button' && text(e) === label)!.props.onClick as () => void;
  };
  last('+ VO')();
  last('+ note')();
  assert.deepEqual(blocks(), [
    ['vo', 'A word.'],
    ['vo', ''],
    ['note', ''],
    ['raw', '---'],
  ]);
  (elementsIn(sceneEditor()).filter((e) => e.props.onPasteParagraphs)[1].props.onChange as (t: string) => void)('More words.');
  assert.match(serializeScript(useStore.getState().doc.script!), /A word\.\n\nMore words\.\n\n---\n\n## Open flags/);
});

test('+ note above an empty note, as a new scene starts: the note at the top takes focus, though it is the textarea that was there', () => {
  open('# L\n\n## S1 · One %%scene:one%%\n\nA word.\n');
  useStore.getState().edit((d) => void scenesOf(d.script!)[0].blocks.unshift({ kind: 'note', text: '' }));
  const el = elementsIn(runComponent(ScriptMode, {}).out).find((e) => typeof e.type === 'function' && 'sec' in e.props)!;
  const m = mountComponent(el.type as React.FC<Record<string, unknown>>, el.props);
  // The textareas as the page has them: the empty note's stays where it is, the one keyed to the top.
  let focused = '';
  const area = (name: string) => ({ focus: () => void (focused = name) });
  const notes = () => elementsIn(m.out).filter((e) => e.type === 'textarea' && e.props.placeholder);
  (notes()[0].props.ref as (el: unknown) => void)(area('top'));
  const add = elementsIn(m.out).find((e) => e.props.className === 'addbar top')!;
  const plus = elementsIn(add.props.children as React.ReactNode).find((e) => e.type === 'button' && text(e) === '+ note')!;
  m.act(() => (plus.props.onClick as () => void)());
  assert.deepEqual(blocks().slice(0, 2), [
    ['note', ''],
    ['note', ''],
  ]);
  assert.equal(focused, 'top');
});

test('quick typing in VO and in a note: one Ctrl+Z takes back the sentence or line typed last, not the run', () => {
  open('# L\n\n## S1 · One %%scene:one%%\n\n> Wide\n\nA\n');
  const vo = (t: string) => (elementsIn(sceneEditor()).find((e) => e.props.onPasteParagraphs)!.props.onChange as (t: string) => void)(t);
  for (const t of ['A.', 'A. ', 'A. B', 'A. Be.', 'A. Be. ', 'A. Be. C']) vo(t);
  const undo = (k: number) => (useStore.getState().undo(), blocks()[k][1]);
  assert.equal(undo(1), 'A. Be. ');
  assert.equal(undo(1), 'A. ');
  assert.equal(undo(1), 'A');
  const note = (value: string) =>
    (elementsIn(sceneEditor()).find((e) => e.type === 'textarea')!.props.onChange as (e: unknown) => void)({ target: { value }, nativeEvent: { inputType: 'insertText' } });
  for (const t of ['Wide ', 'Wide shot', 'Wide shot\n', 'Wide shot\nT', 'Wide shot\nThen']) note(t);
  assert.equal(undo(0), 'Wide shot\n');
  assert.equal(undo(0), 'Wide');
});

test('a space typed after a `.` already there goes with the words after it, and "e.g. " ends no step', () => {
  open('# L\n\n## S1 · One %%scene:one%%\n\nAlpha.\n');
  const vo = (t: string) => (elementsIn(sceneEditor()).find((e) => e.props.onPasteParagraphs)!.props.onChange as (t: string) => void)(t);
  const undo = () => (useStore.getState().undo(), blocks()[0][1]);
  for (const t of ['Alpha. ', 'Alpha. B', 'Alpha. Be']) vo(t);
  assert.equal(undo(), 'Alpha.');
  open('# L\n\n## S1 · One %%scene:one%%\n\nSo\n');
  for (const t of ['So ', 'So e', 'So e.g.', 'So e.g. ', 'So e.g. this']) vo(t);
  assert.equal(undo(), 'So');
});

test("+ VO or Move down where an aside after a paragraph's end cues would pair with a `%%` left over: refused before anything changes, in the locked editor too", () => {
  const p = 'Fifty %% off %%cue:x%%\n%%aside\nmore%%';
  const md = '# L\n\n## S1 · One %%scene:one%%\n\nFifty %\\% off %%cue:x%%\n%%aside\nmore%%\n\nNext words.\n\nThird words.\n';
  const hid = 'would pair a `%%` left over with another and hide "%% off" and make "aside more%%" heard. Take that `%%` out first.';
  for (const at of [{}, { locked: true, approvals: { '#protected': { [voKey(p)]: 'approved' } } }]) {
    open(md, { ...at, toast: null });
    const before = useStore.getState().doc;
    const button = (match: (e: { props: Record<string, unknown> }) => boolean) =>
      elementsIn(sceneEditor()).find((e) => e.type === 'button' && match(e))!.props.onClick as () => void;
    // The add bar under the first paragraph.
    const bar = elementsIn(sceneEditor()).find((e) => e.props.className === 'addbar')!;
    (elementsIn(bar.props.children as React.ReactNode).find((e) => e.type === 'button' && text(e) === '+ VO')!.props.onClick as () => void)();
    assert.equal(useStore.getState().doc, before);
    assert.equal(useStore.getState().toast, `A new paragraph here, which takes @x on to the next paragraph's first word, ${hid}`);
    button((e) => e.props.title === 'Move down')();
    assert.equal(useStore.getState().doc, before);
    assert.equal(useStore.getState().toast, `Moving this paragraph ${hid}`);
    assert.equal(useStore.getState().past.length, 0);
  }
});

test('Enter over all the words of a NEW VO line: the line loses its tag with them, so none is saved holding only the tag', () => {
  const TAG = '[NEW VO: not approved] ';
  const two = `${TAG}Line one.\n${TAG}Line two.`;
  const l2 = two.indexOf('\n') + 1 + TAG.length;
  /** Enter over start..end of the second paragraph, as VoEditable sends it (where the words start, past the tag). */
  const enter = (p: string, start: number, end: number) => {
    open(`# L\n\n## S1 · One %%scene:one%%\n\nAuthor words.\n\n${p}\n`);
    (elementsIn(sceneEditor()).filter((e) => e.props.onPasteParagraphs)[1].props.onSplit as (a: number, z: number) => void)(start, end);
    return serializeScript(useStore.getState().doc.script!).split('%%scene:one%%\n\n')[1];
  };
  // End, Shift+Home on the first line, Enter: an empty paragraph above (left out of the file), the second line as it was.
  assert.equal(enter(two, TAG.length, TAG.length + 'Line one.'.length), `Author words.\n\n${TAG}Line two.\n`);
  // On the second line: the first as it was, then an empty one.
  assert.equal(enter(two, l2, two.length), `Author words.\n\n${TAG}Line one.\n`);
  // A one-line paragraph, all of it.
  assert.equal(enter(`${TAG}Line one.`, TAG.length, TAG.length + 'Line one.'.length), 'Author words.\n');
  // Enter where the second line's words start: the tag goes on with them, not left on a line of its own above.
  assert.equal(enter(two, l2, l2), `Author words.\n\n${TAG}Line one.\n\n${TAG}Line two.\n`);
  // Enter in a line's words: both halves keep the tag, as before.
  assert.equal(enter(two, l2 + 5, l2 + 5), `Author words.\n\n${TAG}Line one.\n${TAG}Line\n\n${TAG}two.\n`);
});

test("Enter carries a NEW VO tag only to words from the tagged line: at a line's end, the next line keeps its own", () => {
  const TAG = '[NEW VO: not approved] ';
  const enter = (p: string, at: number) => {
    open(`# L\n\n## S1 · One %%scene:one%%\n\nAuthor words.\n\n${p}\n`);
    (elementsIn(sceneEditor()).filter((e) => e.props.onPasteParagraphs)[1].props.onSplit as (a: number, z: number) => void)(at, at);
    return serializeScript(useStore.getState().doc.script!).split('%%scene:one%%\n\n')[1];
  };
  // Inside a tagged line: the words after the caret are still the agent's.
  assert.equal(enter(`${TAG}Line one.`, TAG.length + 5), `Author words.\n\n${TAG}Line\n\n${TAG}one.\n`);
  // At the end of a tagged line, the author's line under it starts the new paragraph untagged.
  const mixed = `${TAG}Line one.\nAuthor line.`;
  assert.equal(enter(mixed, mixed.indexOf('\n')), `Author words.\n\n${TAG}Line one.\n\nAuthor line.\n`);
  // So with a space or a cue left after the caret on that line.
  const cue = `${TAG}Line one. %%cue:x%%\nAuthor line.`;
  assert.equal(enter(cue, cue.indexOf(' %%')), `Author words.\n\n${TAG}Line one.\n\n%%cue:x%%\nAuthor line.\n`);
  // The other way round: the author's line, then a tagged one; Enter at the end of the first, each keeps its own.
  const rev = `Author line.\n${TAG}Line two.`;
  assert.equal(enter(rev, rev.indexOf('\n')), `Author words.\n\nAuthor line.\n\n${TAG}Line two.\n`);
});

test("Enter at the start of a line's words: the paragraph above ends with the line before, no line break left after it, as the file has it", () => {
  const TAG = '[NEW VO: not approved] ';
  const enter = (p: string, at: number) => {
    open(`# L\n\n## S1 · One %%scene:one%%\n\nAuthor words.\n\n${p}\n`);
    (elementsIn(sceneEditor()).filter((e) => e.props.onPasteParagraphs)[1].props.onSplit as (a: number, z: number) => void)(at, at);
    return blocks().slice(1);
  };
  const p = `${TAG}A\nAuthor B\n${TAG}C`;
  assert.deepEqual(enter(p, p.lastIndexOf(TAG) + TAG.length), [
    ['vo', `${TAG}A\nAuthor B`],
    ['vo', `${TAG}C`],
  ]);
  // An untagged line too.
  assert.deepEqual(enter('Author A\nAuthor B', 'Author A\n'.length), [
    ['vo', 'Author A'],
    ['vo', 'Author B'],
  ]);
});

test("Split scene here is on every VO paragraph but the scene's first, with a visual note above that one or not", () => {
  /** Per block, whether its tools have Split scene here. */
  const splits = () =>
    elementsIn(sceneEditor())
      .filter((e) => e.props.className === 'tools')
      .map((e) => elementsIn(e.props.children as React.ReactNode).some((x) => x.type === 'button' && text(x).includes('Split scene here')));
  open('# L\n\n## S1 · One %%scene:one%%\n\n> Wide shot.\n\nFirst words.\n\n> Close up.\n\nSecond words.\n');
  assert.deepEqual(splits(), [false, false, false, true]);
  open('# L\n\n## S1 · One %%scene:one%%\n\nFirst words.\n\nSecond words.\n');
  assert.deepEqual(splits(), [false, true]);
});

test("a new video's one scene, which its file has only a heading for, opens as + Scene's does: an empty note and VO with the caret in the VO, no undo step, the file as it was", () => {
  const voFocused = (n: React.ReactNode) => elementsIn(n).find((e) => e.props.onPasteParagraphs)?.props.autoFocus;
  // The script as New video writes it, and one that opens with lines of its own and a rule above its scene.
  for (const md of ['# Try it\n\n## S1 · Opening %%scene:opening%%\n', '# Try it\n\n**Status:** skeleton · see [[Try it]]\n\n---\n\n## S1 · Opening %%scene:opening%%\n']) {
    // Drawn before the paragraphs come, as it is when New video is pressed in Script mode.
    open(md);
    const el = elementsIn(runComponent(ScriptMode, {}).out).find((e) => typeof e.type === 'function' && 'sec' in e.props)!;
    const m = mountComponent(el.type as React.FC<Record<string, unknown>>, el.props);
    fillNewLesson();
    assert.deepEqual(blocks(), [
      ['note', ''],
      ['vo', ''],
    ]);
    assert.equal(useStore.getState().past.length, 0);
    assert.equal(serializeScript(useStore.getState().doc.script!), md);
    m.rerender({ sec: scenesOf(useStore.getState().doc.script!)[0] });
    assert.equal(voFocused(m.out), true);
    // Drawn after them, as from Home's Start script.
    open(md);
    fillNewLesson();
    assert.equal(voFocused(sceneEditor()), true);
  }
  // A scene with something in it is left as it is.
  open('# L\n\n## S1 · One %%scene:one%%\n\nA word.\n');
  fillNewLesson();
  assert.deepEqual(blocks(), [['vo', 'A word.']]);
});

test('a visual note is sized by its text as wrapped, not by its line breaks: one row, in a box its text sizes', () => {
  const long = 'Wide shot of the loading dock under the crane, with the row of four crates left of it and a pill over each crate naming its weight';
  open(`# L\n\n## S1 · One %%scene:one%%\n\n> ${long}\n\nA\n`);
  const box = elementsIn(sceneEditor()).find((e) => e.props.className === 'grow')!;
  assert.equal(box.props['data-text'], long);
  const area = elementsIn(box.props.children as React.ReactNode).find((e) => e.type === 'textarea')!;
  assert.equal(area.props.rows, 1);
  assert.equal(area.props.value, long);
});

test('the arrow keys go between VO paragraphs and visual notes alike: each carries the mark hopFrom looks for', () => {
  open('# L\n\n## S1 · One %%scene:one%%\n\n> Wide shot.\n\nFirst words.\n');
  const els = elementsIn(sceneEditor());
  assert.equal(els.find((e) => e.type === 'textarea')!.props[HOP], '');
  const Vo = (VoEditable as unknown as { render: (p: object, ref: unknown) => React.ReactNode }).render;
  const vo = els.find((e) => e.props.onPasteParagraphs)!;
  assert.equal(elementsIn(runComponent((p: object) => Vo(p, null), vo.props).out).find((e) => e.props.className === 'vo')!.props[HOP], '');
  // On the page: note, paragraph, note. From each, on to the one before or after, and nowhere past the ends.
  const g = globalThis as Record<string, unknown>;
  const doc = g.document as Record<string, unknown>;
  const had = { area: g.HTMLTextAreaElement, query: doc.querySelectorAll, range: doc.createRange, sel: g.getSelection };
  let focused: unknown = null;
  class Area {
    at = -1;
    value = 'Wide shot.';
    focus() {
      focused = this;
    }
    setSelectionRange(a: number) {
      this.at = a;
    }
  }
  const [a, b] = [new Area(), new Area()];
  const para = { focus: () => (focused = para) };
  g.HTMLTextAreaElement = Area;
  doc.querySelectorAll = (sel: string) => (sel === `[${HOP}]` ? [a, para, b] : []);
  doc.createRange = () => ({ selectNodeContents() {}, collapse() {} });
  g.getSelection = () => ({ removeAllRanges() {}, addRange() {} });
  try {
    assert.equal(hopFrom(a as never, 1), true);
    assert.equal(focused, para);
    assert.equal(hopFrom(para as never, 1), true);
    assert.deepEqual([focused, b.at], [b, 0]);
    assert.equal(hopFrom(para as never, -1), true);
    assert.deepEqual([focused, a.at], [a, 'Wide shot.'.length]);
    focused = null;
    assert.equal(hopFrom(a as never, -1), false);
    assert.equal(hopFrom(b as never, 1), false);
    assert.equal(hopFrom({} as never, 1), false);
    assert.equal(focused, null);
  } finally {
    g.HTMLTextAreaElement = had.area;
    doc.querySelectorAll = had.query;
    doc.createRange = had.range;
    g.getSelection = had.sel;
  }
});

test("Tab from a block's text reaches its tools in one order in every block: ↑, ↓, the rest as they read, ✕ last", () => {
  open('# L\n\n## S1 · One %%scene:one%%\n\n> Wide shot.\n\nFirst words.\n\nSecond words.\n');
  /** Per block, what Tab meets in it after the text: the tools' buttons, by label. */
  const order = () =>
    elementsIn(sceneEditor())
      .filter((e) => e.props.className === 'block')
      .map((e) => {
        const kids = [e.props.children].flat(3).filter((k): k is React.ReactElement<Record<string, unknown>> => !!k && typeof k === 'object');
        const at = kids.findIndex((k) => k.props.className === 'tools');
        // Nothing focusable after the tools: they are the block's last stop.
        assert.equal(at, kids.length - 1);
        return elementsIn(kids[at].props.children as React.ReactNode)
          .filter((x) => x.type === 'button')
          .map((x) => text(x));
      });
  assert.deepEqual(order(), [
    ['↑', '↓', '✕'],
    ['↑', '↓', '+ cue', '✕'],
    ['↑', '↓', '+ cue', 'Split scene here', '✕'],
  ]);
});

test("a visual note's tools sit on its edge, as a paragraph's do: the focus ring is the note's, not its textarea's inside it, and its words start below them", () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'styles.css'), 'utf8');
  // The keyboard's ring, as every control's, clear of the note's edge; not while a mouse click on a tool has focus.
  assert.match(css, /^\.note:has\(:focus-visible\) \{ outline: var\(--ring\); outline-offset: 2px; \}$/m);
  assert.match(css, /^\.note textarea:focus \{ outline: none; \}$/m);
  // The tools reach 11px into the block (21px tall, 10px above it): the words start 8px down, the line's leading under that.
  assert.match(css, /^\.block \.tools \{[^}]*top: -10px;/m);
  assert.match(css, /^\.note \{[^}]*padding: 8px 10px;/m);
});

test("the keyboard sees a block's tools and the add bars: the tools show while focus is in the block, an add bar while Tab is on it", () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'styles.css'), 'utf8');
  // A hovered block's show only while no block has focus: one block's tools at a time, so one Split scene here.
  assert.match(css, /^\.block:focus-within \.tools, \.script:not\(:has\(\.block:focus-within\)\) \.block:hover \.tools \{ display: flex; \}/m);
  // Shown, the bar is drawn over the tools of a block below that focus shows, should they meet, so its buttons take the click.
  assert.match(css, /^\.block:hover \+ \.addbar, \.addbar:hover, \.addbar:has\(:focus-visible\) \{ opacity: 1; position: relative; z-index: 2; \}/m);
});

test("a block's add bar ends above the tools the block under it shows, at any width, and the blocks stay as far apart (dogfood132)", () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'styles.css'), 'utf8');
  const [up, below] = (/^\.addbar \{[^}]*margin: (-?\d+)px 0 (\d+)px;/m.exec(css) ?? []).slice(1).map(Number);
  const reach = -Number(/^\.block \.tools \{[^}]*top: (-?\d+)px;/m.exec(css)?.[1]);
  // The tools stand that far above the next block's top; the bar ends further above it than that.
  assert.ok(below > reach, `the bar ends ${below}px above the next block, the tools reach ${reach}px above it`);
  // Its margins together as before (-6px and 4px), so moving it up moved no block.
  assert.equal(up + below, -2);
});
