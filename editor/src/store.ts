import { produce } from 'immer';
import { useMemo } from 'react';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { readTranscript, type TranscriptWord } from '../../src/doc/align';
import { libCueFrame, libDuration } from '../../src/doc/lib-timing';
import { instanceCue } from '../../src/doc/render/state';
import type { CameraShot, CueRef, DocElement, LessonDoc, Library, LibraryDoc, SceneAudio, SceneDoc, SceneTemplateDoc } from '../../src/doc/types';
import { emptyLibrary, findLibraryDoc, withOverride } from '../../src/doc/types';
import { elementDef, manifestDefs, projectConfig } from '../../src/plugin/registry';
import { assetTab } from './extensions';
import { mergeParsed, sceneVO, scenesOf, serializeScript, voKey, type ScriptBlock, type ScriptDoc } from '../shared/script-md';
import { cueIdsIn } from '../../src/doc/vo';
import { docsIn } from '../../src/doc/cues';
import { plural } from './ui';
import { keepEmpties, mergeLesson, mergeLibraryDoc, mergeScript, sameClash, sameScriptClash, takeLessonPart, takeScriptPart, type Clash } from './merge';
import { dropUnplaced, fitsFile, restaged, syncLesson } from '../shared/sync';
import { sceneTarget, settleFrame } from '../shared/settle';
import { keptHeading, lineKey } from '../shared/lock';
import { askConfirm } from './dialog';
import { ApiError, api, waitForJob, type Approval, type Approvals, type Job, type LessonMeta, type ProjectInfo } from './api';
import { beginVoiceJob, ownJobs } from './voice-jobs';
import { offScreenNote, type OnScreen } from './undo-note';
import { awaitsWord, resolvePath } from './doc-ops';

/**
 * Editor state. Documents (video sidecar, script, library) live in `doc` and
 * change only through `edit`, which records undo history and marks what to
 * autosave. Everything else is view state.
 */

export type Mode = 'script' | 'stage' | 'layouts' | 'components' | 'voice' | 'video';

export interface Docs {
  lesson: LessonDoc | null;
  script: ScriptDoc | null;
  library: Library;
  /**
   * Empty library folders (made here, or emptied by a move), by kind. A folder
   * with a doc in it needs no entry. Part of the doc so a folder change undoes
   * as one step; kept in this browser (lib-folders.ts), never saved to disk.
   */
  folders?: Record<'layout' | 'component', string[]>;
}

/** The empty folders this browser keeps (lib-folders.ts writes them). */
export const KEPT_FOLDERS = 'vo-studio.libFolders.kept';
const loadKept = (): Docs['folders'] => {
  try {
    const raw = JSON.parse(localStorage.getItem(KEPT_FOLDERS) ?? 'null') as Docs['folders'] | null;
    return { layout: raw?.layout ?? [], component: raw?.component ?? [] };
  } catch {
    return { layout: [], component: [] };
  }
};

export type SaveState = 'saved' | 'dirty' | 'saving' | 'error';

/**
 * What is held back, and why. The script and the staging file are separate:
 * either can be in conflict while the other keeps saving.
 *   script 'disk'    the script changed on disk while the editor had script edits of its own
 *   script 'locked'  the locked editor refused a script edit (approved VO)
 *   sidecar          the staging file changed on disk while the editor had staging edits
 *   sidecar 'gone'   the staging file this editor read is gone (deleted, or put away by git), or one the video had was
 *                    gone when it opened (`goneNoCopy`): nothing is written to it until a choice is made, or it is put back
 */
export interface Conflicts {
  script: null | 'disk' | 'locked';
  sidecar: boolean | 'gone';
  /** Library docs (`layout:ly-row-4`) changed on disk while this editor had edits to them. */
  library: string[];
}
export const NO_CONFLICT: Conflicts = { script: null, sidecar: false, library: [] };
export const hasConflict = (c: Conflicts) => !!c.script || !!c.sidecar || c.library.length > 0;

/**
 * Whether the locked editor must leave a paragraph's words alone: in the file
 * it is approved, changed since review, uncommitted without the NEW VO
 * tag (someone other than this editor wrote it), or above the last reviewed
 * marker, a draft too. Looked up by its words, which the locked editor can't
 * change, so it holds wherever the paragraph has moved. A paragraph not saved
 * yet, or one this editor has typed in, is its own; so is one with no words
 * (empty, or only cues), as `approvalOf` has it.
 */
export const isProtected = (approvals: Approvals, b: ScriptBlock): boolean => {
  const k = voKey(b.text);
  return b.kind === 'vo' && !!k && !!approvals['#protected']?.[k];
};

/**
 * A note, raw block or reviewed marker the locked editor must keep (`#kept`, sent only to it): a line of it someone
 * else wrote and nobody committed, or one above the last reviewed marker.
 */
export const isKept = (approvals: Approvals, b: ScriptBlock): boolean => {
  const kept = approvals['#kept'];
  return !!kept && b.kind !== 'vo' && b.text.split('\n').some((l) => !!l.trim() && !!kept[lineKey(b.kind === 'note' ? `> ${l}` : l)]);
};

/** How alike two paragraphs are in words, 0 to 1: shared words in order, over both lengths. */
const likeness = (a: string, b: string): number => {
  const x = voKey(a).toLowerCase().split(' ').filter(Boolean);
  const y = voKey(b).toLowerCase().split(' ').filter(Boolean);
  if (!x.length || !y.length) return 0;
  let row = new Array<number>(y.length + 1).fill(0);
  for (const w of x) {
    const nr = [0];
    for (let j = 0; j < y.length; j++) nr.push(w === y[j] ? row[j] + 1 : Math.max(row[j + 1], nr[j]));
    row = nr;
  }
  return (2 * row[y.length]) / (x.length + y.length);
};

/**
 * A VO paragraph's approval, looked up by its words. A paragraph with no text,
 * or new since the last save, is 'uncommitted' while the review workflow is on
 * (with it off, nothing is badged). One whose words changed since the last save
 * is unknown until the save lands: undefined.
 */
export const approvalOf = (approvals: Approvals, sceneId: string, b: ScriptBlock): Approval | null | undefined => {
  if (b.kind !== 'vo') return null;
  const k = voKey(b.text);
  // An empty paragraph isn't in the file: no badge.
  if (!k) return null;
  // By its words first: a paragraph pasted or moved in still has the status of the words on disk.
  const known = approvals[sceneId]?.[k] ?? Object.entries(approvals).find(([id, m]) => !id.startsWith('#') && m[k])?.[1][k];
  if (known) return known;
  return b.line === undefined && useStore.getState().project?.approvals ? 'uncommitted' : undefined;
};

/** Why the locked editor last refused the script, as the top bar says it (`refusedText`). */
let lockedWhy = '';
/** What the locked editor's refusal was about: a line it keeps (a heading, or another), a reviewed marker, the line endings. */
const refusedText = (r: { lockedLines?: string[]; lockedMarkers?: boolean; lockedEol?: boolean }) => {
  const lines = r.lockedLines ?? [];
  const changes = [
    lines.some((l) => l.startsWith('## ')) && 'a protected heading',
    lines.some((l) => !l.startsWith('## ')) && 'a protected line',
    r.lockedMarkers && 'a reviewed marker or the text above it',
  ].filter(Boolean);
  return [r.lockedEol && 'the script mixes CRLF and LF line endings', changes.length && `a script edit changes ${changes.join(' and ')}`].filter(Boolean).join('; ');
};

const conflictText = (c: Conflicts) =>
  [
    c.script === 'disk' && 'the script changed on disk',
    c.script === 'locked' && (lockedWhy || 'the locked editor refused a script edit'),
    c.sidecar === 'gone' && 'the staging file is gone',
    c.sidecar === true && 'the staging file changed on disk',
    c.library.length > 0 && `${c.library.length === 1 ? 'a library doc' : `${c.library.length} library docs`} changed on disk`,
  ]
    .filter(Boolean)
    .join('; ') || null;

/**
 * What a click on an asset library's tile fills: the element at `path` (one with a single place for an asset), one of
 * its places (`part`: the third card of a row, a square of a board, by the key its definition gives it), or an instance's slot
 * (`arg`). `asset` is the kind it takes. `done`: the places a pick that has moved on has already offered
 * (nextPick), so it offers each one once.
 */
export type AssetPick =
  | { kind: 'element'; asset: string; path: string }
  | { kind: 'part'; asset: string; path: string; key: string; done?: string[] }
  | { kind: 'arg'; asset: string; path: string; param: string; done?: string[] }
  | null;

/** Words being picked in the VO strip for an instance's internal cues: the one the next click maps, and the one picking began on. */
export type CuePick = { path: string; cue: string; from: string };

interface State {
  mode: Mode;
  lessons: LessonMeta[];
  lessonId: string | null;
  doc: Docs;
  scriptHash: string | null;
  approvals: Approvals;
  orphans: string[];
  sceneId: string | null;
  libSel: { layout: string | null; component: string | null };
  selection: string[];
  frame: number;
  /** Edit base state even with the playhead past a cue. */
  baseEdit: boolean;
  /** Draw elements that aren't on screen at the playhead faintly, so they can be seen and picked (editor only). */
  ghosts: boolean;
  /** The cue the playhead was parked on (chip, tick, key), until it moves. */
  parked: string | null;
  /** The first video has loaded (until then the modes show nothing). */
  ready: boolean;
  /** Parts both this editor and something on disk changed: what a conflict banner names. */
  clashes: { script: Clash[]; sidecar: Clash[] };
  /** Other tabs of this editor with the same video open. */
  otherTab: number;
  /** Per held library doc (`layout:id`): the parts both sides changed. */
  libClashes: Record<string, Clash[]>;
  transcripts: Record<string, TranscriptWord[]>;
  save: SaveState;
  saveError: string | null;
  conflict: Conflicts;
  jobs: Job[];
  assetPick: AssetPick;
  /** What the server says of the project: its name, plugins, importers and exporters, and what is switched on. */
  project: ProjectInfo | null;
  /** Picking words in the VO strip for an instance's internal cues: the one the next word click maps. */
  cuePick: CuePick | null;
  /** Parts picked inside an element (a click on one card of a row of cards, say), for a plugin's stage tools: the element and its parts' keys. */
  part: { path: string; keys: string[] } | null;
  past: Docs[];
  future: Docs[];
  lastCoalesce: string | null;
  toast: string | null;
  alignerReady: boolean;
  /** The server refuses changes to approved VO and commits (VO_STUDIO_LOCKED=1). */
  locked: boolean;
  paletteTab: PaletteTab;
  /** The approved lines a refused (locked) save would have changed. */
  lockedLines: string[];
  /** The locked editor refused a change to the reviewed markers (or above the last one). */
  lockedMarkers: boolean;
  /** The locked editor refused because the file mixes line endings. */
  lockedEol: boolean;
  /** The server's reason for a script it refused outright (a 422: a NEW VO tag left open, new words a `%%` would leave untagged or hide); '' for any other refusal. */
  lockedRefusal: string;
  /** The staging fits only the script as edited here (`restaged`: a merge, split or staging move): it saves with it or not at all. */
  paired: boolean;
  /** The staging file was gone when the video opened (`sidecar 'gone'`): the editor has no copy of it to put back. */
  goneNoCopy: boolean;
  /**
   * The way back from a library doc: each "Edit master" adds where it was opened
   * from (a scene, or the layout the instance sits in). Shown as breadcrumbs.
   */
  trail: Crumb[];
  /** The homepage (every video) is showing instead of a mode. */
  home: boolean;
}

/** A place to come back to: a scene, or a library doc (`lib`). */
export interface Crumb {
  mode: Mode;
  sceneId: string | null;
  lib?: { kind: 'layout' | 'component'; id: string };
  label: string;
}

/** The palette's tabs: the core's, and each plugin's by its id. */
export type PaletteTab = 'elements' | 'components' | 'layouts' | 'templates' | (string & {});

interface Actions {
  init: () => Promise<void>;
  openLesson: (id: string) => Promise<void>;
  /** Take the script from disk, dropping the editor's script edits; staging stays. */
  reloadScript: () => Promise<void>;
  /** Take the staging file from disk, dropping the editor's staging edits; script edits stay. */
  reloadStaging: () => Promise<void>;
  setMode: (m: Mode) => void;
  /** Show the homepage. The open video stays open (and saving) behind it. */
  goHome: () => void;
  /**
   * Leave the homepage for a video, at a mode and scene. No video given: the
   * one open, else the last one opened.
   */
  openAt: (lessonId: string | null, mode: Mode, sceneId?: string) => Promise<void>;
  edit: (recipe: (d: Docs) => void, coalesce?: string) => void;
  /**
   * An edit that changes the script and the staging together (a scene merged or split, `what`: "the merge"). Its
   * staging saves with its script (`restaged`); if the locked editor refuses the script right after, the edit is
   * undone, both parts.
   */
  editStructural: (recipe: (d: Docs) => void, what: string) => void;
  endCoalesce: () => void;
  undo: () => void;
  redo: () => void;
  select: (paths: string[]) => void;
  setFrame: (f: number) => void;
  setScene: (id: string | null) => void;
  setLib: (kind: 'layout' | 'component', id: string | null) => void;
  setBaseEdit: (b: boolean) => void;
  setGhosts: (b: boolean) => void;
  /** Park on a cue: the playhead goes where its moves have settled, and edits record at it. Leaves base mode. */
  park: (cue: string | null) => void;
  /** Park on the next (1) or previous (-1) cue: from the playhead when it isn't parked, so back from between two is the earlier. */
  parkStep: (dir: 1 | -1) => void;
  setAssetPick: (t: AssetPick) => void;
  setCuePick: (p: CuePick | null) => void;
  setPart: (part: { path: string; keys: string[] } | null) => void;
  setTranscript: (sceneId: string, words: TranscriptWord[] | null) => void;
  /**
   * Time a scene to a take (`null`: none, as Detach), with its word timings.
   * Not an undoable edit: the server has already copied the take over the
   * scene's files, so an undo that put an older take back would time the scene
   * to one recording while the files hold another. Every undo step gets the
   * same take instead.
   */
  setTake: (sceneId: string, audio: SceneAudio | null, words: TranscriptWord[] | null) => void;
  flash: (msg: string) => void;
  /** Save now, conflict checks and all. */
  saveNow: () => Promise<void>;
  /** Write the editor's copy of one part over a newer file on disk (the conflict banner's choice). */
  overwrite: (part: 'script' | 'sidecar' | `lib:${string}`) => Promise<void>;
  /** Take a library doc (`layout:id`) from disk, dropping this editor's edits to it. */
  reloadLibraryDoc: (tag: string) => Promise<void>;
  /**
   * Settle a clash: the file's version of that part ('theirs', undoable), or
   * this editor's ('mine'). `key` '*' settles them all. Once none is left, the
   * file saves with everything merged.
   */
  resolveClash: (part: 'script' | 'sidecar', key: string, choice: 'theirs' | 'mine') => void;
  /** Settle a held library doc (`layout:id`): the file's version of each clashing part, or mine. */
  resolveLibClash: (tag: string, choice: 'theirs' | 'mine') => void;
  /** Locked editor: put the protected paragraphs and headings back as they are in the file, keeping every other script edit. */
  restoreProtected: () => void;
  trackJob: (j: Job) => void;
  /** Re-read the approval badges (after a commit moves lines from uncommitted to approved). */
  refreshApprovals: () => Promise<void>;
}

export type Store = State & Actions;

const HISTORY = 200;

let saved: Docs = { lesson: null, script: null, library: emptyLibrary() };
/** Hash of the sidecar as last read or written, so a save can tell if something else wrote it since. */
let sidecarHash: string | null = null;
/** Hash per library doc (`layout:id`) as last read or written; null: not on disk. */
let libHashes: Record<string, string | null> = {};
/** Library doc ids no new doc takes: those saved videos placed when the editor loaded, and those deleted since. */
const spokenFor = new Set<string>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;
/** Saves in a row that threw: the next try waits longer. */
let failedSaves = 0;
/** The last save found no script for the video (deleted, renamed): the next look at the disk that finds it saves again. */
let scriptMissing = false;
/** Saves since the last answer that got none (the network, a server error): they may have gone in, so the next names them. */
let lostSaves: string[] = [];
/** The page is closing (pagehide, until a pageshow brings it back): a save sends the video without waiting on the library. */
let leaving = false;
let inflight: Promise<void> | null = null;
let again = false;
/** Bumped when a video opens; a save that finishes for an older video changes nothing in view. */
let gen = 0;
/** True while a video is loading: saves wait. */
let switching = false;
/** The staging as last read from or written to disk: the base of a three-way merge. */
let sidecarBase: LessonDoc | null = null;
/** The script as last read from or written to disk (the server's parse, without the editor's empty paragraphs). */
let scriptBase: ScriptDoc | null = null;
/** The file's version of each part in a clash, for "use the file's". */
const clashDisk: { script: ScriptDoc | null; lesson: LessonDoc | null } = { script: null, lesson: null };
/** While the staging file is gone: the staging the server reads in its place (nothing staged), for "start it empty". */
let goneLesson: LessonDoc | null = null;
/** The script the locked editor last refused: not sent again until it changes. */
let lockedScript: ScriptDoc | null = null;
/** The last structural edit (`editStructural`): the doc it made and the doc before it, so a refusal right after can undo it whole. */
let structural: { what: string; made: Docs; before: Docs } | null = null;
/** Bumped as each save goes out and comes back: a disk read from before it is stale. */
let saveSeq = 0;
/** Why the last look at the disk couldn't read the video (a staging file that isn't JSON), while the bar says so. */
let unreadable: string | null = null;
/** When the last edit landed: same-kind edits further apart than a pause are separate undo steps. */
let lastEditAt = 0;
/**
 * The redo steps the run being made threw away as it began, and the doc it began from. A run that comes back there
 * gives them back: nothing was done, so nothing undone is lost.
 */
let runDropped: { start: Docs; future: Docs[] } | null = null;
/** The store's clash pruning, for actions outside the save path (undo). */
let pruneClashesNow: () => void = () => undefined;
/** A clash's part: the script, the staging, or a library doc (`lib:layout:ly-row-4`). */
type Part = 'script' | 'sidecar' | `lib:${string}`;
/**
 * The history steps "Use the file's" made, with what each settled: undoing out
 * of one reopens each of those clashes whose part differs from the file (as it
 * is now) again. Keyed by the step itself, so trimming or rebasing the history
 * can't point it at the wrong step.
 */
let settledBy = new WeakMap<Docs, { part: Part; clash: Clash }[]>();
/**
 * What a history step did outside this tab's documents, undone and redone with it: a library slot or cue renamed in the
 * videos that aren't open, which the server rewrote (actions.ts `rekeyEverywhere`), or the cue parked on renamed with
 * it (Inspector's `renameCue`). Keyed by the step it made. Each says when it is done, so steps folded into one
 * (`oneStep`) run theirs in turn. `parked`: the cue parked on before the undo or redo, which can let go of it.
 */
export type Outside = { undo: (parked?: string | null) => Promise<void>; redo: (parked?: string | null) => Promise<void> };
const outsideOf = new WeakMap<Docs, Outside>();
export const markOutside = (d: Docs, fx: Outside) => void outsideOf.set(d, fx);
export const outsideOn = (d: Docs): Outside | undefined => outsideOf.get(d);
/**
 * Which step of the history a doc is. A take put in use, or a change from disk, re-makes every step as a new object:
 * finding a step by its object (an action folding its edits into one step) would miss it.
 */
const stepIds = new WeakMap<Docs, object>();
export const stepOf = (d: Docs): object => {
  let id = stepIds.get(d);
  if (!id) stepIds.set(d, (id = {}));
  return id;
};
/** A step re-made without an edit (rebased, re-timed, re-parsed) is still the same step. */
export const carrySettled = (from: Docs, to: Docs): Docs => {
  if (to !== from) stepIds.set(to, stepOf(from));
  const x = settledBy.get(from);
  if (x && to !== from) settledBy.set(to, x);
  const o = outsideOf.get(from);
  if (o && to !== from) outsideOf.set(to, o);
  return to;
};
/** The file's version of each library doc held with clashes (`layout:id`), for "Use the file's". */
const libClashDisk: Record<string, LibraryDoc | SceneTemplateDoc> = {};
/** Library docs held because the file deleted them while this editor had edits (`layout:id`). */
const libFileGone = new Set<string>();
/** Other tabs of this editor with the same video open, by when each was last heard from. */
const otherTabs = new Map<string, number>();
/** Where the Stage playhead was, per scene, when it was left for another mode. */
let stageAt: { sceneId: string | null; frame: number; parked: string | null } = { sceneId: null, frame: 0, parked: null };
/** Tabs of this editor tell each other what they have open and when they save. */
const TAB = Math.random().toString(36).slice(2);
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('vo-studio-editor');

/**
 * Voice results (a take, an alignment) that finished after a switch
 * to another video: kept here and applied when their video is open again.
 */
const pendingVoice: Record<string, ((s: Store) => void)[]> = {};
export const queueVoiceResult = (lessonId: string, apply: (s: Store) => void) => {
  const s = useStore.getState();
  // Not while a switch is pending: the load that follows would replace the doc it was applied to.
  if (s.lessonId === lessonId && !switching) apply(s);
  else {
    (pendingVoice[lessonId] ??= []).push(apply);
    s.flash(`A voice job for ${lessonId} finished; it applies when ${lessonId} is open.`);
  }
};
const applyPendingVoice = (id: string) => {
  const q = pendingVoice[id];
  if (!q?.length) return;
  delete pendingVoice[id];
  for (const f of q) f(useStore.getState());
};

const transcriptFor = (s: State) => (id: string) => s.transcripts[id];

/**
 * Alignments still running for a video as it opens, asked for by a page since closed or reloaded: shown on their
 * scenes, and applied when they finish, as that page would have. (One that finished first is in the video's files.)
 */
const alignsFollowed = new Set<string>();
const followAlignments = async (lessonId: string) => {
  let jobs: Job[];
  try {
    ({ jobs } = await api.jobs());
  } catch {
    return;
  }
  for (const j of jobs) {
    const sceneId = /^Align (.+) \/ (.+)$/.exec(j.label);
    if (j.kind !== 'align' || j.status !== 'running' || sceneId?.[1] !== lessonId || ownJobs.has(j.id) || alignsFollowed.has(j.id)) continue;
    alignsFollowed.add(j.id);
    const scene = sceneId[2];
    const end = beginVoiceJob(lessonId, scene, 'Aligning…');
    void waitForJob(j.id)
      .then(async (done) => {
        const r = done.result as { words?: string; take?: string; current?: boolean } | undefined;
        if (done.status !== 'done' || !r?.words || !r.current) return;
        const words = readTranscript(await (await fetch(`/${r.words}`, { cache: 'no-cache' })).json());
        queueVoiceResult(lessonId, (st) => {
          const sc = st.doc.lesson?.scenes[scene];
          if (!sc?.audio || sc.audio.words || (r.take && sc.audio.take !== r.take)) return;
          st.setTake(scene, { ...sc.audio, words: r.words }, words);
          const t = useStore.getState().doc.lesson?.scenes[scene]?.timing;
          st.flash(t?.source === 'aligned' ? `Aligned (${sc.title}): cues now land on the words as spoken.` : `Alignment not used (${sc.title}): ${t?.problems?.[0] ?? 'the take matches too little of the script'}`);
        });
      })
      .catch(() => undefined)
      .finally(() => {
        end();
        alignsFollowed.delete(j.id);
      });
  }
};

const MODES_ALL: Mode[] = ['script', 'stage', 'layouts', 'components', 'voice', 'video'];
/** A URL whose second part is no mode (`#E12/voiceover`): said, rather than opening another mode in silence. */
const noSuchMode = (m: string) => `No mode ${m}: a URL's modes are ${MODES_ALL.slice(0, -1).join(', ')} and ${MODES_ALL.at(-1)}.`;

const readHash = (): { lesson?: string; mode?: string; scene?: string } => {
  const [lesson, mode, scene] = decodeURIComponent(location.hash.replace(/^#/, '')).split('/');
  return { lesson: lesson || undefined, mode: mode || undefined, scene: scene || undefined };
};

/** The third part names what the mode is on: the scene, or in Layouts and Components the library doc. */
const hashTarget = (s: { mode: Mode; sceneId: string | null; libSel: { layout: string | null; component: string | null } }) =>
  s.mode === 'layouts' ? s.libSel.layout : s.mode === 'components' ? s.libSel.component : s.sceneId;

type Shown = { home: boolean; lessonId: string | null; mode: Mode; sceneId: string | null; libSel: { layout: string | null; component: string | null }; trail: Crumb[] };

/** The URL for what is shown: the bare URL for the homepage. Null while nothing is open. */
const urlFor = (s: Shown): string | null => {
  if (s.home) return location.pathname + location.search;
  if (!s.lessonId) return null;
  return `#${[s.lessonId, s.mode, hashTarget(s) ?? ''].map(encodeURIComponent).join('/')}`;
};
const isShown = (url: string) => (url.startsWith('#') ? location.hash === url : !location.hash);

/** The URL in the address bar now names a scene or library doc that has since been deleted. */
const urlGone = (s: { lessonId: string | null; doc: Docs }) => {
  const h = readHash();
  if (!h.lesson || h.lesson !== s.lessonId || !h.scene) return false;
  if (h.mode === 'layouts' || h.mode === 'components') return !s.doc.library[h.mode][h.scene];
  return !s.doc.lesson?.scenes[h.scene];
};

/** The URL the editor last wrote or followed. */
let followed = location.href;

/**
 * Put what is shown in the address bar. `push` makes it a new history entry, for Back to return from.
 * Each entry keeps the breadcrumbs it had, so Back and Forward bring them back too.
 */
const writeHash = (s: Shown & { doc: Docs }, push = false) => {
  const url = urlFor(s);
  if (url === null) return;
  const entry = { trail: s.trail };
  // Leaving a deleted scene or doc: Back to it would show nothing, so it is replaced rather than kept.
  if (push && !isShown(url) && !urlGone(s)) history.pushState(entry, '', url);
  else history.replaceState(entry, '', url);
  followed = location.href;
};

export const useStore = create<Store>((set, get) => {
  const scheduleSave = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void flush(), 700);
  };

  const LIB_KEYS = [
    ['component', 'components'],
    ['layout', 'layouts'],
    ['template', 'templates'],
  ] as const;
  /** Library docs that differ from what was last saved: changed, added, or deleted (`doc` null). */
  const libChanges = (lib: Library) => {
    const out: { kind: (typeof LIB_KEYS)[number][0]; key: (typeof LIB_KEYS)[number][1]; id: string; doc: LibraryDoc | SceneTemplateDoc | null }[] = [];
    for (const [kind, key] of LIB_KEYS) {
      const now = lib[key] as Record<string, LibraryDoc | SceneTemplateDoc>;
      const was = saved.library[key] as Record<string, LibraryDoc | SceneTemplateDoc>;
      for (const [id, d] of Object.entries(now)) if (was[id] !== d) out.push({ kind, key, id, doc: d });
      for (const id of Object.keys(was)) if (!now[id]) out.push({ kind, key, id, doc: null });
    }
    return out;
  };
  const setSavedLib = (key: (typeof LIB_KEYS)[number][1], id: string, d: LibraryDoc | SceneTemplateDoc | null) => {
    const m = { ...(saved.library[key] as Record<string, LibraryDoc | SceneTemplateDoc>) };
    if (d) m[id] = d;
    else delete m[id];
    saved = { ...saved, library: { ...saved.library, [key]: m } };
  };
  const dirty = () => {
    const d = get().doc;
    return d.lesson !== saved.lesson || d.script !== saved.script || libChanges(d.library).length > 0;
  };
  /** The staging fits only the script as edited here, not the file's (`restaged`): it saves with that script or not at all. */
  const pairedNow = () => {
    const d = get().doc;
    return d.script !== saved.script && restaged({ script: saved.script, lesson: sidecarBase }, d);
  };

  /**
   * Save what changed. One save runs at a time; a request while one is running
   * is folded into a follow-up. `overwrite-*` writes that part over a newer
   * file on disk; only the conflict banner asks for it.
   */
  type FlushMode = 'normal' | 'overwrite-script' | 'overwrite-sidecar' | `overwrite-lib:${string}`;
  const flush = (mode: FlushMode = 'normal'): Promise<void> => {
    if (inflight) {
      again = true;
      return inflight;
    }
    inflight = doFlush(mode).finally(() => {
      inflight = null;
      if (again) {
        again = false;
        if (dirty()) scheduleSave();
      }
    });
    return inflight;
  };

  /** Wait out any save in flight, then save what is left. */
  const settle = async () => {
    while (inflight) await inflight;
    if (saveTimer) clearTimeout(saveTimer);
    await flush();
  };

  /** After an undo or redo: what is selected must still be there (the parts of a group just split, say). */
  const pruneSelection = () => {
    const s = get();
    const t = canvasTarget(s);
    // The doc open in Layouts or Components went (an undone Make component): none is open there, as after a Delete.
    const kind = s.mode === 'layouts' ? 'layout' : s.mode === 'components' ? 'component' : null;
    if (kind && s.libSel[kind] && !t) return void set({ libSel: { ...s.libSel, [kind]: null }, selection: [], assetPick: null, cuePick: null, frame: 0, parked: null });
    const ids = new Set((t?.elements ?? []).map((e) => e.id));
    // An asset pick (Pick on an element's place or on a slot) only while what it fills is still there.
    if (s.assetPick && !pickLive(s.assetPick, t)) set({ assetPick: null });
    // Words picked for an instance's cues: only while it is still there, and back to a cue the undo put on auto again.
    if (s.cuePick) {
      const inst = t?.elements.find((e) => e.id === s.cuePick?.path);
      const doc = inst?.type === 'instance' ? findLibraryDoc(s.doc.library, inst.ref) : undefined;
      if (!inst || inst.type !== 'instance' || !doc) set({ cuePick: null });
      else {
        const placed = (s.sceneId ? s.doc.lesson?.scenes[s.sceneId]?.timing.frames : undefined) ?? {};
        const back = doc.cues.slice(Math.max(0, doc.cues.indexOf(s.cuePick.from)), doc.cues.indexOf(s.cuePick.cue)).find((c) => awaitsWord(inst, c, placed));
        if (back) set({ cuePick: { ...s.cuePick, cue: back } });
      }
    }
    if (!s.selection.length) return;
    // A path into an instance too: the element inside it can go (an undone add in its layout) while the instance stays.
    const left = s.selection.filter((p) => ids.has(p.split('/')[0]) && (!p.includes('/') || !!(t && resolvePath(t.elements, p, t.library))));
    if (left.length !== s.selection.length) set({ selection: left });
  };

  /**
   * The locked editor refused `sent`, the script a structural edit made (a merge took out a heading it keeps, say). Its
   * staging waited with it, so both files are as they were. Right after the edit, with nothing edited since, it is
   * undone whole; otherwise the banner says the staging waits with the script.
   */
  const undoRefused = (sent: ScriptDoc, lines: string[]) => {
    const s = get();
    const op = structural;
    const before = s.past.at(-1);
    // By step, not by doc: a take put in use since re-makes both, and is kept.
    if (!op || !before || op.made.script !== sent || s.doc.script !== sent || stepOf(s.doc) !== stepOf(op.made) || stepOf(before) !== stepOf(op.before)) return;
    const why = lines[0] ? `: it changes “${lines[0].slice(0, 90)}”, a line the lock keeps` : lockedWhy ? `: ${lockedWhy.replace(/\.$/, '')}` : '';
    structural = null;
    lockedScript = null;
    set({ doc: carrySettled(before, synced(before, s)), past: s.past.slice(0, -1), future: [], conflict: { ...s.conflict, script: null }, lockedLines: [], lastCoalesce: null });
    pruneSelection();
    get().flash(`The locked editor refused ${op.what}${why}. It is undone, staging and all; nothing of it was saved.`);
  };

  /** A history step as it should be now: its staging re-timed against its script (a no-op unless it was carried over a disk change). */
  const synced = (d: Docs, s: State): Docs => (d.lesson && d.script ? produce(d, (x) => void syncLesson(x.lesson as LessonDoc, x.script as ScriptDoc, transcriptFor(s), docsIn(x.library))) : d);

  type Disk = { script: ScriptDoc; scriptHash: string; lesson: LessonDoc; sidecarHash: string | null; approvals: Approvals; orphans: string[] };

  /**
   * Takes another tab put in use or aligned: load their word timings, so this
   * tab's timing matches. A scene in `changed` (its take or timing changed
   * there) is fetched again even if this tab has words for it: they are the
   * old take's, and timing the new take with them would save wrong cues.
   */
  const refreshTranscripts = (lesson: LessonDoc, changed: Set<string> = new Set()) => {
    for (const [id, sc] of Object.entries(lesson.scenes)) {
      if (!sc.audio?.words || (get().transcripts[id] && !changed.has(id))) continue;
      const take = sc.audio.take;
      fetch(`/${sc.audio.words}`, { cache: 'no-cache' })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          const s = get();
          // Only onto the take it was fetched for: a take put in use since brings its own fetch.
          if (j && s.lessonId === lesson.id && s.doc.lesson?.scenes[id]?.audio?.take === take) s.setTranscript(id, readTranscript(j));
        })
        .catch(() => undefined);
    }
  };

  /** The word timings still good for `next`: a scene whose take (or words file) is not the one they came with loses them. */
  const keepTranscripts = (prev: LessonDoc | null, next: LessonDoc, transcripts: Record<string, TranscriptWord[]>) => {
    const out = { ...transcripts };
    for (const id of Object.keys(out)) {
      const a = prev?.scenes[id]?.audio;
      const b = next.scenes[id]?.audio;
      if (a?.take !== b?.take || a?.words !== b?.words) delete out[id];
    }
    return out;
  };

  /**
   * Carry the undo history over a change from disk: each step is merged with it
   * the same way, so undo never puts back text the change replaced. Steps that
   * would clash with it, and everything older, are dropped.
   */
  const rebaseHistory = (fix: (d: Docs) => Docs | null) => {
    const s = get();
    const past: Docs[] = [];
    for (let i = s.past.length - 1; i >= 0; i--) {
      const r = fix(s.past[i]);
      if (!r) break;
      past.unshift(carrySettled(s.past[i], r));
    }
    const future: Docs[] = [];
    for (const f of s.future) {
      const r = fix(f);
      if (!r) break;
      future.push(carrySettled(f, r));
    }
    return { past, future, dropped: past.length < s.past.length || future.length < s.future.length };
  };

  /**
   * Take in what changed on disk (`parts`), keeping this editor's own edits. The
   * merged document is applied at once; a part both sides changed keeps this
   * editor's version and is listed in `clashes`, and that file's save waits
   * until each one is settled (`resolveClash`). The undo history is rebased
   * onto the change.
   */
  const absorb = (disk: Disk, parts: { script?: boolean; sidecar?: boolean }, source: 'disk' | 'tab' = 'disk') => {
    const cur = get();
    const savedWas = saved;
    const conflict: Conflicts = { ...cur.conflict };
    const clashes = { ...cur.clashes };
    const patch: Partial<State> = {};
    let doc2 = cur.doc;
    const took: string[] = [];
    let fixScript: ((x: ScriptDoc) => ScriptDoc | null) | null = null;
    let fixLesson: ((x: LessonDoc) => LessonDoc | null) | null = null;
    // Scenes whose take or timing the other side changed: their word timings are fetched again.
    const retimed = new Set<string>();
    if (parts.script && cur.doc.script && scriptBase && disk.scriptHash !== cur.scriptHash) {
      const base = scriptBase;
      const held = new Map(cur.clashes.script.flatMap((c) => (c.base ? [[c.key, c.base] as const] : [])));
      const m = mergeScript(base, cur.doc.script, disk.script, new Set(cur.clashes.script.map((c) => c.key)), held, new Set(cur.clashes.script.flatMap((c) => c.cues ?? [])), new Set(cur.clashes.script.flatMap((c) => c.moved ?? [])));
      const noEmpty = !scenesOf(m.doc).some((x) => x.blocks.some((b) => !b.text.trim()));
      doc2 = { ...doc2, script: !m.clashes.length && noEmpty && serializeScript(m.doc) === serializeScript(disk.script) ? disk.script : m.doc };
      saved = { ...saved, script: disk.script };
      scriptBase = disk.script;
      patch.scriptHash = disk.scriptHash;
      patch.approvals = disk.approvals;
      // A clash still held is found again against what both agreed on then: it names what clashes now, the file's side
      // included, and takes in what only one side changed meanwhile.
      clashes.script = m.clashes;
      conflict.script = m.clashes.length ? 'disk' : null;
      clashDisk.script = m.clashes.length ? disk.script : null;
      took.push(...m.fromDisk);
      fixScript = (x) => {
        const r = mergeScript(base, x, disk.script);
        return r.clashes.length ? null : r.doc;
      };
    }
    if (parts.sidecar && cur.doc.lesson && disk.sidecarHash === null && sidecarHash !== null) {
      // The staging file is gone (deleted, or put away by `git stash -u` or a branch switch), not emptied: nothing of it
      // is taken in and nothing is written to it until a choice is made (`resolveClash`). Put back, it merges against
      // the staging as last read (`sidecarBase`, kept), and a clash held before still stands.
      saved = { ...saved, lesson: null };
      sidecarHash = null;
      goneLesson = disk.lesson;
      conflict.sidecar = 'gone';
      patch.goneNoCopy = false;
    } else if (parts.sidecar && cur.doc.lesson && disk.sidecarHash !== sidecarHash) {
      const base = sidecarBase ?? saved.lesson ?? disk.lesson;
      for (const [id, sc] of Object.entries(disk.lesson.scenes))
        if (JSON.stringify(base.scenes[id]?.audio) !== JSON.stringify(sc.audio) || JSON.stringify(base.scenes[id]?.timing) !== JSON.stringify(sc.timing)) retimed.add(id);
      const held = new Map(cur.clashes.sidecar.flatMap((c) => ('was' in c ? [[c.key, c.was] as const] : [])));
      const m = mergeLesson(base, cur.doc.lesson, disk.lesson, new Set(cur.clashes.sidecar.map((c) => c.key)), cur.doc.library, held);
      // A scene whose take is held in a clash keeps this tab's take, and the words file on disk is the other take's.
      for (const id of retimed) if (JSON.stringify(m.doc.scenes[id]?.audio) !== JSON.stringify(disk.lesson.scenes[id]?.audio)) retimed.delete(id);
      doc2 = { ...doc2, lesson: m.doc };
      saved = { ...saved, lesson: disk.lesson };
      sidecarBase = disk.lesson;
      sidecarHash = disk.sidecarHash;
      patch.orphans = disk.orphans;
      clashes.sidecar = m.clashes;
      conflict.sidecar = m.clashes.length > 0;
      clashDisk.lesson = m.clashes.length ? disk.lesson : null;
      goneLesson = null;
      took.push(...m.fromDisk);
      fixLesson = (x) => {
        const r = mergeLesson(base, x, disk.lesson);
        return r.clashes.length ? null : r.doc;
      };
    }
    // A file taken in is what the next save is based on, not a lost save's write: named still, that save would let the
    // server take the file, put back as it left it by someone else, for this editor's own write.
    if (saved !== savedWas) lostSaves = [];
    let dropped = false;
    if (doc2 !== cur.doc) {
      // A take the other side put in use isn't timed with the words of the one it replaced, even until its own arrive.
      const transcripts = doc2.lesson ? keepTranscripts(cur.doc.lesson, doc2.lesson, cur.transcripts) : cur.transcripts;
      if (Object.keys(transcripts).length !== Object.keys(cur.transcripts).length) patch.transcripts = transcripts;
      const was = fixScript ? cur.doc.script : null;
      if (doc2.lesson && doc2.script)
        doc2 = produce(doc2, (d) => {
          syncLesson(d.lesson as LessonDoc, d.script as ScriptDoc, (id) => transcripts[id], docsIn(d.library));
          // A cue the file's change took out of a scene's VO goes with it when nothing waits on it: a heading deleted
          // in the file and put back would leave the scene before with the dropped scene's cues as "nothing waits".
          for (const s of was ? scenesOf(d.script as ScriptDoc) : []) {
            const old = scenesOf(was as ScriptDoc).find((x) => x.id === s.id);
            const sc = d.lesson?.scenes[s.id];
            if (old && sc) dropUnplaced(sc, cueIdsIn(sceneVO(old)), cueIdsIn(sceneVO(s)), docsIn(d.library));
          }
        });
      patch.doc = carrySettled(cur.doc, doc2);
      const h = rebaseHistory((d) => {
        let { script, lesson } = d;
        if (fixScript && script) {
          const r = fixScript(script);
          if (!r) return null;
          script = r;
        }
        if (fixLesson && lesson) {
          const r = fixLesson(lesson);
          if (!r) return null;
          lesson = r;
        }
        return { ...d, script, lesson };
      });
      patch.past = h.past;
      patch.future = h.future;
      dropped = h.dropped;
      if (doc2.lesson) refreshTranscripts(doc2.lesson, retimed);
    }
    patch.conflict = conflict;
    patch.clashes = clashes;
    patch.saveError = conflictText(conflict);
    patch.lastCoalesce = null;
    set(patch);
    // Each part named once: two scenes can share a heading, and the script and staging can name the same one.
    const names = [...new Set(took)];
    if (names.length)
      get().flash(
        `${source === 'tab' ? 'Another tab saved' : 'Changed on disk'}; taken in: ${names.slice(0, 4).join(', ')}${names.length > 4 ? ', …' : ''}.${dropped ? ' Older undo steps clashed with it and were dropped.' : ''}`,
      );
    else if (dropped) get().flash('A change from disk clashed with older undo steps; they were dropped.');
  };

  /** A library doc as this editor has it and as the file has it (`layout:id`). */
  const libSides = (s: State, tag: string) => {
    const [kind, id] = tag.split(':');
    const key = LIB_KEYS.find((k) => k[0] === kind)?.[1];
    if (!key) return null;
    const mine = (s.doc.library[key] as Record<string, LibraryDoc | SceneTemplateDoc>)[id];
    const file = (saved.library[key] as Record<string, LibraryDoc | SceneTemplateDoc>)[id];
    return { key, id, mine, file };
  };
  const libPair = (s: State, tag: string) => {
    const p = libSides(s, tag);
    return p?.mine && p.file ? { mine: p.mine, file: p.file } : null;
  };

  /** A clash whose part now reads the same as the file's (an undo, a retype) is settled: nothing left to choose. */
  const pruneClashes = () => {
    const s = get();
    const script = s.doc.script && clashDisk.script ? s.clashes.script.filter((c) => !sameScriptClash(s.doc.script as ScriptDoc, clashDisk.script as ScriptDoc, c)) : s.clashes.script;
    const sidecar = s.doc.lesson && clashDisk.lesson ? s.clashes.sidecar.filter((c) => !sameClash(s.doc.lesson as LessonDoc, clashDisk.lesson as LessonDoc, c)) : s.clashes.sidecar;
    const libClashes = { ...s.libClashes };
    let libDone: string[] = [];
    for (const [tag, list] of Object.entries(s.libClashes)) {
      const disk = libClashDisk[tag];
      const p = libPair(s, tag);
      const sides = libSides(s, tag);
      // A doc the file deleted, held because this editor had edits, is settled once it is gone here too. Only then: a
      // doc made here and in the file isn't in the store's copy of the file either, but the file still has it.
      const goneBoth = !!sides && !sides.mine && libFileGone.has(tag);
      const left = !p ? (goneBoth ? [] : list) : disk ? list.filter((c) => !sameClash(p.mine, disk, c)) : list;
      if (left.length === list.length) continue;
      if (left.length) libClashes[tag] = left;
      else {
        // The file is gone too: there is nothing left to delete there.
        if (goneBoth && sides.file) setSavedLib(sides.key, sides.id, null);
        delete libClashes[tag];
        delete libClashDisk[tag];
        libFileGone.delete(tag);
        libDone = [...libDone, tag];
      }
    }
    const libChanged = Object.keys(libClashes).length !== Object.keys(s.libClashes).length || Object.entries(libClashes).some(([t, l]) => l !== s.libClashes[t]);
    if (script.length === s.clashes.script.length && sidecar.length === s.clashes.sidecar.length && !libChanged) return;
    const conflict: Conflicts = {
      script: s.conflict.script === 'disk' && !script.length ? null : s.conflict.script,
      sidecar: s.conflict.sidecar === 'gone' || sidecar.length > 0,
      library: s.conflict.library.filter((t) => !libDone.includes(t)),
    };
    if (!script.length) clashDisk.script = null;
    if (!sidecar.length) clashDisk.lesson = null;
    set({ clashes: { script, sidecar }, libClashes, conflict, saveError: conflictText(conflict) });
  };

  /**
   * Open again the clashes an undone "Use the file's" settled, each against the
   * file as it is now, and only where this editor's part differs from it: a
   * change from disk since then is not put back, and one already matched isn't asked about.
   */
  const reopenClashes = (settled: { part: Part; clash: Clash }[]) => {
    const s = get();
    const clashes = { script: [...s.clashes.script], sidecar: [...s.clashes.sidecar] };
    const libClashes = { ...s.libClashes };
    const conflict: Conflicts = { ...s.conflict, library: [...s.conflict.library] };
    const lessonFile = sidecarBase ?? saved.lesson;
    let n = 0;
    for (const { part, clash } of settled) {
      if (part === 'script') {
        if (!s.doc.script || !scriptBase || clashes.script.some((c) => c.key === clash.key) || sameScriptClash(s.doc.script, scriptBase, clash)) continue;
        clashes.script.push(clash);
        clashDisk.script = scriptBase;
        conflict.script = 'disk';
      } else if (part === 'sidecar') {
        if (!s.doc.lesson || !lessonFile || clashes.sidecar.some((c) => c.key === clash.key) || sameClash(s.doc.lesson, lessonFile, clash)) continue;
        clashes.sidecar.push(clash);
        clashDisk.lesson = lessonFile;
        if (!conflict.sidecar) conflict.sidecar = true;
      } else {
        const tag = part.slice(4);
        const p = libPair(s, tag);
        if (!p || (libClashes[tag] ?? []).some((c) => c.key === clash.key) || sameClash(p.mine, p.file, clash)) continue;
        libClashes[tag] = [...(libClashes[tag] ?? []), clash];
        libClashDisk[tag] = p.file;
        if (!conflict.library.includes(tag)) conflict.library.push(tag);
      }
      n++;
    }
    if (n) set({ clashes, libClashes, conflict, saveError: conflictText(conflict), save: 'error' });
  };

  pruneClashesNow = pruneClashes;

  const doFlush = async (mode: FlushMode): Promise<void> => {
    if (switching) return;
    const myGen = gen;
    const lessonId = get().lessonId;
    pruneClashes();
    {
      // Nothing of ours is pending any more (undone back to the last save): a refusal or a held part has nothing to hold.
      const s0 = get();
      if (s0.conflict.script === 'locked' && s0.doc.script === saved.script) set({ conflict: { ...s0.conflict, script: null } });
    }
    const s = get();
    const { doc } = s;
    const lessonDirty = doc.lesson !== saved.lesson;
    const scriptDirty = doc.script !== saved.script;
    // Library docs, each checked against the file it was read from. One changed on disk is held, the rest save.
    const libHeld = new Set(s.conflict.library);
    const libNewlyHeld = new Set<string>();
    const libSaved = new Set<string>();
    const libJobs: Promise<void>[] = [];
    // A library doc that fails (not a clash) is reported, but doesn't stop the script and staging saving.
    const libFailures: { name: string; e: ApiError }[] = [];
    const libText = () => {
      const [one] = libFailures;
      return libFailures.length === 1 ? `Library doc "${one.name}" wasn't saved (${one.e.message})` : `Library docs weren't saved: ${libFailures.map((f) => `"${f.name}" (${f.e.message})`).join(', ')}`;
    };
    /** Tries again if any of what failed could go in on another try. */
    const retryAny = (es: unknown[]) => retryLater(es.find(retryable) ?? es[0]);
    for (const c of libChanges(doc.library)) {
      const tag = `${c.kind}:${c.id}`;
      const force = mode === `overwrite-lib:${tag}`;
      if (libHeld.has(tag) && !force) continue;
      const base = force ? undefined : (libHashes[tag] ?? null);
      const job = c.doc ? api.saveLibraryDoc(c.kind, c.doc, base) : api.deleteLibraryDoc(c.kind, c.id, base);
      libJobs.push(
        job.then(
          (r) => {
            libHashes[tag] = r.hash;
            setSavedLib(c.key, c.id, c.doc);
            if (!c.doc) spokenFor.add(c.id);
            libSaved.add(tag);
            libFileGone.delete(tag);
            if (get().libClashes[tag]) {
              const lc = { ...get().libClashes };
              delete lc[tag];
              set({ libClashes: lc });
            }
          },
          (e: ApiError) => {
            if (e.status === 409 && e.body?.kind === 'library') libNewlyHeld.add(tag);
            else libFailures.push({ name: c.doc?.name ?? c.id, e });
          },
        ),
      );
    }
    // A clash waits to be settled by hand. A refused script waits until it changes: the server judges each new version, and one that puts the protected words back clears it.
    const holdScript = s.conflict.script === 'disk' || (s.conflict.script === 'locked' && doc.script === lockedScript);
    const holdSidecar = s.conflict.sidecar;
    // Staging that fits only this script (a merge, split or staging move, or an undo or redo of one) goes with it
    // (`paired`), and each waits while the other does.
    const pair = pairedNow();
    if (pair !== s.paired) set({ paired: pair });
    // A scene whose heading has no marker is tied to its staging and takes by an id made from its title, which a new
    // title, or a scene put above it, gives to another scene. Staging saved for it writes the markers in, as a save of
    // the script does (docs/script-format.md), unless the script is the locked editor's to keep.
    const unmarked = lessonDirty && !s.locked && !!doc.script?.sections.some((x) => x.kind === 'scene' && !x.hadMarker);
    const sendScript = (scriptDirty || unmarked) && !holdScript && !(pair && holdSidecar) && doc.script ? doc.script : undefined;
    const sendLesson = lessonDirty && !holdSidecar && !(pair && !sendScript) && doc.lesson ? doc.lesson : undefined;
    const paired = pair && !!sendScript && !!sendLesson;
    if (!sendScript && !sendLesson && !libJobs.length) {
      if (!hasConflict(s.conflict)) set({ save: lessonDirty || scriptDirty ? 'dirty' : 'saved' });
      else set({ save: 'error', saveError: conflictText(s.conflict) });
      return;
    }
    set({ save: 'saving' });
    saveSeq++;
    const saveId = `${TAB}.${saveSeq}`;
    const putLesson = (id: string) =>
      api.saveLesson(id, {
        lesson: sendLesson,
        script: sendScript,
        baseHash: s.scriptHash ?? undefined,
        baseSidecar: sidecarHash,
        ...(paired ? { paired: true } : {}),
        id: saveId,
        ...(lostSaves.length ? { lost: lostSaves } : {}),
      });
    // The page is closing: the video goes out now, beside the library docs, not after their answers, which the page may
    // not live to see. The server saves a video without reading the library.
    const early = leaving && (sendScript || sendLesson) && lessonId ? putLesson(lessonId) : null;
    early?.catch(() => undefined);
    try {
      try {
        await Promise.all(libJobs);
      } finally {
        // Merged into what is held now (a Take may have cleared one meanwhile), not written over it.
        const held = get().conflict.library.filter((t) => !libSaved.has(t));
        const library = [...new Set([...held, ...libNewlyHeld])];
        // Set only if it changed. Each set re-renders what reads the store, and most saves hold nothing.
        if (!sameDoc(library, get().conflict.library)) set({ conflict: { ...get().conflict, library } });
        if (libSaved.size) channel?.postMessage({ type: 'saved', lesson: lessonId, tab: TAB });
      }
      // Docs another editor changed meanwhile: merge them now (most edits don't overlap) rather than hold them.
      if (libNewlyHeld.size) absorbLib([...libNewlyHeld], await api.library());
      if ((sendScript || sendLesson) && lessonId) {
        let res: Awaited<ReturnType<typeof api.saveLesson>>;
        try {
          res = await (early ?? putLesson(lessonId));
        } catch (e) {
          // No answer (the network, a server error): it may have gone in. The next save says so, so the server doesn't
          // take this one's write for someone else's.
          if (!(e instanceof ApiError && e.status < 500)) lostSaves = [...lostSaves, saveId].slice(-5);
          throw e;
        }
        lostSaves = [];
        saveSeq++;
        scriptMissing = false;
        // A save for a video no longer open changes nothing in view.
        if (myGen !== gen || get().lessonId !== lessonId) return;
        const disk: Disk = { script: res.script, scriptHash: res.scriptHash, lesson: res.lesson, sidecarHash: res.sidecarHash, approvals: res.approvals, orphans: res.orphans };
        let told = false;
        // Staging.
        if (res.sidecarStatus === 'written' && sendLesson) {
          saved = { ...saved, lesson: sendLesson };
          sidecarBase = sendLesson;
          sidecarHash = res.sidecarHash;
          const was = get();
          const patch: Partial<State> = {};
          if (was.conflict.sidecar) patch.conflict = { ...was.conflict, sidecar: false };
          if (was.clashes.sidecar.length) patch.clashes = { ...was.clashes, sidecar: [] };
          if (!sameDoc(was.orphans, res.orphans)) patch.orphans = res.orphans;
          if (Object.keys(patch).length) set(patch);
          told = true;
        } else if (res.sidecarStatus === 'conflict') absorb(disk, { sidecar: true });
        // Script.
        const cur = get();
        if (sendScript && (res.scriptStatus === 'written' || res.scriptStatus === 'unchanged')) {
          saved = { ...saved, script: sendScript };
          scriptBase = res.script;
          lockedScript = null;
          const patch: Partial<State> = {
            scriptHash: res.scriptHash,
            approvals: res.approvals,
            conflict: { ...cur.conflict, script: null },
            clashes: { ...cur.clashes, script: [] },
          };
          if (cur.doc.script === sendScript) {
            // Fresh parse (line numbers, original text); the file's own version if the server changed what it was sent.
            const next = res.scriptRewritten ? keepEmpties(sendScript, res.script) : mergeParsed(sendScript, res.script);
            patch.doc = carrySettled(cur.doc, { ...cur.doc, script: next });
            saved = { ...saved, script: next };
          }
          set(patch);
          if (res.scriptStatus === 'written') told = true;
        } else if (res.scriptStatus === 'conflict') absorb(disk, { script: true });
        else if (res.scriptStatus === 'locked') {
          lockedScript = sendScript ?? null;
          lockedWhy = refusedText(res);
          // The file is as it was, and so are the lines it keeps: the next check goes by what the server read.
          set({ conflict: { ...cur.conflict, script: 'locked' }, lockedLines: res.lockedLines ?? [], lockedMarkers: !!res.lockedMarkers, lockedEol: !!res.lockedEol, lockedRefusal: '', approvals: res.approvals });
          if (sendScript) undoRefused(sendScript, res.lockedLines ?? []);
        } else if (!sendScript && res.scriptHash !== s.scriptHash) absorb(disk, { script: true });
        else if (!get().conflict.script && !sameDoc(get().approvals, res.approvals)) set({ approvals: res.approvals });
        if (told) channel?.postMessage({ type: 'saved', lesson: lessonId, tab: TAB });
      }
      const p = pairedNow();
      if (p !== get().paired) set({ paired: p });
      const c = get().conflict;
      if (libFailures.length) {
        // Staging or the script merged with the file's goes again now, not held up by a library doc.
        const due = !hasConflict(c) && (get().doc.lesson !== saved.lesson || get().doc.script !== saved.script);
        const held = conflictText(c);
        const rest = held ? ` ${held[0].toUpperCase()}${held.slice(1)}.` : due ? '' : ' Everything else was.';
        set({ save: 'error', saveError: `${libText()}.${rest}` });
        if (due) scheduleSave();
        else retryAny(libFailures.map((f) => f.e));
        return;
      }
      set({ save: hasConflict(c) ? 'error' : dirty() ? 'dirty' : 'saved', saveError: conflictText(c) });
      if (dirty() && !hasConflict(c)) scheduleSave();
    } catch (e) {
      if (myGen !== gen) return;
      const msg = (e as ApiError).message;
      // The locked editor refused the script outright (a NEW VO tag left open, new words a `%%` would leave untagged or
      // hide): nothing was written. It waits as one refused for a protected line does, until it changes, with the
      // server's reason on the banner; a structural edit right before it is undone. Staging sent with it goes on its own.
      if (e instanceof ApiError && e.status === 422 && e.body?.kind !== 'unreadable' && sendScript && get().lessonId === lessonId) {
        lockedScript = sendScript;
        lockedWhy = msg.replace(/^Nothing saved: /, '');
        set({ conflict: { ...get().conflict, script: 'locked' }, lockedLines: [], lockedMarkers: false, lockedEol: false, lockedRefusal: lockedWhy });
        undoRefused(sendScript, []);
        const c = get().conflict;
        const held = conflictText(c);
        set({ save: hasConflict(c) || libFailures.length ? 'error' : dirty() ? 'dirty' : 'saved', saveError: libFailures.length ? `${(held ?? '').replace(/\.$/, '')}. ${libText()}.` : held });
        if (libFailures.length) retryAny(libFailures.map((f) => f.e));
        else if (dirty()) scheduleSave();
        return;
      }
      const saveError = libFailures.length ? `${msg.replace(/\.$/, '')}. ${libText()}.` : msg;
      set({ save: 'error', saveError });
      scriptMissing = e instanceof ApiError && e.status === 404;
      // A staging file the server couldn't read: nothing was written, and a look at the disk that finds it readable
      // again clears the bar and saves, as when that look found it unreadable itself.
      if (e instanceof ApiError && e.body?.kind === 'unreadable') unreadable = saveError;
      retryAny([e, ...libFailures.map((f) => f.e)]);
      return;
    }
    failedSaves = 0;
  };

  /**
   * A save that failed (the server down, a file it couldn't write) tries again by itself, less often each time. One the
   * server refused (an unclosed tag, a script it can't read) would only be refused again: it goes with the next edit.
   */
  const retryable = (e: unknown) => {
    const status = e instanceof ApiError ? e.status : 0;
    return !(status >= 400 && status < 500 && status !== 408 && status !== 429);
  };
  const retryLater = (e: unknown) => {
    if (!retryable(e)) return;
    failedSaves++;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void flush(), Math.min(30000, 2000 * 2 ** Math.min(failedSaves - 1, 4)));
    // Under Node (the tests, with no server) a retry doesn't keep the process alive.
    (saveTimer as { unref?: () => void }).unref?.();
  };

  /**
   * Look for changes on disk without waiting for a save: on focus, every few
   * seconds while visible, and when another tab says it saved. Anything read
   * is dropped if a save went out meanwhile: it may be older than that save.
   */
  const checkDisk = async (source: 'disk' | 'tab' = 'disk') => {
    const s = get();
    const id = s.lessonId;
    if (!id || switching || inflight || !s.ready) return;
    // A save that got no answer may have gone in: its retry settles that, where a merge now would clash with its write.
    // A retry that found the script missing waits for a look that finds it back, so that look still runs (below).
    const lostWaits = lostSaves.length > 0 && dirty();
    if (lostWaits && !scriptMissing) return;
    // Not while a field is being typed in: a merge would rewrite it under the caret. The next check (8 s) or the save takes it.
    const f = typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null);
    if (f && (f.tagName === 'INPUT' || f.tagName === 'TEXTAREA' || f.isContentEditable) && Date.now() - lastEditAt < 4000) return;
    const seq = saveSeq;
    const stale = () => get().lessonId !== id || switching || !!inflight || saveSeq !== seq;
    let h: Awaited<ReturnType<typeof api.hashes>>;
    try {
      h = await api.hashes(id);
    } catch {
      return;
    }
    if (stale()) return;
    // A script the last save found missing is back: what waits saves now, not with the next edit.
    const back = scriptMissing;
    scriptMissing = false;
    const scriptChanged = h.scriptHash !== get().scriptHash;
    const sidecarChanged = h.sidecarHash !== sidecarHash;
    const status = () => {
      const c = get().conflict;
      set({ save: hasConflict(c) ? 'error' : dirty() ? 'dirty' : 'saved', saveError: conflictText(c) });
      if (dirty() && !hasConflict(c)) scheduleSave();
    };
    // Back, with a lost save's retry waiting: the retry goes now, naming the lost saves itself, rather than a merge here.
    if (lostWaits) return void status();
    if (scriptChanged || sidecarChanged) {
      let disk: Disk;
      try {
        disk = await api.lesson(id);
      } catch (e) {
        // A file the server can't read (a staging file half written, or with a merge left in it): the bar says so until
        // a check finds it readable again, or back as it was. Nothing is taken in from it.
        if (stale()) return;
        unreadable = (e as Error).message;
        return void set({ save: 'error', saveError: unreadable });
      }
      if (stale()) return;
      unreadable = null;
      absorb(disk, { script: scriptChanged, sidecar: sidecarChanged }, source);
      status();
    } else if (unreadable !== null || back) {
      // Back as this tab last saw it: the bar says what holds now (unless a save has said something since the staging
      // couldn't be read), and what waits saves.
      if (back || get().saveError === unreadable) status();
      unreadable = null;
    }
    const changed = [...new Set([...Object.keys(h.library), ...Object.keys(libHashes)])].filter((t) => (h.library[t] ?? null) !== (libHashes[t] ?? null));
    if (!changed.length) return;
    let lib: Awaited<ReturnType<typeof api.library>>;
    try {
      lib = await api.library();
    } catch {
      return;
    }
    if (stale()) return;
    absorbLib(changed, lib, source);
  };

  type LibDoc = LibraryDoc | SceneTemplateDoc;
  type LibAll = Library & { hashes?: Record<string, string> };

  /**
   * Take in library docs changed on disk (`tags`): one with no edits here is
   * taken as it is; one with edits is merged element by element and field by
   * field; only a doc both sides changed in the same place is held, with its
   * clashes named. The undo history is carried over, as for the script.
   */
  const absorbLib = (tags: string[], lib: LibAll, source: 'disk' | 'tab' = 'disk') => {
    const cur = get();
    let library = cur.doc.library;
    const held = new Set(cur.conflict.library);
    const libClashes = { ...cur.libClashes };
    const took: string[] = [];
    const swaps: { key: (typeof LIB_KEYS)[number][1]; id: string; was: LibDoc | undefined; fresh: LibDoc | null; keep: Set<string> }[] = [];
    for (const tag of tags) {
      const [kind, docId] = tag.split(':');
      const key = LIB_KEYS.find((k) => k[0] === kind)?.[1];
      if (!key) continue;
      const mine = (library[key] as Record<string, LibDoc>)[docId];
      const was = (saved.library[key] as Record<string, LibDoc>)[docId];
      const fresh = (lib[key] as Record<string, LibDoc>)[docId] ?? null;
      if (!fresh) spokenFor.add(docId);
      // Read now: a later check only looks again if the file changes again.
      libHashes[tag] = lib.hashes?.[tag] ?? null;
      let next: LibDoc | null = fresh;
      let keep = new Set<string>();
      // Deleted here and in the file: nothing to choose between.
      const goneBoth = !mine && !fresh;
      if (mine !== was && !goneBoth) {
        // Edited here too: merge, unless one side deleted it (that waits for a call).
        // Not a clash on the whole doc (deleted on one side): the file has it back, so it merges like any other.
        keep = new Set((libClashes[tag] ?? []).filter((c) => c.key !== tag).map((c) => c.key));
        const heldWas = new Map((libClashes[tag] ?? []).flatMap((c) => ('was' in c ? [[c.key, c.was] as const] : [])));
        const m = mine && was && fresh ? mergeLibraryDoc(was, mine, fresh, keep, cur.doc.library, heldWas) : null;
        if (!m) {
          held.add(tag);
          delete libClashDisk[tag];
          if (fresh) libFileGone.delete(tag);
          else libFileGone.add(tag);
          libClashes[tag] = [{ key: tag, name: (mine ?? fresh ?? was)?.name ?? docId, detail: !was ? 'made here and in the file' : fresh ? 'deleted here' : 'deleted in the file' }];
          continue;
        }
        // The rest goes in now; where both changed the same part, this editor's stays until one is picked.
        next = m.doc;
        took.push(...m.fromDisk);
        if (m.clashes.length) {
          held.add(tag);
          libClashes[tag] = m.clashes;
          libClashDisk[tag] = fresh as LibDoc;
        } else {
          held.delete(tag);
          delete libClashes[tag];
          delete libClashDisk[tag];
        }
        libFileGone.delete(tag);
        keep = new Set(m.clashes.map((c) => c.key));
      } else {
        if (!goneBoth) took.push(fresh?.name ?? docId);
        held.delete(tag);
        delete libClashes[tag];
        delete libClashDisk[tag];
        libFileGone.delete(tag);
      }
      const m = { ...(library[key] as Record<string, LibDoc>) };
      if (next) m[docId] = next;
      else delete m[docId];
      library = { ...library, [key]: m };
      setSavedLib(key, docId, fresh);
      swaps.push({ key, id: docId, was, fresh, keep });
    }
    const conflict = { ...get().conflict, library: [...held] };
    const patch: Partial<State> = {
      doc: carrySettled(cur.doc, { ...cur.doc, library }),
      conflict,
      libClashes,
      saveError: conflictText(conflict),
      save: hasConflict(conflict) ? 'error' : get().save,
      lastCoalesce: null,
    };
    let dropped = false;
    if (swaps.length) {
      // Each undo step gets the doc merged the same way; one that clashes with the change, outside what is
      // held, ends the history there.
      const h = rebaseHistory((d) => {
        let lib2 = d.library;
        for (const w of swaps) {
          const at = (lib2[w.key] as Record<string, LibDoc>)[w.id];
          let v: LibDoc | null | undefined;
          if (at === w.was) v = w.fresh;
          // Gone in this step and in the file: it stays gone.
          else if (!at && !w.fresh) v = null;
          else if (at && w.was && w.fresh) {
            // Field by field: a step keeps its own value only where it clashes with the file on a part that is held.
            const r = mergeLibraryDoc(w.was, at, w.fresh);
            if (r.clashes.some((c) => !w.keep.has(c.key))) return null;
            v = r.doc;
          } else return null;
          const m = { ...(lib2[w.key] as Record<string, LibDoc>) };
          if (v) m[w.id] = v;
          else delete m[w.id];
          lib2 = { ...lib2, [w.key]: m };
        }
        return { ...d, library: lib2 };
      });
      patch.past = h.past;
      patch.future = h.future;
      dropped = h.dropped;
    }
    set(patch);
    // A clash this settled leaves nothing to report: the status says what is left to save.
    if (!hasConflict(conflict) && get().save === 'error') set({ save: dirty() ? 'dirty' : 'saved' });
    const more = dropped ? ' Older undo steps clashed with it and were dropped.' : '';
    if (took.length) get().flash(`${source === 'tab' ? 'Another tab saved' : 'Changed on disk'}; taken in: ${took.slice(0, 4).join(', ')}${took.length > 4 ? ', …' : ''}.${more}`);
    else if (dropped) get().flash('A library change from disk clashed with older undo steps; they were dropped.');
    if (dirty() && !hasConflict(get().conflict)) scheduleSave();
  };
  setInterval(() => document.visibilityState === 'visible' && void checkDisk(), 8000);
  window.addEventListener('focus', () => void checkDisk());
  // Other tabs on the same video: each says it is there every 10 s; one not heard from for 25 s has gone
  // (a tab closed without saying so still drops out).
  const countTabs = () => {
    const now = Date.now();
    for (const [t, at] of otherTabs) if (now - at > 25000) otherTabs.delete(t);
    if (get().otherTab !== otherTabs.size) set({ otherTab: otherTabs.size });
  };
  setInterval(() => {
    const id = get().lessonId;
    if (id) channel?.postMessage({ type: 'here', lesson: id, tab: TAB });
    countTabs();
  }, 10000);
  channel?.addEventListener('message', (e: MessageEvent) => {
    const m = e.data as { type: string; lesson: string; tab: string };
    const s = get();
    if (m.tab === TAB || m.lesson !== s.lessonId) return;
    if (m.type === 'open') channel?.postMessage({ type: 'here', lesson: s.lessonId, tab: TAB });
    if (m.type === 'gone') otherTabs.delete(m.tab);
    else otherTabs.set(m.tab, Date.now());
    countTabs();
    if (m.type === 'saved') void checkDisk('tab');
  });

  const loadTranscripts = async (lesson: LessonDoc) => {
    const out: Record<string, TranscriptWord[]> = {};
    await Promise.all(
      Object.entries(lesson.scenes).map(async ([id, sc]) => {
        if (!sc.audio?.words) return;
        try {
          const res = await fetch(`/${sc.audio.words}`);
          if (res.ok) out[id] = readTranscript(await res.json());
        } catch {
          /* a missing alignment just means the take-length clock */
        }
      }),
    );
    return out;
  };

  return {
    mode: 'script',
    lessons: [],
    lessonId: null,
    doc: { lesson: null, script: null, library: emptyLibrary(), folders: loadKept() },
    scriptHash: null,
    approvals: {},
    orphans: [],
    sceneId: null,
    libSel: { layout: null, component: null },
    selection: [],
    frame: 0,
    baseEdit: false,
    ghosts: (() => {
      try {
        return localStorage.getItem('vo-studio.ghosts') === '1';
      } catch {
        return false;
      }
    })(),
    parked: null,
    ready: false,
    clashes: { script: [], sidecar: [] },
    otherTab: 0,
    libClashes: {},
    transcripts: {},
    save: 'saved',
    saveError: null,
    conflict: NO_CONFLICT,
    jobs: [],
    assetPick: null,
    project: null,
    cuePick: null,
    part: null,
    past: [],
    future: [],
    lastCoalesce: null,
    toast: null,
    alignerReady: false,
    locked: false,
    paletteTab: 'elements',
    lockedLines: [],
    lockedMarkers: false,
    lockedEol: false,
    lockedRefusal: '',
    paired: false,
    goneNoCopy: false,
    trail: [],
    home: false,

    init: async () => {
      const [{ lessons }, library, , project, info] = await Promise.all([
        api.lessons(),
        api.library(),
        loadManifests(),
        api.project().catch(() => null),
        api.info().catch(() => ({ locked: false, alignerReady: false })),
      ]);
      const aligner = { ready: info.alignerReady };
      set({ locked: info.locked, project });
      libHashes = library.hashes ?? {};
      for (const r of library.refs ?? []) spokenFor.add(r);
      delete (library as Partial<typeof library>).hashes;
      delete (library as Partial<typeof library>).refs;
      saved = { ...saved, library };
      const first = Object.keys(library.layouts)[0] ?? null;
      const firstC = Object.keys(library.components)[0] ?? null;
      set({ lessons, doc: { ...get().doc, library }, libSel: { layout: first, component: firstC }, alignerReady: aligner.ready });
      // The URL says what this tab is editing (#E12/stage/opening), so two
      // tabs or a reload never land on a different video than the one shown.
      const h = readHash();
      // The bare URL is the homepage: no video opens until one is picked. So is a video the project doesn't have (a typo,
      // a video renamed since): it says so, rather than opening another in its place.
      if (!h.lesson || !lessons.some((l) => l.id === h.lesson)) {
        sessionStorage.removeItem('vo-studio.crashed');
        // Home before ready: the URL that named it is replaced as part of loading, not kept for Back to return to.
        set({ home: true });
        set({ ready: true });
        if (h.lesson) get().flash(`No video ${h.lesson} here.`);
        return;
      }
      await get().openLesson(h.lesson);
      if (h.scene && get().doc.lesson?.scenes[h.scene]) get().setScene(h.scene);
      const crashed = sessionStorage.getItem('vo-studio.crashed');
      // One the URL names that isn't a mode opens the last one used, as a URL with none does, and says so.
      const wrong = h.mode && !MODES_ALL.includes(h.mode as Mode) ? h.mode : null;
      const mode = ((!wrong && h.mode) || localStorage.getItem('vo-studio.mode')) as Mode | null;
      if (mode && MODES_ALL.includes(mode) && mode !== crashed) {
        set({ mode });
        // As setMode keeps it: the last mode used is the one a URL with none opens, a mode a URL named included.
        localStorage.setItem('vo-studio.mode', mode);
      }
      if (h.scene && (mode === 'layouts' || mode === 'components') && library[mode][h.scene]) get().setLib(mode === 'layouts' ? 'layout' : 'component', h.scene);
      // A reload keeps the history entry, and with it the breadcrumbs, if it landed where the URL says.
      const kept = (history.state as { trail?: Crumb[] } | null)?.trail;
      const url = urlFor(get());
      if (kept?.length && url && isShown(url)) set({ trail: kept });
      restorePlayhead();
      sessionStorage.removeItem('vo-studio.crashed');
      set({ ready: true });
      if (wrong) get().flash(noSuchMode(wrong));
    },

    openLesson: async (id) => {
      const failed = () => hasConflict(get().conflict) || get().save === 'error';
      await settle();
      // An edit that landed while that save was out (a field committing as focus left it) is saved too, not asked about.
      for (let i = 0; i < 2 && dirty() && !failed(); i++) await settle();
      const from = get().lessonId;
      // From here no save starts and voice results wait: either would land on the video being left.
      switching = true;
      if (saveTimer) clearTimeout(saveTimer);
      failedSaves = 0;
      const myGen = ++gen;
      try {
        // Worded by what holds them: a save that failed or a clash (the top bar says which), or edits still coming in.
        const message = failed() ? 'Some changes could not be saved (see the top bar).' : "Some changes haven't been saved yet.";
        if (from && from !== id && dirty() && !(await askConfirm('Switch videos and lose unsaved changes?', { message, ok: 'Switch anyway', danger: true }))) return;
        const res = await api.lesson(id);
        // Two quick picks: the later one wins, whichever load finishes first.
        if (myGen !== gen) return;
        const transcripts = await loadTranscripts(res.lesson);
        if (myGen !== gen) return;
        // No staging file, but the video had one (git has it, the server wrote it, or this tab held it as gone): a reload
        // has no copy of it, so the staging opens empty and nothing is written to it until a choice is made.
        const gone = res.sidecarHash === null && (!!res.sidecarGone || (get().lessonId === id && get().conflict.sidecar === 'gone'));
        sidecarHash = res.sidecarHash;
        sidecarBase = res.lesson;
        unreadable = null;
        scriptMissing = false;
        lostSaves = [];
        scriptBase = res.script;
        clashDisk.script = null;
        clashDisk.lesson = null;
        goneLesson = gone ? res.lesson : null;
        lockedScript = null;
        structural = null;
        settledBy = new WeakMap();
        otherTabs.clear();
        // The server sends the staging re-timed to the script. It is saved as it is when the file already holds that;
        // otherwise (no file yet, the script changed outside the editor) the first save writes it.
        saved = { ...saved, lesson: res.sidecarInStep || gone ? res.lesson : null, script: res.script };
        // Library conflicts aren't per video: they stay.
        const conflict: Conflicts = { ...NO_CONFLICT, sidecar: gone ? 'gone' : false, library: get().conflict.library };
        localStorage.setItem('vo-studio.lesson', id);
        const scenes = scenesOf(res.script);
        const lastScene = localStorage.getItem(`vo-studio.scene.${id}`);
        set({
          lessonId: id,
          doc: { ...get().doc, lesson: res.lesson, script: res.script },
          scriptHash: res.scriptHash,
          approvals: res.approvals,
          orphans: res.orphans,
          transcripts,
          sceneId: scenes.find((s) => s.id === lastScene)?.id ?? scenes[0]?.id ?? null,
          selection: [],
          cuePick: null,
          past: [],
          future: [],
          // The run being typed went with the history: the next edit is a step of its own.
          lastCoalesce: null,
          conflict,
          paired: false,
          goneNoCopy: gone,
          clashes: { script: [], sidecar: [] },
          otherTab: 0,
          save: gone ? 'error' : 'saved',
          saveError: gone ? conflictText(conflict) : null,
          frame: 0,
          parked: null,
          trail: [],
        });
        stageAt = { sceneId: null, frame: 0, parked: null };
        if (from && from !== id) channel?.postMessage({ type: 'gone', lesson: from, tab: TAB });
        channel?.postMessage({ type: 'open', lesson: id, tab: TAB });
      } finally {
        if (myGen === gen) {
          switching = false;
          const now = get().lessonId;
          if (now) applyPendingVoice(now);
          if (now) void followAlignments(now);
          // Only what differs from the files: a video opened in step with its sidecar writes nothing.
          if (dirty()) scheduleSave();
        }
      }
    },

    reloadScript: async () => {
      const id = get().lessonId;
      if (!id) return;
      while (inflight) await inflight;
      const res = await api.lesson(id);
      if (get().lessonId !== id) return;
      const cur = get();
      // Staging that fits only the edits dropped (a merge, split or staging move, or the undo of a saved one) goes with
      // them: back to the newest step whose staging fits the file's script, as Ctrl+Z goes, and the steps since go too.
      // Undo keeps the steps either side of it that fit as well, each with the file's script, so no step brings the
      // dropped text back. None fits: the file's staging, and no history.
      const file = { script: res.script, lesson: sidecarBase ?? res.lesson };
      const steps = [...cur.past, cur.doc];
      const fit = steps.map((d) => fitsFile(file, d.lesson));
      const at = fit.lastIndexOf(true);
      let from = at;
      while (from > 0 && fit[from - 1]) from--;
      const back = at < steps.length - 1;
      let n = 0;
      if (!back) while (n < cur.future.length && fitsFile(file, cur.future[n].lesson)) n++;
      let doc2 = { ...cur.doc, script: res.script, lesson: at >= 0 ? steps[at].lesson : res.lesson };
      if (doc2.lesson) doc2 = produce(doc2, (d) => void syncLesson(d.lesson as LessonDoc, d.script as ScriptDoc, transcriptFor(cur), docsIn(d.library)));
      saved = { ...saved, script: res.script };
      scriptBase = res.script;
      clashDisk.script = null;
      lockedScript = null;
      structural = null;
      const keep = (d: Docs) => carrySettled(d, { ...d, script: res.script });
      const past = steps.slice(from, Math.max(at, 0)).map(keep);
      // The step it lands on is still that step: undoing it undoes what it did outside this video too.
      if (at >= 0) carrySettled(steps[at], doc2);
      set({ doc: doc2, scriptHash: res.scriptHash, approvals: res.approvals, conflict: { ...cur.conflict, script: null }, clashes: { ...cur.clashes, script: [] }, past, future: cur.future.slice(0, n).map(keep), lastCoalesce: null, paired: false });
      const went = from > 0 || n < cur.future.length;
      if (at < 0) get().flash("Dropped your script edits. Their staging fit only them, and no undo step's staging fits the file's scenes: the staging is the file's, and the undo history went.");
      else if (back || went)
        get().flash(
          [
            back ? 'Dropped your script edits, and the merge, split or staging move among them: its staging is back as it was before it, and staging edits since then went too.' : 'Dropped your script edits.',
            went ? "Undo steps whose staging doesn't fit the file's scenes went too." : '',
          ]
            .filter(Boolean)
            .join(' '),
        );
      scheduleSave();
    },

    restoreProtected: () => {
      const s = get();
      const base = scriptBase;
      if (!base || !s.doc.script) return;
      let n = 0;
      let heads = 0;
      const gone: string[] = [];
      s.edit((d) => {
        for (const bs of scenesOf(base)) {
          const ds = scenesOf(d.script as ScriptDoc).find((x) => x.id === bs.id);
          // A heading the lock keeps, or refused a change to, goes back as the file has it (a number a split or + Scene
          // changed). One a merge or a delete took out can't come back this way: its scene is gone here.
          if (keptHeading(s.approvals, bs.heading) || s.lockedLines.includes(lineKey(`## ${bs.heading}`))) {
            if (!ds) gone.push(bs.heading);
            else if (ds.heading !== bs.heading) {
              ds.heading = bs.heading;
              heads++;
            }
          }
          if (!ds) continue;
          bs.blocks.forEach((bb, bi) => {
            if (!isProtected(s.approvals, bb) || ds.blocks.some((x) => x.kind === 'vo' && voKey(x.text) === voKey(bb.text))) return;
            // Changed or gone here. It sits between the nearest paragraphs on either side that are untouched;
            // among what is between them here, the paragraph most like it in words is it, changed.
            const anchor = (from: number, step: number) => {
              for (let i = from; i >= 0 && i < bs.blocks.length; i += step) {
                const at = ds.blocks.findIndex((x) => x.kind === bs.blocks[i].kind && x.text === bs.blocks[i].text);
                if (at >= 0) return at;
              }
              return step < 0 ? -1 : ds.blocks.length;
            };
            const lo = anchor(bi - 1, -1);
            const hi = Math.max(lo + 1, anchor(bi + 1, 1));
            let best = -1;
            let score = 0.5;
            for (let i = lo + 1; i < hi; i++) {
              const x = ds.blocks[i];
              // Never this editor's own words: those carry the tag.
              if (x.kind !== 'vo' || x.text.includes('[NEW VO') || isProtected(s.approvals, x)) continue;
              const sc = likeness(x.text, bb.text);
              if (sc >= score) [best, score] = [i, sc];
            }
            if (best >= 0) ds.blocks[best].text = bb.text;
            else ds.blocks.splice(lo + 1, 0, { ...bb });
            n++;
          });
        }
      });
      const back = [n && plural(n, 'protected paragraph'), heads && plural(heads, 'protected heading')].filter(Boolean).join(' and ');
      const out = gone.length
        ? ` “${gone[0]}”${gone.length > 1 ? ` and ${plural(gone.length - 1, 'other heading')}` : ''} can't come back this way: a merge or delete here took ${gone.length > 1 ? 'them' : 'it'} out. Ctrl+Z back past that, or Drop all my script edits.`
        : '';
      s.flash(
        back
          ? `Put back ${back}${out ? '.' : '; the rest of your script edits save as they are.'}${out}`
          : out
            ? `No protected paragraph is changed here.${out}`
            : s.lockedMarkers
              ? 'No protected paragraph is changed here; the refusal is about the reviewed markers.'
              : 'No protected paragraph is changed here; see the banner for what the lock refused.',
      );
    },

    reloadStaging: async () => {
      const id = get().lessonId;
      if (!id) return;
      while (inflight) await inflight;
      const res = await api.lesson(id);
      if (get().lessonId !== id) return;
      const cur = get();
      let doc2 = { ...cur.doc, lesson: res.lesson };
      // The file's takes bring their own words (fetched below); this tab's are kept only for takes still in use.
      const transcripts = keepTranscripts(cur.doc.lesson, res.lesson, cur.transcripts);
      // Script edits of ours stay: re-time the disk staging against them.
      if (doc2.script) doc2 = produce(doc2, (d) => void syncLesson(d.lesson as LessonDoc, d.script as ScriptDoc, (id) => transcripts[id], docsIn(d.library)));
      saved = { ...saved, lesson: res.lesson };
      sidecarHash = res.sidecarHash;
      sidecarBase = res.lesson;
      clashDisk.lesson = null;
      goneLesson = null;
      set({ doc: doc2, transcripts, orphans: res.orphans, conflict: { ...cur.conflict, sidecar: false }, clashes: { ...cur.clashes, sidecar: [] }, past: [], future: [], lastCoalesce: null });
      refreshTranscripts(res.lesson);
      scheduleSave();
    },

    goHome: () => set({ home: true, trail: [], selection: [], assetPick: null, cuePick: null }),

    openAt: async (lessonId, mode, sceneId) => {
      const s = get();
      const id = lessonId ?? s.lessonId ?? s.lessons.find((l) => l.id === localStorage.getItem('vo-studio.lesson'))?.id ?? s.lessons[0]?.id;
      if (!id) return;
      if (id !== s.lessonId) await get().openLesson(id);
      // A switch that didn't happen (it was declined, or failed) stays where it was.
      if (get().lessonId !== id) return;
      set({ home: false });
      get().setMode(mode);
      if (sceneId && get().doc.lesson?.scenes[sceneId]) get().setScene(sceneId);
    },

    setMode: (mode) => {
      localStorage.setItem('vo-studio.mode', mode);
      const s = get();
      const lib = (m: Mode) => m === 'layouts' || m === 'components';
      const patch: Partial<State> = { mode, selection: [], assetPick: null, cuePick: null };
      // Out of the library, the way back has been taken (or left): the breadcrumbs go.
      if (!lib(mode)) patch.trail = [];
      // Each canvas has its own playhead: a layout master opens at its start, in base mode, so edits
      // change the master and don't record moves at whatever cue the Stage was parked on.
      if (s.mode === 'stage' && mode !== 'stage') stageAt = { sceneId: s.sceneId, frame: s.frame, parked: s.parked };
      // A layout and a component are different canvases too.
      if (lib(mode) && mode !== s.mode) Object.assign(patch, { frame: 0, parked: null });
      // Back on Stage: where it was, parked state and all, if it is the same scene and the cue is still in it; its
      // start if not.
      else if (mode === 'stage' && s.mode !== 'stage') {
        const frames = s.sceneId ? s.doc.lesson?.scenes[s.sceneId]?.timing.frames : undefined;
        const parked = stageAt.parked !== null && frames?.[stageAt.parked] !== undefined ? stageAt.parked : null;
        Object.assign(patch, stageAt.sceneId === s.sceneId ? { frame: stageAt.frame, parked } : { frame: 0, parked: null });
        // Parked, it settles again: a master edited meanwhile, or a new take, can move where the cue's changes end.
        const t = parked !== null && stageAt.sceneId === s.sceneId ? canvasTarget({ ...s, ...patch } as Store) : null;
        if (t && parked !== null) patch.frame = settleFrame(t, parked);
      }
      set(patch);
    },

    edit: (recipe, coalesce) => {
      const s = get();
      const prev = s.doc;
      const next = produce(prev, (d) => {
        recipe(d as Docs);
        if (d.lesson && d.script) syncLesson(d.lesson as LessonDoc, d.script as ScriptDoc, transcriptFor(s), docsIn(d.library));
      });
      // Nothing changed (Bring to front on the front one, a scene dragged to where it is): no step that undoes nothing.
      if (next === prev || sameDoc(prev, next)) return;
      // A burst of the same edit is one undo step. Typing that pauses for most of a second starts the next; a drag
      // (its key is one gesture's) stays one step however slowly it moves. One made at another cue, in base, or in
      // another scene or doc starts the next too: its key carries where it lands.
      const now = Date.now();
      const gesture = !!coalesce && /^(move|resize|align|ends)-\d+$/.test(coalesce);
      const key = coalesce ? `${coalesce}|${editPoint(s)}` : null;
      const merge = key && key === s.lastCoalesce && (gesture || now - lastEditAt < 900);
      lastEditAt = now;
      // A run that comes back to where it started (a drag let go where it was picked up) leaves no step either. The
      // doc is the one from before it, which is still that step's, and what was undone before it can be redone again.
      const start = merge ? s.past.at(-1) : undefined;
      if (start && sameDoc(start, next)) {
        const future = runDropped?.start === start ? runDropped.future : [];
        runDropped = null;
        set({ doc: start, past: s.past.slice(0, -1), future, lastCoalesce: null, save: 'dirty' });
        scheduleSave();
        return;
      }
      if (!merge) runDropped = { start: prev, future: s.future };
      set({
        doc: next,
        past: merge ? s.past : [...s.past.slice(-HISTORY), prev],
        future: [],
        lastCoalesce: key,
        save: 'dirty',
      });
      scheduleSave();
    },

    editStructural: (recipe, what) => {
      const before = get().doc;
      get().edit(recipe);
      const made = get().doc;
      // Only a script change ties the two: staging moved onto the script as it is fits it already.
      if (made === before || made.script === before.script) return;
      structural = { what, made, before };
    },

    endCoalesce: () => set({ lastCoalesce: null }),

    undo: () => {
      const s = get();
      const prev = s.past[s.past.length - 1];
      if (!prev) return;
      const settled = settledBy.get(s.doc);
      set({ doc: carrySettled(prev, synced(prev, s)), past: s.past.slice(0, -1), future: [s.doc, ...s.future], lastCoalesce: null, save: 'dirty' });
      pruneSelection();
      // Undone out of a "Use the file's": each clash it settled is open again where the part differs from the file now.
      if (settled) reopenClashes(settled);
      outsideOf.get(s.doc)?.undo(s.parked);
      scheduleSave();
      // A step that changed nothing on screen (a move in another scene, from a master) would undo unseen.
      const note = offScreenNote(s.doc, prev, onScreen(s));
      if (note) get().flash(`Undid ${note}.`);
    },

    redo: () => {
      const s = get();
      const next = s.future[0];
      if (!next) return;
      set({ doc: carrySettled(next, synced(next, s)), future: s.future.slice(1), past: [...s.past, s.doc], lastCoalesce: null, save: 'dirty' });
      pruneSelection();
      pruneClashesNow();
      outsideOf.get(next)?.redo(s.parked);
      scheduleSave();
      const note = offScreenNote(next, s.doc, onScreen(s));
      if (note) get().flash(`Redid ${note}.`);
    },

    // Parts picked inside an element, words being picked for an instance's cues, and an asset pick (an element's next
    // place, a slot) belong to what was selected: with another element selected (a Ctrl+D copy), the panel would fill the first.
    select: (selection) => {
      const top = (p: string) => p.split('/')[0];
      const ct = get().assetPick;
      set({
        selection,
        ...(get().part && !selection.includes(get().part?.path as string) ? { part: null } : {}),
        ...(get().cuePick && !selection.includes(get().cuePick?.path as string) ? { cuePick: null } : {}),
        ...(ct && !selection.some((p) => top(p) === top(ct.path)) ? { assetPick: null } : {}),
      });
    },
    // Lets go of a cue parked on even where the playhead already is: Home at the start, parked on a cue on the first word.
    // (The player's echoes of a seek don't come here: Canvas takes only a frame that differs.)
    setFrame: (frame) => set(get().frame === frame && get().parked === null ? {} : { frame, parked: null }),
    // Another scene or doc starts at its beginning, parked nowhere: a cue parked on is the last one's, and an edit or a
    // copy made there would wait on a cue this one may not have.
    setScene: (sceneId) => {
      const id = get().lessonId;
      if (id && sceneId) localStorage.setItem(`vo-studio.scene.${id}`, sceneId);
      set({ sceneId, selection: [], frame: 0, parked: null, assetPick: null, cuePick: null });
    },
    // Picked from the Stage (Edit master on the way out), the Stage's playhead stays put for setMode to keep.
    setLib: (kind, id) => {
      const shown = get().mode === (kind === 'layout' ? 'layouts' : 'components');
      set({ libSel: { ...get().libSel, [kind]: id }, selection: [], assetPick: null, cuePick: null, ...(shown ? { frame: 0, parked: null } : {}) });
    },
    setBaseEdit: (baseEdit) => set({ baseEdit }),
    setGhosts: (ghosts) => {
      try {
        localStorage.setItem('vo-studio.ghosts', ghosts ? '1' : '0');
      } catch {
        /* the toggle still works for this session */
      }
      set({ ghosts });
    },
    park: (cue) => {
      const t = canvasTarget(get());
      if (!t) return;
      set({ frame: settleFrame(t, cue), parked: cue, baseEdit: false });
    },
    parkStep: (dir) => {
      const s = get();
      const t = canvasTarget(s);
      if (!t) return;
      const cur = s.parked ?? activeCue({ ...s, baseEdit: false }, t);
      const i = cur === null ? -1 : t.cueOrder.indexOf(cur);
      // Not parked, the playhead past the cue it shows (playing, or put there): back is that cue, and past the last
      // there is no next.
      const past = s.parked === null && cur !== null && s.frame > t.cueFrame(cur);
      if (past && dir === -1) return get().park(cur);
      if (past && i === t.cueOrder.length - 1) return;
      const j = Math.max(-1, Math.min(t.cueOrder.length - 1, i + dir));
      get().park(j < 0 ? null : t.cueOrder[j]);
    },
    // Asking for an asset opens its library's tab, where a plugin has one.
    setAssetPick: (assetPick) => set(assetPick && assetTab(assetPick.asset) ? { assetPick, paletteTab: assetTab(assetPick.asset)!.id } : { assetPick }),
    setCuePick: (cuePick) => set({ cuePick }),
    setPart: (part) => set({ part }),
    setTranscript: (sceneId, words) => {
      const transcripts = { ...get().transcripts };
      if (words) transcripts[sceneId] = words;
      else delete transcripts[sceneId];
      set({ transcripts });
      // Re-time with the new words (no history entry: it is derived, not an edit).
      const s = get();
      if (s.doc.lesson && s.doc.script) {
        const next = produce(s.doc, (d) => {
          syncLesson(d.lesson as LessonDoc, d.script as ScriptDoc, (id) => transcripts[id], docsIn(d.library));
        });
        if (next !== s.doc) {
          set({ doc: carrySettled(s.doc, next), save: 'dirty' });
          scheduleSave();
        }
      }
    },
    setTake: (sceneId, audio, words) => {
      const s = get();
      if (!s.doc.lesson?.scenes[sceneId]) return;
      const transcripts = { ...s.transcripts };
      if (words) transcripts[sceneId] = words;
      else delete transcripts[sceneId];
      const put = (d: Docs): Docs =>
        d.lesson?.scenes[sceneId]
          ? produce(d, (x) => {
              const sc = (x.lesson as LessonDoc).scenes[sceneId];
              if (audio) sc.audio = { ...audio };
              else delete sc.audio;
            })
          : d;
      let doc = put(s.doc);
      if (doc.lesson && doc.script) doc = produce(doc, (d) => void syncLesson(d.lesson as LessonDoc, d.script as ScriptDoc, (id) => transcripts[id], docsIn(d.library)));
      // Each step is re-timed when undo or redo lands on it.
      set({
        transcripts,
        doc: carrySettled(s.doc, doc),
        past: s.past.map((d) => carrySettled(d, put(d))),
        future: s.future.map((d) => carrySettled(d, put(d))),
        save: 'dirty',
      });
      scheduleSave();
    },
    flash: (toast) => {
      set({ toast });
      // Long enough to read: a long one (where a moved paragraph's cues went) stays up longer.
      setTimeout(() => get().toast === toast && set({ toast: null }), Math.min(9000, Math.max(3500, toast.length * 40)));
    },
    saveNow: async () => {
      await settle();
    },
    overwrite: async (part) => {
      while (inflight) await inflight;
      await flush(part === 'script' ? 'overwrite-script' : part === 'sidecar' ? 'overwrite-sidecar' : `overwrite-${part}`);
    },

    resolveClash: (part, key, choice) => {
      if (part === 'sidecar' && get().conflict.sidecar === 'gone') {
        // The staging file is gone: mine writes the staging here as a new file; the file's takes in the staging the
        // server reads without one (nothing staged), as one undo step, and writes that.
        if (choice === 'theirs' && goneLesson) {
          const empty = goneLesson;
          get().edit((d) => void (d.lesson = structuredClone(empty)));
        }
        // Gone when the video opened: the staging shown already is the empty one, so it is written though nothing changed.
        if (choice === 'theirs' && get().goneNoCopy) saved = { ...saved, lesson: null };
        goneLesson = null;
        clashDisk.lesson = null;
        const conflict: Conflicts = { ...get().conflict, sidecar: false };
        set({ clashes: { ...get().clashes, sidecar: [] }, conflict, saveError: conflictText(conflict), save: hasConflict(conflict) ? 'error' : 'dirty' });
        return void scheduleSave();
      }
      const s = get();
      const list = part === 'script' ? s.clashes.script : s.clashes.sidecar;
      const keys = key === '*' ? list.map((c) => c.key) : [key];
      if (choice === 'theirs') {
        const before = get().doc;
        get().edit((d) => {
          for (const c of list.filter((x) => keys.includes(x.key))) {
            if (part === 'script' && d.script && clashDisk.script) takeScriptPart(d.script as ScriptDoc, c.key, clashDisk.script, c.base, c.cues, c.moved);
            if (part === 'sidecar' && d.lesson && clashDisk.lesson) takeLessonPart(d.lesson as LessonDoc, c.key, clashDisk.lesson, c.paths);
          }
        });
        const after = get().doc;
        if (after !== before) settledBy.set(after, list.filter((c) => keys.includes(c.key)).map((clash) => ({ part, clash })));
        // The file's take for a scene: time it without the words of the take it replaced, and fetch its own.
        const prev = before.lesson;
        const next = after.lesson;
        const retaken = prev && next ? new Set(Object.keys(next.scenes).filter((id) => JSON.stringify(prev.scenes[id]?.audio) !== JSON.stringify(next.scenes[id]?.audio))) : new Set<string>();
        if (prev && next && retaken.size) {
          const transcripts = keepTranscripts(prev, next, get().transcripts);
          let doc = after;
          if (doc.lesson && doc.script) doc = produce(doc, (d) => void syncLesson(d.lesson as LessonDoc, d.script as ScriptDoc, (id) => transcripts[id], docsIn(d.library)));
          set({ transcripts, doc: carrySettled(after, doc) });
          refreshTranscripts(next, retaken);
        }
      }
      const rest = list.filter((c) => !keys.includes(c.key));
      const conflict: Conflicts = { ...get().conflict };
      if (part === 'script') conflict.script = rest.length ? 'disk' : null;
      else conflict.sidecar = rest.length > 0;
      if (!rest.length) clashDisk[part === 'script' ? 'script' : 'lesson'] = null;
      set({ clashes: { ...get().clashes, [part]: rest }, conflict, saveError: conflictText(conflict), save: hasConflict(conflict) ? 'error' : 'dirty' });
      scheduleSave();
    },

    resolveLibClash: (tag, choice) => {
      const disk = libClashDisk[tag];
      // One side deleted the doc: the file's is the file as it is now, mine is written over it.
      if (!disk) return void (choice === 'theirs' ? get().reloadLibraryDoc(tag) : get().overwrite(`lib:${tag}`));
      const [kind, id] = tag.split(':');
      const key = LIB_KEYS.find((k) => k[0] === kind)?.[1];
      const list = get().libClashes[tag] ?? [];
      if (key && choice === 'theirs') {
        const before = get().doc;
        get().edit((d) => {
          const mine = (d.library[key] as Record<string, LibraryDoc | SceneTemplateDoc>)[id];
          if (mine) for (const c of list) takeLessonPart(mine, c.key, disk, c.paths);
        });
        const after = get().doc;
        if (after !== before) settledBy.set(after, list.map((clash) => ({ part: `lib:${tag}` as Part, clash })));
      }
      // The rest was merged in already, and the doc is based on the file as it is: it saves as it stands.
      delete libClashDisk[tag];
      const libClashes = { ...get().libClashes };
      delete libClashes[tag];
      const conflict = { ...get().conflict, library: get().conflict.library.filter((t) => t !== tag) };
      set({ libClashes, conflict, saveError: conflictText(conflict), save: hasConflict(conflict) ? 'error' : 'dirty' });
      scheduleSave();
    },

    reloadLibraryDoc: async (tag) => {
      while (inflight) await inflight;
      const [kind, id] = tag.split(':') as ['component' | 'layout' | 'template', string];
      const key = LIB_KEYS.find((k) => k[0] === kind)?.[1];
      if (!key) return;
      const lib = await api.library();
      libHashes[tag] = lib.hashes?.[tag] ?? null;
      const fresh = (lib[key] as Record<string, LibraryDoc | SceneTemplateDoc>)[id] ?? null;
      setSavedLib(key, id, fresh);
      const cur = get();
      const m = { ...(cur.doc.library[key] as Record<string, LibraryDoc | SceneTemplateDoc>) };
      if (fresh) m[id] = fresh;
      else delete m[id];
      const conflict = { ...cur.conflict, library: cur.conflict.library.filter((x) => x !== tag) };
      const libClashes = { ...cur.libClashes };
      delete libClashes[tag];
      delete libClashDisk[tag];
      libFileGone.delete(tag);
      // An undo step can't put the dropped version back: every step gets the file's version of this doc.
      const h = rebaseHistory((d) => {
        const mm = { ...(d.library[key] as Record<string, LibraryDoc | SceneTemplateDoc>) };
        if (fresh) mm[id] = fresh;
        else delete mm[id];
        return { ...d, library: { ...d.library, [key]: mm } };
      });
      set({ doc: carrySettled(cur.doc, { ...cur.doc, library: { ...cur.doc.library, [key]: m } }), conflict, libClashes, saveError: conflictText(conflict), save: hasConflict(conflict) ? 'error' : 'saved', past: h.past, future: h.future, lastCoalesce: null });
      scheduleSave();
    },
    trackJob: (j) => set({ jobs: [j, ...get().jobs.filter((x) => x.id !== j.id)].slice(0, 20) }),
    refreshApprovals: async () => {
      const id = get().lessonId;
      if (!id) return;
      const res = await api.lesson(id);
      if (get().lessonId === id) set({ approvals: res.approvals });
    },
  };
});

/**
 * The whole store except the playhead, for panels that don't draw per frame:
 * playback moves `frame` 30 times a second, and re-rendering the palette,
 * the inspector and the script with it slowed playback to about half speed.
 * Read the frame with `useStore((s) => s.frame)` where it is drawn.
 */
export const useEditor = (): Store => useStore(useShallow((s) => ({ ...s, frame: 0 })));

/**
 * canvasTarget for a component: the same object while what it is made from is the same (the mode, the scene or library
 * doc shown, the frame's size, the library). A panel that reads only the target skips the store's other changes, and a
 * child it is passed to can tell that nothing changed.
 */
/** The frame the open video is drawn on and its rate, or the project's frame for new videos when none is open. */
export const frameOf = (s: Pick<Store, 'doc'>): { w: number; h: number; fps: number } => {
  const f = projectConfig().frame;
  return { w: s.doc.lesson?.width ?? f?.width ?? 1920, h: s.doc.lesson?.height ?? f?.height ?? 1080, fps: s.doc.lesson?.fps ?? f?.fps ?? 30 };
};
export const useFrame = () => useStore(useShallow(frameOf));

export const useCanvasTarget = (): CanvasTarget | null => {
  const from = useStore(useShallow((s) => [s.mode, s.sceneId, currentScene(s), s.doc.lesson?.width, s.doc.lesson?.height, currentLibDoc(s), s.doc.library]));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => canvasTarget(useStore.getState()), from);
};

// Parked, the playhead sits where the cue's changes have finished. An edit there (a first drag at the cue, a stat
// change, an undo) can lengthen or shorten that, so the playhead follows: otherwise a new move is shown at its start.
useStore.subscribe((s, prev) => {
  if (s.doc === prev.doc || s.parked === null || s.parked !== prev.parked) return;
  const t = canvasTarget(s);
  if (!t) {
    // The scene or doc it was parked in went (an undone Make component, open in Components): parked on nothing.
    if (s.mode === 'stage' || s.mode === 'layouts' || s.mode === 'components') useStore.setState({ parked: null });
    return;
  }
  // The cue is gone (renamed, deleted, merged away): the playhead stays where it is, on what is there now.
  if (!t.cueOrder.includes(s.parked)) return void useStore.setState({ parked: null });
  const frame = settleFrame(t, s.parked);
  if (frame !== s.frame) useStore.setState({ frame });
});

// The open scene just left the script (deleted here, or in the file): open the one before it, else the one after.
// Staying on it would show its leftover staging under another scene's name, and edits would go to staging no scene uses.
useStore.subscribe((s, prev) => {
  if (s.doc.script === prev.doc.script || !s.doc.script || !prev.doc.script || !s.sceneId || s.sceneId !== prev.sceneId) return;
  const ids = scenesOf(s.doc.script).map((x) => x.id);
  const was = scenesOf(prev.doc.script).map((x) => x.id);
  const i = was.indexOf(s.sceneId);
  if (ids.includes(s.sceneId) || i < 0 || !ids.length) return;
  const next = [...was.slice(0, i)].reverse().find((id) => ids.includes(id)) ?? was.slice(i + 1).find((id) => ids.includes(id)) ?? ids[0];
  s.setScene(next);
});

/** While above zero, the editor is following the URL (Back, Forward, an edited URL): its moves don't add history. */
let following = 0;
let urlTimer: ReturnType<typeof setTimeout> | null = null;
let urlPush = false;

useStore.subscribe((s, prev) => {
  if (s.home === prev.home && s.lessonId === prev.lessonId && s.mode === prev.mode && s.sceneId === prev.sceneId && s.libSel === prev.libSel && s.trail === prev.trail)
    return;
  // A move made in the editor is a step Back returns from. Loading isn't, and neither is following the URL.
  if (s.ready && !following) urlPush = true;
  // One click often changes several of these (the video, then the mode, then the scene): one history entry.
  urlTimer ??= setTimeout(() => {
    urlTimer = null;
    const push = urlPush;
    urlPush = false;
    writeHash(useStore.getState(), push);
  }, 0);
});

const followUrl = async () => {
  const h = readHash();
  following++;
  try {
    const st = useStore.getState();
    if (!h.lesson) {
      if (!st.home) st.goHome();
      return;
    }
    if (h.lesson !== st.lessonId) {
      // A video made in another tab since this one listed them: listed again before it's called missing.
      let known = st.lessons.some((l) => l.id === h.lesson);
      if (!known) {
        const { lessons } = await api.lessons().catch(() => ({ lessons: st.lessons }));
        useStore.setState({ lessons });
        known = lessons.some((l) => l.id === h.lesson);
      }
      if (!known) {
        // Nothing moved, so the breadcrumbs still lead here; the URL goes back to what is shown.
        st.flash(`No video ${h.lesson} here.`);
        return;
      }
      await st.openLesson(h.lesson);
    }
    if (useStore.getState().home && h.lesson === useStore.getState().lessonId) useStore.setState({ home: false });
    const now = useStore.getState();
    if (h.lesson === now.lessonId) {
      if (h.mode && !MODES_ALL.includes(h.mode as Mode)) now.flash(noSuchMode(h.mode));
      else if (h.mode && h.mode !== now.mode) now.setMode(h.mode as Mode);
      const after = useStore.getState();
      if (h.scene && (after.mode === 'layouts' || after.mode === 'components')) {
        const kind = after.mode === 'layouts' ? 'layout' : 'component';
        if (after.doc.library[after.mode][h.scene] && after.libSel[kind] !== h.scene) after.setLib(kind, h.scene);
      } else if (h.scene && h.scene !== after.sceneId && after.doc.lesson?.scenes[h.scene]) after.setScene(h.scene);
    }
    // Back or Forward to an entry brings its breadcrumbs. A URL typed or followed has none: it isn't down
    // into an instance, so the trail's library steps no longer lead here.
    const cur = useStore.getState();
    const url = urlFor(cur);
    const kept = (history.state as { trail?: Crumb[] } | null)?.trail;
    if (kept && url && isShown(url)) useStore.setState({ trail: kept });
    else if (cur.trail.some((c) => c.lib)) useStore.setState({ trail: cur.trail.filter((c) => !c.lib) });
  } finally {
    following--;
    // Whatever didn't happen (a video switch declined, an unknown id): the URL goes back to what is shown.
    writeHash(useStore.getState());
  }
};

// Back, Forward, editing the URL (#E12/stage/opening) or following a link to it move the editor there.
// One move can fire both events.
const onUrl = () => {
  if (location.href === followed) return;
  followed = location.href;
  void followUrl();
};
window.addEventListener('popstate', onUrl);
window.addEventListener('hashchange', onUrl);

/**
 * Where the playhead was, for a reload of this tab to come back to: parked on the same cue (or in base mode), so the
 * next edit lands where the last one did and not, unseen, in the base.
 */
const PLAYHEAD = 'vo-studio.playhead';
const keepPlayhead = () => {
  const s = useStore.getState();
  if (!s.lessonId) return;
  try {
    sessionStorage.setItem(PLAYHEAD, JSON.stringify({ lesson: s.lessonId, mode: s.mode, on: hashTarget(s), frame: s.frame, parked: s.parked, baseEdit: s.baseEdit }));
  } catch {
    /* storage can be off; the reload starts at the beginning, as before */
  }
};
function restorePlayhead() {
  try {
    const raw = sessionStorage.getItem(PLAYHEAD);
    sessionStorage.removeItem(PLAYHEAD);
    if (!raw) return;
    const p = JSON.parse(raw) as { lesson: string; mode: Mode; on: string | null; frame: number; parked: string | null; baseEdit: boolean };
    const s = useStore.getState();
    const t = canvasTarget(s);
    if (!t || p.lesson !== s.lessonId || p.mode !== s.mode || p.on !== hashTarget(s)) return;
    if (p.parked !== null && !t.cueOrder.includes(p.parked)) return;
    useStore.setState({ frame: p.frame, parked: p.parked, baseEdit: p.baseEdit });
    if (p.parked) s.flash(`Back where you were: parked on @${p.parked}.`);
    else if (p.baseEdit) s.flash('Back where you were: editing the base.');
  } catch {
    /* nothing kept, or not readable: start at the beginning */
  }
}

// A hot reload of this module (while the editor's own code is being edited) would
// drop unsaved edits; save them first.
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    keepPlayhead();
    void useStore.getState().saveNow();
  });
/** Edits wait for the save timer, or for a failed save's retry: none is on its way. */
const waiting = () => {
  const { save } = useStore.getState();
  return save === 'dirty' || save === 'error';
};
/**
 * Leaving with edits that wait: they go now, while the browser asks whether to leave (App's beforeunload), not at
 * pagehide. A save past 64 KB (a script edit, from about 14 scenes) has no keepalive, so one sent as the page closes
 * may not arrive; one sent before "Leave anyway" is already there. It goes as one on pagehide does, beside the library
 * docs rather than after their answers, which can't come back while the browser asks. An edit made while a save is on
 * its way waits for that save's answer (settle) and doesn't go then: after "Leave anyway", only if the answer comes back
 * before the page is gone.
 */
window.addEventListener('beforeunload', () => {
  if (!waiting()) return;
  // Read as the save starts (doFlush, up to its first await), so a Stay leaves later saves as they were.
  leaving = true;
  try {
    void useStore.getState().saveNow();
  } finally {
    leaving = false;
  }
});
// Hidden (another tab, the window minimised, a tab the browser may discard without asking): what waits goes now, or
// once a save on its way has its answer.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && waiting()) void useStore.getState().saveNow();
});
window.addEventListener('pagehide', () => {
  leaving = true;
  keepPlayhead();
  void useStore.getState().saveNow();
  const id = useStore.getState().lessonId;
  if (id) channel?.postMessage({ type: 'gone', lesson: id, tab: TAB });
});
// Back from the browser's back-forward cache: saves go as usual again.
window.addEventListener('pageshow', () => void (leaving = false));

/* ------------------------------------------------------------- selectors */

export const currentScene = (s: Store): SceneDoc | null =>
  s.doc.lesson && s.sceneId ? (s.doc.lesson.scenes[s.sceneId] ?? null) : null;

/**
 * The ids a new library doc can't take: every doc here, one deleted here that is still on disk until the save, one
 * deleted this session, and every doc a video places (this one as it stands, saved ones as they were at load), the
 * missing ones included. A scene still pointing at a deleted doc would otherwise draw the new one.
 */
export const takenLibIds = (s: Store): Set<string> => {
  const out = new Set(spokenFor);
  for (const lib of [s.doc.library, saved.library]) for (const id of [...Object.keys(lib.layouts), ...Object.keys(lib.components), ...Object.keys(lib.templates)]) out.add(id);
  const visit = (els: DocElement[]) => els.forEach((e) => e.type === 'instance' && out.add(e.ref));
  for (const sc of Object.values(s.doc.lesson?.scenes ?? {})) visit(sc.elements);
  for (const d of [...Object.values(s.doc.library.layouts), ...Object.values(s.doc.library.components), ...Object.values(s.doc.library.templates)]) visit(d.elements);
  return out;
};

export const currentLibDoc = (s: Store): LibraryDoc | null => {
  if (s.mode === 'layouts') return s.libSel.layout ? (s.doc.library.layouts[s.libSel.layout] ?? null) : null;
  if (s.mode === 'components') return s.libSel.component ? (s.doc.library.components[s.libSel.component] ?? null) : null;
  return null;
};

/** The scene or library doc an undo can be seen to change; Video and the homepage show neither. */
const onScreen = (s: Store): OnScreen => {
  if (s.home || s.mode === 'video') return {};
  if (s.mode === 'layouts' || s.mode === 'components') {
    const d = currentLibDoc(s);
    return { lib: d ? { kind: d.kind, id: d.id } : null };
  }
  return { scene: s.sceneId };
};

/** What the canvas is editing right now. */
export { settleFrame };

export interface CanvasTarget {
  kind: 'scene' | 'library';
  elements: DocElement[];
  size: { w: number; h: number };
  cueOrder: string[];
  cueFrame: (c: CueRef) => number;
  duration: number;
  /** Camera shots (scenes only): their pushes count when parking. */
  camera: CameraShot[];
  library: Library;
  /** Mutates the target's element list inside an edit. */
  mutate: (d: Docs) => DocElement[] | null;
  /** Set by `childTarget`: the name of the library doc whose cues `cueOrder` lists. */
  inside?: string;
  /** The slot fills at the top: a library doc open on its own is drawn with its defaults (LibraryPreview); a scene has none. */
  args?: Record<string, unknown>;
}

export const canvasTarget = (s: Store): CanvasTarget | null => {
  if (s.mode === 'stage') {
    const sc = currentScene(s);
    if (!sc || !s.sceneId || !s.doc.lesson) return null;
    const sceneId = s.sceneId;
    return {
      kind: 'scene',
      ...sceneTarget(sc, s.doc.library),
      size: { w: s.doc.lesson.width, h: s.doc.lesson.height },
      mutate: (d) => d.lesson?.scenes[sceneId]?.elements ?? null,
    };
  }
  const doc = currentLibDoc(s);
  if (!doc) return null;
  const key = doc.kind === 'layout' ? 'layouts' : 'components';
  return {
    kind: 'library',
    elements: doc.elements,
    size: doc.size,
    cueOrder: doc.cues,
    cueFrame: libCueFrame(doc),
    duration: libDuration(doc),
    camera: [],
    library: s.doc.library,
    mutate: (d) => d.library[key][doc.id]?.elements ?? null,
    args: Object.fromEntries(doc.params.filter((p) => p.default !== undefined).map((p) => [p.name, p.default])),
  };
};

/**
 * The target as an element inside an instance sees it, for its cue pickers: an element there is clocked in its doc's
 * cues, so those are the cues it can be timed to, each at the frame it lands on here (instanceCue). Everything else is
 * the canvas's: edits still go through the instance. A path that isn't inside an instance gets `t` back.
 */
export const childTarget = (t: CanvasTarget, path: string): CanvasTarget => {
  const ids = path.split('/');
  if (ids.length < 2) return t;
  let els = t.elements;
  let overrides: Record<string, Partial<DocElement>> | undefined;
  let clock = t.cueFrame;
  let doc: LibraryDoc | undefined;
  for (const id of ids.slice(0, -1)) {
    const found = els.find((e) => e.id === id);
    const el = found && withOverride(found, overrides?.[id]);
    doc = el?.type === 'instance' ? findLibraryDoc(t.library, el.ref) : undefined;
    if (!el || el.type !== 'instance' || !doc) return t;
    clock = instanceCue(el, doc.cues, el.enter ? clock(el.enter.cue) + (el.enter.delay ?? 0) : clock(null), clock);
    els = doc.elements;
    overrides = el.overrides;
  }
  return doc ? { ...t, cueOrder: doc.cues, cueFrame: clock, inside: doc.name } : t;
};

/**
 * The cue edits record at, unless editing base: the one parked on (another on its word is a cue of its own), else the
 * last cue at or before the playhead. At the scene's start, parked nowhere, none: a cue on the first word is at frame 0
 * too, and is parked on to edit there.
 */
export const activeCue = (s: Store, t: CanvasTarget | null): string | null => {
  if (!t || s.baseEdit) return null;
  if (s.parked !== null && t.cueOrder.includes(s.parked)) return s.parked;
  if (s.frame === 0) return null;
  let cue: string | null = null;
  for (const c of t.cueOrder) if (t.cueFrame(c) <= s.frame) cue = c;
  return cue;
};

/** Equal as saved: it stops at shared parts (immer keeps what an edit didn't touch), so it reads only what was re-made. */
export const sameDoc = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((x, i) => sameDoc(x, (b as unknown[])[i]));
  const keys = (o: object) => Object.entries(o).filter(([, v]) => v !== undefined);
  const ka = keys(a);
  const kb = new Map(keys(b));
  return ka.length === kb.size && ka.every(([k, v]) => kb.has(k) && sameDoc(v, kb.get(k)));
};

/** What an asset pick fills is still on the canvas: the element and its part, the instance and its slot. */
const pickLive = (ct: NonNullable<AssetPick>, t: CanvasTarget | null): boolean => {
  const el = t && resolvePath(t.elements, ct.path, t.library);
  if (!el) return false;
  if (ct.kind === 'arg') return el.type === 'instance' && !!findLibraryDoc(t.library, el.ref)?.params.some((p) => p.name === ct.param);
  if (ct.kind === 'part') return !!elementDef(el.type)?.picks?.targets(el, el).some((x) => x.key === ct.key);
  return true;
};

/**
 * The plugins' manifests (an asset library's index under `public/`), fetched and handed to each loader, so the stage can
 * draw what the project already has. One that isn't there yet is skipped.
 */
export const loadManifests = async (): Promise<void> => {
  await Promise.all(
    manifestDefs().map(async (m) => {
      try {
        const r = await fetch(`/${m.path}`, { cache: 'no-store' });
        if (r.ok) m.load(await r.json());
      } catch {
        // No manifest yet: nothing of that library is in the project.
      }
    }),
  );
};

/** Where an edit lands: the mode, the scene or library doc, and the cue it records at (none: base). */
const editPoint = (s: Store) => `${s.mode}:${currentLibDoc(s)?.id ?? s.sceneId}@${activeCue(s, canvasTarget(s)) ?? ''}`;

