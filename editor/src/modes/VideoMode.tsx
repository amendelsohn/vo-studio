import { Player, Thumbnail, type PlayerRef } from '@remotion/player';
import { createPortal } from 'react-dom';
import React, { startTransition, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DocVideo, clipStarts, flowOf, masterSize, transitionInto, videoDuration } from '../../../src/doc/DocVideo';
import { clipDef, clipDefs, projectConfig } from '../../../src/plugin/registry';
import { lessonOfComp, sceneComp, videoComp } from '../../../src/doc/comp-id';
import { clipDuration, clipId, clipRef, outroRef } from '../../../src/doc/flow';
import type { LessonDoc } from '../../../src/doc/types';

/**
 * The outro's row in a video: the clip it ends on, or, while it has none, the one it would (the project's, else the
 * first a plugin registered), so the row's tick puts it in. Null in a project with no coded clips at all.
 */
export const outroRow = (lesson: LessonDoc): string | null => {
  const id = lesson.video.outro ?? projectConfig().outro ?? clipDefs()[0]?.id;
  return outroRef(lesson) ?? (id ? clipRef(id) : null);
};
import { DocScene } from '../../../src/doc/DocScene';
import type { Library, SceneDoc, Transition, TransitionKind, VideoClip } from '../../../src/doc/types';
import { ApiError, api, waitForJob, type Job } from '../api';
import { askConfirm } from '../dialog';
import { useEditor, hasConflict, useFrame, useStore } from '../store';
import { newId } from '../doc-ops';
import { Field, Num, Select, plural, tc, useColumns } from '../ui';

/**
 * Video: the whole video as one cut. Scenes play in script order with a
 * transition at every seam; coded clips a plugin registered (an outro, a cold open) can join
 * the flow. Render the 1080p preview or the 1440p master from here, or export
 * the storyboard for review.
 */

const KINDS: TransitionKind[] = ['cut', 'dip', 'fade', 'slide', 'wipe', 'flip'];

/** Jobs this tab is following, so coming back to Video doesn't poll the same one twice. */
const watching = new Map<string, Promise<Job>>();
const watch = (id: string): Promise<Job> => {
  let p = watching.get(id);
  if (!p) {
    p = waitForJob(id, (j) => useStore.getState().trackJob(j)).finally(() => watching.delete(id));
    watching.set(id, p);
  }
  return p;
};

/** What a seam's chip says: its kind, and its length when it has one ("fade 12", "slide ← 15", "cut"). */
const ARROW: Record<NonNullable<Transition['direction']>, string> = { 'from-left': '→', 'from-right': '←', 'from-top': '↓', 'from-bottom': '↑' };
export const seamText = (t: Transition) =>
  t.kind === 'cut' ? 'cut' : `${t.kind}${t.kind === 'slide' || t.kind === 'wipe' || t.kind === 'flip' ? ` ${ARROW[t.direction ?? 'from-right']}` : ''} ${t.dur}`;

/**
 * The seam between two clips: a chip naming it (its kind and length, ringed when set by hand, amber when it plays
 * shorter or as a cut), which opens its controls in a popover. The controls stood in every seam's column before, a
 * select, a number and a reset button between each pair of stills; most seams are the default and never touched.
 * `field` is the one changed; none for reset.
 */
const SeamChip: React.FC<{
  t: Transition;
  custom: boolean;
  from: string;
  to: string;
  clamped: number | null;
  cutWhy: string | null;
  onChange: (t: Transition | undefined, field?: 'kind' | 'dur' | 'direction') => void;
}> = ({ t, custom, from, to, clamped, cutWhy, onChange }) => {
  const [at, setAt] = useState<{ x: number; y: number; up: boolean } | null>(null);
  const chip = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const warn = cutWhy ?? (clamped !== null ? `It plays ${clamped}f, not ${t.dur}f: a scene beside it is too short for all of it` : null);
  useEffect(() => {
    if (!at) return;
    const close = (e: Event) => {
      if (e.type === 'keydown' && (e as KeyboardEvent).key !== 'Escape') return;
      if (e.type === 'pointerdown' && (pop.current?.contains(e.target as Node) || chip.current?.contains(e.target as Node))) return;
      // Escape closes the popover, not whatever is under it.
      if (e.type === 'keydown') e.stopPropagation();
      setAt(null);
    };
    // Scrolled under it, the strip would leave it pointing at nothing.
    const scrolled = (e: Event) => !pop.current?.contains(e.target as Node) && setAt(null);
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', close, true);
    window.addEventListener('scroll', scrolled, true);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', close, true);
      window.removeEventListener('scroll', scrolled, true);
    };
  }, [at]);
  return (
    <>
      <button
        ref={chip}
        className={`seam-chip${custom ? ' custom' : ''}${warn ? ' warn' : ''}${at ? ' open' : ''}`}
        aria-expanded={!!at}
        aria-haspopup="dialog"
        title={`The seam from ${from} into ${to}: ${seamText(t)}${t.kind === 'cut' ? '' : ' frames'}${custom ? ', set by hand' : ", the video's default"}${warn ? `. ${warn}` : ''}. Click to change it.`}
        onClick={() => {
          if (at) return setAt(null);
          const r = chip.current!.getBoundingClientRect();
          // The strip sits along the foot of the window: the popover opens upwards unless there is room under the chip.
          const up = window.innerHeight - r.bottom < 260;
          setAt({ x: Math.min(r.left + r.width / 2, window.innerWidth - 130), y: up ? window.innerHeight - r.top + 6 : r.bottom + 6, up });
        }}
      >
        {seamText(t)}
        {warn && <span className="seam-warn">!</span>}
      </button>
      {at &&
        createPortal(
          <div ref={pop} className="seam-pop" role="dialog" aria-label={`Seam into ${to}`} style={{ left: Math.max(130, at.x), ...(at.up ? { bottom: at.y } : { top: at.y }) }}>
            <div className="seam-pop-title">
              {from} <span className="hint">into</span> {to}
            </div>
            <Field label="Kind">
              <Select value={t.kind} options={KINDS} onChange={(kind) => onChange({ ...t, kind }, 'kind')} />
            </Field>
            {t.kind !== 'cut' && (
              <Field label="Frames">
                <Num int value={t.dur} min={2} onChange={(dur) => onChange({ ...t, dur }, 'dur')} />
              </Field>
            )}
            {(t.kind === 'slide' || t.kind === 'wipe' || t.kind === 'flip') && (
              <Field label="Direction">
                <Select value={t.direction ?? 'from-right'} options={['from-left', 'from-right', 'from-top', 'from-bottom'] as const} onChange={(direction) => onChange({ ...t, direction }, 'direction')} />
              </Field>
            )}
            {warn && <div className="hint seam-pop-warn">{warn}</div>}
            <div className="row">
              <span className="hint">{custom ? 'Set by hand' : "The video's default"}</span>
              <span className="spacer" />
              {custom && (
                <button className="small ghost" onClick={() => onChange(undefined)} title="Go back to the video's default seam (Seams, on the right)">
                  Reset to default
                </button>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};

/** The playhead's time. Its own component: the frame changes every frame of playback, and nothing else here does. */
const Now: React.FC<{ player: React.RefObject<PlayerRef | null>; fps: number }> = ({ player, fps }) => {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    const p = player.current;
    if (!p) return;
    const f = (e: { detail: { frame: number } }) => setFrame(e.detail.frame);
    // Where it opened (initialFrame), before any frame update.
    setFrame(p.getCurrentFrame());
    p.addEventListener('frameupdate', f);
    return () => p.removeEventListener('frameupdate', f);
  }, [player]);
  return <>{tc(frame, fps)}</>;
};

/**
 * A clip's thumb box, its still drawn once the strip shows it (or nearly) after Video has painted. Each still is a render
 * of its scene, about 12 ms, and all of them in the commit that opened Video held the switch a third of a second on a
 * 24-scene video. Until then the box is empty, black and the same size.
 */
export const Still: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || shown) return;
    // A transition: drawn between frames, a scrub or a click on the strip goes first.
    const show = () => startTransition(() => setShown(true));
    if (typeof IntersectionObserver === 'undefined') {
      const id = requestAnimationFrame(show);
      return () => cancelAnimationFrame(id);
    }
    // Its first answer comes after the frame the box was drawn in has painted.
    const io = new IntersectionObserver((seen) => void (seen.some((e) => e.isIntersecting) && show()), { root: el.closest('.flow'), rootMargin: '0px 200px' });
    io.observe(el);
    return () => io.disconnect();
  }, [shown]);
  return (
    <div ref={ref} className="thumb">
      {shown && children}
    </div>
  );
};

/**
 * The clip strip's ref: a plain mouse wheel scrolls it sideways, as Shift+wheel does, since it has nothing to scroll
 * down. A trackpad's sideways swipe, Shift and Ctrl (zoom) keep what the browser does.
 */
export const wheelSideways = (el: HTMLElement | null) => {
  if (!el) return;
  const on = (e: WheelEvent) => {
    if (e.shiftKey || e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY) || el.scrollWidth <= el.clientWidth) return;
    // At the end it is turned towards, the wheel goes on to scroll the page.
    if (e.deltaY < 0 ? el.scrollLeft <= 0 : el.scrollLeft >= el.scrollWidth - el.clientWidth - 1) return;
    e.preventDefault();
    el.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1);
  };
  el.addEventListener('wheel', on, { passive: false });
  return () => el.removeEventListener('wheel', on);
};

/** A scene's still in the clip strip. Memo: an edit to another scene, or to the video's running order, keeps its props. */
const SceneThumb = React.memo(function SceneThumb({ sc, library }: { sc: SceneDoc; library: Library }) {
  const frame = useFrame();
  return (
    <Thumbnail
      component={DocScene as unknown as React.FC<Record<string, unknown>>}
      inputProps={{ scene: sc, library, stage: { w: frame.w, h: frame.h } }}
      compositionWidth={frame.w}
      compositionHeight={frame.h}
      durationInFrames={sc.timing.end}
      frameToDisplay={Math.floor(sc.timing.end * 0.7)}
      fps={frame.fps}
      style={{ width: '100%', height: '100%' }}
    />
  );
});

/** A coded clip's still (an outro, a cold open), taken where a scene's is: 70% in. */
const CodedThumb = React.memo(function CodedThumb({ id }: { id: string }) {
  const C = clipDef(id)?.component;
  const dur = clipDef(id)?.durationInFrames ?? 150;
  const frame = useFrame();
  if (!C) return null;
  return (
    <Thumbnail
      component={C as unknown as React.FC<Record<string, unknown>>}
      inputProps={{}}
      compositionWidth={frame.w}
      compositionHeight={frame.h}
      durationInFrames={dur}
      frameToDisplay={Math.floor(dur * 0.7)}
      fps={frame.fps}
      style={{ width: '100%', height: '100%' }}
    />
  );
});

/** What a clip row does, the same functions for the life of Video: each reads the store as it is when called. */
type RowActions = {
  /** A clip clicked: its scene made current (`scene`), the playhead put where it starts (`frame`). */
  pick: (ref: string, scene: boolean, frame: number | null) => void;
  toggle: (ref: string) => void;
  seam: (ref: string, t: Transition | undefined, insert?: string, field?: string) => void;
  remove: (insert: string) => void;
};

/**
 * A clip in the strip, with the seam column before it. Memo, its props worked out by the strip: an edit to another
 * scene, a save's status or a job's progress re-renders Video, and leaves the rows whose props are the same as they
 * were. No hooks, so a test can call it as a function.
 */
export const ClipRow = React.memo(function ClipRow(p: {
  rowRef: string;
  insert?: string;
  /** The first row: no seam column before it. */
  first: boolean;
  inVideo: boolean;
  /** The seam into it as set (its own, or the video's default); null when none leads into it (left out, or first). */
  seam: Transition | null;
  /** The seam is set by hand, not the default. */
  custom: boolean;
  from: string;
  /** The seam's length as it plays, when shorter than it is set; null when not. */
  clamped: number | null;
  /** Why a seam set to a transition plays as a cut; null when it doesn't. */
  cutWhy: string | null;
  sc?: SceneDoc;
  library: Library;
  title: string;
  /** Where an insert whose scene is left out plays now. */
  moved: string | null;
  active: boolean;
  /** The playhead is in it. */
  playing?: boolean;
  /** Where it starts and how long it runs, or why it doesn't play. */
  when: string;
  /** Where a click puts the playhead; null when it isn't in the video. */
  seekTo: number | null;
  actions: RowActions;
}) {
  const { rowRef, insert, inVideo, seam, sc, actions } = p;
  // A coded clip that is no insert is the video's outro.
  const isOutro = clipId(rowRef) !== null && !insert;
  const isInsert = !!insert;
  return (
    <>
      {/* A row with no seam into it (left out, or first in the video) keeps the seam's column, empty, so ticking
          or unticking "in" doesn't move its box or the ones after it. The first row never has one. */}
      {!p.first && !seam && (
        <div className="seam" title={inVideo ? 'It plays first, so no seam leads into it' : 'Left out of the video, so no seam leads into it'}>
          <div className="hint seam-none">{inVideo ? 'first' : 'out'}</div>
        </div>
      )}
      {seam && (
        <div className="seam">
          <SeamChip t={seam} custom={p.custom} from={p.from} to={p.title} clamped={p.clamped} cutWhy={p.cutWhy} onChange={(t, field) => actions.seam(rowRef, t, insert, field)} />
        </div>
      )}
      <div
        className={`clip${inVideo ? '' : ' out'}${p.active ? ' active' : ''}${p.playing ? ' playing' : ''}`}
        // A scene clicked is the one Render scene renders, as opening it in another mode makes it.
        onClick={() => actions.pick(rowRef, !!sc, p.seekTo)}
        title={isOutro ? 'The outro: the clip the video ends on' : sc ? 'Click to jump here; Render scene renders it' : 'Click to jump here'}
      >
        <Still>
          {sc && sc.timing.end > 0 && <SceneThumb sc={sc} library={p.library} />}
          {(isOutro || isInsert) && (clipDef(rowRef.slice(5)) ? <CodedThumb id={rowRef.slice(5)} /> : <div className="hint" style={{ padding: 8 }}>{rowRef}</div>)}
        </Still>
        <div style={{ fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.title}</div>
        {p.moved && <div className="hint" title={p.moved} style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.moved}</div>}
        <div className="row hint" style={{ flexWrap: 'nowrap' }}>
          <span>{p.when}</span>
          <span className="spacer" />
          {isInsert ? (
            <button
              className="small ghost danger"
              title="Remove this insert"
              onClick={(e) => {
                e.stopPropagation();
                actions.remove(insert);
              }}
            >
              ✕
            </button>
          ) : (
            <label className="row" style={{ gap: 3 }} onClick={(e) => e.stopPropagation()} title={isOutro ? 'End the video on this clip' : 'Leave this scene out of the video (it stays in the script)'}>
              <input
                type="checkbox"
                checked={inVideo}
                onChange={() => actions.toggle(rowRef)}
              />
              in
            </label>
          )}
        </div>
      </div>
    </>
  );
});

/** A clip's place in a list of clips: an insert by its id (an insert's ref is its coded clip's, and may repeat), else its ref. */
const clipKey = (c: { ref: string; insert?: string }) => (c.insert ? `+${c.insert}` : c.ref);
/**
 * Clip rows drawn in the commit that opens Video: more than a 4K screen's strip shows (a row is about 275 px), so the
 * strip has its height and nothing in view moves. A longer video's other rows follow once Video has painted.
 */
const FIRST_ROWS = 12;

export const VideoMode: React.FC = () => {
  const cols = useColumns('video', { left: false });
  const s = useEditor();
  const lesson = s.doc.lesson;
  const player = useRef<PlayerRef>(null);
  // What the last export wrote, linked: a flash alone left no way to fetch a file over the network.
  const [exported, setExported] = useState<{ lesson: string; files: { file: string; url: string | null }[] } | null>(null);
  const actions = useMemo<RowActions>(
    () => ({
      pick: (ref, scene, frame) => {
        if (scene && ref !== useStore.getState().sceneId) useStore.getState().setScene(ref);
        if (frame !== null) player.current?.seekTo(frame);
      },
      toggle: (ref) => {
        useStore.getState().edit((d) => {
          const v = d.lesson!.video;
          if (clipId(ref) !== null) v.outro = v.outro ? null : clipId(ref);
          else v.exclude = v.exclude.includes(ref) ? v.exclude.filter((x) => x !== ref) : [...v.exclude, ref];
        });
        // The running order changed under the playhead: put it on the scene just toggled (or the one now in its place).
        setTimeout(() => {
          const l = useStore.getState().doc.lesson;
          if (!l) return;
          const order = [...l.order, ...(outroRow(l) ? [outroRow(l)!] : [])];
          const from = order.indexOf(ref);
          const st = clipStarts(l);
          const hit = order.slice(Math.max(0, from)).map((r) => st.find((x) => x.clip.ref === r && !x.clip.insert)).find(Boolean);
          if (hit) player.current?.seekTo(hit.start + (hit.transition?.dur ?? 0));
        }, 0);
      },
      // A seam's field typed or stepped in a burst is one undo step, as the video defaults below are; each seam's and field's its own.
      seam: (ref, t, insert, field) =>
        useStore.getState().edit((d) => {
          const v = d.lesson!.video;
          if (insert) {
            const x = v.inserts.find((i) => i.id === insert);
            if (x) t ? (x.transition = t) : delete x.transition;
          } else if (t) v.transitions[ref] = t;
          else delete v.transitions[ref];
        }, field && `seam-${insert ?? ref}-${field}`),
      remove: (insert) => useStore.getState().edit((d) => void (d.lesson!.video.inserts = d.lesson!.video.inserts.filter((x) => x.id !== insert))),
    }),
    [],
  );
  // A new object would re-render the whole video on any change here (a job's progress, a seam typed).
  const inputProps = useMemo(() => ({ lesson, library: s.doc.library }), [lesson, s.doc.library]);
  // What "+ Insert" adds, and before which scene ('end': after the last). Here, above the early return: hooks run every render.
  const [insertPick, setInsertRef] = useState('');
  const [insertAt, setInsertAt] = useState<string | null>(null);
  // Saving before a render starts; the render itself is busy while its job runs (s.jobs), whichever mode is open.
  const [starting, setStarting] = useState(false);
  // The rows past FIRST_ROWS come in a transition after Video's first paint, not in the commit that opens it: about 25
  // DOM nodes a clip, a third of the switch at 30 scenes. With no frames to wait for (a server render), all at once.
  const [allRows, setAllRows] = useState(() => typeof requestAnimationFrame !== 'function');
  useEffect(() => {
    if (allRows) return;
    const id = requestAnimationFrame(() => startTransition(() => setAllRows(true)));
    return () => cancelAnimationFrame(id);
  }, [allRows]);

  // Renders still running from before a reload, or from another tab, show and keep the buttons busy; this video's
  // finished ones since the server started show too, newest on top, so a reload doesn't lose the link to what was made.
  const lessonKey = lesson?.id;
  useEffect(() => {
    api
      .jobs()
      .then(({ jobs }) => {
        const known = new Set(useStore.getState().jobs.map((j) => j.id));
        const mine = (j: Job) => {
          if (!lessonKey) return false;
          if (j.label === `Storyboard ${lessonKey}`) return true;
          // A render is the video's whose prefix is the longest its composition starts with: Ed-T1-L2-opening is
          // T1-L2's, not T1's.
          const ids = [lessonKey, ...useStore.getState().lessons.map((l) => l.id)];
          return j.label.startsWith('Render ') && lessonOfComp(j.label.slice('Render '.length), ids) === lessonKey;
        };
        for (const j of [...jobs].sort((a, b) => a.started - b.started)) {
          if (j.kind === 'align' || known.has(j.id) || (j.status !== 'running' && !mine(j))) continue;
          useStore.getState().trackJob(j);
          if (j.status === 'running') void watch(j.id).catch(() => undefined);
        }
      })
      .catch(() => undefined);
  }, [lessonKey]);

  // Nothing in the cut: no Player (a video of no frames isn't one), and the video's renders are off, saying why.
  const empty = !!lesson && !clipStarts(lesson).length;
  // Leaving the video (another mode, another video, none open, nothing left in the cut), it stops. Remotion suspends a
  // Player's AudioContext only on a pause: one taken away playing left its context running, and the audio scheduled on
  // it sounding. A layout effect, so the pause comes in the commit that takes the Player away.
  useLayoutEffect(() => {
    const p = player.current;
    return () => {
      if (p?.isPlaying()) p.pause();
    };
  }, [lessonKey, empty]);

  // Space and Home, from App's keys: the player's own Space is off, so a click on it doesn't leave two listening.
  useEffect(() => {
    const toggle = () => player.current?.toggle();
    const start = () => player.current?.seekTo(0);
    window.addEventListener('vo-studio:toggle-play', toggle);
    window.addEventListener('vo-studio:to-start', start);
    return () => {
      window.removeEventListener('vo-studio:toggle-play', toggle);
      window.removeEventListener('vo-studio:to-start', start);
    };
  }, []);

  // The clip the playhead is in, lit in the strip and kept in view. Set only when it changes, not on every frame.
  const startsRef = useRef<ReturnType<typeof clipStarts>>([]);
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  useEffect(() => {
    const p = player.current;
    if (!p) return;
    const f = (e: { detail: { frame: number } }) => {
      // Over a transition, the clip coming in.
      const hit = startsRef.current.findLast((x) => x.start <= e.detail.frame);
      setPlayingKey(hit ? clipKey(hit.clip) : null);
    };
    f({ detail: { frame: p.getCurrentFrame() } });
    p.addEventListener('frameupdate', f);
    return () => p.removeEventListener('frameupdate', f);
  }, [lessonKey, empty]);
  useEffect(() => {
    // Again once every row is drawn: opened on a clip past the first rows, it wasn't there yet.
    if (playingKey) document.querySelector('.flow .clip.playing')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [playingKey, allRows]);

  if (!lesson) return <div className="empty">Open a video.</div>;
  const flow = flowOf(lesson);
  const clipTitle = (ref: string) => lesson.scenes[ref]?.title ?? clipDef(ref.slice(5))?.label ?? ref;
  const OUTRO_REF = outroRow(lesson);
  const insertable = clipDefs().filter((c) => c.id !== lesson.video.outro);
  const insertRef = insertable.some((c) => c.id === insertPick) ? insertPick : (insertable[0]?.id ?? '');
  /** Why a seam set to a transition plays as a cut (transitionInto's clamp leaves it under 2 frames). */
  const cutWhy = (fl: VideoClip[], i: number) => {
    const prev = fl[i - 1];
    if (!prev.ref.startsWith('comp:') && Math.round(lesson.scenes[prev.ref]?.tail ?? 30) < 2) return `cut: ${clipTitle(prev.ref)}'s tail is too short`;
    return `cut: ${clipTitle((clipDuration(lesson, prev) < 3 ? prev : fl[i]).ref)} is too short`;
  };
  const total = videoDuration(lesson);
  const starts = clipStarts(lesson);
  startsRef.current = starts;
  const excluded = new Set(lesson.video.exclude ?? []);
  /** Every scene in script order (in or out of the video), coded inserts where they sit, then the outro. */
  const inserts = lesson.video.inserts ?? [];
  const sceneIds = lesson.order.filter((id) => lesson.scenes[id]);
  const emptyWhy = `Nothing is in the video: ${sceneIds.length ? 'every scene is left out' : 'the script has no scenes'} and it has no outro.`;
  const insertRows = (at: string) => inserts.filter((x) => x.before === at).map((x) => ({ ref: x.ref, insert: x.id }));
  // Inserts before a scene the script no longer has: not in the video, listed last so they can be removed.
  const orphans = inserts.filter((x) => x.before !== 'end' && !sceneIds.includes(x.before));
  const rows: { ref: string; insert?: string; orphan?: string }[] = [
    ...sceneIds.flatMap((ref) => [...insertRows(ref), { ref }]),
    ...insertRows('end'),
    ...(OUTRO_REF ? [{ ref: OUTRO_REF }] : []),
    ...orphans.map((x) => ({ ref: x.ref, insert: x.id, orphan: x.before })),
  ];
  // The picked place, while it is still a scene of this video; else the first scene (a video switch, a scene removed).
  const at = insertAt === 'end' || (insertAt && sceneIds.includes(insertAt)) ? insertAt : (sceneIds[0] ?? 'end');
  // Each clip's place in the running order and its start, found once for the strip rather than searched for per row.
  const flowAt = new Map<string, number>();
  flow.forEach((c, i) => flowAt.has(clipKey(c)) || flowAt.set(clipKey(c), i));
  const startOf = new Map<string, (typeof starts)[number]>();
  for (const x of starts) if (!startOf.has(clipKey(x.clip))) startOf.set(clipKey(x.clip), x);
  const insertOf = new Map<string, (typeof inserts)[number]>();
  for (const x of inserts) if (!insertOf.has(x.id)) insertOf.set(x.id, x);

  // It opens on the scene picked in the other modes, past its seam and the fade up from black, not on black at 0:00.
  const picked = s.sceneId ? startOf.get(s.sceneId) : undefined;
  const opening = Math.max(0, Math.min(total - 1, Math.max(lesson.video.endsFade, picked ? picked.start + (picked.transition?.dur ?? 0) : 0)));

  const busy = starting || s.jobs.some((j) => j.kind !== 'align' && j.status === 'running');
  /** null: not started (a confirm declined). */
  const run = async (start: () => Promise<Job | null>) => {
    setStarting(true);
    let job: Job | null;
    try {
      await s.saveNow();
      if (hasConflict(useStore.getState().conflict)) throw new Error('Resolve the save conflict first (top bar).');
      job = await start();
      if (!job) return;
      s.trackJob(job);
    } catch (e) {
      return s.flash((e as Error).message);
    } finally {
      setStarting(false);
    }
    try {
      const done = await watch(job.id);
      const warned = done.warnings?.length ? ` with ${plural(done.warnings.length, 'warning')} (in Jobs)` : '';
      // A link in Jobs, not a pop-up: a window opened this long after the click is blocked, or replaces the editor's tab.
      if (done.status === 'done') useStore.getState().flash(`${done.label} is done${warned}: open it from Jobs below.`);
      const why = done.error?.split('\n')[0] ?? '';
      if (done.status === 'error') useStore.getState().flash(`${done.label} failed: ${why.length > 300 ? `${why.slice(0, 300)}…` : why}`);
    } catch (e) {
      useStore.getState().flash(`${job.label}: ${(e as Error).message}`);
    }
  };
  // The publish render: what it would go out with (a scene left out, no take, the outro off, the check's warnings) is asked about once.
  const master = async (): Promise<Job | null> => {
    const comp = videoComp(lesson.id, true);
    try {
      return await api.render(comp);
    } catch (e) {
      const checks = e instanceof ApiError && Array.isArray(e.body.checks) ? (e.body.checks as string[]) : null;
      if (!checks) throw e;
      const ok = await askConfirm('Render anyway?', {
        message: (
          <>
            The 1440p master is the publish render, and this one would go out with:
            <ul>
              {checks.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </>
        ),
        ok: 'Render anyway',
      });
      return ok ? api.render(comp, true) : null;
    }
  };

  return (
    <div className={`workspace${cols.className}`} style={cols.style}>
      <div className="center">
        <div className="stagewrap" style={{ flexDirection: 'column' }}>
          <div style={{ width: '100%', maxWidth: 'calc((100vh - 360px) * 16 / 9)' }}>
            {empty ? (
              <div
                className="empty"
                style={{ width: '100%', aspectRatio: '16/9', boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px dashed var(--line-2)' }}
              >
                {emptyWhy} {sceneIds.length ? 'Tick “in” on a scene below to put it back.' : 'Add a scene in Script.'}
              </div>
            ) : (
              <Player
                ref={player}
                component={DocVideo as unknown as React.FC<Record<string, unknown>>}
                inputProps={inputProps}
                durationInFrames={total}
                initialFrame={opening}
                compositionWidth={lesson.width}
                compositionHeight={lesson.height}
                fps={lesson.fps}
                controls
                renderPlayPauseButton={({ playing }) => (
                  <span className="vplay" aria-hidden="true">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                      <path d={playing ? 'M6 4h4v16H6zM14 4h4v16h-4z' : 'M7 4l13 8-13 8z'} />
                    </svg>
                  </span>
                )}
                spaceKeyToPlayOrPause={false}
                style={{ width: '100%', aspectRatio: '16/9' }}
                acknowledgeRemotionLicense
              />
            )}
          </div>
        </div>
        <div className="toolbar">
          <b>
            {lesson.id} {lesson.title}
          </b>
          <span className="hint">
            {empty ? (
              'nothing in the video'
            ) : (
              <>
                {tc(total, lesson.fps)} · {plural(flow.length, 'clip')} · now <Now player={player} fps={lesson.fps} />
              </>
            )}
          </span>
          <span className="spacer" />
          {/* One phrase: Insert [clip] before [scene] [+]. Only where the project has coded clips to insert. */}
          <span className="insert-group" style={insertable.length ? undefined : { display: 'none' }}>
            Insert
            <select className="pill clip-pick" value={insertRef} onChange={(e) => setInsertRef(e.target.value)} title="A coded clip to insert. Scenes play in script order: reorder them in Script." aria-label="Coded clip">
              {insertable.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
            before
            <select className="pill" value={at} onChange={(e) => setInsertAt(e.target.value)} aria-label="Where the clip goes" title="The scene the clip plays before">
              {sceneIds.map((id) => (
                <option key={id} value={id}>
                  {lesson.scenes[id]?.title ?? id}
                </option>
              ))}
              {/* After the last scene: before the outro, where the video has one. */}
              <option value="end">{lesson.video.outro ? 'the outro' : 'the end'}</option>
            </select>
            <button
              className="small icon-add"
              aria-label="Insert"
              title="Insert the clip there"
              onClick={() =>
                s.edit((d) => {
                  d.lesson!.video.inserts.push({ id: newId('ins'), ref: `comp:${insertRef}`, before: at });
                })
              }
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
                <path d="M12 5v14M5 12h14" />
              </svg>
            </button>
          </span>
        </div>
        <div className="flow" ref={wheelSideways}>
          {(allRows ? rows : rows.slice(0, FIRST_ROWS)).map((row, k) => {
            const key = clipKey(row);
            const isOutro = row.ref === OUTRO_REF;
            const isInsert = !!row.insert;
            const ins = isInsert ? insertOf.get(row.insert!) : undefined;
            const inVideo = isInsert ? !row.orphan : isOutro ? !!lesson.video.outro : !excluded.has(row.ref);
            const i = flowAt.get(key) ?? -1;
            const sc = isOutro || isInsert ? undefined : lesson.scenes[row.ref];
            const st = startOf.get(key);
            const configured = isInsert ? ins?.transition : lesson.video.transitions[row.ref];
            const seamed = inVideo && i > 0;
            const set = configured ?? lesson.video.defaultTransition;
            const tIn = seamed ? transitionInto(lesson, flow, i) : null;
            // An insert whose scene is left out plays before the next scene in the video (flowOf): say where.
            const anchor = isInsert && !row.orphan ? ins?.before : undefined;
            const next = anchor && excluded.has(anchor) && i >= 0 ? flow.slice(i + 1).find((c) => !c.insert && c.ref !== OUTRO_REF) : null;
            const moved = next !== null ? `${clipTitle(anchor!)} is out: plays ${next ? `before ${clipTitle(next.ref)}` : 'at the end'}` : null;
            return (
              <ClipRow
                key={row.insert ?? row.ref}
                rowRef={row.ref}
                insert={row.insert}
                first={k === 0}
                inVideo={inVideo}
                seam={seamed ? set : null}
                custom={!!configured}
                from={seamed ? clipTitle(flow[i - 1].ref) : ''}
                clamped={tIn && tIn.dur !== set.dur ? tIn.dur : null}
                cutWhy={seamed && !tIn && set.kind !== 'cut' && set.dur > 0 ? cutWhy(flow, i) : null}
                sc={sc}
                library={s.doc.library}
                title={clipTitle(row.ref)}
                moved={moved}
                active={!!sc && row.ref === s.sceneId}
                playing={inVideo && key === playingKey}
                when={st ? `${tc(st.start, lesson.fps)} · ${(st.dur / lesson.fps).toFixed(1)}s` : row.orphan ? `its scene (${row.orphan}) is gone` : 'not in the video'}
                seekTo={st ? st.start + (st.transition?.dur ?? 0) : null}
                actions={actions}
              />
            );
          })}
        </div>
      </div>
      <div className="panel right">
        <h3>Video</h3>
        <div className="section">
          <Field label="Words/min" title="The word clock for scenes without a take">
            <Num value={lesson.wpm} min={60} max={260} onChange={(v) => s.edit((d) => void (d.lesson!.wpm = v), 'wpm')} />
          </Field>
        </div>
        <h3 title="A transition overlaps the two scenes: the outgoing scene's held tail plays under it. Dip goes through black.">Seams</h3>
        <div className="section">
          <Field label="Default">
            <Select value={lesson.video.defaultTransition.kind} options={KINDS} onChange={(kind) => s.edit((d) => void (d.lesson!.video.defaultTransition.kind = kind))} />
          </Field>
          <Field label="Length (f)">
            <Num int value={lesson.video.defaultTransition.dur} min={2} onChange={(dur) => s.edit((d) => void (d.lesson!.video.defaultTransition.dur = dur), 'tdur')} />
          </Field>
          <Field label="Ends fade (f)">
            <Num int value={lesson.video.endsFade} min={0} onChange={(v) => s.edit((d) => void (d.lesson!.video.endsFade = v), 'ends')} />
          </Field>
        </div>
        <h3 title="Renders go to out/ in the project">Render</h3>
        <div className="section" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <button disabled={busy || empty} onClick={() => run(() => api.render(videoComp(lesson.id)))} title={empty ? emptyWhy : undefined}>
            {`Render video · preview ${lesson.width}×${lesson.height}`}
          </button>
          <button className="primary" disabled={busy || empty} onClick={() => run(master)} title={empty ? emptyWhy : 'The publish render. Several minutes for a ten-minute video.'}>
            {`Render video · master ${masterSize(lesson).width}×${masterSize(lesson).height}`}
          </button>
          {s.sceneId && (
            <button
              disabled={busy}
              onClick={() => run(() => api.render(sceneComp(lesson.id, s.sceneId!)))}
              // The scene it renders is the one marked in the strip, and named here.
              title={`Render scene “${lesson.scenes[s.sceneId]?.title ?? s.sceneId}” at ${lesson.width}×${lesson.height}`}
            >
              {`Render ${lesson.scenes[s.sceneId]?.title ?? s.sceneId} · ${lesson.width}×${lesson.height}`}
            </button>
          )}
          <button disabled={busy} onClick={() => run(() => api.storyboard(lesson.id))} title="One page with a still per moment, its VO and its visual notes: the page to review and share">
            Export storyboard
          </button>
        </div>
        <h3 title="Files made from the video as saved, in out/export/ in the project">Export</h3>
        <div className="section" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {(s.project?.exporters ?? []).map((x) => (
            <button
              key={x.id}
              disabled={empty}
              title={empty ? emptyWhy : 'Timed by the takes in use, or by the word clock where a scene has none'}
              onClick={() =>
                api.runExporter(x.id, lesson.id).then(
                  (r) => {
                    s.flash(`Wrote ${r.files.join(', ')}`);
                    setExported({ lesson: lesson.id, files: r.files.map((file, i) => ({ file, url: r.urls?.[i] ?? null })) });
                  },
                  (e) => s.flash(`${x.label} failed: ${(e as Error).message}`),
                )
              }
            >
              {x.label}
            </button>
          ))}
          {exported?.lesson === lesson.id &&
            exported.files.map(({ file, url }) =>
              url ? (
                <a key={file} href={url} target="_blank" rel="noreferrer" download style={{ color: 'var(--accent)', overflowWrap: 'anywhere' }} title="Download it">
                  {file}
                </a>
              ) : (
                <span key={file} className="hint" style={{ overflowWrap: 'anywhere' }}>
                  {file}
                </span>
              ),
            )}
        </div>
        <h3>Jobs</h3>
        <div className="jobs">
          {s.jobs.map((j) => (
            <div key={j.id} className="job">
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <b style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{j.label}</b>
                <span className="row" style={{ gap: 4, flex: 'none' }}>
                  {j.status === 'running' && j.kind !== 'align' && (
                    <button
                      className="small ghost"
                      title="Stop it. The last render stays as it was. A video render keeps the chunks it finished, so rendering again starts where it stopped."
                      onClick={() => api.cancelJob(j.id).then(s.trackJob, (e) => s.flash(`Could not cancel ${j.label}: ${(e as Error).message}`))}
                    >
                      Cancel
                    </button>
                  )}
                  <span className={`chip ${j.status === 'done' ? 'good' : j.status === 'error' ? 'bad' : j.status === 'running' ? 'warn' : ''}`}>{j.status}</span>
                </span>
              </div>
              {j.status === 'running' && (
                <div className="bar">
                  <div style={{ width: `${Math.round(j.progress * 100)}%` }} />
                </div>
              )}
              {j.result?.url && (
                <a href={j.result.url} target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>
                  {j.result.file}
                </a>
              )}
              {/* An alignment's warnings are about its take: once another take is in use, they are only history. */}
              {j.kind === 'align' && j.result?.take && j.result.lesson === lesson.id && lesson.scenes[j.result.scene ?? '']?.audio?.take !== j.result.take
                ? !!j.warnings?.length && <div className="hint">{plural(j.warnings.length, 'warning')} for a take no longer in use</div>
                : j.warnings?.map((w) => (
                    <div key={w} className="hint" style={{ color: 'var(--accent)' }}>
                      ⚠ {w}
                    </div>
                  ))}
              {j.status !== 'done' && (j.error || j.log.length > 0) && <div className="hint" style={{ whiteSpace: 'pre-wrap', maxHeight: 60, overflow: 'hidden' }}>{j.error ?? j.log[j.log.length - 1]}</div>}
            </div>
          ))}
          {!s.jobs.length && <div className="hint">Nothing running.</div>}
        </div>
      </div>
      {cols.splitters}
    </div>
  );
};
