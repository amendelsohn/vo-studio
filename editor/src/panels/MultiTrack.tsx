import React, { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { DEFAULT_STEP } from '../../../src/doc/render/state';
import { NEVER, type SceneTiming } from '../../../src/doc/types';
import { activeCue, currentScene, useStore, type CanvasTarget } from '../store';
import { sceneSection } from '../vo-ops';
import { putCue } from '../cue-place';
import { pickWord } from '../actions';
import { askCueRename } from './Inspector';
import { CUE_MIME, cueWords, nowWord } from './CueStrip';
import { layerName, layerNames } from '../names';
import { labelRoom } from '../label-rows';
import { IconDisclose, Splitter, useKeptHeight } from '../ui';
import { useWave } from '../wave';
import { barLabelSlot, cueGroups, cuePillText, elementRows, frameX, LANE_H, nearestWord, onScreen, rulerTicks, topLanes, wordLayout, wordSpots, xFrame, zoomScroll, type ElementRow, type WordSpot } from '../tracks';

/**
 * Stage's timeline: every track of the scene on one time axis, under one playhead. A column of lane names on the left;
 * on the right, top to bottom, the timecode ruler, the take's waveform, the VO's words where they are said, the cues,
 * the camera's shots, and a lane per element (as Layers stacks them, a layout's own elements under it when open).
 *
 *   click or drag on a track      move the playhead there (on a word, a bar or a diamond, a drag; a click acts on it)
 *   click a cue                    park on it (edits record there); double-click to rename it
 *   drag a cue                     move it to the word it is dropped nearest (re-times everything on it)
 *   click a word                   jump the playhead to it; Alt-click: a new cue on it; picking for an instance: map it there
 *   click a bar or a lane's name   select the element (with the stage and Layers)
 *   click a ◆ or a ●               select the element and park where that move or pulse plays
 *   hover a shared cue pill        its cues, each to click, drag or rename ("@attack +1": two cues on one word)
 *   Ctrl+wheel, or the zoom        zoom the time axis about the pointer; Fit shows the whole scene
 */

const LABEL_W = 168;
const ZOOM_MAX = 16;
/** Pointer travel, in px, before a press on a word, a bar or a cue is a drag rather than a click. */
const DRAG_PX = 3;

let measureCtx: CanvasRenderingContext2D | null | undefined;
/** Text width at `font`, estimated where there is no canvas to measure with (the tests' stand-in browser). */
const measure = (s: string, font: string): number => {
  if (measureCtx === undefined) {
    try {
      measureCtx = document.createElement('canvas').getContext('2d');
    } catch {
      measureCtx = null;
    }
  }
  if (!measureCtx) return s.length * 6.2;
  measureCtx.font = font;
  return measureCtx.measureText(s).width;
};
const CUE_FONT = '700 10px Figtree, system-ui, sans-serif';
const BAR_FONT = '600 10px Figtree, system-ui, sans-serif';
// The selected bar's name, bolder (multitrack.css .mt-bar-name.on): measured so, or its slot cuts it short.
const BAR_FONT_ON = '800 10px Figtree, system-ui, sans-serif';
const WORD_FONT = '10px Figtree, system-ui, sans-serif';
/** A cue pill's and a word pill's padding, both sides: as multitrack.css pads them. */
const CUE_PAD = 14;
const WORD_PAD = 12;
/** Cues this close in px share a pill: nearer, even their dots would touch. */
const CUE_NEAR = 10;
/** A move's diamond and a pulse's dot, half their width plus their ring: what a bar's name keeps clear of. */
const DIAMOND_R = 7;
const PULSE_R = 6;
/** The narrowest an element's bar draws, so a short stretch on screen can still be seen and clicked. */
const BAR_MIN = 12;

const readZoom = () => {
  const z = Number(localStorage.getItem('vo-studio.stage.tracksZoom'));
  return z >= 1 && z <= ZOOM_MAX ? z : 1;
};

/** The playhead's frame as the stage draws it: past the end of a scene shortened under it, its last frame. */
const useHeadFrame = (D: number) => Math.min(useStore((s) => s.frame), Math.max(0, D - 1));

/** The playhead's line through every track. Apart from the lanes: it moves every frame of playback. Keeps itself in view, zoomed in. */
const Head: React.FC<{ D: number; w: number; scroller: React.RefObject<HTMLDivElement | null> }> = ({ D, w, scroller }) => {
  const x = frameX(useHeadFrame(D), D, w);
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box || box.scrollWidth <= box.clientWidth) return;
    if (x < box.scrollLeft || x > box.scrollLeft + box.clientWidth - 8) box.scrollLeft = Math.max(0, x - box.clientWidth / 3);
  }, [x, scroller]);
  return <div className="mt-head" style={{ left: x }} />;
};
/**
 * The playhead's line again over the top lanes, under the cue pills: the line through the grid is under the sticky top
 * (it scrolls under it), so this one draws it there, pills over it.
 */
const TopHead: React.FC<{ D: number; w: number }> = ({ D, w }) => <div className="mt-head top" style={{ left: frameX(useHeadFrame(D), D, w) }} />;
/** Its knob, on the ruler, which stays put as the lanes scroll under it. */
const Knob: React.FC<{ D: number; w: number }> = ({ D, w }) => <div className="mt-knob" style={{ left: frameX(useHeadFrame(D), D, w) }} />;

/** The take's peaks, as Voiceover reads them (useWave), what has played lighter. Placed on the scene's clock: the take starts `lead` frames in. */
const WaveLane: React.FC<{ url: string; D: number; lead: number; frames: number }> = React.memo(function WaveLane({ url, D, lead, frames }) {
  const peaks = useWave(url);
  const clip = `mtwave${React.useId().replace(/:/g, '')}`;
  const path = useMemo(() => {
    if (!peaks?.length) return '';
    const max = Math.max(0.05, ...peaks);
    return peaks.map((p, i) => {
      const h = Math.max(1.5, (p / max) * 92);
      return `M${i} ${((100 - h) / 2).toFixed(1)}h0.72v${h.toFixed(1)}h-0.72z`;
    }).join('');
  }, [peaks]);
  if (!peaks) return <span className="mt-note">Reading the take…</span>;
  if (!peaks.length) return <span className="mt-note">The take couldn't be read.</span>;
  return (
    <svg
      className="mt-wave"
      viewBox={`0 0 ${peaks.length} 100`}
      preserveAspectRatio="none"
      style={{ left: `${(frameX(lead, D, 1) * 100).toFixed(3)}%`, width: `${((frameX(lead + frames, D, 1) - frameX(lead, D, 1)) * 100).toFixed(3)}%` }}
    >
      <defs>
        <clipPath id={clip}>
          <Played n={peaks.length} lead={lead} frames={frames} D={D} />
        </clipPath>
      </defs>
      <path d={path} />
      <path d={path} className="on" clipPath={`url(#${clip})`} />
    </svg>
  );
});
const Played: React.FC<{ n: number; lead: number; frames: number; D: number }> = ({ n, lead, frames, D }) => {
  const f = useHeadFrame(D);
  return <rect x={0} y={0} height={100} width={Math.max(0, Math.min(n, ((f - lead) / Math.max(1, frames)) * n))} />;
};

/**
 * The VO's words where they are said. The word being spoken is lit and printed whole, the word before it cut short
 * rather than printed under it (wordLayout); the rest print where there's room, a tick where there isn't. Apart from
 * the other lanes: the lit word changes as the playhead moves.
 */
const WordsLane: React.FC<{
  spots: WordSpot[];
  xs: number[];
  widths: number[];
  sceneCues: Map<string, number>;
  timing: SceneTiming;
  /** The word a cue dragged on the cues lane, or dropped from the VO, would land on. */
  target: number | null;
  title: (s: WordSpot) => string;
  onWord: (s: WordSpot, alt: boolean) => void;
}> = ({ spots, xs, widths, sceneCues, timing, target, title, onWord }) => {
  const now = useStore((s) => nowWord(s.frame, s.parked, timing, sceneCues));
  const active = spots.findIndex((s) => s.wi === now);
  // A word cut short to clear the one being spoken keeps at least three letters and the …, or goes: "A…" says nothing.
  const mins = useMemo(() => spots.map((s, i) => Math.min(widths[i], measure(`${s.text.slice(0, 3)}…`, WORD_FONT) + WORD_PAD)), [spots, widths]);
  const layout = useMemo(() => wordLayout(xs, widths, { gap: 3, active, mins }), [xs, widths, active, mins]);
  return (
    <>
      {spots.map((s, i) => {
        const o = layout[i];
        const drop = target === i;
        if (!o.label && !o.tick && !drop) return null;
        return (
          <span
            key={s.wi}
            className={`mt-hit ${o.label ? 'mt-word' : 'mt-wtick'}${i === active ? ' now' : ''}${drop ? ' drop' : ''}`}
            style={{ left: xs[i], maxWidth: o.label && o.room < widths[i] ? o.room : undefined }}
            title={title(s)}
            onClick={(e) => onWord(s, e.altKey)}
          >
            {o.label ? s.text : null}
          </span>
        );
      })}
    </>
  );
};

/** The tracks' horizontal scroll, for what keeps to the visible part as they scroll (a selected bar's name). */
const useScrollLeft = (scroller: React.RefObject<HTMLDivElement | null>) =>
  useSyncExternalStore(
    useCallback(
      (on: () => void) => {
        const el = scroller.current;
        el?.addEventListener('scroll', on, { passive: true });
        return () => el?.removeEventListener('scroll', on);
      },
      [scroller],
    ),
    () => scroller.current?.scrollLeft ?? 0,
  );

/**
 * An element's name on its bar, in the part on view and clear of its moves and pulses (barLabelSlot), so a bar can be
 * matched to its lane's name scrolled far from it. Quiet, but for the selected one's (`on`); none where it doesn't fit.
 */
const BarLabel: React.FC<{ spans: [number, number][]; marks: [number, number][]; text: string; on?: boolean; viewW: number; scroller: React.RefObject<HTMLDivElement | null> }> = ({
  spans,
  marks,
  text,
  on,
  viewW,
  scroller,
}) => {
  const left = useScrollLeft(scroller);
  const want = measure(text, on ? BAR_FONT_ON : BAR_FONT);
  for (const sp of spans) {
    const slot = barLabelSlot(sp, marks, [left, left + viewW], want);
    if (slot)
      return (
        // As wide as its words, to the slot's width: its plate (multitrack.css) hides the playhead only behind them.
        <span className={`mt-bar-name${on ? ' on' : ''}`} style={{ left: slot.x, maxWidth: slot.w }}>
          {text}
        </span>
      );
  }
  return null;
};

export const MultiTrack: React.FC<{ t: CanvasTarget }> = ({ t }) => {
  const sceneId = useStore((s) => s.sceneId);
  const scene = useStore((s) => (t.kind === 'scene' ? currentScene(s) : undefined));
  const script = useStore((s) => s.doc.script);
  const library = useStore((s) => s.doc.library);
  const fps = useStore((s) => s.doc.lesson?.fps ?? 30);
  const selection = useStore((s) => s.selection);
  const select = useStore((s) => s.select);
  const park = useStore((s) => s.park);
  const setFrame = useStore((s) => s.setFrame);
  const cuePick = useStore((s) => s.cuePick);
  // The cue lit is the one parked on, as the VO's chips light it.
  const parked = useStore((s) => (s.parked !== null && activeCue(s, t) === s.parked ? s.parked : null));

  const [open, setOpen] = useState(() => localStorage.getItem('vo-studio.timeline') !== '0');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [hover, setHover] = useState<string | null>(null);
  const [zoom, setZoomState] = useState(readZoom);
  const [h, setH] = useKeptHeight('vo-studio.stage.tracksH');
  // A cue being dragged, and the word it would land on; a cue chip dragged in from the VO, and its word.
  const [drag, setDrag] = useState<{ id: string; wi: number } | null>(null);
  const [dropWi, setDropWi] = useState<number | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement | null>(null);
  // The tracks' visible width in px, kept as the panel resizes: at zoom 1 the scene fits it.
  const [viewW, setViewW] = useState(1000);
  const pendingScroll = useRef<number | null>(null);
  // Lanes below the fold, under the tracks that stay put: the body fades out at the bottom. `sb`: the horizontal
  // scrollbar's height, which the fade sits above.
  const [more, setMore] = useState<{ below: boolean; sb: number }>({ below: false, sb: 0 });
  const checkMore = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const below = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
    const sb = el.offsetHeight - el.clientHeight;
    setMore((m) => (m.below === below && m.sb === sb ? m : { below, sb }));
  }, []);
  const suppressClick = useRef(false);

  const D = Math.max(1, t.duration);
  const trackW = Math.max(100, viewW * zoom);
  const zoomRef = useRef({ zoom, trackW });
  zoomRef.current = { zoom, trackW };

  /** Zoom to `z`, keeping the frame `at` px into the visible tracks where it is. */
  const setZoom = useCallback((z: number, at?: number) => {
    const box = scroller.current;
    const next = Math.max(1, Math.min(ZOOM_MAX, z));
    const { trackW: fromW } = zoomRef.current;
    if (box) pendingScroll.current = zoomScroll(box.scrollLeft, at ?? box.clientWidth / 2, fromW, Math.max(100, (box.clientWidth || 1000) * next));
    localStorage.setItem('vo-studio.stage.tracksZoom', String(next));
    setZoomState(next);
  }, []);
  useLayoutEffect(() => {
    if (pendingScroll.current === null || !scroller.current) return;
    scroller.current.scrollLeft = pendingScroll.current;
    pendingScroll.current = null;
  }, [trackW]);

  // The tracks' box: its width, and Ctrl+wheel to zoom (a native listener: React's wheel handlers can't preventDefault).
  const watch = useRef<{ ro: ResizeObserver; el: HTMLDivElement; wheel: (e: WheelEvent) => void } | null>(null);
  const scrollRef = useCallback(
    (el: HTMLDivElement | null) => {
      if (watch.current) {
        watch.current.ro.disconnect();
        watch.current.el.removeEventListener('wheel', watch.current.wheel);
        watch.current = null;
      }
      scroller.current = el;
      if (!el) return;
      const wheel = (e: WheelEvent) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        const r = el.getBoundingClientRect();
        setZoom(zoomRef.current.zoom * Math.exp(-e.deltaY * 0.0025), e.clientX - r.left);
      };
      const ro = new ResizeObserver(() => {
        setViewW(el.clientWidth || 1000);
        checkMore();
      });
      ro.observe(el);
      el.addEventListener('wheel', wheel, { passive: false });
      watch.current = { ro, el, wheel };
    },
    [setZoom, checkMore],
  );

  // An element selected on the stage or in Layers: its lane scrolled into view, under the tracks that stay put.
  const selKey = selection.join('\n');
  useLayoutEffect(() => {
    const box = scroller.current;
    const lane = box?.querySelector<HTMLElement>('.mt-lane.el.sel');
    if (!box || !lane) return;
    const top = box.querySelector<HTMLElement>('.mt-top')?.offsetHeight ?? 0;
    if (lane.offsetTop < box.scrollTop + top) box.scrollTop = lane.offsetTop - top;
    else if (lane.offsetTop + lane.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = lane.offsetTop + lane.offsetHeight - box.clientHeight;
  }, [selKey, open]);

  const sec = sceneSection(script, sceneId);
  const blocks = sec?.blocks;
  const timing = scene?.timing;
  const spots = useMemo(() => (blocks && timing ? wordSpots(blocks, timing.wordFrames) : []), [blocks, timing]);
  const sceneCues = useMemo(() => (blocks ? cueWords(blocks) : new Map<string, number>()), [blocks]);
  const wordXs = useMemo(() => spots.map((s) => frameX(s.frame, D, trackW)), [spots, D, trackW]);
  const wordWs = useMemo(() => spots.map((s) => measure(s.text, WORD_FONT) + WORD_PAD), [spots]);
  const names = useMemo(() => layerNames(t.elements, library, t.args), [t.elements, library, t.args]);
  const rows = useMemo(() => elementRows(t, library, expanded), [t, library, expanded]);
  const camera = scene?.camera ?? [];
  const lanes = topLanes({ take: !!scene?.audio, camera: camera.length > 0 });
  useLayoutEffect(checkMore, [checkMore, rows.length, lanes.length, open, h]);

  // The cues on the scene's clock, those on one word sharing a pill, with room for their labels on two rows: a tight
  // cluster pairs up, the first reading leftwards.
  const cues = t.cueOrder.filter((c) => t.cueFrame(c) < NEVER);
  const cueAt = (c: string) => (drag?.id === c && spots[drag.wi] ? spots[drag.wi].frame : t.cueFrame(c));
  const groups = cueGroups(
    cues.map((id) => ({ id, x: frameX(cueAt(id), D, trackW) })),
    CUE_NEAR,
    drag?.id,
  );
  const cueLabels = labelRoom(
    groups.map((g) => ({ x: g.x, w: measure(cuePillText(g.ids, Infinity, () => 0), CUE_FONT) + CUE_PAD })),
    4,
    2,
    { flip: 2, max: trackW },
  );
  // A cue can be dragged to a word only while the scene's own cues are listed (not an instance's, opened on the stage), and only one in the VO.
  const movable = (c: string) => !t.inside && sceneCues.has(c);

  if (!scene || !sceneId || !sec || !timing) return null;

  const toggle = () => {
    localStorage.setItem('vo-studio.timeline', open ? '0' : '1');
    setOpen(!open);
  };
  const frameAt = (clientX: number) => xFrame(clientX - (grid.current?.getBoundingClientRect().left ?? 0), D, trackW);
  const spotAt = (clientX: number) => nearestWord(spots, frameAt(clientX));

  /** A press on the tracks: on empty track it scrubs at once; on a word, bar or diamond a click acts on it and a drag scrubs; on a cue a drag moves it. */
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    const cueEl = target.closest<HTMLElement>('[data-cue]');
    const cue = cueEl?.dataset.cue;
    const hit = !!target.closest('.mt-hit') || !!cueEl;
    const x0 = e.clientX;
    let mode: 'press' | 'scrub' | 'cue' = hit ? 'press' : 'scrub';
    let wi = -1;
    if (mode === 'scrub') {
      e.preventDefault();
      setFrame(frameAt(x0));
    }
    const move = (m: PointerEvent) => {
      if (mode === 'press' && Math.abs(m.clientX - x0) > DRAG_PX) mode = cue && movable(cue) ? 'cue' : 'scrub';
      if (mode === 'scrub') setFrame(frameAt(m.clientX));
      if (mode === 'cue' && cue) {
        wi = spotAt(m.clientX);
        setDrag(wi < 0 ? null : { id: cue, wi });
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (mode === 'press') return;
      // What was dragged isn't also clicked.
      suppressClick.current = hit;
      setTimeout(() => (suppressClick.current = false), 0);
      if (mode === 'cue' && cue) {
        setDrag(null);
        const s = spots[wi];
        if (s && sceneCues.get(cue) !== s.wi) void putCue(sceneId, s.bi, s.start, cue);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const pct = (f: number) => frameX(f, D, trackW);
  const nameOf = (r: ElementRow) => (r.depth === 0 ? (names.get(r.el.id) ?? layerName(r.el, library)) : layerName(r.el, library, r.scope));
  const take = scene.audio;
  const waveUrl = take ? `/${take.src}${take.take ? `?take=${take.take}` : ''}` : undefined;
  const lead = timing.lead ?? scene.lead ?? 0;
  const sourceNote = timing.source === 'aligned' ? 'aligned' : timing.source === 'recorded' ? 'take length' : 'word clock';

  const laneLabel = (kind: (typeof lanes)[number]['kind']) => {
    switch (kind) {
      case 'ruler':
        return null;
      case 'vo':
        return (
          <>
            <i className="sw k-vo" />
            <span className="nm">VO</span>
            <span className="nt" title={take?.take ? `Take ${take.take}` : undefined}>
              {take ? 'take' : 'no take'}
            </span>
          </>
        );
      case 'words':
        return (
          <>
            <i className="sw k-words" />
            <span className="nm">Words</span>
            <span className="nt">{sourceNote}</span>
          </>
        );
      case 'cues':
        return (
          <>
            <i className="sw k-cues" />
            <span className="nm">Cues</span>
            <span className="nt">{cues.length}</span>
          </>
        );
      case 'camera':
        return (
          <>
            <i className="sw k-camera" />
            <span className="nm">Camera</span>
          </>
        );
    }
  };

  const laneTrack = (kind: (typeof lanes)[number]['kind']) => {
    switch (kind) {
      case 'ruler':
        return (
          <>
            {rulerTicks(D, fps, trackW).map((k) => (
              <span key={k.frame} className="mt-tc" style={{ left: pct(k.frame) }}>
                {k.label}
              </span>
            ))}
            <Knob D={D} w={trackW} />
          </>
        );
      case 'vo':
        return waveUrl && take ? <WaveLane url={waveUrl} D={D} lead={lead} frames={take.duration * fps} /> : <span className="mt-note">No take yet: record one in Voiceover.</span>;
      case 'words':
        return (
          <div
            className="mt-words"
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes(CUE_MIME)) return;
              e.preventDefault();
              const wi = spotAt(e.clientX);
              setDropWi(wi < 0 ? null : wi);
            }}
            onDragLeave={() => setDropWi(null)}
            onDrop={(e) => {
              const id = e.dataTransfer.getData(CUE_MIME);
              const s = dropWi === null ? undefined : spots[dropWi];
              setDropWi(null);
              if (!id || !s) return;
              e.preventDefault();
              void putCue(sceneId, s.bi, s.start, id);
            }}
          >
            <WordsLane
              spots={spots}
              xs={wordXs}
              widths={wordWs}
              sceneCues={sceneCues}
              timing={timing}
              target={drag?.wi ?? dropWi}
              title={(s) => (cuePick ? `Map @${cuePick.cue} to “${s.text}”` : `“${s.text}” · f${s.frame} · Alt-click: new cue here`)}
              onWord={async (s, alt) => {
                if (cuePick) await pickWord(s.bi, s.start);
                else if (alt) {
                  const id = await putCue(sceneId, s.bi, s.start);
                  if (id) setTimeout(() => park(id), 0);
                } else setFrame(s.frame);
              }}
            />
          </div>
        );
      case 'cues':
        return groups.map((g, i) => {
          const first = g.ids[0];
          const shared = g.ids.length > 1;
          const text = cuePillText(g.ids, cueLabels.room[i] - CUE_PAD, (x) => measure(x, CUE_FONT));
          const flip = cueLabels.left[i] ? ' flip' : '';
          const lit = (c: string) => `${parked === c ? ' active' : ''}${drag?.id === c ? ' dragging' : ''}`;
          const tip = (c: string) => `@${c} · f${t.cueFrame(c)}. Click to park on it (edits record there)${movable(c) ? ', drag to another word to re-time' : ''}, double-click to rename.`;
          const act = (c: string) => ({
            onClick: (e: React.MouseEvent) => {
              e.stopPropagation();
              park(c);
            },
            onDoubleClick: (e: React.MouseEvent) => {
              e.stopPropagation();
              void askCueRename(c);
            },
          });
          return (
            <span
              key={first}
              data-cue={first}
              className={`cue-mark mt-cue${shared ? ' shared' : ''}${g.ids.some((c) => parked === c) ? ' active' : ''}${drag?.id === first ? ' dragging' : ''}${movable(first) ? '' : ' fixed'}`}
              style={{ left: g.x, ['--row' as string]: cueLabels.row[i] }}
              title={
                shared
                  ? `${g.ids.map((c) => `@${c}`).join(', ')} · f${t.cueFrame(first)}. Click to park on @${first}; hover to pick one to drag or rename.`
                  : tip(first)
              }
              {...act(first)}
            >
              <span className={`pill${flip}${text ? '' : ' dot'}`}>{text}</span>
              {shared && (
                <span className={`mt-cue-pop${flip}`}>
                  {g.ids.map((c) => (
                    <span key={c} data-cue={c} className={`pill${lit(c)}${movable(c) ? '' : ' fixed'}`} title={tip(c)} {...act(c)}>
                      @{c}
                    </span>
                  ))}
                </span>
              )}
            </span>
          );
        });
      case 'camera':
        return camera.map((c) => {
          const at = t.cueFrame(c.cue);
          if (at >= NEVER) return null;
          return (
            <span
              key={c.id}
              className="mt-shot mt-hit"
              style={{ left: pct(at), width: Math.max(10, pct(at + (c.dur ?? DEFAULT_STEP)) - pct(at)) }}
              title={`@${c.cue ?? 'start'}: zoom ${c.zoom ?? 1}`}
              onClick={() => {
                select([]);
                park(c.cue);
              }}
            >
              <i className="mt-diamond" />
              {(c.zoom ?? 1) !== 1 ? `zoom ${c.zoom}×` : 'pan'}
            </span>
          );
        });
    }
  };

  const elementTrack = (r: ElementRow) => {
    const { waiting, spans } = onScreen(r.el, r.cueAt, D);
    const pick = () => select([r.path]);
    const label = nameOf(r);
    const at = (x: { cue: string; delay?: number }) => r.cueAt(x.cue) + (x.delay ?? 0);
    const sel = selection.includes(r.path);
    // What the selected bar's name keeps clear of: each move's diamond and its span, each pulse's dot.
    const marks = (): [number, number][] => [
      ...(r.el.steps ?? []).filter((s) => at(s) < NEVER).map((s): [number, number] => [pct(at(s)) - DIAMOND_R, Math.max(pct(at(s)) + DIAMOND_R, pct(at(s) + (s.dur ?? DEFAULT_STEP)))]),
      ...(r.el.pulses ?? []).filter((p) => at(p) < NEVER).map((p): [number, number] => [pct(at(p)) - PULSE_R, pct(at(p)) + PULSE_R]),
    ];
    return (
      <>
        {waiting && <span className="mt-note">waits for a cue on the shelf</span>}
        {!waiting &&
          spans.map(([a, b]) => (
            // Hidden (left out of the render): the bar hatched, its name as legible as any other's.
            <span
              key={a}
              className={`mt-bar mt-hit${r.el.hidden ? ' off' : ''}`}
              style={{ left: pct(a), width: Math.max(BAR_MIN, pct(b) - pct(a)) }}
              title={`${label}${r.el.hidden ? ' (hidden: not drawn)' : ''}: click to select`}
              onClick={pick}
            />
          ))}
        {!waiting && <BarLabel spans={spans.map(([a, b]) => [pct(a), Math.max(pct(b), pct(a) + BAR_MIN)])} marks={marks()} text={label} on={sel} viewW={viewW} scroller={scroller} />}
        {(r.el.steps ?? []).map((s) => {
          const f = at(s);
          if (f >= NEVER) return null;
          return (
            <span
              key={s.id}
              className="mt-step mt-hit"
              style={{ left: pct(f), width: Math.max(8, pct(f + (s.dur ?? DEFAULT_STEP)) - pct(f)) }}
              title={`@${s.cue}: ${[...Object.keys(s.set), ...Object.keys(s.props ?? {})].join(', ') || 'no change'}`}
              onClick={() => {
                pick();
                const host = r.parkOn(s);
                if (host) park(host);
              }}
            >
              <i className="mt-diamond" />
            </span>
          );
        })}
        {(r.el.pulses ?? []).map((pu, i) => {
          const f = at(pu);
          if (f >= NEVER) return null;
          return (
            <span
              key={`pu${i}`}
              className="mt-pulse mt-hit"
              style={{ left: pct(f) }}
              title={`@${pu.cue}: ${pu.kind}`}
              onClick={() => {
                pick();
                const host = r.parkOn(pu);
                if (host) park(host);
              }}
            />
          );
        })}
      </>
    );
  };
  const rowClass = (r: ElementRow) => `el${r.depth ? ' child' : ''}${selection.includes(r.path) ? ' sel' : ''}${hover === r.path ? ' hover' : ''}`;
  const rowHover = (r: ElementRow) => ({ onPointerEnter: () => setHover(r.path), onPointerLeave: () => setHover((x) => (x === r.path ? null : x)) });

  return (
    <>
      {open && (
        <Splitter
          pane={panel}
          from={() => document.querySelector<HTMLElement>('.stagewrap')}
          onSize={setH}
          min={120}
          title="Drag to give the timeline more room, or the stage"
        />
      )}
      <div ref={panel} className={`mt${open ? '' : ' closed'}${cuePick ? ' picking' : ''}`} style={open && h !== null ? { height: h, maxHeight: '40vh' } : undefined}>
        <div className="mt-bar-top">
          <button className="small ghost mt-toggle" onClick={toggle} title={open ? 'Hide the timeline' : 'Show the timeline'}>
            <IconDisclose open={open} /> Timeline
          </button>
          {open && (
            <span
              className="mt-help"
              tabIndex={0}
              aria-label="How to read the timeline"
              title={'Bars: when an element is on screen. ◆ a move at a cue, ● a pulse.\nDrag a cue to a word to re-time it; hover a shared pill (“@a +1”) to pick one of its cues.\nClick a bar or a lane’s name to select; Ctrl+wheel zooms.'}
            >
              ?
            </span>
          )}
          <span className="spacer" />
          {open && (
            <span className="mt-zoom" title="Zoom the time axis (Ctrl+wheel over the tracks)">
              <button className="small ghost" onClick={() => setZoom(zoom / 1.5)} disabled={zoom <= 1} aria-label="Zoom out">
                −
              </button>
              <input
                type="range"
                min={0}
                max={Math.log2(ZOOM_MAX)}
                step={0.05}
                value={Math.log2(zoom)}
                onChange={(e) => setZoom(2 ** Number(e.target.value))}
                aria-label="Zoom"
              />
              <button className="small ghost" onClick={() => setZoom(zoom * 1.5)} disabled={zoom >= ZOOM_MAX} aria-label="Zoom in">
                +
              </button>
              <button className="small" onClick={() => setZoom(1)} disabled={zoom === 1} title="Fit the whole scene to the width">
                Fit
              </button>
            </span>
          )}
        </div>
        {open && (
          <div className={`mt-body${more.below ? ' more' : ''}`} style={{ ['--mt-sb' as string]: `${more.sb}px`, ['--mt-lab-w' as string]: `${LABEL_W}px` }}>
            <div
              ref={labels}
              className="mt-labels"
              style={{ width: LABEL_W }}
              onWheel={(e) => scroller.current && (scroller.current.scrollTop += e.deltaY)}
              // The browser scrolls it too (a name focused or scrolled into view): the tracks follow.
              onScroll={(e) => scroller.current && (scroller.current.scrollTop = e.currentTarget.scrollTop)}
            >
              <div className="mt-top">
                {lanes.map((l) => (
                  <div
                    key={l.kind}
                    className={`mt-lab k-${l.kind}`}
                    style={{ height: l.h }}
                    onClick={l.kind === 'camera' ? () => select([]) : undefined}
                    title={l.kind === 'camera' ? "Click: the camera's shots in the inspector (nothing selected)" : undefined}
                  >
                    {laneLabel(l.kind)}
                  </div>
                ))}
              </div>
              {rows.map((r) => (
                <div key={r.path} className={`mt-lab ${rowClass(r)}`} style={{ height: LANE_H.element }} onClick={() => select([r.path])} title={nameOf(r)} {...rowHover(r)}>
                  {r.group ? (
                    <button
                      className="small ghost mt-open"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setExpanded((x) => ({ ...x, [r.path]: !x[r.path] }));
                      }}
                      title={r.open ? "Hide the layout's own elements" : "Show the layout's own elements"}
                    >
                      <IconDisclose open={r.open} />
                    </button>
                  ) : r.depth === 0 ? (
                    <span className="mt-open-ph" />
                  ) : null}
                  <span className="nm">{nameOf(r)}</span>
                </div>
              ))}
              {!rows.length && <div className="mt-lab mt-empty hint">Nothing on the stage yet.</div>}
              <div className="mt-gutter" />
            </div>
            <div
              ref={scrollRef}
              className="mt-scroll"
              onScroll={(e) => {
                if (labels.current) labels.current.scrollTop = e.currentTarget.scrollTop;
                checkMore();
              }}
            >
              <div
                ref={grid}
                className="mt-grid"
                style={{ width: trackW }}
                onPointerDown={onPointerDown}
                onClickCapture={(e) => {
                  if (!suppressClick.current) return;
                  suppressClick.current = false;
                  e.stopPropagation();
                  e.preventDefault();
                }}
              >
                <div className="mt-top">
                  {lanes.map((l) => (
                    <div key={l.kind} className={`mt-lane k-${l.kind}`} style={{ height: l.h }}>
                      {laneTrack(l.kind)}
                    </div>
                  ))}
                  <TopHead D={D} w={trackW} />
                </div>
                {rows.map((r) => (
                  <div key={r.path} className={`mt-lane ${rowClass(r)}`} style={{ height: LANE_H.element }} {...rowHover(r)}>
                    {elementTrack(r)}
                  </div>
                ))}
                {!rows.length && <div className="mt-lane mt-empty" style={{ height: LANE_H.element }} />}
                <Head D={D} w={trackW} scroller={scroller} />
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
};

