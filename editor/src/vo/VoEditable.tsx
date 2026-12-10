import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { pctMasked } from '../../shared/script-md';
import { escLeaves } from '../ui';
import { dropText, hasWords, heardChange, joinLineAt, lineOf, pasteIn, segments, snapToWord, type PastePart } from '../vo-ops';

/**
 * One VO paragraph, editable in place, with its cues as atomic chips.
 *
 * Uncontrolled on purpose: the DOM is the editing surface and is read back into
 * markdown-with-markers on every input. It is only rebuilt from `text` when the
 * text changed from outside (a cue dragged in, an undo), so the caret stays put
 * while typing.
 */

const CUE_MIME = 'text/x-vo-studio-cue';
/** A shelf chip's drag sets it too (CueStrip's SHELF_MIME): one dropped on a cue's chip merges into that cue. */
const SHELF_MIME = 'text/x-vo-studio-shelf-cue';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The chip of a cue in the VO under a drag, one a shelf cue can merge into: not a second marker, which times nothing. */
const mergeTarget = (t: EventTarget | null): HTMLElement | null => ((t as HTMLElement | null)?.closest?.('[data-cue]:not([data-dup])') as HTMLElement | null) ?? null;

/** Whether the character before the caret is a space typed in the text, not one a chip (the NEW VO tag) ends with. */
const typedSpaceBefore = (): boolean => {
  const sel = window.getSelection();
  if (!sel?.rangeCount || !sel.isCollapsed) return false;
  let n: Node | null = sel.anchorNode;
  let o = sel.anchorOffset;
  // At an element boundary: the node before it, if that is text.
  if (n && n.nodeType !== Node.TEXT_NODE) {
    n = o > 0 ? n.childNodes[o - 1] : null;
    o = n?.nodeValue?.length ?? 0;
  }
  if (!n || n.nodeType !== Node.TEXT_NODE || !o || n.parentElement?.closest('[data-raw],[data-cue]')) return false;
  return /[ \u00a0]/.test((n.nodeValue ?? '')[o - 1]);
};

/** Text typed that ends in a space (one the browser types as a no-break space too). */
const SPACE_END = /[ \u00a0]$/;

/**
 * The part of a VO paragraph an edit over the selection start..end changes (typing, Backspace or Delete, Enter): never
 * a NEW VO tag's text. A selection that starts before or on the tag a line opens with (Shift+Home, Ctrl+A, a
 * triple-click) starts where that line's words do. One that ends before a later line's words (Shift+↓ to a tagged
 * line's start) ends before that line's break, so the line and its tag stay as they are.
 */
export const editRange = (text: string, start: number, end: number): { start: number; end: number } => {
  const a = lineOf(text, start);
  const s = Math.max(start, a.words);
  const b = lineOf(text, end);
  const e = b.start > a.start && end < b.words ? b.start - 1 : end;
  return { start: s, end: Math.max(s, e) };
};

/**
 * `text` with the NEW VO tag taken off the line holding offset `at` when that line has no words left: a tag marks
 * words, and with none it would be saved on a line of its own. `at` moves back with it. Its cues stay.
 */
export const untagBare = (text: string, at: number): { text: string; at: number } => {
  const start = at > 0 ? text.lastIndexOf('\n', at - 1) + 1 : 0;
  const nl = text.indexOf('\n', at);
  const end = nl < 0 ? text.length : nl;
  const TAG = /\[NEW VO[^\]]*\] ?/g;
  if (hasWords(text.slice(start, end)) || !text.slice(start, end).includes('[NEW VO')) return { text, at };
  const head = text.slice(start, at).replace(TAG, '');
  return { text: text.slice(0, start) + text.slice(start, end).replace(TAG, '') + text.slice(end), at: start + head.length };
};

/** `text` with every NEW VO tag taken off, as each chip's ✕ would. A `[NEW VO` inside a `%%` comment is the comment's. */
export const untagAll = (text: string): string => {
  let out = '';
  let from = 0;
  for (const m of pctMasked(text).matchAll(/%%[\s\S]*?%%|\[NEW VO[^\]]*\] ?/g))
    if (m[0].startsWith('[NEW VO')) {
      out += text.slice(from, m.index);
      from = m.index + m[0].length;
    }
  return out + text.slice(from);
};

/**
 * `typed` typed over the selection start..end of a VO paragraph, or with none, Backspace or Delete over it: the
 * paragraph after and where the caret goes. Only `editRange` changes. Typed over, the cues in it stay, in front of
 * what is typed (as `typedOver` keeps them); deleted, they go with the words. A tagged line it joins to a line with no
 * tag keeps its tag in front of its words, as a Backspace join keeps it (`joinLineAt`), if any of them are left.
 * Deleted, a line left with no words loses its tag (`untagBare`); typed over, it keeps it, for the words typed.
 */
export const overSelection = (text: string, start: number, end: number, typed?: string): { text: string; at: number } => {
  const r = editRange(text, start, end);
  const gone = text.slice(r.start, r.end);
  const kept = typed === undefined ? '' : (gone.match(/%%cue:[A-Za-z0-9_-]+%%/g) ?? []).join('');
  const before = text.slice(0, r.start) + kept + (typed ?? '');
  const first = lineOf(text, r.start);
  const left = hasWords(text.slice(r.end).split('\n')[0]);
  const tag = first.words > first.start || !left ? undefined : [...gone.matchAll(/\n[ \t]*(?:%%[^%\n]*%%[ \t]*)*(\[NEW VO[^\]]*\] ?)/g)].at(-1)?.[1];
  const after = (tag ? (/\S$/.test(before) ? ' ' : '') + tag : '') + text.slice(r.end);
  return typed === undefined ? untagBare(before + after, before.length) : { text: before + after, at: before.length };
};

/**
 * Backspace with no selection, the caret at `o`, where it takes a cue's chip out: the chip just before the caret, or,
 * where a line's words start, the last chip in front of them (ahead of the line's NEW VO tag), else the last chip of
 * the line above when that line holds only cues (one put on a line of its own). Never a line break or a tag: those
 * stay where they are. The paragraph after, where the caret goes and the cue's id; a line left with nothing on it goes
 * too, and so do the spaces the chip leaves doubled. Null where Backspace isn't over a chip. A chip goes from a
 * paragraph whose words the locked editor can't change too: a cue is staging, not words.
 */
export const chipBack = (text: string, o: number): { text: string; at: number; id: string } | null => {
  const cues = segments(text).flatMap((x) => (x.kind === 'cue' ? [x] : []));
  const lineAround = (at: number): [number, number] => {
    const nl = text.indexOf('\n', at);
    return [at > 0 ? text.lastIndexOf('\n', at - 1) + 1 : 0, nl < 0 ? text.length : nl];
  };
  const cuesOnly = (a: number, z: number) => !cues.filter((c) => c.start >= a && c.end <= z).reduceRight((t, c) => t.slice(0, c.start - a) + t.slice(c.end - a), text.slice(a, z)).trim();
  let c = cues.find((x) => x.end === o);
  const l = lineOf(text, o);
  if (!c && o <= l.words) {
    c = cues.filter((x) => x.start >= l.start && x.end <= l.words).at(-1);
    if (!c && l.start > 0) {
      const [a, z] = lineAround(l.start - 1);
      c = cuesOnly(a, z) ? cues.filter((x) => x.start >= a && x.end <= z).at(-1) : undefined;
    }
  }
  if (!c) return null;
  let a = c.start;
  let z = c.end;
  // The spaces it leaves doubled, or at a line's end or start, go with it.
  if (/^[ \t]*(\n|$)/.test(text.slice(z))) while (a > 0 && /[ \t]/.test(text[a - 1])) a--;
  else if (a === 0 || /[\n \t]/.test(text[a - 1])) while (/[ \t]/.test(text[z] ?? '')) z++;
  // A line left with nothing on it goes, with its line break.
  const [ls, le] = lineAround(a);
  if (!(text.slice(ls, a) + text.slice(z, le)).trim()) {
    if (le < text.length) [a, z] = [ls, le + 1];
    else if (ls > 0) [a, z] = [ls - 1, le];
    else [a, z] = [ls, le];
  }
  const at = o >= z ? o - (z - a) : Math.min(o, a);
  return { text: text.slice(0, a) + text.slice(z), at, id: c.id };
};

/** A cue's name on hover, with its frame and time once the scene is timed: one line a cue. */
export const cueTip = (cs: { id: string; f?: number }[]) => cs.map((c) => `@${c.id}${c.f !== undefined ? ` · f${c.f} · ${(c.f / 30).toFixed(1)}s` : ''}`).join('\n');

/** The part of the word a cue lands on that its highlight takes: the word without its trailing punctuation. */
export const cueWordOf = (w: string) => w.replace(/[.,;:!?…"'”’)\]]+$/, '') || w;

/**
 * The paragraph as HTML: words, a mark per cue, the NEW VO tag and other comments as atomic chips. A cue shows as a
 * dot (atomic: it drags and renames) and the word it lands on in purple, its name and frame on hover. `before` is the
 * cues the scene's VO places ahead of this paragraph: a marker of one of those, or a second in this paragraph, is
 * marked as the problem it is, since only the first of a name times anything. Its `%%`s pair as its file pairs them
 * (`pctMasked`), which is how the word clock reads them: a `%%` left over is text, and every cue after it a chip.
 */
export const toHTML = (text: string, frames: Record<string, number>, active: string | null, canUntag: boolean, before: string[] = []) => {
  const seen = new Set(before);
  // Text and what it holds by turns (odd parts: a comment or the tag), as a split on them would give.
  const parts: string[] = [];
  let at = 0;
  for (const m of pctMasked(text).matchAll(/%%[\s\S]*?%%|\[NEW VO[^\]]*\] ?/g)) {
    parts.push(text.slice(at, m.index), text.slice(m.index, m.index + m[0].length));
    at = m.index + m[0].length;
  }
  parts.push(text.slice(at));
  // Cues waiting for the next word, which is the one they land on, and their bars not yet drawn. A bar right in front of
  // its word goes inside the word's highlight, so a line never breaks between them; anywhere else it stays where it is,
  // as the DOM's order is the text's. Bars on a line of their own over their word (as the file puts a cue) go in its
  // highlight too, with the line break, which is hidden there: a bar never sits alone on the line above its word.
  let pending: { id: string; f?: number }[] = [];
  let bars = '';
  // Whether the line so far holds only cues.
  let bare = true;
  const after = (part: string) => {
    const nl = part.lastIndexOf('\n');
    bare = nl < 0 ? bare && !part.trim() : !part.slice(nl + 1).trim();
  };
  const flush = () => {
    const b = bars;
    bars = '';
    return b;
  };
  const attr = (v: string) => esc(v).replace(/"/g, '&quot;');
  const textHTML = (part: string) => esc(part).replace(/\n/g, '<br>');
  return parts
    .map((part, k) => {
      if (k % 2 && !part.startsWith('%%cue:')) bare = false;
      // The NEW VO tag: one atomic chip, removed with its ✕ (the author's call, so not in the locked editor).
      if (part.startsWith('[NEW VO'))
        return `${flush()}<span class="chip warn newvo" contenteditable="false" data-raw="${esc(part).replace(/"/g, '&quot;')}" title="${canUntag ? "Written by an agent, not approved yet. ✕ removes the tag: do that once you've read and kept the line." : 'Written by an agent, not approved yet. Only the author removes the tag, in the unlocked editor.'}">NEW VO${canUntag ? ' <b data-untag="1">✕</b>' : ''}</span>`;
      const cue = k % 2 ? /^%%cue:([A-Za-z0-9_-]+)%%$/.exec(part) : null;
      if (cue && seen.has(cue[1]))
        return `${flush()}<span class="cuechip dup" contenteditable="false" draggable="true" data-cue="${cue[1]}" data-dup="1" title="@${cue[1]} is in this scene's VO already, earlier: this one times nothing, since the first of a name wins. Click to give it a name of its own.">@${cue[1]}</span>`;
      if (cue) {
        seen.add(cue[1]);
        const c = { id: cue[1], f: frames[cue[1]] };
        pending.push(c);
        bars += `<span class="cuechip mark${active === cue[1] ? ' active' : ''}" contenteditable="false" draggable="true" data-cue="${cue[1]}" data-tip="${attr(`${cueTip([c])}\nDrag to another word to re-time, double-click to rename.`)}"></span>`;
        return '';
      }
      if (k % 2) return `${flush()}<span class="chip" contenteditable="false" data-raw="${esc(part).replace(/"/g, '&quot;')}" title="${esc(part).replace(/"/g, '&quot;')}">%%</span>`;
      // The word the waiting cues land on: the next one spoken, its trailing punctuation left out of the highlight.
      const w = pending.length ? /^(\s*)(\S+)/.exec(part) : null;
      const own = !!bars && bare && w?.[1] === '\n';
      after(part);
      // Nothing between two cues: the first one's bar waits for the word with the second's.
      if (!w) return part ? flush() + textHTML(part) : '';
      const word = cueWordOf(w[2]);
      const on = pending;
      pending = [];
      const hot = on.some((c) => c.id === active);
      const lead = w[1] && !own ? flush() + textHTML(w[1]) : '';
      return `${lead}<span class="cueword${hot ? ' active' : ''}" data-tip="${attr(cueTip(on))}">${flush()}${own ? '<br class="cuebreak">' : ''}${esc(word)}</span>${textHTML(part.slice(w[1].length + word.length))}`;
    })
    .join('') + flush();
};

const modelLen = (n: Node): number => {
  if (n.nodeType === Node.TEXT_NODE) return (n.nodeValue ?? '').length;
  const el = n as HTMLElement;
  if (el.dataset?.cue) return `%%cue:${el.dataset.cue}%%`.length;
  if (el.dataset?.raw) return el.dataset.raw.length;
  if (el.nodeName === 'BR') return 1;
  let s = 0;
  n.childNodes.forEach((c) => (s += modelLen(c)));
  return s;
};

const fromDOM = (root: HTMLElement): string => {
  let out = '';
  const walk = (n: Node, top: boolean) => {
    n.childNodes.forEach((c, i) => {
      if (c.nodeType === Node.TEXT_NODE) out += (c.nodeValue ?? '').replace(/\u00a0/g, ' ');
      else {
        const el = c as HTMLElement;
        if (el.dataset.cue) out += `%%cue:${el.dataset.cue}%%`;
        else if (el.dataset.raw) out += el.dataset.raw;
        else if (el.nodeName === 'BR') out += '\n';
        else if (el.nodeName === 'DIV' || el.nodeName === 'P') {
          if (top && i > 0 && !out.endsWith('\n')) out += '\n';
          walk(el, false);
        } else walk(el, false);
      }
    });
  };
  walk(root, true);
  return out.replace(/\n+$/, '');
};

/**
 * The model offset of a DOM position inside `root`. One on or inside an atomic chip (a cue, the NEW VO tag) is at the
 * chip's start or its end, never in its text: Shift+Home in a tagged line leaves the selection's end on the tag's chip.
 */
export const offsetOf = (root: HTMLElement, node: Node, off: number): number => {
  let acc = 0;
  let found = -1;
  const walk = (n: Node): boolean => {
    for (const c of Array.from(n.childNodes)) {
      if (c === node) {
        if (c.nodeType === Node.TEXT_NODE) found = acc + off;
        else if ((c as HTMLElement).dataset?.cue || (c as HTMLElement).dataset?.raw) found = off > 0 ? acc + modelLen(c) : acc;
        else {
          let a = acc;
          Array.from(c.childNodes)
            .slice(0, off)
            .forEach((x) => (a += modelLen(x)));
          found = a;
        }
        return true;
      }
      const el = c as HTMLElement;
      // Inside an atomic chip (a cue, the NEW VO tag): the caret is at its start or its end, never in it.
      if (c.nodeType !== Node.TEXT_NODE && (el.dataset?.cue || el.dataset?.raw) && c.contains(node)) {
        found = off > 0 ? acc + modelLen(c) : acc;
        return true;
      }
      if (c.nodeType !== Node.TEXT_NODE && !el.dataset?.cue && !el.dataset?.raw && c.contains(node)) {
        if (walk(c)) return true;
      }
      acc += modelLen(c);
    }
    return false;
  };
  if (node === root) {
    Array.from(root.childNodes)
      .slice(0, off)
      .forEach((x) => (acc += modelLen(x)));
    return acc;
  }
  walk(root);
  return found < 0 ? acc : found;
};

/**
 * A DOM position on or inside an atomic chip (a cue, the NEW VO tag) of `root`, moved to the chip's edge: its start
 * at offset 0, its end otherwise, as `offsetOf` reads it. Null for a position that is not in a chip.
 */
export const chipEdge = (root: HTMLElement, node: Node, off: number): { node: Node; off: number } | null => {
  let chip: Node | null = null;
  for (let n: Node | null = node; n && n !== root; n = n.parentNode) {
    const d = (n as HTMLElement).dataset;
    if (n.nodeType !== Node.TEXT_NODE && (d?.cue || d?.raw)) chip = n;
  }
  const parent = chip?.parentNode;
  if (!chip || !parent) return null;
  const at = Array.from(parent.childNodes).indexOf(chip as ChildNode);
  return { node: parent, off: at + (off === 0 ? 0 : 1) };
};

/** Put the caret at a model offset (markers count at their full length; a marker is atomic). */
const placeCaret = (root: HTMLElement, offset: number) => {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  let acc = 0;
  const walk = (n: Node): boolean => {
    for (const c of Array.from(n.childNodes)) {
      const len = modelLen(c);
      if (c.nodeType === Node.TEXT_NODE) {
        if (acc + len >= offset) {
          range.setStart(c, Math.max(0, offset - acc));
          return true;
        }
      } else {
        const el = c as HTMLElement;
        const atomic = !!(el.dataset?.cue || el.dataset?.raw || el.nodeName === 'BR');
        if (!atomic && acc + len >= offset) {
          if (walk(c)) return true;
        } else if (acc + len >= offset) {
          if (offset <= acc) range.setStartBefore(c);
          else range.setStartAfter(c);
          return true;
        }
      }
      acc += len;
    }
    return false;
  };
  if (!walk(root)) range.selectNodeContents(root), range.collapse(false);
  else range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
};

export interface VoEditableHandle {
  caretOffset: () => number | null;
}

/**
 * What the arrow keys go between (`hopFrom`): a VO paragraph's editable and a visual note's textarea carry it. An
 * attribute, not a selector of where they sit, which a wrapper round the note's textarea once broke.
 */
export const HOP = 'data-hop';

/**
 * From VO paragraph or visual note `from`, the caret on to the one before (-1, at its end) or after (1, at its start),
 * in the order they are on the page. False at the first or last.
 */
export const hopFrom = (from: HTMLElement, dir: -1 | 1): boolean => {
  const all = Array.from(document.querySelectorAll<HTMLElement>(`[${HOP}]`));
  if (!all.includes(from)) return false;
  const to = all[all.indexOf(from) + dir];
  if (!to) return false;
  to.focus();
  if (to instanceof HTMLTextAreaElement) {
    const at = dir < 0 ? to.value.length : 0;
    to.setSelectionRange(at, at);
    return true;
  }
  const r = document.createRange();
  r.selectNodeContents(to);
  r.collapse(dir < 0 ? false : true);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(r);
  return true;
};

export const VoEditable = React.forwardRef<
  VoEditableHandle,
  {
    text: string;
    frames: Record<string, number>;
    active: string | null;
    onChange: (t: string) => void;
    onDropCue: (id: string, offset: number) => void;
    onCueClick: (id: string) => void;
    /** Double-click on a cue chip (rename). */
    onCueRename?: (id: string) => void;
    onInsertCue: (offset: number) => void;
    onFocus?: () => void;
    autoFocus?: boolean;
    /** Show the ✕ that removes a NEW VO tag (not in the locked editor). */
    canUntag?: boolean;
    /** Enter: split the paragraph at `start`, dropping the selected text up to `end`. */
    onSplit?: (start: number, end: number) => void;
    /** A paste of several paragraphs (blank lines between): replace start..end with them, as separate paragraphs. The first holds the selection's cues. */
    onPasteParagraphs?: (start: number, end: number, parts: PastePart[]) => void;
    /** Backspace at the start (-1) or Delete at the end (1): join with the paragraph before or after. */
    onJoin?: (dir: -1 | 1) => void;
    /** Ctrl+Z / Ctrl+Shift+Z: the editor's undo, which knows about splits and joins. */
    onUndo?: () => void;
    onRedo?: () => void;
    /** The words can't be changed here (the locked editor, a protected line); cues still can. */
    readOnlyText?: boolean;
    onBlocked?: () => void;
    /** An edit refused, with why: Backspace over a chip whose marker going would hide or show words. */
    onRefused?: (why: string) => void;
    /** With autoFocus: where the caret goes (a model offset), or the end. */
    caretAt?: number | 'end';
    /**
     * What the cues in a paste are called here, given what is left of this paragraph (`outside` the selection), so
     * one cue never sits in two places: a name the scene's VO has gets a number. Without it, a pasted marker this
     * paragraph has already is dropped.
     */
    nameCues?: (ids: string[], outside: string) => Record<string, string>;
    /** A cut took every word: the paragraph goes too, if the parent says so (true). */
    onCutAll?: () => boolean;
    /** The cues the scene's VO places before this paragraph: a second marker of one is shown as a problem. */
    placedBefore?: string[];
    /** A click on a second marker of a name: rename that one, at its model offset in this paragraph. */
    onDupCue?: (id: string, offset: number) => void;
    /** A shelf cue dropped on cue `onto`'s chip: merge it into that cue (`mergeShelfCue`). False: place it at the word, as before. */
    onMergeCue?: (id: string, onto: string) => boolean;
  }
>(({ text, frames, active, onChange, onDropCue, onCueClick, onCueRename, onInsertCue, onFocus, autoFocus, canUntag = false, onSplit, onJoin, onUndo, onRedo, readOnlyText = false, onBlocked, onRefused, caretAt = 'end', onPasteParagraphs, nameCues, onCutAll, placedBefore, onDupCue, onMergeCue }, ref) => {
  const el = useRef<HTMLDivElement>(null);
  /** The cue's chip a shelf cue is dragged over, lit. */
  const over = useRef<HTMLElement | null>(null);
  const last = useRef<string | null>(null);
  const meta = useRef('');
  // The paragraph had focus before the press that began this click or double-click.
  const hadFocus = useRef(false);
  /** The last space typed: where the caret was after it and the text then. Shift+Enter drops only that space. */
  const typedSpace = useRef<{ at: number; text: string } | null>(null);

  const latest = useRef({ text, frames, active, placedBefore });
  latest.current = { text, frames, active, placedBefore };
  const rebuild = (force = false) => {
    const { text: t, frames: f, active: a, placedBefore: pb } = latest.current;
    const m = JSON.stringify([f, a, pb]);
    if (!el.current) return;
    const focused = document.activeElement === el.current;
    // Rebuild when the model moved under us; refresh chip labels only when not typing.
    if (t !== last.current || (m !== meta.current && (!focused || force))) {
      // Keep the caret where it was in the text (shifted past whatever was inserted before it).
      let caretAt: number | null = null;
      const sel = window.getSelection();
      if (focused && sel?.rangeCount && el.current.contains(sel.anchorNode) && last.current !== null) {
        const before = offsetOf(el.current, sel.anchorNode as Node, sel.anchorOffset);
        const old = last.current;
        let p = 0;
        while (p < old.length && p < t.length && old[p] === t[p]) p++;
        // Text inserted at the caret (a cue from Ctrl+K) goes behind it, so typing carries on after the chip.
        caretAt = p > before || (p === before && t.length < old.length) ? before : before + (t.length - old.length);
      }
      el.current.innerHTML = toHTML(t, f, a, canUntag, pb);
      last.current = t;
      meta.current = m;
      if (caretAt !== null) placeCaret(el.current, Math.max(0, Math.min(t.length, caretAt)));
    }
  };
  useLayoutEffect(() => rebuild(), [text, frames, active, placedBefore]);

  /** The line holding offset `o`: where it starts, and where its words start (after a NEW VO tag the line opens with). */
  const lineAt = (o: number) => lineOf(last.current ?? text, o);
  /** The NEW VO tag at the paragraph's start (and cues in front of it), as typed text sees it: where the words begin. */
  const lead = () => lineAt(0).words;
  /** Move the caret to the paragraph or note before (-1, at its end) or after (1, at its start). False at the first or last. */
  const hop = (dir: -1 | 1): boolean => !!el.current && hopFrom(el.current, dir);
  /** Replace the paragraph's text with `next` and put the caret at model offset `at`. */
  const setText = (next: string, at: number) => {
    const root = el.current;
    if (!root) return;
    last.current = next;
    // A break at the very end needs a second <br> to show the empty line the caret is on.
    root.innerHTML = toHTML(next, latest.current.frames, latest.current.active, canUntag, latest.current.placedBefore) + (next.endsWith('\n') ? '<br>' : '');
    placeCaret(root, at);
    onChange(next);
  };
  /** Take out the line break at `nl`, leaving one space between the words; a second NEW VO tag in the joined line goes. */
  const joinLines = (nl: number) => {
    const j = el.current ? joinLineAt(last.current ?? text, nl) : null;
    if (j) setText(j.text, j.caret);
  };
  /**
   * Shift+Enter: a line break in the paragraph. Where a tagged line's words
   * start, the break goes in front of the tag, which stays with its words. In
   * the middle of a tagged line the words after the break are still the
   * agent's, so their new line gets the tag too.
   */
  const breakLine = (start: number, end: number) => {
    const root = el.current;
    const t = last.current ?? text;
    if (!root) return;
    const l = lineAt(start);
    const rest = t.slice(end).replace(/^[ \t]+/, '');
    const tag = start > l.words ? /\[NEW VO[^\]]*\]/.exec(t.slice(l.start, start))?.[0] : undefined;
    if (tag && hasWords(rest.split('\n')[0])) {
      const head = t.slice(0, start).replace(/[ \t]+$/, '');
      const add = rest.startsWith('[NEW VO') ? '' : `${tag} `;
      setText(`${head}\n${add}${rest}`, head.length + 1 + add.length);
      return;
    }
    if (start === end && l.words > l.start && start <= l.words) return setText(`${t.slice(0, l.start)}\n${t.slice(l.start)}`, l.start + 1);
    // No trailing space left at the end of the broken line: a space just typed there, never one the line had (the
    // file's own bytes) or the one the tag chip ends with.
    const justTyped = typedSpace.current?.at === start && typedSpace.current.text === t;
    if (start === end && justTyped && typedSpaceBefore()) document.execCommand('delete');
    document.execCommand('insertLineBreak');
  };

  /**
   * Paste `plain` over start..end: cues in the selection stay, paragraphs pasted become paragraphs, and pasted ahead of
   * a line's tag it goes where the words are (`pasteIn`).
   */
  const pasteAt = (plain: string, start: number, end: number) => {
    // Without `nameCues`, a pasted marker this paragraph has already goes.
    const name = (ids: string[], outside: string) => nameCues?.(ids, outside) ?? Object.fromEntries(ids.filter((id) => !outside.includes(`%%cue:${id}%%`)).map((id) => [id, id]));
    const got = pasteIn(last.current ?? text, start, end, plain, name);
    if (got && 'parts' in got) onPasteParagraphs?.(got.start, got.end, got.parts);
    else if (got) setText(got.text, got.at);
  };

  const caret = (): number | null => {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !el.current || !el.current.contains(sel.anchorNode)) return null;
    return Math.max(lead(), snapToWord(last.current ?? text, offsetOf(el.current, sel.anchorNode as Node, sel.anchorOffset)));
  };
  /** The selection as model offsets, start first; null when it isn't in this paragraph. */
  const selRange = (): { start: number; end: number } | null => {
    const root = el.current;
    const sel = window.getSelection();
    if (!root || !sel?.rangeCount || !root.contains(sel.anchorNode)) return null;
    const a = offsetOf(root, sel.anchorNode as Node, sel.anchorOffset);
    const f = root.contains(sel.focusNode) ? offsetOf(root, sel.focusNode as Node, sel.focusOffset) : a;
    return { start: Math.min(a, f), end: Math.max(a, f) };
  };

  // The caret never sits before or inside the NEW VO tag a line opens with: text typed there would land in front of it.
  // An end of a selection never sits inside a chip either (Shift+Home in a tagged line leaves it there): Chrome types
  // nothing over a selection that ends in a contenteditable=false span, so that end goes to the chip's edge.
  useEffect(() => {
    const onSel = () => {
      const root = el.current;
      const sel = window.getSelection();
      if (!root || document.activeElement !== root || !sel?.rangeCount || !root.contains(sel.anchorNode)) return;
      if (!sel.isCollapsed) {
        const a = chipEdge(root, sel.anchorNode as Node, sel.anchorOffset);
        const f = root.contains(sel.focusNode) ? chipEdge(root, sel.focusNode as Node, sel.focusOffset) : null;
        if (a || f) sel.setBaseAndExtent(a?.node ?? (sel.anchorNode as Node), a?.off ?? sel.anchorOffset, f?.node ?? (sel.focusNode as Node), f?.off ?? sel.focusOffset);
        return;
      }
      const o = offsetOf(root, sel.anchorNode as Node, sel.anchorOffset);
      const l = lineAt(o);
      if (o < l.words) placeCaret(root, l.words);
    };
    document.addEventListener('selectionchange', onSel);
    return () => document.removeEventListener('selectionchange', onSel);
  });

  React.useImperativeHandle(ref, () => ({ caretOffset: caret }));

  useEffect(() => {
    if (autoFocus && el.current) {
      el.current.focus();
      if (caretAt !== 'end') placeCaret(el.current, caretAt);
      else {
        // The end of the paragraph: after the last node, chips included.
        const r = document.createRange();
        r.selectNodeContents(el.current);
        r.collapse(false);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(r);
      }
    }
  }, [autoFocus]);

  // React's onBeforeInput misses deletions: the native event covers every kind of edit.
  useEffect(() => {
    const root = el.current;
    if (!root || !readOnlyText) return;
    const block = (e: Event) => {
      e.preventDefault();
      onBlocked?.();
    };
    root.addEventListener('beforeinput', block);
    return () => root.removeEventListener('beforeinput', block);
  }, [readOnlyText, onBlocked]);

  useEffect(() => {
    const root = el.current;
    if (!root) return;
    const onDragStart = (e: DragEvent) => {
      const chip = (e.target as HTMLElement).closest?.('[data-cue]') as HTMLElement | null;
      // Words don't drag: the browser's move takes them out of their paragraph before the drop is checked, and a chip
      // among them lands as text. Cut and paste moves words; a chip drags on its own.
      if (!chip) return e.preventDefault();
      e.dataTransfer?.setData(CUE_MIME, chip.dataset.cue as string);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    };
    /** Where a second marker of a name sits in the paragraph's text; null for any other chip. */
    const dupAt = (chip: HTMLElement): number | null =>
      chip.dataset.dup && chip.parentNode ? offsetOf(root, chip.parentNode, Array.prototype.indexOf.call(chip.parentNode.childNodes, chip)) : null;
    // A chip pressed in a paragraph that had no caret focused it with one at its start, which the rename dialog would
    // give back: what is typed after would go in front of its words. That paragraph lets go of focus first.
    const letGo = () => hadFocus.current || root.blur();
    const onClick = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest?.('[data-untag]')) {
        // The tag of the chip clicked, not the paragraph's first: a paragraph can hold a tagged line under another.
        const chip = (e.target as HTMLElement).closest('[data-raw]') as HTMLElement | null;
        const t = last.current ?? latest.current.text;
        const raw = chip?.dataset.raw ?? '';
        const at = chip?.parentNode ? offsetOf(root, chip.parentNode, Array.prototype.indexOf.call(chip.parentNode.childNodes, chip)) : -1;
        if (at < 0 || !raw || t.slice(at, at + raw.length) !== raw) return;
        const next = t.slice(0, at) + t.slice(at + raw.length);
        last.current = next;
        root.innerHTML = toHTML(next, latest.current.frames, latest.current.active, canUntag, latest.current.placedBefore);
        onChange(next);
        return;
      }
      const chip = (e.target as HTMLElement).closest?.('[data-cue]') as HTMLElement | null;
      const dup = chip && dupAt(chip);
      if (chip && dup !== null && onDupCue) {
        letGo();
        onDupCue(chip.dataset.cue as string, dup);
      } else if (chip && dup === null) onCueClick(chip.dataset.cue as string);
    };
    const onDbl = (e: MouseEvent) => {
      const chip = (e.target as HTMLElement).closest?.('[data-cue]') as HTMLElement | null;
      // A second marker's rename is its own (the click has it); renaming every marker of the name would keep two.
      if (chip && dupAt(chip) !== null) e.preventDefault();
      else if (chip && onCueRename) {
        e.preventDefault();
        letGo();
        onCueRename(chip.dataset.cue as string);
      }
    };
    root.addEventListener('dragstart', onDragStart);
    root.addEventListener('click', onClick);
    root.addEventListener('dblclick', onDbl);
    return () => {
      root.removeEventListener('dragstart', onDragStart);
      root.removeEventListener('click', onClick);
      root.removeEventListener('dblclick', onDbl);
    };
  }, [onCueClick, onCueRename, onChange, canUntag, onDupCue]);

  return (
    <div
      ref={el}
      className="vo"
      {...{ [HOP]: '' }}
      contentEditable
      suppressContentEditableWarning
      spellCheck
      onFocus={onFocus}
      onBlur={() => rebuild(true)}
      onMouseDown={(e) => {
        // Before the press focuses it: the click or double-click it begins sees whether it had focus.
        if (e.detail <= 1) hadFocus.current = document.activeElement === el.current;
        // Triple-click selects the whole paragraph, chips and all, for cut and paste. The browser's own paragraph
        // selection stops at the chips (they aren't editable) and selects nothing.
        const root = el.current;
        if (e.detail !== 3 || !root) return;
        e.preventDefault();
        root.focus();
        const r = document.createRange();
        r.selectNodeContents(root);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(r);
      }}
      onInput={(e) => {
        if (!el.current) return;
        const t = fromDOM(el.current);
        const ev = e.nativeEvent as InputEvent;
        const r = ev.inputType === 'insertText' && SPACE_END.test(ev.data ?? '') ? selRange() : null;
        typedSpace.current = r ? { at: r.start, text: t } : null;
        if (t !== last.current) {
          last.current = t;
          onChange(t);
        }
      }}
      onBeforeInput={(e) => {
        if (readOnlyText) {
          e.preventDefault();
          onBlocked?.();
          return;
        }
        const root = el.current;
        const sel = window.getSelection();
        const data = (e as unknown as { data?: string }).data;
        if (!root || !data || !sel?.rangeCount || !root.contains(sel.anchorNode)) return;
        // Typed over a selection: the editor's edit, never the browser's, which does nothing where an end of the
        // selection is on a chip (Shift+Home in a tagged line) and takes a chip in it with the words.
        if (!sel.isCollapsed) {
          const r = selRange();
          if (!r) return;
          e.preventDefault();
          const over = overSelection(last.current ?? text, r.start, r.end, data);
          setText(over.text, over.at);
          typedSpace.current = SPACE_END.test(data) ? { at: over.at, text: over.text } : null;
          return;
        }
        // Typed before the caret clamp has run (inside a chip, or ahead of a line's tag): the text goes where the words are.
        const o = offsetOf(root, sel.anchorNode as Node, sel.anchorOffset);
        const inChip = !!(sel.anchorNode as Node).parentElement?.closest('[data-raw],[data-cue]');
        const words = lineAt(o).words;
        if (inChip || o < words) {
          e.preventDefault();
          placeCaret(root, Math.max(o, words));
          document.execCommand('insertText', false, data);
        }
      }}
      onKeyDown={(e) => {
        // A key pressed while an input method is composing is the IME's: its Enter commits the word, not a new paragraph.
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        // Esc leaves the paragraph, as it leaves any field, so the editor's keys (1 to 4, ?) work again.
        if (escLeaves(e)) return;
        const mod = e.ctrlKey || e.metaKey;
        // Undo is the editor's, not the browser's: it knows about splits, joins and cues.
        if (mod && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) {
          e.preventDefault();
          if (e.key.toLowerCase() === 'y' || e.shiftKey) onRedo?.();
          else onUndo?.();
          return;
        }
        const sel = window.getSelection();
        const root = el.current;
        const range = selRange;
        if (e.key === 'Enter') {
          e.preventDefault();
          const r = range();
          const len = (last.current ?? text).length;
          // A new paragraph before or after a protected one changes none of its words: allowed.
          const atEdge = !!r && r.start === r.end && !e.shiftKey && (r.start <= lead() || r.start >= len);
          if (readOnlyText && !atEdge) return onBlocked?.();
          // Over a selection, Enter takes out what `editRange` says, never a tag.
          const over = r && r.start !== r.end ? editRange(last.current ?? text, r.start, r.end) : r;
          // Enter starts a new paragraph (a new VO block); Shift+Enter breaks the line inside this one.
          if (!e.shiftKey && onSplit && over) onSplit(over.start, over.end);
          else if (r && r.start !== r.end) {
            const gone = overSelection(last.current ?? text, r.start, r.end);
            setText(gone.text, gone.at);
            breakLine(gone.at, gone.at);
          } else if (r) breakLine(r.start, r.end);
          return;
        }
        // Arrows at a paragraph's edge go on to the next paragraph, as in any document.
        if (!e.shiftKey && !mod && !e.altKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
          const r = range();
          const len = (last.current ?? text).length;
          if (r && r.start === r.end && root && sel) {
            const back = e.key === 'ArrowLeft' || e.key === 'ArrowUp';
            let edge: boolean;
            if (e.key === 'ArrowLeft') edge = r.start <= lead();
            else if (e.key === 'ArrowRight') edge = r.end >= len;
            else {
              // On the first (or last) line as laid out: the caret's box against the paragraph's.
              const box = sel.getRangeAt(0).getBoundingClientRect();
              const all = root.getBoundingClientRect();
              const lh = parseFloat(getComputedStyle(root).lineHeight) || 20;
              const known = box.height > 0 || box.top > 0;
              edge = back ? (known ? box.top - all.top < lh * 0.8 : r.start <= lead()) : known ? all.bottom - box.bottom < lh * 0.8 : r.end >= len;
            }
            if (edge && hop(back ? -1 : 1)) {
              e.preventDefault();
              return;
            }
            // Left from where a tagged line's words start: over the tag, to the end of the line before.
            const l = lineAt(r.start);
            if (e.key === 'ArrowLeft' && l.start > 0 && r.start <= l.words) {
              e.preventDefault();
              placeCaret(root, l.start - 1);
              return;
            }
          }
        }
        // Backspace or Delete over a selection: the editor's edit too, as typing over one is. Its chips go with its words.
        if (e.key === 'Backspace' || e.key === 'Delete') {
          const r = range();
          if (r && r.start !== r.end) {
            e.preventDefault();
            if (readOnlyText) return onBlocked?.();
            const gone = overSelection(last.current ?? text, r.start, r.end);
            // Every word gone: the paragraph goes too, as a cut that takes them all takes it.
            if (!gone.text.replace(/\[NEW VO[^\]]*\]/g, '').trim() && onCutAll?.()) return;
            setText(gone.text, gone.at);
            return;
          }
        }
        // Backspace just after a cue's chip, or where a line's words start under one (in front of its tag, or on a line
        // of its own above), takes that chip out, never the line break or the tag (`chipBack`). In a paragraph whose
        // words can't change too: no word goes.
        if (e.key === 'Backspace' && !mod && !e.altKey) {
          const r = range();
          const t = last.current ?? text;
          // Cues hidden (Script mode's toggle): Backspace edits the words it shows, never a cue it doesn't.
          const back = r && r.start === r.end && !el.current?.closest?.('.cues-hidden') ? chipBack(t, r.start) : null;
          if (back) {
            e.preventDefault();
            const why = heardChange([t], [back.text], `Taking @${back.id} out of the VO`);
            if (why) return onRefused?.(why);
            setText(back.text, back.at);
            return;
          }
        }
        if ((e.key === 'Backspace' || e.key === 'Delete') && onJoin) {
          const r = range();
          const len = (last.current ?? text).length;
          // The words start after a leading tag: Backspace there joins, it doesn't eat the tag.
          if (r && r.start === r.end && ((e.key === 'Backspace' && r.start <= lead()) || (e.key === 'Delete' && r.end >= len))) {
            e.preventDefault();
            if (readOnlyText) return onBlocked?.();
            onJoin(e.key === 'Backspace' ? -1 : 1);
            return;
          }
          // Backspace or Delete over a line break leaves a space between the words, not one long word, tag or no tag.
          const t = last.current ?? text;
          if (r && r.start === r.end && !readOnlyText) {
            const l = lineAt(r.start);
            const nl = e.key === 'Delete' ? (t[r.start] === '\n' ? r.start : -1) : l.start > 0 && r.start <= l.words ? l.start - 1 : -1;
            if (nl >= 0) {
              e.preventDefault();
              joinLines(nl);
              return;
            }
          }
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
          e.preventDefault();
          const o = caret();
          if (o !== null) onInsertCue(o);
        }
      }}
      // Copy and cut take the text as written, cues and tags included: the browser's own copy turns a cue chip into a line break.
      onCopy={(e) => {
        const r = selRange();
        if (!r || r.start === r.end) return;
        e.preventDefault();
        e.clipboardData.setData('text/plain', (last.current ?? text).slice(r.start, r.end));
      }}
      onCut={(e) => {
        const r = selRange();
        if (!r || r.start === r.end) return;
        e.preventDefault();
        if (readOnlyText) return onBlocked?.();
        const t = last.current ?? text;
        e.clipboardData.setData('text/plain', t.slice(r.start, r.end));
        const rest = untagBare(t.slice(0, r.start) + t.slice(r.end), r.start);
        if (!rest.text.replace(/\[NEW VO[^\]]*\]/g, '').trim() && onCutAll?.()) return;
        setText(rest.text, rest.at);
      }}
      onPaste={(e) => {
        e.preventDefault();
        if (readOnlyText) return onBlocked?.();
        const r = selRange();
        if (r) pasteAt(e.clipboardData.getData('text/plain'), r.start, r.end);
      }}
      onDragOver={(e) => {
        const types = e.dataTransfer.types;
        // A shelf cue over a cue's chip lights it: dropped there, it merges into that cue.
        const onto = onMergeCue && types.includes(SHELF_MIME) ? mergeTarget(e.target) : null;
        if (onto !== over.current) {
          over.current?.classList.remove('drop');
          onto?.classList.add('drop');
          over.current = onto;
        }
        if (types.includes(CUE_MIME)) e.preventDefault();
        // Text from outside the VO (a note, another app) goes in as a paste, and as a copy: where it came from keeps it.
        else if (types.includes('text/plain')) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }
      }}
      onDragLeave={() => {
        over.current?.classList.remove('drop');
        over.current = null;
      }}
      onDrop={(e) => {
        const root = el.current;
        const id = e.dataTransfer.getData(CUE_MIME);
        over.current?.classList.remove('drop');
        over.current = null;
        // A shelf cue on a cue's chip merges into it, adding no marker: a protected line can take it too.
        const onto = e.dataTransfer.getData(SHELF_MIME) ? mergeTarget(e.target) : null;
        if (id && onto && onMergeCue?.(id, onto.dataset.cue as string)) return e.preventDefault();
        const plain = id ? '' : e.dataTransfer.getData('text/plain');
        if (!root || (!id && !plain)) return;
        e.preventDefault();
        if (!id && readOnlyText) return onBlocked?.();
        const doc = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
        let node: Node | null = null;
        let off = 0;
        const pos = doc.caretPositionFromPoint?.(e.clientX, e.clientY);
        if (pos) {
          node = pos.offsetNode;
          off = pos.offset;
        } else {
          const r = document.caretRangeFromPoint?.(e.clientX, e.clientY);
          if (r) {
            node = r.startContainer;
            off = r.startOffset;
          }
        }
        if (!node || !root.contains(node)) return;
        const o = offsetOf(root, node, off);
        if (id) return onDropCue(id, snapToWord(last.current ?? text, o));
        // One edit, one undo step, through the paste's checks: cues named, tags kept off mid-line, paragraphs split.
        const d = dropText(last.current ?? text, Math.max(o, lineAt(o).words), plain);
        root.focus();
        pasteAt(d.text, d.at, d.at);
      }}
    />
  );
});
VoEditable.displayName = 'VoEditable';
