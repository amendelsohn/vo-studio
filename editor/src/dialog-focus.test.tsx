// What a dialog gives focus back to when it closes: what had it when the dialog opened, with its caret, unless that
// let it go first (a select picked with the mouse, a checkbox clicked) or the caret is one the press that opened the dialog made. Focus is
// stood in for by `document.activeElement` and the focusout events the browser would send. And where focus goes as a
// dialog opens, and Tab and a Modal's backstop keeping it there. Run:
//   node scripts/test.mjs editor/src/dialog-focus.test.tsx
import './test-browser';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type React from 'react';
import { Dialogs, askText, useDialog } from './dialog';
import { elementsIn, mountComponent, runComponent } from './test-hooks';
import { Modal, focusInto, keepTabIn, letGoOfMousePicks } from './ui';
import { VoEditable } from './vo/VoEditable';

const g = globalThis as Record<string, unknown>;
const doc = g.document as { activeElement: unknown; body: unknown; removeEventListener: () => void };
doc.body = { tagName: 'BODY' };
doc.removeEventListener = () => {};
class Select {}
g.HTMLSelectElement = Select;
class Input {}
g.HTMLInputElement = Input;
// The page's selection: one range or none.
let ranges: unknown[] = [];
g.getSelection = () => ({
  get rangeCount() {
    return ranges.length;
  },
  get anchorNode() {
    return (ranges[0] as { startContainer?: unknown } | undefined)?.startContainer ?? null;
  },
  getRangeAt: (i: number) => ({ cloneRange: () => ranges[i] }),
  removeAllRanges: () => void (ranges = []),
  addRange: (r: unknown) => void ranges.push(r),
});
beforeEach(() => {
  doc.activeElement = doc.body;
  ranges = [];
  useDialog.setState({ current: null });
});

type Fake = { tagName: string; isContentEditable: boolean; isConnected: boolean; focus: () => void; blur: () => void; addEventListener: (t: string, f: (e: unknown) => void) => void; removeEventListener: (t: string, f: unknown) => void; contains: (n: unknown) => boolean };
/** An element that takes focus, and sends focusout to its listeners as it loses it (to `to`, null for the page). */
const element = (tagName: string, extra: Partial<Fake> = {}, proto: object = Object.prototype) => {
  const out = new Set<(e: unknown) => void>();
  const el: Fake & { leave: (to: unknown) => void } = Object.assign(Object.create(proto), {
    tagName,
    isContentEditable: false,
    isConnected: true,
    focus: () => void (doc.activeElement = el),
    blur: () => el.leave(null),
    leave: (to: unknown) => {
      if (doc.activeElement !== el) return;
      doc.activeElement = to ?? doc.body;
      for (const f of [...out]) f({ target: el, relatedTarget: to });
    },
    addEventListener: (t: string, f: (e: unknown) => void) => t === 'focusout' && out.add(f),
    removeEventListener: (t: string, f: (e: unknown) => void) => t === 'focusout' && out.delete(f),
    contains: (n: unknown) => n === el,
    ...extra,
  });
  return el;
};
/** The dialog's text field, which takes focus as it mounts. */
const dialogInput = element('INPUT', { closest: (s: string) => (s === '[data-dialog]' ? {} : null) } as Partial<Fake>);
/** The dialog takes focus: from what has it, if anything. */
const dialogOpens = () => {
  const had = doc.activeElement as { leave?: (to: unknown) => void };
  if (had?.leave) had.leave(dialogInput);
  else doc.activeElement = dialogInput;
};
const cancel = () => {
  const btn = elementsIn(runComponent(Dialogs, {}).out as React.ReactNode).find((e) => e.type === 'button' && (e.props as { type?: string }).type === 'button')!;
  (btn.props as { onClick: () => void }).onClick();
  // The dialog is gone, and its field with it: focus left there goes to the page.
  if (doc.activeElement === dialogInput) doc.activeElement = doc.body;
};

test('a select picked with the mouse that opens a dialog (New folder…): focus does not go back to it', async () => {
  // The window's listeners as App adds them: capture ones run before React's handlers, bubbling ones after.
  const on: Record<string, ((e: unknown) => void)[]> = { capture: [], bubble: [] };
  const w = { addEventListener: (t: string, f: (e: unknown) => void, capture?: boolean) => on[capture ? 'capture' : 'bubble'].push((e) => (e as { type: string }).type === t && f(e)), removeEventListener() {} };
  letGoOfMousePicks(w as unknown as Window);
  const select = element('SELECT', {}, Select.prototype);
  for (const f of on.capture) f({ type: 'pointerdown', target: select });
  select.focus();
  // The change: window capture, then React's onChange (FolderPick asks for the name; the dialog takes focus), then
  // window bubble.
  for (const f of on.capture) f({ type: 'change', target: select });
  const asked = askText('Move to a new folder', '');
  dialogOpens();
  for (const f of on.bubble) f({ type: 'change', target: select });
  cancel();
  await asked;
  assert.notEqual(doc.activeElement, select);
});

test('a select reached with the keyboard gets focus back: its arrows are how it is used', async () => {
  const on: ((e: unknown) => void)[] = [];
  letGoOfMousePicks({ addEventListener: (t: string, f: (e: unknown) => void) => on.push((e) => (e as { type: string }).type === t && f(e)), removeEventListener() {} } as unknown as Window);
  const select = element('SELECT', {}, Select.prototype);
  select.focus();
  for (const f of on) f({ type: 'change', target: select });
  const asked = askText('Move to a new folder', '');
  dialogOpens();
  cancel();
  await asked;
  assert.equal(doc.activeElement, select);
});

/** The window's capture listeners letGoOfMousePicks adds, run in turn on an event. */
const captured = () => {
  const on: ((e: unknown) => void)[] = [];
  letGoOfMousePicks({ addEventListener: (t: string, f: (e: unknown) => void) => on.push((e) => (e as { type: string }).type === t && f(e)), removeEventListener() {} } as unknown as Window);
  return (e: { type: string; target: unknown }) => on.forEach((f) => f(e));
};
const checkbox = (extra: object = {}) => element('INPUT', { type: 'checkbox', labels: [], ...extra } as Partial<Fake>, Input.prototype);

test('a checkbox clicked lets go of focus before its change (the Outro asks), so Space plays and the dialog gives none back', async () => {
  const send = captured();
  const box = checkbox();
  send({ type: 'pointerdown', target: box });
  box.focus();
  send({ type: 'click', target: box });
  assert.equal(doc.activeElement, doc.body);
  const asked = askText('Leave the Outro off?', '');
  dialogOpens();
  cancel();
  await asked;
  assert.notEqual(doc.activeElement, box);
});

test("a checkbox's label clicked lets go of focus too", () => {
  const send = captured();
  const word = {};
  const box = checkbox({ labels: [{ contains: (n: unknown) => n === word }] });
  send({ type: 'pointerdown', target: word });
  box.focus();
  send({ type: 'click', target: box });
  assert.equal(doc.activeElement, doc.body);
});

test('a checkbox reached with Tab and ticked with Space keeps focus, even one clicked before', () => {
  const send = captured();
  const box = checkbox();
  send({ type: 'pointerdown', target: box });
  box.focus();
  send({ type: 'click', target: box });
  send({ type: 'keydown', target: doc.body });
  box.focus();
  send({ type: 'keydown', target: box });
  send({ type: 'click', target: box });
  assert.equal(doc.activeElement, box);
});

test('a checkbox in a dialog keeps focus when clicked: Tab goes on from it', () => {
  const send = captured();
  const box = checkbox({ closest: (s: string) => (s === '.modal' ? {} : null) });
  send({ type: 'pointerdown', target: box });
  box.focus();
  send({ type: 'click', target: box });
  assert.equal(doc.activeElement, box);
});

test('what had focus but let it go before the dialog took it does not get it back', async () => {
  const select = element('SELECT', {}, Select.prototype);
  select.focus();
  const asked = askText('Move to a new folder', '');
  select.blur();
  dialogOpens();
  cancel();
  await asked;
  assert.equal(doc.activeElement, doc.body);
});

test('a VO paragraph renamed from (a cue chip): focus goes back with the caret where it was', async () => {
  const vo = element('DIV', { isContentEditable: true });
  const caret = { startContainer: vo, endContainer: vo };
  vo.focus();
  ranges = [caret];
  const asked = askText('Rename @five', 'five');
  dialogOpens();
  ranges = [];
  cancel();
  await asked;
  assert.equal(doc.activeElement, vo);
  assert.deepEqual(ranges, [caret]);
});

test('a VO paragraph whose caret is gone (its words redrawn) is not focused: the browser would put the caret at its start', async () => {
  const vo = element('DIV', { isContentEditable: true });
  const text = { isConnected: true };
  vo.focus();
  ranges = [{ startContainer: text, endContainer: text }];
  vo.contains = (n) => n === text;
  const asked = askText('Rename @five', 'five');
  dialogOpens();
  text.isConnected = false;
  cancel();
  await asked;
  assert.notEqual(doc.activeElement, vo);
});

test('a cue chip double-clicked in a paragraph that had no caret: the paragraph lets go first, so the rename gives it none', async () => {
  const Vo = (VoEditable as unknown as { render: (p: object, ref: unknown) => React.ReactNode }).render;
  const vo = element('DIV', { isContentEditable: true });
  const native: Record<string, (e: unknown) => void> = {};
  const add = vo.addEventListener;
  vo.addEventListener = (t, f) => (t === 'focusout' ? add(t, f) : (native[t] = f));
  const chip = { dataset: { cue: 'five' }, closest: (s: string) => (s === '[data-cue]' ? chip : null) };
  for (const hadCaret of [false, true]) {
    let asked: Promise<string | null> | undefined;
    const props = { text: 'One %%cue:five%%five', frames: {}, active: null, onChange() {}, onDropCue() {}, onCueClick() {}, onInsertCue() {}, onCueRename: () => (asked = askText('Rename @five', 'five')) };
    const m = mountComponent((p: typeof props) => Vo(p, null), props);
    const div = elementsIn(m.out).find((e) => e.type === 'div')!.props as { ref: { current: unknown }; onMouseDown: (e: unknown) => void };
    div.ref.current = vo;
    // A new handler runs the effect again, with the paragraph there to listen on.
    m.rerender({ onCueRename: () => (asked = askText('Rename @five', 'five')) });
    doc.activeElement = doc.body;
    if (hadCaret) vo.focus();
    // The double-click's first press focuses the paragraph, with the caret at its start if it had none.
    div.onMouseDown({ detail: 1 });
    vo.focus();
    ranges = [{ startContainer: vo, endContainer: vo }];
    native.dblclick({ target: chip, preventDefault() {} });
    dialogOpens();
    cancel();
    await asked;
    assert.equal(doc.activeElement === vo, hadCaret, hadCaret ? 'the paragraph typed in gets focus back' : 'a caret at the start of the paragraph');
  }
});

/**
 * A dialog's box: `stops` are what it holds that Tab could stop at, in order. Each is found by the part of the selector
 * it matches: its tag, or its own `sel` (a player's `audio[controls]`).
 */
const dialogBox = (stops: Fake[]) => {
  const box = element('DIV', { tabIndex: -1 } as Partial<Fake>);
  Object.assign(box, {
    querySelectorAll: (s: string) => stops.filter((el) => s.split(/,\s*/).includes((el as { sel?: string }).sel ?? el.tagName.toLowerCase())),
    contains: (n: unknown) => n === box || stops.includes(n as Fake),
  });
  return box;
};
/** A field or button in a dialog, drawn unless `hidden`. */
const stop = (tagName: string, extra: Record<string, unknown> = {}) =>
  element(tagName, { tabIndex: 0, getClientRects: () => (extra.hidden ? [] : [{}]), ...extra } as Partial<Fake>);
/** A Tab press from `target`: whether keepTabIn took it, and whether the browser's own move was stopped. */
const tab = (box: Fake, target: unknown, shiftKey = false) => {
  let stopped = false;
  const e = { key: 'Tab', shiftKey, ctrlKey: false, metaKey: false, altKey: false, target, preventDefault: () => (stopped = true) };
  const took = keepTabIn(e as unknown as KeyboardEvent, box as unknown as HTMLElement);
  return { took, stopped };
};

test('a dialog opening takes focus to its first text field, past its close button and ticks: keys typed go in, not to the button behind', () => {
  const behind = element('BUTTON');
  behind.focus();
  const close = stop('BUTTON');
  const tick = stop('INPUT', { type: 'checkbox' });
  const id = stop('INPUT', { type: 'text' });
  focusInto(dialogBox([close, tick, id]) as unknown as HTMLElement);
  assert.equal(doc.activeElement, id);
});

test('a dialog with no text field (Shortcuts) takes focus itself; one that focused its own field or button keeps it', () => {
  element('BUTTON').focus();
  const box = dialogBox([stop('BUTTON'), stop('INPUT', { type: 'range' })]);
  focusInto(box as unknown as HTMLElement);
  assert.equal(doc.activeElement, box);
  const ok = stop('BUTTON');
  const field = stop('INPUT', { type: 'text' });
  ok.focus();
  focusInto(dialogBox([field, ok]) as unknown as HTMLElement);
  assert.equal(doc.activeElement, ok, 'Close (autoFocus) keeps focus');
});

test('Tab goes round a dialog and never out of it: last to first, Shift+Tab first to last, the rest left to the browser', () => {
  const close = stop('BUTTON');
  const id = stop('INPUT', { type: 'text' });
  const create = stop('BUTTON');
  const off = stop('BUTTON', { disabled: true });
  const unseen = stop('BUTTON', { hidden: true });
  const box = dialogBox([close, id, create, off, unseen]);
  create.focus();
  assert.deepEqual(tab(box, create), { took: true, stopped: true });
  assert.equal(doc.activeElement, close, 'past the disabled and the hidden one, round to the first');
  assert.deepEqual(tab(box, close, true), { took: true, stopped: true });
  assert.equal(doc.activeElement, create);
  assert.deepEqual(tab(box, id), { took: false, stopped: false }, "Tab within it is the browser's");
  // From the page (what had focus was disabled or went), into the dialog: the first, or with Shift the last.
  assert.equal(tab(box, doc.body).took, true);
  assert.equal(doc.activeElement, close);
  tab(box, doc.body, true);
  assert.equal(doc.activeElement, create);
  // From the dialog itself (focused when it has no field, or when its words are clicked), Shift+Tab stays in it too.
  tab(box, box, true);
  assert.equal(doc.activeElement, create);
});

test('a dialog with nothing to tab to keeps focus on itself', () => {
  const box = dialogBox([]);
  box.focus();
  assert.deepEqual(tab(box, box), { took: true, stopped: true });
  assert.equal(doc.activeElement, box);
});

test("a player is a stop, and Tab in it is the browser's: its own play, timeline and volume all report as the player", () => {
  const close = stop('BUTTON');
  const player = stop('AUDIO', { sel: 'audio[controls]' });
  const box = dialogBox([close, player]);
  player.focus();
  assert.deepEqual(tab(box, player), { took: false, stopped: false }, 'the player last: Tab walks its controls, not round to Close');
  assert.deepEqual(tab(box, close, true), { took: true, stopped: true });
  assert.equal(doc.activeElement, player, 'Shift+Tab from the first goes round to it');
  const video = stop('VIDEO', { sel: 'video[controls]' });
  tab(dialogBox([video, close]), close);
  assert.equal(doc.activeElement, video);
});

/**
 * A Modal mounted with its backdrop and box in place, `stops` in the box, and the window's keydown and focusin
 * listeners caught. `asked` puts an ask dialog's backdrop over it.
 */
const withModal = (stops: Fake[], run: (m: { closed: () => number; press: (key: string, target: unknown, shiftKey?: boolean) => void; focusLands: (el: Fake) => void; asked: () => void; box: Fake; unmount: () => void }) => void) => {
  const on: Record<string, ((e: unknown) => void)[]> = { keydown: [], focusin: [] };
  const was = { add: g.addEventListener, remove: g.removeEventListener };
  g.addEventListener = (t: string, f: (e: unknown) => void) => on[t]?.push(f);
  g.removeEventListener = (t: string, f: (e: unknown) => void) => on[t] && (on[t] = on[t].filter((x) => x !== f));
  let backs: unknown[] = [];
  (doc as Record<string, unknown>).querySelectorAll = (s: string) => (s === '.modal-back' ? backs : []);
  try {
    let closed = 0;
    const m = mountComponent(Modal, { title: 'Sound', onClose: () => void closed++, children: null });
    const [back, box] = elementsIn(m.out).filter((e) => e.props.ref) as unknown as { props: { ref: { current: unknown } } }[];
    back.props.ref.current = {};
    box.props.ref.current = dialogBox(stops);
    backs = [back.props.ref.current];
    run({
      closed: () => closed,
      press: (key, target, shiftKey = false) => on.keydown.forEach((f) => f({ key, target, shiftKey, isComposing: false, preventDefault() {} })),
      // Focus moves to `el` (the browser's Tab, or a focus() call) and the window hears of it.
      focusLands: (el) => {
        el.focus();
        on.focusin.forEach((f) => f({ target: el }));
      },
      asked: () => void backs.push({}),
      box: box.props.ref.current as Fake,
      unmount: () => {
        backs = [];
        m.unmount();
      },
    });
  } finally {
    g.addEventListener = was.add;
    g.removeEventListener = was.remove;
    delete (doc as Record<string, unknown>).querySelectorAll;
  }
};

test("a Modal's Esc closes it and its Tab stays in it, but not under an ask dialog, which takes its own keys", () => {
  const close = stop('BUTTON');
  const slider = stop('INPUT', { type: 'range' });
  withModal([close, slider], ({ closed, press, asked }) => {
    slider.focus();
    press('Tab', slider);
    assert.equal(doc.activeElement, close);
    press('Escape', doc.body);
    assert.equal(closed(), 1);
    // A preset's name asked over it: its Esc and Tab are that dialog's.
    asked();
    press('Escape', doc.body);
    press('Tab', close);
    assert.equal(closed(), 1);
    assert.equal(doc.activeElement, close);
  });
});

test('focus that lands behind a Modal comes back: Tab on out of its player to the first stop, Shift+Tab to the last', () => {
  const close = stop('BUTTON');
  const name = stop('INPUT', { type: 'text' });
  const player = stop('AUDIO', { sel: 'audio[controls]' });
  const behind = element('INPUT');
  withModal([close, name, player], ({ press, focusLands, asked }) => {
    player.focus();
    press('Tab', player);
    focusLands(behind);
    assert.equal(doc.activeElement, close, "the take's player last (no footer button enabled): Tab goes round, not to a Voiceover field");
    press('Tab', close, true);
    press('Tab', player, true);
    focusLands(behind);
    assert.equal(doc.activeElement, player);
    // Not by Tab (something behind took focus): to the first text field, as the dialog opened.
    press('a', player);
    focusLands(behind);
    assert.equal(doc.activeElement, name);
    focusLands(close);
    assert.equal(doc.activeElement, close, 'focus moving in it is left alone');
    // Under an ask dialog, focus is that dialog's.
    asked();
    const askField = element('INPUT');
    focusLands(askField);
    assert.equal(doc.activeElement, askField);
  });
});

test('a Modal closing gives focus back to what had it as it opened, if that is still on the page and nothing took it', () => {
  const opener = element('BUTTON');
  const field = stop('INPUT', { type: 'text' });
  for (const end of ['back', 'gone', 'taken'] as const) {
    opener.isConnected = end !== 'gone';
    opener.focus();
    const other = element('DIV');
    withModal([field], ({ unmount }) => {
      field.focus();
      // The dialog goes from the page and its field with it; a dialog drawn in its place takes focus first.
      doc.activeElement = end === 'taken' ? other : doc.body;
      unmount();
    });
    assert.equal(doc.activeElement, end === 'back' ? opener : end === 'gone' ? doc.body : other, end);
  }
  // Opened from the page with nothing focused (`?`): focus stays on the page.
  doc.activeElement = doc.body;
  withModal([field], ({ unmount }) => {
    field.focus();
    doc.activeElement = doc.body;
    unmount();
  });
  assert.equal(doc.activeElement, doc.body);
});
