import { Thumbnail } from '@remotion/player';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { DocScene } from '../../../src/doc/DocScene';
import type { Library, SceneDoc } from '../../../src/doc/types';
import { spokenText } from '../../../src/doc/vo';
import { docsIn } from '../../../src/doc/cues';
import type { ScriptBlock, ScriptDoc, SceneSection } from '../../shared/script-md';
import { aboveReview, bareTitle, bookkeepingTitle, endingRule, escapePct, reviewedVO, sceneVO, scenesOf, sNumber, voCues, voKey } from '../../shared/script-md';
import { api, type Approval } from '../api';
import { newSceneId, staleTake, waitsLabel, waitsOn } from '../../shared/sync';
import { ClearUnused, CueChip, mergeShelfCue } from '../panels/CueStrip';
import { useEditor, approvalOf, isKept, isProtected, useFrame, useStore, type Docs } from '../store';
import { HOP, hopFrom, untagAll, untagBare, VoEditable, type VoEditableHandle } from '../vo/VoEditable';
import { putCue } from '../cue-place';
import { arrivedText, cuesLeft, dropCueIfUnused, endsRun, freeCueName, hasWords as spoken, joinParagraphs, joinWhy, keepTrailingCues, leftVOText, liftedText, listed, markerRenameWhy, moveBlockAcross, moveBlockWithin, noteEdge, pastedBlocks, pastedNames, placedIn, renameMarkerAt, sceneSection, stagedOn, type Crossed, type PastePart } from '../vo-ops';
import { askChoice, askConfirm, askText, cueClean } from '../dialog';
import { blankBlocks, discardOrphan, dragSection, editSection, headingKeptWhy, heardRefuses, insertScene, keepsHeading, mergeIntoPrevious, mergeScene, moveOrphan, numberOf, orphanName, orphansOf, refusalPending, removeScene, reorderScene, shelfSides, shortName, splitFrom, splitScene, splitSceneAt, stagedText, toggleNumber } from '../scene-ops';
import { askCueRename } from '../panels/Inspector';
import { matchKeys } from '../block-keys';
import { keptHeading } from '../../shared/lock';
import { MoreMenu } from '../menu';
import { Disclosure, docUndoKey, escLeaves, nativeHistory, plural, scriptInObsidian, useColumns } from '../ui';

/**
 * Script: write the video as scenes, each a run of visual notes and VO, with
 * cues dropped into the VO where a beat should land. This edits the
 * script's Markdown file itself; untouched sections are written back byte for byte.
 */

const APPROVAL: Record<Approval, { cls: string; label: string; title: string }> = {
  approved: { cls: 'good', label: '✓ approved', title: "Approved by the author: above a reviewed marker, in the project's file of approved lines, or last committed without an AI trailer" },
  draft: { cls: 'warn', label: '✎ AI draft', title: 'Last changed in an AI-assisted commit, or tagged NEW VO: not approved by the author' },
  uncommitted: { cls: '', label: '● uncommitted', title: 'Changed since the last commit' },
  changed: { cls: 'bad', label: '⚠ changed since review', title: 'Above a reviewed marker, but last changed by an AI-assisted commit made after that marker' },
  mixed: { cls: 'warn', label: '◐ mixed', title: 'Some lines approved, some not' },
};

/** A padlock, drawn small in the text's colour. */
const LockGlyph: React.FC = () => (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 018 0v4" />
  </svg>
);

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * Whether a change would change what the reviewed markers approve: which VO
 * lines sit above the script's last one. Moving a scene, a paragraph or the
 * marker itself across the others can.
 */
const changesReview = (script: ScriptDoc, change: (d: ScriptDoc) => void): boolean => {
  const after = structuredClone(script);
  change(after);
  return JSON.stringify(reviewedVO(script)) !== JSON.stringify(reviewedVO(after));
};
const confirmReviewMove = () =>
  askConfirm('Move it across the reviewed marker?', {
    message: 'Lines above the last "reviewed at" marker count as approved. This move changes which lines do.',
    ok: 'Move',
    danger: true,
  });
/**
 * Whether a move may go ahead. The locked editor can't change anything above
 * the last reviewed marker, so it says so rather than make a save the server
 * refuses. In the unlocked editor a move that changes what the marker approves is confirmed first.
 */
const moveAllowed = async (script: ScriptDoc, change: (d: ScriptDoc) => void): Promise<boolean> => {
  const st = useStore.getState();
  if (st.locked) {
    const after = structuredClone(script);
    change(after);
    if (aboveReview(after) !== aboveReview(script)) {
      st.flash('The locked editor can\'t move lines above the last reviewed marker, or across it. Only the author changes what it approves.');
      return false;
    }
  }
  return !changesReview(script, change) || confirmReviewMove();
};
/**
 * Whether the locked editor would be putting a new block above the script's last reviewed marker, at `at` in scene
 * `id`: it says so instead, since words typed there would make a save the server refuses.
 */
const refusedAboveReview = (id: string, at: number): boolean => {
  const st = useStore.getState();
  if (!st.locked || !st.doc.script) return false;
  const all = scenesOf(st.doc.script);
  let last = { s: -1, i: -1 };
  all.forEach((s, si) => s.blocks.forEach((b, i) => b.kind === 'reviewed' && (last = { s: si, i })));
  const s = all.findIndex((x) => x.id === id);
  if (s < 0 || !(s < last.s || (s === last.s && at <= last.i))) return false;
  st.flash("The locked editor can't add lines above the last reviewed marker. Only the author changes what it approves.");
  return true;
};
const KEPT_TITLE = "The locked editor can't change this: someone else wrote it and nobody has committed it, or it is above the last reviewed marker.";
/** What a flash says after a block moved into the next scene. */
const crossedText = (r: Crossed, heading: string, dir: -1 | 1) => {
  const cues = r.cues.map((c) => (c.as === c.id ? `@${c.id}` : `@${c.id} (now @${c.as})`));
  const list = (ids: string[]) => ids.map((c) => `@${c}`).join(', ');
  return [
    `Moved to the ${dir > 0 ? 'start' : 'end'} of ${heading}.`,
    cues.length ? `${cues.length > 1 ? 'Its cues went' : 'Its cue went'} with it: ${cues.join(', ')}.` : '',
    liftedText(r.lifted) ?? '',
    r.found.length ? `What waited there on ${list(r.found)} plays on ${r.found.length > 1 ? 'them' : 'it'} now.` : '',
    r.waiting.length ? `Staging here timed to ${list(r.waiting)} waits on this scene's shelf until you place ${r.waiting.length > 1 ? 'them' : 'it'} again.` : '',
  ]
    .filter(Boolean)
    .join(' ');
};

/**
 * An arrow key in a visual note: at its first or last line, or its start or end, the caret goes on to the block
 * before or after (`noteEdge`), as between VO paragraphs. Where the browser takes the caret says which line it was on
 * as laid out.
 */
const noteArrow = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
  const { key, currentTarget: ta } = e;
  if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || !key.startsWith('Arrow')) return;
  const p = ta.selectionStart;
  if (p !== ta.selectionEnd) return;
  setTimeout(() => {
    if (document.activeElement !== ta || ta.selectionStart !== ta.selectionEnd) return;
    const dir = noteEdge(key, ta.value, p, ta.selectionStart);
    if (dir) hopFrom(ta, dir);
  }, 0);
};

/** A scene just added: its editor opens with the caret in its first VO paragraph. */
let focusOnOpen: string | null = null;

/**
 * A video just made (+ Video, Home's Start script) and open: its one scene, which the file has only a heading for,
 * gets the empty visual note and VO paragraph + Scene gives one, with the caret in the VO. They are no undo step, and
 * not in the file until something is typed in them.
 */
export const fillNewLesson = () => {
  const st = useStore.getState();
  const scenes = st.doc.script ? scenesOf(st.doc.script) : [];
  if (scenes.length !== 1 || scenes[0].blocks.length) return;
  const { id } = scenes[0];
  const { past, future } = st;
  focusOnOpen = id;
  st.edit((d) => void sceneSection(d.script, id)?.blocks.push(...blankBlocks()));
  useStore.setState({ past, future, lastCoalesce: null });
};

/** Why a scene can't take a title that names a section kept apart from the scenes (Open flags, Notes). */
const reservedText = (title: string) =>
  `“${bareTitle(title)}” names a section the script keeps apart from its scenes, so a scene can't take it. To edit that section, open the script's file in a text editor.`;

/** Whether script `b` is `a` but for scene `id`'s heading: what a heading's field typed, and nothing else. */
const headingOnly = (a: ScriptDoc | null, b: ScriptDoc | null, id: string): boolean => {
  if (!a || !b || a.sections.length !== b.sections.length) return false;
  const same = (x: object, y: object, but: string) => Object.keys({ ...x, ...y }).every((k) => k === but || (x as Record<string, unknown>)[k] === (y as Record<string, unknown>)[k]);
  return same(a, b, 'sections') && a.sections.every((x, i) => x === b.sections[i] || (x.kind === 'scene' && x.id === id && same(x, b.sections[i], 'heading')));
};

/** Recorded takes kept for a scene id: a new scene must not take an id that has them. */
const hasTakes = (id: string) => {
  const lessonId = useStore.getState().doc.lesson?.id;
  return lessonId ? api.takes(lessonId, id).then((r) => r.takes.length > 0, () => false) : Promise.resolve(false);
};

/**
 * A title for a scene going in after `after` (none: at the end), and an id for it. `renumber` numbers it after the
 * scene it follows, so a number typed in the title would be a second one.
 */
const askScene = async (after: string | undefined, hint: (n: number) => string): Promise<{ id: string; title: string } | null> => {
  const scenes = scenesOf(useStore.getState().doc.script ?? { preamble: '', sections: [] });
  const before = after ? scenes.slice(0, scenes.findIndex((x) => x.id === after) + 1) : scenes;
  const prev = before.map((x) => sNumber(x.heading)).filter(Boolean).pop();
  const n = prev ? Number(/\d+/.exec(prev)![0]) + 1 : 1;
  const title = await askText('Scene title', 'New scene', { clean: bareTitle, hint: hint(n) });
  const st = useStore.getState();
  if (!title || !st.doc.script) return null;
  if (bookkeepingTitle(title)) {
    st.flash(reservedText(title));
    return null;
  }
  // Not the id of a deleted scene whose staging or takes are still kept: the new scene would take them over.
  return { id: await newSceneId(title, st.doc.lesson, st.doc.script, hasTakes), title };
};

/** `lit`: the cue picked in the Cues list, lit at its word. */
const SceneEditor: React.FC<{ sec: SceneSection; lit: string | null }> = ({ sec, lit }) => {
  // Each paragraph's editor stays with its paragraph when a merge adds or removes one around it: the caret too.
  const keyed = useRef<{ texts: string[]; keys: string[] }>({ texts: [], keys: [] });
  const blockKeys = useMemo(() => {
    const texts = sec.blocks.map((b) => `${b.kind}\u0001${b.text}`);
    const keys = matchKeys(keyed.current.texts, keyed.current.keys, texts);
    keyed.current = { texts, keys };
    return keys;
  }, [sec.blocks]);
  const edit = useStore((s) => s.edit);
  const scene = useStore((s) => s.doc.lesson?.scenes[sec.id]);
  const approvals = useStore((s) => s.approvals);
  const locked = useStore((s) => s.locked);
  const undo = useStore((s) => s.undo);
  const redo = useStore((s) => s.redo);
  const flash = useStore((s) => s.flash);
  const setMode = useStore((s) => s.setMode);
  const setScene = useStore((s) => s.setScene);
  const setFrame = useStore((s) => s.setFrame);
  const library = useStore((s) => s.doc.library);
  const refs = useRef<Record<number, VoEditableHandle | null>>({});
  const [focusBlock, setFocusBlock] = useState<number | null>(null);
  const frames = scene?.timing.frames ?? {};
  const shelf = scene ? Object.keys(scene.cues).filter((c) => !(c in frames)) : [];
  // Which of them the scenes either side place, a label (shelfSides). As one string, so an edit in a scene that isn't
  // next to this one doesn't draw it again.
  const sided = useStore((s) => (shelf.length ? JSON.stringify(shelfSides(s.doc.script, sec.id, shelf, s.doc.lesson?.scenes[sec.id])) : '[]'));
  const sides: ReturnType<typeof shelfSides> = JSON.parse(sided);
  const shelfWaits = scene ? waitsOn(scene, docsIn(library)) : new Map();

  /** After an edit: a flash if it took cues out of the VO (a chip typed over, cut, deleted) that staging waits on. */
  const tellLeft = (before: Docs) => {
    const st = useStore.getState();
    const msg = leftVOText(st.doc, sec.id, cuesLeft(before, st.doc, sec.id));
    if (msg) st.flash(msg);
  };
  const mutate = (fn: (s: SceneSection) => void, key?: string) => editSection(sec.id, fn, key);
  /** Typing in VO paragraph or note `i`: one undo step per run, which a sentence's end or a line break closes (`endsRun`). */
  const typed = (i: number, text: string, key: string) => {
    const st = useStore.getState();
    const was = sceneSection(st.doc.script, sec.id)?.blocks[i]?.text ?? '';
    const top = st.past.at(-1);
    mutate((s) => (s.blocks[i].text = text), key);
    // A keystroke that starts a step doesn't end it too: a space typed after a `.` already there goes with what follows.
    if (endsRun(was, text) && useStore.getState().past.at(-1) === top) useStore.getState().endCoalesce();
  };

  const [focusNew, setFocusNew] = useState<{ at: number; caret: number | 'end' } | null>(() => {
    if (focusOnOpen !== sec.id) return null;
    focusOnOpen = null;
    const at = sec.blocks.findIndex((b) => b.kind === 'vo');
    return at >= 0 ? { at, caret: 'end' } : null;
  });
  // Open already when its paragraphs come (a new video's scene, drawn before fillNewLesson): the caret goes in then.
  useEffect(() => {
    if (focusOnOpen !== sec.id) return;
    const at = sec.blocks.findIndex((b) => b.kind === 'vo');
    if (at < 0) return;
    focusOnOpen = null;
    setFocusNew({ at, caret: 'end' });
  }, [sec]);
  /** A new block at `to`; one past the rule the scene ends in (the one over Open flags) goes above it, in the scene. */
  const insertBlock = (to: number, kind: ScriptBlock['kind']) => {
    const cur = sceneSection(useStore.getState().doc.script, sec.id);
    const rule = cur ? endingRule(cur) : -1;
    const at = rule >= 0 && to > rule ? rule : to;
    if (refusedAboveReview(sec.id, at)) return;
    // Refused where the cues it moves on would hide or show a word: nothing goes in, and a flash says why.
    let why = null as string | null;
    mutate((s) => {
      s.blocks.splice(at, 0, { kind, text: '' });
      if (kind === 'vo') why = keepTrailingCues(s.blocks, at);
      if (why) s.blocks.splice(at, 1);
    });
    if (why) flash(why);
    else if (kind === 'vo' || kind === 'note') setFocusNew({ at, caret: 'end' });
  };
  // Focus is a one-off: cleared once the new paragraph has it, so the next split or + VO focuses again. A new note is
  // focused here, not by autoFocus: an empty one added above another empty one keeps that one's textarea (block-keys),
  // which autoFocus, read only as it mounts, doesn't reach.
  const noteRefs = useRef<Record<number, HTMLTextAreaElement | null>>({});
  useEffect(() => {
    if (!focusNew) return;
    const note = noteRefs.current[focusNew.at];
    if (note && document.activeElement !== note) note.focus();
    const t = setTimeout(() => setFocusNew(null), 60);
    return () => clearTimeout(t);
  }, [focusNew]);
  const NEW_TAG = /\[NEW VO[^\]]*\]\s*/g;
  const hasWords = (t: string) => !!voKey(t.replace(NEW_TAG, ''));
  /**
   * Enter in a VO paragraph: what follows the caret becomes the next paragraph
   * (the selection, if any, goes). At the end, the paragraph stays exactly as
   * written (a trailing hard break is the file's own) and an empty one follows; at
   * the start, an empty one goes above. A cue just before the caret lands on
   * the word after it, so it moves with that word. A cue at the very end of
   * the paragraph before the new one keeps the word it timed, the first of the
   * paragraph after.
   */
  const splitBlock = (i: number, start: number, end: number) => {
    // The new paragraph goes in at i or i + 1: above the marker either way when i + 1 is.
    if (refusedAboveReview(sec.id, i + 1)) return;
    let caret: { at: number; caret: number | 'end' } = { at: i + 1, caret: 0 };
    // At either end, refused where the cues it moves on would hide or show a word: nothing changes, and a flash says why.
    let why = null as string | null;
    mutate((s) => {
      const b = s.blocks[i];
      if (!b || b.kind !== 'vo') return;
      const was = b.text;
      const text = b.text.slice(0, start) + b.text.slice(end);
      let head = text.slice(0, start);
      let tail = text.slice(start);
      // A NEW VO line whose words the selection took loses its tag (`untagBare`): no line is left holding only the tag.
      if (!hasWords(tail)) {
        b.text = start === end ? b.text : untagBare(text, start).text;
        s.blocks.splice(i + 1, 0, { kind: 'vo', text: '' });
        why = keepTrailingCues(s.blocks, i + 1);
        if (why) {
          s.blocks.splice(i + 1, 1);
          b.text = was;
        }
        return;
      }
      if (!hasWords(head)) {
        const bare = untagBare(text, start);
        b.text = bare.text;
        s.blocks.splice(i, 0, { kind: 'vo', text: '' });
        why = keepTrailingCues(s.blocks, i);
        if (why) {
          s.blocks.splice(i, 1);
          b.text = was;
        }
        caret = { at: i + 1, caret: bare.at };
        return;
      }
      const cues = /((?:%%cue:[A-Za-z0-9_-]+%%\s*)+)$/.exec(head);
      if (cues) {
        head = head.slice(0, -cues[1].length);
        tail = cues[1].trim() + tail;
      }
      // Half of an agent's line is still the agent's: it keeps the tag. Split at a line's end, the new paragraph starts
      // with the next line, which keeps its own (the author's line under a tagged one stays untagged).
      const tagged = spoken(tail.split('\n')[0]) ? (head.split('\n').pop() ?? '').match(/\[NEW VO[^\]]*\]/) : null;
      tail = tail.replace(/^\s+/, '');
      if (tagged && !tail.startsWith('[NEW VO')) tail = `${tagged[0]} ${tail}`;
      // Split where a tagged line's words start, the tag goes with them, not left on the line above. Split at a line's
      // start, the paragraph break replaces the line break before it, as the file writes it. Only the line break goes,
      // so a line above that ends in a space still matches the file.
      b.text = untagBare(head, head.length).text.replace(/[ \t]+$/, '').replace(/\n+$/, '');
      s.blocks.splice(i + 1, 0, { kind: 'vo', text: tail });
    });
    if (why) flash(why);
    else setFocusNew(caret);
  };
  /**
   * Paragraphs pasted into one: the first joins the text before the caret, the last the text after, the rest go
   * between; `> ` lines pasted are visual notes where they were (`pastedBlocks`).
   */
  const pasteParagraphs = (i: number, start: number, end: number, parts: PastePart[]) => {
    let caret = { at: i, caret: 0 as number | 'end' };
    mutate((s) => {
      const b = s.blocks[i];
      if (!b || b.kind !== 'vo') return;
      const got = pastedBlocks(b.text, start, end, parts);
      // The paragraph keeps its place (and what it was read as) when the paste still starts with VO.
      const [first, ...rest] = got.blocks;
      if (first.kind === 'vo') {
        b.text = first.text;
        s.blocks.splice(i + 1, 0, ...rest);
      } else s.blocks.splice(i, 1, ...got.blocks);
      caret = { at: i + got.at, caret: got.caret };
    });
    setFocusNew(caret);
  };
  /** Backspace at a paragraph's start (dir -1) or Delete at its end (1): join it with its neighbour, if that is VO too. */
  const joinBlock = (i: number, dir: -1 | 1) => {
    const a = dir === -1 ? i - 1 : i;
    const b = a + 1;
    let at = 0;
    let ok = false;
    const st = useStore.getState();
    const cur = sceneSection(st.doc.script, sec.id);
    if (st.locked && cur && [cur.blocks[a], cur.blocks[b]].some((x) => x && isProtected(st.approvals, x))) {
      // An empty paragraph beside a protected one just goes; there is nothing to join.
      const gone = [a, b].find((k) => cur.blocks[k] && cur.blocks[k].kind === 'vo' && !cur.blocks[k].text.trim() && !isProtected(st.approvals, cur.blocks[k]));
      if (gone === undefined) {
        st.flash('That paragraph is protected in the locked editor; it is not joined.');
        return;
      }
      mutate((s) => void s.blocks.splice(gone, 1));
      setFocusNew(gone === b ? { at: a, caret: cur.blocks[a].text.length } : { at: a, caret: 0 });
      return;
    }
    // A `%%` left over in each would pair across the join, hiding the words between: refused, and a flash says why.
    const x = cur?.blocks[a];
    const y = cur?.blocks[b];
    const why = x?.kind === 'vo' && y?.kind === 'vo' ? joinWhy(x.text, y.text) : null;
    if (why) {
      st.flash(why);
      return;
    }
    mutate((s) => {
      const x = s.blocks[a];
      const y = s.blocks[b];
      if (!x || !y || x.kind !== 'vo' || y.kind !== 'vo') return;
      const j = joinParagraphs(x.text, y.text);
      x.text = j.text;
      at = j.at;
      s.blocks.splice(b, 1);
      ok = true;
    });
    if (ok) setFocusNew({ at: a, caret: at });
  };
  const deleteBlock = async (i: number) => {
    const b = sceneSection(useStore.getState().doc.script, sec.id)?.blocks[i];
    if (
      b?.kind === 'reviewed' &&
      !(await askConfirm('Remove the reviewed marker?', {
        message: 'Lines above it count as approved because of it. Without it, the lines it covered count as approved only if an earlier marker or their git history says so.',
        ok: 'Remove',
        danger: true,
      }))
    )
      return;
    if (b) removeBlock(i, b);
  };
  /** Take block `i` out, if it is still `b`. Its cues go with it, or wait on the shelf if staging is timed to them, and a flash says what waits. */
  const removeBlock = (i: number, b: ScriptBlock) => {
    const before = useStore.getState().doc;
    edit((d) => {
      const s = sceneSection(d.script, sec.id);
      // The block at i may have moved while the dialog was open.
      if (!s || s.blocks[i] === undefined || s.blocks[i].kind !== b.kind || s.blocks[i].text !== b.text) return;
      s.blocks.splice(i, 1);
      // Its cues go with it, unless staging is timed to them (then they wait on the shelf to be placed again).
      const left = new Set(s.blocks.flatMap((x) => (x.kind === 'vo' ? voCues(x.text) : [])));
      for (const id of b.kind === 'vo' ? voCues(b.text) : []) if (!left.has(id)) dropCueIfUnused(d, sec.id, id);
    });
    tellLeft(before);
  };
  /** ↑ or ↓ on a block: one place up or down, and past the scene's first or last block into the scene next to it. */
  const moveBlock = async (i: number, dir: -1 | 1) => {
    const st = useStore.getState();
    const script = st.doc.script;
    const cur = sceneSection(script, sec.id);
    if (!script || !cur) return;
    const j = i + dir;
    if (j >= 0 && j < cur.blocks.length) {
      // Cues keep the words they land on, as across a scene's edge.
      const move = (s: SceneSection) => moveBlockWithin(s.blocks, i, j);
      const inScene = (d: ScriptDoc) => {
        const x = sceneSection(d, sec.id);
        if (x) move(x);
      };
      if (heardRefuses('Moving this paragraph', (d) => d.script && inScene(d.script))) return;
      if (await moveAllowed(script, inScene)) mutate(move);
      return;
    }
    const all = scenesOf(script);
    const to = all[all.findIndex((x) => x.id === sec.id) + dir];
    if (!to) {
      flash(dir > 0 ? 'This is the last scene, so there is no next scene to move it into.' : 'This is the first scene, so there is no scene before it to move it into.');
      return;
    }
    // Words heard are checked with the staging, which says what a cue arriving is called there (and so where its marker goes).
    if (heardRefuses('Moving this paragraph', (d) => void moveBlockAcross(d, sec.id, i, dir))) return;
    // The script alone for the checks: what a cue is called in the other scene doesn't change what is approved.
    if (!(await moveAllowed(script, (d) => void moveBlockAcross({ ...st.doc, script: d, lesson: null }, sec.id, i, dir)))) return;
    let r = null as Crossed | null;
    edit((d) => {
      r = moveBlockAcross(d, sec.id, i, dir);
    });
    if (r) flash(crossedText(r, to.heading, dir));
  };

  /** A second marker of a name (a paragraph moved in the file can leave one): give that one a name of its own. */
  const renameDup = async (i: number, id: string, offset: number) => {
    const st = useStore.getState();
    const to = await askText(`Rename this @${id}`, freeCueName(st.doc, sec.id, id), {
      clean: cueClean,
      hint: `@${id} is in this scene's VO already, earlier. Only the first of a name times anything, so this one does nothing until it has its own.`,
      validate: (v) => (placedIn(sceneSection(useStore.getState().doc.script, sec.id)).has(v) ? `@${v} is in this scene's VO already.` : null),
    });
    if (!to) return;
    const why = markerRenameWhy(useStore.getState().doc, sec.id, i, offset, to);
    if (why) {
      flash(why);
      return;
    }
    const waits = stagedOn(useStore.getState().doc, sec.id, [to]);
    let r: { lifted: boolean } | null = null;
    edit((d) => {
      r = renameMarkerAt(d, sec.id, i, offset, to);
    });
    const done = r as { lifted: boolean } | null;
    if (!done) return;
    const msg = [
      waits.length ? `@${to} was waiting on the shelf: ${listed(waits)} ${waits.length > 1 ? 'play' : 'plays'} on it now.` : '',
      done.lifted ? (liftedText([to]) ?? '') : '',
    ].filter(Boolean);
    if (msg.length) flash(msg.join(' '));
  };

  // A scene with VO merges into the one before rather than lose its VO; the locked editor can only merge one with protected
  // lines, and neither merges nor deletes one whose heading it keeps: both take the heading out.
  const prevScene = useStore((s) => {
    const all = s.doc.script ? scenesOf(s.doc.script) : [];
    return all[all.findIndex((x) => x.id === sec.id) - 1]?.heading;
  });
  const headKept = locked && keptHeading(approvals, sec.heading);
  const mergeable = !!prevScene && !headKept && sec.blocks.some((b) => b.kind === 'vo' && spoken(b.text));
  const deletable = !headKept && !(locked && sec.blocks.some((x) => isProtected(approvals, x)));
  const deleteScene = async () => {
    const staged = scene && (scene.elements.length || scene.camera.length) ? ` Its staging (${stagedText({ elements: scene.elements.length, shots: scene.camera.length })}) is kept until you discard it.` : '';
    if (mergeable) {
      const choice = await askChoice(
        deletable ? `Delete "${sec.heading}"?` : `Merge "${sec.heading}" into the scene before?`,
        [...(deletable ? [{ value: 'delete', label: 'Delete it and its VO' }] : []), { value: 'merge', label: 'Merge into previous', primary: true }],
        `Merge into previous puts its VO at the end of ${prevScene}, its staging with it.${deletable ? ` Delete takes the scene and its VO out of the script.${staged}` : ''}`,
      );
      if (choice === 'merge') {
        if (refusalPending(`merge ${shortName(sec.heading)} into ${shortName(prevScene ?? '')}`, 'the merge')) return;
        if (heardRefuses(`Merging ${shortName(sec.heading)} into ${shortName(prevScene ?? '')}`, (d) => mergeIntoPrevious(d, sec.id, undefined, keepsHeading))) return;
        const script = useStore.getState().doc.script;
        if (script && (await moveAllowed(script, (d) => void mergeIntoPrevious({ ...useStore.getState().doc, script: d, lesson: null }, sec.id, undefined, keepsHeading)))) mergeScene(sec.id);
        return;
      }
      if (choice !== 'delete') return;
    } else if (!(await askConfirm(`Delete "${sec.heading}"?`, { message: `The scene and its VO leave the script.${staged}`, ok: 'Delete', danger: true }))) return;
    removeScene(sec.id);
  };
  /** From block `i` on into a new scene after this one, headed as + Scene heads one. */
  const splitHere = async (i: number) => {
    if (refusalPending(`split ${shortName(sec.heading)} here`, 'the split')) return;
    const all = sceneSection(useStore.getState().doc.script, sec.id)?.blocks ?? [];
    const b = all[i];
    // What goes with it from just above: visual notes, and paragraphs with no words, whose cues land on its first word.
    const goes = b ? all.slice(splitFrom(all, i), i) : [];
    const notes = goes.filter((x) => x.kind === 'note').length;
    const bare = goes.length - notes;
    const parts = [notes ? `the visual ${notes === 1 ? 'note' : 'notes'}` : '', bare ? `the ${bare === 1 ? 'paragraph' : 'paragraphs'} with no words` : ''].filter(Boolean);
    const above = parts.length ? `, with ${parts.join(' and ')} just above` : '';
    // Which paragraph, by its first words: the dialog covers the button that was pressed.
    const words = b ? spokenText(escapePct(b.text)).split(/\s+/).filter(Boolean) : [];
    const which = words.length ? `The paragraph “${words.length > 6 ? `${words.slice(0, 5).join(' ')}…` : words.join(' ')}”` : 'This paragraph';
    const got = await askScene(sec.id, (n) => `${which} and the ones after it go into it, as S${n}${above}. Staging that comes on at their cues goes with them.`);
    const script = useStore.getState().doc.script;
    const now = sceneSection(script, sec.id)?.blocks[i];
    // The block at i may have moved while the dialog was open.
    if (!got || !script || !b || !now || now.kind !== b.kind || now.text !== b.text) return;
    if (heardRefuses(`Splitting ${shortName(sec.heading)} here`, (d) => splitScene(d, sec.id, i, got, undefined, keepsHeading))) return;
    if (await moveAllowed(script, (d) => void splitScene({ ...useStore.getState().doc, script: d, lesson: null }, sec.id, i, got, undefined, keepsHeading))) {
      focusOnOpen = got.id;
      splitSceneAt(sec.id, i, got);
    }
  };

  const goStage = (cue?: string) => {
    setScene(sec.id);
    setMode('stage');
    if (cue && scene) setTimeout(() => setFrame(scene.timing.frames[cue] ?? 0), 0);
  };

  // The S-number is the script's to keep in order (`renumber`): the field edits the title after it, so a select-all
  // and retype doesn't drop it (and a pasted "S4 · Title" doesn't add a second). The button takes it off, or puts one
  // on, and numbers the scenes from this one on again. A heading the locked editor keeps turns both off.
  const num = sNumber(sec.heading);
  const kept = headingKeptWhy(sec);
  /** The heading as it was when its field took focus: what a title the scenes can't take goes back to. */
  const headingWas = useRef(sec.heading);
  /** The doc as it was when the heading's field took focus: the steps typed since are undone to get back there. */
  const docWas = useRef<Docs | null>(null);
  /**
   * A title the scenes can't take, as typed: the field holds it and the doc keeps the heading it had, so the file never
   * gets it. It goes when the field is left, or when the heading changes otherwise (an undo).
   */
  const [held, setHeld] = useState<string | null>(null);
  // Cues shown in the VO, or hidden so it reads as plain text: a viewing choice, kept for this browser only.
  const [showCues, setShowCues] = useState(() => {
    try {
      return localStorage.getItem('vo-studio.scriptCues') !== '0';
    } catch {
      return true;
    }
  });
  const toggleCues = () => {
    try {
      localStorage.setItem('vo-studio.scriptCues', showCues ? '0' : '1');
    } catch {
      /* still toggles for this session */
    }
    setShowCues(!showCues);
  };
  useEffect(() => setHeld(null), [sec.heading]);
  /** The heading the field's text makes: the S-number stays in front, and one typed or pasted in front of the title goes. */
  const headingFor = (v: string) => (num ? `${num.trimEnd()} ${v.replace(/^\s*S\d+[a-z]*\s*[·:.\-–—]\s*/i, '')}` : v);
  /**
   * Left with a title the scenes can't take: the flash says so, and the heading goes back to the title it had before
   * the typing that led there. That is the newest one since the field took focus that isn't on the way to the title
   * typed (a leading part of it, as typing it over leaves one, or it with more after, as deleting down to it does), so a
   * rename made earlier in the same visit stays; failing that, the title from when the field took focus. When the steps
   * since then only changed this heading, those after it are undone, so no step is left that would bring part of the
   * title back; otherwise it is set back, a step of its own.
   */
  const leaveHeading = () => {
    const st = useStore.getState();
    const now = sceneSection(st.doc.script, sec.id)?.heading ?? '';
    const typed = held !== null ? headingFor(held) : now;
    if (!bookkeepingTitle(typed)) return;
    setHeld(null);
    flash(reservedText(typed));
    const at = docWas.current;
    const k = at ? st.past.lastIndexOf(at) : -1;
    // The doc as the field took focus, then each step since.
    const steps = at && k >= 0 ? [at, ...st.past.slice(k + 1), st.doc] : [];
    const headingIn = (d: Docs) => sceneSection(d.script, sec.id)?.heading ?? '';
    const goal = bareTitle(typed).toLowerCase();
    const onTheWay = (d: Docs) => {
      const t = bareTitle(headingIn(d)).toLowerCase();
      return goal.startsWith(t) || t.startsWith(goal);
    };
    let j = steps.length - 1;
    while (j > 0 && onTheWay(steps[j])) j--;
    const was = j >= 0 ? headingIn(steps[j]) : headingWas.current;
    if (now === was || bookkeepingTitle(was)) return;
    if (at && steps.length && steps.slice(1).every((d) => d.library === at.library && headingOnly(at.script, d.script, sec.id))) steps.slice(j + 1).forEach(() => useStore.getState().undo());
    else mutate((s) => (s.heading = was), `heading-${sec.id}`);
  };

  let voIndex = -1;
  return (
    <div className={showCues ? undefined : 'cues-hidden'}>
      <div className="scene-h">
        <button
          // Unnumbered (an Introduction), it stays out of sight until the heading is pointed at or tabbed to.
          className={`small num-btn${num ? '' : ' unnumbered'}`}
          style={{ flex: 'none' }}
          disabled={!!kept}
          aria-label={num ? undefined : 'Number this scene'}
          onClick={() => toggleNumber(sec.id)}
          title={kept ?? (num ? 'Numbered in order with the other S scenes. Click to leave this one unnumbered, as an Introduction is.' : 'Unnumbered. Click to number it in order with the S scenes.')}
        >
          {num ? num.replace(/\s*[·:.\-–—]\s*$/, '') : '#'}
        </button>
        <input
          disabled={!!kept}
          // Outlined while it holds a title the scenes can't take; the line under the heading says why.
          className={held !== null ? 'held' : undefined}
          aria-invalid={held !== null || undefined}
          title={kept ?? undefined}
          value={held ?? (num ? sec.heading.slice(num.length) : sec.heading)}
          onFocus={() => {
            headingWas.current = sec.heading;
            docWas.current = useStore.getState().doc;
            // What is typed now is a step of its own, which a title the scenes can't take undoes back to.
            useStore.getState().endCoalesce();
          }}
          // Checked as it is left, not as it is typed: "Note" is on the way to "Notebook".
          onBlur={leaveHeading}
          // Enter and Esc leave the field, which keeps what is typed, or puts the title back if it is held.
          onKeyDown={(e) => {
            if (docUndoKey(e) || escLeaves(e)) return;
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
          onChange={(e) => {
            if (nativeHistory(e)) return;
            const h = headingFor(e.target.value);
            if (bookkeepingTitle(h)) return setHeld(e.target.value);
            setHeld(null);
            mutate((s) => (s.heading = h), `heading-${sec.id}`);
          }}
        />
        <span className="hint">
          {scene ? `${scene.timing.words} words · ${(scene.timing.end / 30).toFixed(1)}s` : ''}
        </span>
        {/* No "VO locked" here: the top bar says the editor is locked, and each paragraph's gutter lock says which. */}
        <button
          className={`small toggle${showCues ? ' on' : ''}`}
          aria-pressed={showCues}
          title={showCues ? 'Hide the cues: the VO reads as plain text. They stay in the script.' : 'Show the cues: each cue word in purple, its name and frame on hover.'}
          onClick={toggleCues}
        >
          Cues {showCues ? 'on' : 'off'}
        </button>
        <button className="small" onClick={() => goStage()}>
          Stage it →
        </button>
        <MoreMenu label="More for this scene">
          {(close) => (
            <button
              className="danger"
              role="menuitem"
              disabled={!deletable && !mergeable}
              title={
                headKept
                  ? `“${sec.heading}” is a protected line (approved by the author, or not written by this editor): the locked editor can't delete or merge this scene, which would take it out.`
                  : !deletable
                  ? mergeable
                    ? 'This scene has protected lines: the locked editor can only merge it into the scene before.'
                    : 'This scene has protected lines: the locked editor can\'t delete it.'
                  : 'Remove this section from the script, or merge it into the scene before. Its staging is kept until you discard it.'
              }
              onClick={() => {
                close();
                void deleteScene();
              }}
            >
              Delete scene…
            </button>
          )}
        </MoreMenu>
      </div>
      {held !== null && (
        <div className="hint warn heading-held">
          Held, not saved: “{bareTitle(headingFor(held))}” names a section the script keeps apart from its scenes. Leaving the field puts the title back.
        </div>
      )}
      {sides.map((g) => (
        <div className="shelf" key={g.where}>
          <span className="hint">{g.where || 'Cues waiting to be placed:'}</span>
          {/* × deletes one nothing waits on: a template's left after its elements went, say. */}
          {g.cues.map((c) => (
            <CueChip
              key={c}
              id={c}
              shelf
              note={g.why ? `${g.where} ${g.why}` : undefined}
              waits={waitsLabel(shelfWaits.get(c))}
              onRemove={shelfWaits.has(c) ? undefined : () => edit((d) => dropCueIfUnused(d, sec.id, c))}
            />
          ))}
          <ClearUnused cues={g.cues.filter((c) => !shelfWaits.has(c))} onClear={() => edit((d) => g.cues.forEach((c) => dropCueIfUnused(d, sec.id, c)))} />
          {g.why && <span className="hint">{g.why}</span>}
        </div>
      ))}
      {sec.blocks.length > 0 && (
        <div className="addbar top">
          <button className="small" onClick={() => insertBlock(0, 'vo')}>
            + VO
          </button>
          <button className="small" onClick={() => insertBlock(0, 'note')}>
            + note
          </button>
        </div>
      )}
      {sec.blocks.map((b, i) => {
        if (b.kind === 'vo') voIndex++;
        const ap = approvalOf(approvals, sec.id, b);
        return (
          <React.Fragment key={blockKeys[i]}>
            <div className="block">
              {b.kind === 'vo' && (
                <>
                  <VoEditable
                    ref={(h) => {
                      refs.current[i] = h;
                    }}
                    text={b.text}
                    frames={frames}
                    active={lit}
                    onFocus={() => setFocusBlock(i)}
                    autoFocus={focusNew?.at === i}
                    caretAt={focusNew?.at === i ? focusNew.caret : 'end'}
                    onSplit={(a, z) => splitBlock(i, a, z)}
                    onJoin={(dir) => joinBlock(i, dir)}
                    onPasteParagraphs={(a, z, parts) => pasteParagraphs(i, a, z, parts)}
                    nameCues={(ids, outside) => {
                      const st = useStore.getState();
                      const names = pastedNames(st.doc, sec.id, i, ids, outside);
                      const msg = arrivedText(st.doc.lesson?.scenes[sec.id], names, docsIn(st.doc.library));
                      if (msg) flash(msg);
                      return Object.fromEntries(names.map((c) => [c.id, c.as]));
                    }}
                    placedBefore={sec.blocks.slice(0, i).flatMap((x) => (x.kind === 'vo' ? voCues(x.text) : []))}
                    onDupCue={(id, off) => void renameDup(i, id, off)}
                    onCutAll={() => {
                      // The emptied paragraph goes, as ✕ takes it, unless it is the scene's last: somewhere to paste.
                      const cur = sceneSection(useStore.getState().doc.script, sec.id);
                      if (!cur || cur.blocks.filter((x) => x.kind === 'vo').length < 2) return false;
                      removeBlock(i, cur.blocks[i]);
                      return true;
                    }}
                    onUndo={undo}
                    onRedo={redo}
                    readOnlyText={locked && isProtected(approvals, b)}
                    onBlocked={() =>
                      flash('This line is protected in the locked editor (approved by the author, or not written here). Cues still go in at their words. To change the words, quote the line with the change you propose in a ## Notes or ## Open flags section, which is not voiced.')
                    }
                    onRefused={flash}
                    canUntag={!locked}
                    onChange={(t) => typed(i, t, `vo-${sec.id}-${i}`)}
                    onDropCue={(id, off) => void putCue(sec.id, i, off, id)}
                    onMergeCue={(id, onto) => mergeShelfCue(sec.id, id, onto)}
                    onInsertCue={(off) => void putCue(sec.id, i, off)}
                    onCueClick={() => undefined}
                    onCueRename={(id) => void askCueRename(id, sec.id)}
                  />
                  {/* The usual states, protected (locked) and approved, as a quiet mark in the left gutter; the ones to
                      act on as a chip over the paragraph. */}
                  {locked && isProtected(approvals, b) ? (
                    <span className="approval gutter lock" role="img" aria-label="Protected" title="Protected: the locked editor can't change these words. Cues still go in, at their words; propose a change in a ## Notes or ## Open flags section.">
                      <LockGlyph />
                    </span>
                  ) : ap === 'approved' ? (
                    <span className="approval gutter ok" role="img" aria-label="Approved" title={APPROVAL[ap].title}>
                      ✓
                    </span>
                  ) : (
                    ap && (
                      <span className={`approval chip ${APPROVAL[ap].cls}`} title={APPROVAL[ap].title}>
                        {APPROVAL[ap].label}
                      </span>
                    )
                  )}
                </>
              )}
              {b.kind === 'note' && (
                <div className="note">
                  {/* Its lines as wrapped, not its line breaks, size it, as a VO paragraph's do: the textarea fills a
                      box an unseen copy of the text (data-text) sizes. Counted by line breaks, a long note was one
                      line, cut off. */}
                  <div className="grow" data-text={b.text}>
                    <textarea
                      ref={(el) => {
                        noteRefs.current[i] = el;
                      }}
                      {...{ [HOP]: '' }}
                      rows={1}
                      value={b.text}
                      readOnly={locked && isKept(approvals, b)}
                      title={locked && isKept(approvals, b) ? KEPT_TITLE : undefined}
                      placeholder="Visual note: what is on screen when these lines land"
                      onKeyDown={(e) => docUndoKey(e) || escLeaves(e) || noteArrow(e)}
                      onChange={(e) => nativeHistory(e) || typed(i, e.target.value, `note-${sec.id}-${i}`)}
                    />
                  </div>
                </div>
              )}
              {b.kind === 'reviewed' && <div className="reviewed">{b.text}</div>}
              {b.kind === 'raw' && (
                <div className="rawblock">
                  <textarea
                    rows={Math.max(1, b.text.split('\n').length)}
                    value={b.text}
                    readOnly={locked && isKept(approvals, b)}
                    title={locked && isKept(approvals, b) ? KEPT_TITLE : undefined}
                    onKeyDown={(e) => docUndoKey(e) || escLeaves(e)}
                    onChange={(e) => nativeHistory(e) || mutate((s) => (s.blocks[i].text = e.target.value), `raw-${sec.id}-${i}`)}
                  />
                </div>
              )}
              {/* After the block's text in the page, though drawn over its top right: Tab from the text reaches ↑ first,
                  then ↓, the rest in reading order and ✕ last, the same count in every block. */}
              <div className="tools">
                <button className="small" onClick={() => void moveBlock(i, -1)} title="Move up">
                  ↑
                </button>
                <button className="small" onClick={() => void moveBlock(i, 1)} title="Move down">
                  ↓
                </button>
                {b.kind === 'vo' && (
                  <button
                    className="small"
                    title="New cue at the cursor (Ctrl+K)"
                    onClick={() => void putCue(sec.id, i, refs.current[i]?.caretOffset() ?? 0)}
                  >
                    + cue
                  </button>
                )}
                {/* Not on the scene's first paragraph: with only notes above it, that split would take the scene's whole VO. */}
                {b.kind === 'vo' && voIndex > 0 && (
                  <button className="small" title="A new scene after this one, from this paragraph on" onClick={() => void splitHere(i)}>
                    Split scene here
                  </button>
                )}
                {!(locked && (isProtected(approvals, b) || isKept(approvals, b))) && (
                  <button className="small danger" onClick={() => void deleteBlock(i)} title="Delete block">
                    ✕
                  </button>
                )}
              </div>
            </div>
            <div className="addbar">
              <button className="small" onClick={() => insertBlock(i + 1, 'vo')}>
                + VO
              </button>
              <button className="small" onClick={() => insertBlock(i + 1, 'note')}>
                + note
              </button>
            </div>
          </React.Fragment>
        );
      })}
      {!sec.blocks.length && (
        <div className="row">
          <button className="small" onClick={() => insertBlock(0, 'note')}>
            + visual note
          </button>
          <button className="small" onClick={() => insertBlock(0, 'vo')}>
            + VO
          </button>
        </div>
      )}
      <div className="row" style={{ marginTop: 18 }}>
        {!locked && useStore.getState().project?.approvals && <button
          className="small"
          onClick={async () => {
            // A marker approves every VO line above it in the file, not just this scene's.
            const st = useStore.getState();
            const all = st.doc.script ? scenesOf(st.doc.script) : [];
            const upTo = all.slice(0, all.findIndex((x) => x.id === sec.id) + 1);
            const pending = upTo.flatMap((x) =>
              x.blocks
                .filter((b) => b.kind === 'vo' && b.text.trim())
                .flatMap((b, n) => {
                  const a = approvalOf(st.approvals, x.id, b);
                  return a !== 'approved' ? [`${x.heading}, VO paragraph ${n + 1}: “${spokenText(escapePct(b.text)).slice(0, 60)}…”`] : [];
                }),
            );
            const tagged = upTo.some((x) => x.blocks.some((b) => b.kind === 'vo' && untagAll(b.text) !== b.text));
            const ok = await askConfirm('Mark everything above as reviewed?', {
              message: pending.length ? (
                <>
                  This approves every VO line above the marker in the whole script, including {pending.length} paragraph(s) not approved yet:
                  <ul>{pending.slice(0, 12).map((x) => <li key={x}>{x}</li>)}</ul>
                  {pending.length > 12 ? `…and ${pending.length - 12} more.` : ''}
                  {tagged ? ' Their NEW VO tags come off.' : ''} Approved lines become read-only for agents.
                </>
              ) : (
                'Everything above is already approved; this records the date.'
              ),
              ok: 'Mark reviewed',
            });
            if (!ok) return;
            // A line tagged NEW VO is a draft wherever it sits, so the lines signed off lose their tags, as each chip's ✕
            // takes one: one step to undo, marker and all.
            useStore.getState().edit((d) => {
              const scenes = d.script ? scenesOf(d.script) : [];
              for (const x of scenes.slice(0, scenes.findIndex((y) => y.id === sec.id) + 1))
                for (const b of x.blocks) if (b.kind === 'vo') b.text = untagAll(b.text);
              sceneSection(d.script, sec.id)?.blocks.push({ kind: 'reviewed', text: `--- reviewed at ${today()}` });
            });
          }}
          title="Your sign-off: every VO line above the marker, in the whole script, counts as approved"
        >
          Mark reviewed here…
        </button>}
        <span className="hint">{focusBlock !== null ? 'Ctrl+K drops a cue at the cursor.' : 'Drag a cue chip onto a word to move it.'}</span>
      </div>
      {voIndex < 0 && sec.blocks.length > 0 && (
        <div className="row hint" style={{ marginTop: 10 }}>
          No VO in this scene yet.
          <button className="small" onClick={() => insertBlock(sec.blocks.length, 'vo')}>
            + VO
          </button>
        </div>
      )}
    </div>
  );
};

/**
 * The scene's last frame, drawn again only when the scene or the library is a new object. The mode re-renders on each
 * keystroke, and the new props it gave the thumbnail drew all of the scene's staging every time. Deferred, so a
 * keystroke that does change it (a word added moves the last frame) isn't held up by the drawing.
 */
const Preview = React.memo(function Preview({ scene, library }: { scene: SceneDoc; library: Library }) {
  const shown = React.useDeferredValue(useMemo(() => ({ scene, library }), [scene, library]));
  const end = shown.scene.timing.end;
  const frame = useFrame();
  return useMemo(
    () => (
      <Thumbnail
        component={DocScene as unknown as React.FC<Record<string, unknown>>}
        inputProps={{ ...shown, stage: { w: frame.w, h: frame.h } }}
        compositionWidth={frame.w}
        compositionHeight={frame.h}
        durationInFrames={Math.max(1, end)}
        frameToDisplay={Math.max(0, end - 1)}
        fps={frame.fps}
        style={{ width: '100%' }}
      />
    ),
    [shown, end],
  );
});

/** Whether a drag is over the lower half of what it is over. */
const lowerHalf = (e: React.DragEvent<HTMLElement>) => {
  const r = e.currentTarget.getBoundingClientRect();
  return e.clientY > r.top + r.height / 2;
};

export const ScriptMode: React.FC = () => {
  const cols = useColumns('script');
  const s = useEditor();
  const [dragId, setDragId] = useState<string | null>(null);
  // The scene a drag is over, and whether on its lower half: the scene dragged goes after it, not before.
  const [over, setOver] = useState<{ id: string; after: boolean } | null>(null);
  // The cue picked in the Cues list, lit at its word in the script until another is picked (or it is picked again).
  const [lit, setLit] = useState<{ scene: string; cue: string } | null>(null);
  // Read-aloud repeats the VO above it, so it starts folded; opened, it stays open.
  const [readAloud, setReadAloud] = useState(() => {
    try {
      return localStorage.getItem('vo-studio.readAloud') === '1';
    } catch {
      return false;
    }
  });
  const foldReadAloud = (open: boolean) => {
    try {
      localStorage.setItem('vo-studio.readAloud', open ? '1' : '0');
    } catch {
      /* kept for this visit only */
    }
    setReadAloud(open);
  };
  if (!s.doc.script || !s.doc.lesson) return <div className="empty">Open a video.</div>;
  const scenes = scenesOf(s.doc.script);
  const sec = scenes.find((x) => x.id === s.sceneId) ?? scenes[0];
  const scene = sec ? s.doc.lesson.scenes[sec.id] : undefined;
  const orphans = orphansOf(s.doc);
  const total = scenes.reduce((n, x) => n + (s.doc.lesson?.scenes[x.id]?.timing.end ?? 0), 0);

  const showCue = (c: string) => {
    if (!sec) return;
    if (lit?.scene === sec.id && lit.cue === c) return setLit(null);
    setLit({ scene: sec.id, cue: c });
    // After the paragraph has redrawn with the cue lit. Its word, not the chip: with the cues off, the chip isn't drawn.
    requestAnimationFrame(() => {
      const mark = document.querySelector(`.script .cuechip.mark[data-cue="${CSS.escape(c)}"]`);
      (mark?.closest('.cueword') ?? mark)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
  };

  const addScene = async () => {
    // It goes in ahead of the next scene's first block.
    const next = sec ? scenes[scenes.indexOf(sec) + 1] : undefined;
    if (next && refusedAboveReview(next.id, 0)) return;
    const got = await askScene(sec?.id, (n) => `The S-number is added for you: this one goes in as S${n}.`);
    if (!got) return;
    insertScene(sec?.id, got);
    focusOnOpen = got.id;
    s.setScene(got.id);
  };

  const moveScene = async (from: string, to: string, after: boolean) => {
    const script = useStore.getState().doc.script;
    if (!script || from === to) return;
    // Dropped next to where it is already: nothing moves.
    const ids = scenesOf(script).map((x) => x.id);
    const at = ids.indexOf(to) + (after ? 1 : 0);
    if (ids[at] === from || ids[at - 1] === from) return;
    if (!(await moveAllowed(script, (d) => dragSection(d, from, to, after)))) return;
    reorderScene(from, to, after);
  };

  return (
    <div className={`workspace three${cols.className}`} style={cols.style}>
      <div className="panel">
        <h3>
          Scenes
          <span className="spacer" />
          <button className="small" onClick={addScene}>
            + Scene
          </button>
        </h3>
        <div className="list">
          {scenes.map((x) => {
            const sc = s.doc.lesson?.scenes[x.id];
            // Voiceover's "script changed", by its test: the take reads other words than the scene has now.
            const stale = sc?.audio ? staleTake(sc.audio.read, sceneVO(x)) : null;
            return (
              <div
                key={x.id}
                className={`item${x.id === sec?.id ? ' active' : ''}${over?.id === x.id && dragId && dragId !== x.id ? (over.after ? ' drop-after' : ' drop-before') : ''}`}
                draggable
                onDragStart={(e) => {
                  setDragId(x.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={(e) => {
                  if (dragId) {
                    e.preventDefault();
                    setOver({ id: x.id, after: lowerHalf(e) });
                  }
                }}
                onDrop={(e) => {
                  if (dragId) void moveScene(dragId, x.id, lowerHalf(e));
                  setDragId(null);
                  setOver(null);
                }}
                onDragEnd={() => {
                  setDragId(null);
                  setOver(null);
                }}
                onClick={() => s.setScene(x.id)}
              >
                <span title={x.heading}>{x.heading}</span>
                <span className="meta">{sc ? `${(sc.timing.end / 30).toFixed(1)}s · ${plural(Object.keys(sc.timing.frames).length, 'cue')}` : ''}</span>
                {stale && (
                  <span className="chip warn stale" title={`${stale[0].toUpperCase()}${stale.slice(1)}.`}>
                    ⚠ re-record
                  </span>
                )}
              </div>
            );
          })}
        </div>
        <div className="section hint" style={{ marginTop: 8 }} title="Before transitions. Drag a scene to reorder; S-numbers follow.">
          {plural(scenes.length, 'scene')} · {(total / (s.doc.lesson.fps || 30) / 60).toFixed(1)} min
        </div>
        <div className="section hint" title="The script is this Markdown file: edit it in any editor, and the changes merge in here.">
          {scriptInObsidian(s.doc.lesson.script, s.project?.obsidian) ? (
            <a href={scriptInObsidian(s.doc.lesson.script, s.project?.obsidian)!} title="Read the whole script, or find a word in it, in Obsidian">
              Open the script in Obsidian ↗
            </a>
          ) : (
            <code>{s.doc.lesson.script}</code>
          )}
        </div>
        {orphans.length > 0 && (
          <div className="section">
            <div className="hint">Staging kept for scenes no longer in the script:</div>
            {orphans.map((o) => {
              const home = o.home ? scenes.find((x) => x.id === o.home) : undefined;
              const to = home ? (numberOf(home.heading) ?? home.heading) : '';
              return (
                <div key={o.id} style={{ marginTop: 6 }} title={`Kept under the scene id ${o.id}`}>
                  <div className="hint">
                    {orphanName(o)}: {stagedText(o)}
                    {home ? `, timed to cues now in ${home.heading}` : ''}.
                  </div>
                  {/* Its take is filed under its id: the marker put back keeps it, where Move keeps only the staging. */}
                  {home && s.doc.lesson?.scenes[o.id]?.audio && (
                    <div className="hint">
                      It has a take. If {to}&apos;s marker was changed from <code>%%scene:{o.id}%%</code>, change it back to keep the take
                      {o.elements > 0 || o.shots > 0 ? '; Move keeps only the staging' : ''}.
                    </div>
                  )}
                  <div className="row" style={{ gap: 6, marginTop: 4 }}>
                    {home && (o.elements > 0 || o.shots > 0) && (
                      <button className="small" onClick={() => moveOrphan(o.id)}>
                        Move its staging into {to}
                      </button>
                    )}
                    <button
                      className="small danger"
                      onClick={async () => {
                        const what = o.elements || o.shots ? `Its ${stagedText(o)} ${o.elements + o.shots === 1 ? 'is' : 'are'} deleted.` : 'It has nothing staged: only its cue settings go.';
                        if (await askConfirm(`Discard the staging of ${orphanName(o)}?`, { message: what, ok: o.elements ? `Discard ${stagedText({ elements: o.elements, shots: 0 })}` : 'Discard', danger: true }))
                          discardOrphan(o.id);
                      }}
                    >
                      Discard
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <div className="center">
        <div className="script">{sec ? <SceneEditor key={sec.id} sec={sec} lit={lit?.scene === sec.id ? lit.cue : null} /> : <div className="empty">No scenes. Add one.</div>}</div>
      </div>
      <div className="panel right">
        {sec && scene && (
          <>
            <h3>Preview</h3>
            <div className="section">
              <div style={{ aspectRatio: '16/9', background: 'var(--letterbox)', borderRadius: 8, overflow: 'hidden' }}>
                <Preview scene={scene} library={s.doc.library} />
              </div>
            </div>
            <h3>Cues</h3>
            <div className="list">
              {Object.entries(scene.timing.frames)
                .sort((a, b) => a[1] - b[1])
                .map(([c, f]) => (
                  <div
                    key={c}
                    className={`item${lit?.scene === sec.id && lit.cue === c ? ' active' : ''}`}
                    title={`Find @${c} in the script`}
                    onClick={() => showCue(c)}
                  >
                    <span className="chip cue">@{c}</span>
                    <span className="meta">
                      f{f} · {(f / 30).toFixed(1)}s
                    </span>
                    <button
                      className="small ghost go"
                      title={`Stage this scene, parked on @${c}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        s.setScene(sec.id);
                        s.setMode('stage');
                        setTimeout(() => s.park(c), 0);
                      }}
                    >
                      Stage →
                    </button>
                  </div>
                ))}
              {!Object.keys(scene.timing.frames).length && <div className="hint section">No cues yet. Ctrl+K drops one at the cursor.</div>}
            </div>
            <Disclosure open={readAloud} onToggle={() => foldReadAloud(!readAloud)} title="The scene's VO as it is spoken, with no cues or tags">
              Read-aloud
            </Disclosure>
            {readAloud && (
              <div className="section hint" style={{ whiteSpace: 'pre-wrap', fontSize: 13, color: 'var(--dim)' }}>
                {spokenText(sceneVO(sec)) || '–'}
              </div>
            )}
          </>
        )}
      </div>
      {cols.splitters}
    </div>
  );
};
