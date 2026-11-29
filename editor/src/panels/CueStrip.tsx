import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { SceneTiming } from '../../../src/doc/types';
import { docsIn } from '../../../src/doc/cues';
import type { ScriptBlock } from '../../shared/script-md';
import { noteRuns, shown } from '../../shared/note-md';
import { askCueRename, renameCue } from './Inspector';
import { activeCue, useStore, type CanvasTarget } from '../store';
import { dropCueIfUnused, placedIn, sceneSection, segments, unplaceCue } from '../vo-ops';
import { waitsLabel, waitsOn } from '../../shared/sync';
import { shelfSides } from '../scene-ops';
import { putCue } from '../cue-place';
import { pickWord } from '../actions';
import { layerNames } from '../names';

/**
 * The scene's VO beside the stage (Stage's script sidebar), word by word, with its cues as chips. It follows the playhead.
 *
 *   click a word         jump the playhead to it, parked nowhere (picking for an instance's cue: map it there)
 *   Alt-click a word     new cue on that word
 *   drag a chip          move the cue to another word (re-times everything on it)
 *   click a chip         park on that cue (edits record there); the chip stays lit while parked there
 *   double-click a chip  rename it
 * Cues that the scene uses but the VO doesn't have yet wait on the shelf. One dragged onto a word goes there; onto a
 * cue's chip in the VO, it merges into that cue.
 */

export const CUE_MIME = 'text/x-vo-studio-cue';
/** Set beside CUE_MIME by a shelf chip's drag: a drag's data can't be read until the drop, but its types can. */
export const SHELF_MIME = 'text/x-vo-studio-shelf-cue';

/**
 * Shelf cue `from` dropped on cue `to` in the VO: merged into it, as renaming it to that name does (`renameCue`): what
 * waited on it plays on `to`, in one undo step, with the same flash. No marker goes into the VO, so a protected line
 * stays as it is. A merge refused (`cueMerge`) flashes why and places nothing either. False, doing nothing, when `from`
 * is in the VO itself (a chip moved from a word) or `to` isn't.
 */
export const mergeShelfCue = (sceneId: string, from: string, to: string): boolean => {
  const placed = placedIn(sceneSection(useStore.getState().doc.script, sceneId));
  if (from === to || placed.has(from) || !placed.has(to)) return false;
  renameCue(from, to, sceneId);
  return true;
};

/**
 * `waits`: on the shelf, what waits on the cue ("2 elements", "nothing waits"). `note`: what its name is to the scenes
 * either side (shelfSides). `onShelfDrop`: in the VO, a shelf chip dropped on it (`mergeShelfCue`); `onShelfOver` as
 * one is dragged over it, and `drop` lights it then.
 */
export const CueChip: React.FC<{
  id: string;
  frame?: number;
  active?: boolean;
  onClick?: () => void;
  onRemove?: () => void;
  shelf?: boolean;
  waits?: string;
  note?: string;
  drop?: boolean;
  onShelfOver?: () => void;
  onShelfDrop?: (id: string) => void;
  /**
   * In running prose (Stage's script sidebar): only the name shows, its frame and × on hover, on focus and while it is
   * the cue parked on (`.cuechip.compact`). It takes focus: Enter parks on it, Delete does what its × does.
   */
  compact?: boolean;
  /**
   * Compact, a cue named for the word it lands on ("@costs costs"): marked as Script mode marks a cue, a dot inside the
   * word's violet tint (`.echo-pair`). Its name, frame and × show on hover and on focus, and parked on it is a pill.
   */
  echo?: boolean;
}> = ({ id, frame, active, onClick, onRemove, shelf, waits, note, drop, onShelfOver, onShelfDrop, compact, echo }) => (
  <span
    className={`cuechip${active ? ' active' : ''}${drop ? ' drop' : ''}${compact ? ' compact' : ''}${echo ? ' echo' : ''}`}
    aria-label={echo ? `@${id}` : undefined}
    draggable
    contentEditable={false}
    tabIndex={compact ? 0 : undefined}
    onKeyDown={
      compact
        ? (e) => {
            if (e.target !== e.currentTarget) return;
            const act = e.key === 'Enter' ? onClick : e.key === 'Delete' || e.key === 'Backspace' ? onRemove : undefined;
            if (!act) return;
            e.preventDefault();
            e.stopPropagation();
            act();
          }
        : undefined
    }
    onDragStart={(e) => {
      e.dataTransfer.setData(CUE_MIME, id);
      if (shelf) e.dataTransfer.setData(SHELF_MIME, id);
      e.dataTransfer.effectAllowed = 'move';
    }}
    onDragOver={
      onShelfDrop &&
      ((e) => {
        if (!e.dataTransfer.types.includes(SHELF_MIME)) return;
        e.preventDefault();
        e.stopPropagation();
        onShelfOver?.();
      })
    }
    onDrop={
      onShelfDrop &&
      ((e) => {
        const from = e.dataTransfer.getData(SHELF_MIME);
        if (!from) return;
        e.preventDefault();
        e.stopPropagation();
        onShelfDrop(from);
      })
    }
    onClick={(e) => {
      e.stopPropagation();
      onClick?.();
    }}
    onDoubleClick={async (e) => {
      e.stopPropagation();
      await askCueRename(id);
    }}
    title={
      shelf
        ? `@${id} is on the shelf, not in the VO yet${waits ? ` (${waits})` : ''}${note ? `. ${note} Drag` : ': drag'} it onto a word to place it, or onto a cue in the VO to merge it into that cue; double-click to rename.`
        : `@${id}${frame !== undefined ? ` · frame ${frame}` : ''}. Click to park on it (edits record there), drag to another word to re-time, double-click to rename.`
    }
  >
    {echo ? (
      <span className="at" aria-hidden="true">
        @
      </span>
    ) : (
      `@${id}`
    )}
    {(echo || frame !== undefined || waits || onRemove) && (
      <span className="tail">
        {echo && <span className="nm">{id}</span>}
        {frame !== undefined && <span className="f">{frame}</span>}
        {waits && <span className="f">· {waits}</span>}
        {onRemove && (
          <span
            className="x"
            role="button"
            aria-label={shelf ? `Delete @${id}` : `Take @${id} out of the VO`}
            onClick={(e) => {
              e.stopPropagation();
              onRemove();
            }}
            title={shelf ? 'Delete the cue: nothing waits on it' : 'Take out of the VO: it waits on the shelf if anything is timed to it, and goes if nothing is'}
          >
            ×
          </span>
        )}
      </span>
    )}
  </span>
);

/** On a shelf holding two or more cues nothing waits on, one click deletes them all, in one undo step, not an × each. */
export const ClearUnused: React.FC<{ cues: string[]; onClear: () => void }> = ({ cues, onClear }) =>
  cues.length < 2 ? null : (
    <button className="small ghost" title={`Delete ${cues.map((c) => `@${c}`).join(', ')}: nothing waits on them`} onClick={onClear}>
      Delete {cues.length} unused
    </button>
  );

/** A word or a cue's name as compared for an echo chip: its letters and digits, in lower case ("No-resources" is "noresources"). */
const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/**
 * In one paragraph's segments, each cue whose name is the word right after it (no other cue between), by the cue's index,
 * to the word's: those draw as echo chips, the word underlined.
 */
export const echoes = (segs: ReturnType<typeof segments>): Map<number, number> => {
  const out = new Map<number, number>();
  segs.forEach((x, i) => {
    if (x.kind !== 'cue') return;
    let j = i + 1;
    while (j < segs.length && (segs[j].kind === 'space' || segs[j].kind === 'hidden')) j++;
    const w = segs[j];
    if (w?.kind === 'word' && bare(w.text) && bare(w.text) === bare(x.id)) out.set(i, j);
  });
  return out;
};

/** Each cue's word in the scene's VO: the index of the word after it, which is the word it lands on. */
export const cueWords = (blocks: ScriptBlock[]): Map<string, number> => {
  const out = new Map<string, number>();
  let w = 0;
  for (const b of blocks) {
    if (b.kind !== 'vo') continue;
    for (const x of segments(b.text)) {
      if (x.kind === 'cue' && !out.has(x.id)) out.set(x.id, w);
      else if (x.kind === 'word') w++;
    }
  }
  return out;
};

/**
 * The word to light: the last one the playhead has reached. Parked on a cue, the playhead sits where its moves settle,
 * a word or two on, so the cue's own word instead.
 */
export const nowWord = (frame: number, parked: string | null, timing: SceneTiming, cues: Map<string, number>): number => {
  const c = parked && timing.frames[parked] !== undefined ? cues.get(parked) : undefined;
  if (c !== undefined) return c;
  let n = -1;
  (timing.wordFrames ?? []).forEach((f, i) => {
    if (f <= frame) n = i;
  });
  return n;
};

/**
 * Lights the word being spoken, and keeps it in view (a long scene's VO doesn't fit the strip). The words are drawn
 * once (VoWords) and this marks the lit one on the page, so as the playhead moves only the old word and the new one
 * change. It marks it again whenever VoWords may have redrawn it: its blocks, timing or drop target changed.
 */
const NowWord: React.FC<{ strip: React.RefObject<HTMLDivElement | null>; blocks: ScriptBlock[]; timing: SceneTiming; dropAt: string | null }> = ({ strip, blocks, timing, dropAt }) => {
  const cues = useMemo(() => cueWords(blocks), [blocks]);
  // A number: this re-renders when the lit word changes, not on every frame.
  const now = useStore((s) => nowWord(s.frame, s.parked, timing, cues));
  useLayoutEffect(() => {
    const box = strip.current;
    const w = box?.querySelector<HTMLElement>(`.w[data-wi="${now}"]`);
    if (!box || !w) return;
    w.classList.add('now');
    const top = w.offsetTop; // the strip is the offset parent (position: relative)
    if (top < box.scrollTop || top > box.scrollTop + box.clientHeight - 30) box.scrollTop = Math.max(0, top - box.clientHeight / 3);
    return () => w.classList.remove('now');
  }, [strip, now, blocks, timing, dropAt]);
  return null;
};

/**
 * A visual note as it reads: its `%%comments%%` hidden (`shown`, as the storyboard hides them), its bold,
 * italics and code without the marks (noteRuns), and every line of it.
 */
export const noteNodes = (text: string): React.ReactNode[] =>
  noteRuns(shown(text)).map((r, i) => {
    let n: React.ReactNode = r.text;
    if (r.code) n = <code>{n}</code>;
    if (r.italic) n = <em>{n}</em>;
    return r.bold ? <strong key={i}>{n}</strong> : <React.Fragment key={i}>{n}</React.Fragment>;
  });

/**
 * The VO's paragraphs, word by word. Memo: a frame of playback (NowWord lights the word) and a drag on the stage (the
 * scene's elements) change none of it. A paragraph is drawn again only for what is in it: parking on a cue redrew
 * every word of a long scene for the two chips that change.
 */
const VoWords = React.memo(function VoWords({
  blocks,
  sceneId,
  timing,
  cue,
  dropAt,
  setDropAt,
}: {
  blocks: ScriptBlock[];
  sceneId: string;
  timing: SceneTiming;
  cue: string | null;
  dropAt: string | null;
  setDropAt: (key: string | null) => void;
}) {
  const paras = useMemo(() => blocks.map((b) => (b.kind === 'vo' ? segments(b.text) : null)), [blocks]);
  // Each paragraph's second markers of a name (where they start): they time nothing, the first one wins (cueWords).
  const dups = useMemo(() => {
    const seen = new Set<string>();
    return paras.map((segs) => {
      const out = new Set<number>();
      for (const x of segs ?? []) {
        if (x.kind !== 'cue') continue;
        if (seen.has(x.id)) out.add(x.start);
        seen.add(x.id);
      }
      return out;
    });
  }, [paras]);
  // Each paragraph's first word, counted through the scene's VO (wordFrames, NowWord's data-wi).
  let k = 0;
  return (
    <>
      {blocks.map((b, bi) => {
        // A note that is only a `%%` comment is no note: nothing of it reads.
        if (b.kind === 'note') return !shown(b.text) ? null : (
          <div key={bi} className="hint vonote" style={{ fontStyle: 'italic', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>
            ▸ {noteNodes(b.text)}
          </div>
        );
        const segs = paras[bi];
        if (b.kind !== 'vo' || !segs) return null;
        const from = k;
        k += segs.filter((x) => x.kind === 'word').length;
        return (
          <VoPara
            key={bi}
            bi={bi}
            segs={segs}
            dups={dups[bi]}
            from={from}
            sceneId={sceneId}
            timing={timing}
            cue={cue !== null && segs.some((x) => x.kind === 'cue' && x.id === cue) ? cue : null}
            dropAt={dropAt?.startsWith(`${bi}:`) ? dropAt : null}
            setDropAt={setDropAt}
          />
        );
      })}
    </>
  );
});

/**
 * One paragraph of VoWords. `cue` and `dropAt` come only when they are in it, so the others skip the render. `dups`:
 * where its second markers of a name start, which a shelf cue dropped on doesn't merge into: the first marker times it.
 */
const VoPara = React.memo(function VoPara({
  bi,
  segs,
  dups,
  from,
  sceneId,
  timing,
  cue,
  dropAt,
  setDropAt,
}: {
  bi: number;
  segs: ReturnType<typeof segments>;
  dups: Set<number>;
  from: number;
  sceneId: string;
  timing: SceneTiming;
  cue: string | null;
  dropAt: string | null;
  setDropAt: (key: string | null) => void;
}) {
  const setFrame = useStore((s) => s.setFrame);
  const park = useStore((s) => s.park);
  const edit = useStore((s) => s.edit);
  const cuePick = useStore((s) => s.cuePick);
  const wordFrames = timing.wordFrames ?? [];
  const echo = useMemo(() => echoes(segs), [segs]);
  const cued = useMemo(() => new Set(echo.values()), [echo]);
  const onDropWord = (bi: number, offset: number) => async (e: React.DragEvent) => {
    const id = e.dataTransfer.getData(CUE_MIME);
    setDropAt(null);
    if (!id) return;
    e.preventDefault();
    await putCue(sceneId, bi, offset, id);
  };
  let k = from;
  const seg = (s: ReturnType<typeof segments>[number], si: number): React.ReactNode => {
    if (s.kind === 'space') return ' ';
    if (s.kind === 'hidden') return null;
    if (s.kind === 'cue')
      return (
        <CueChip
          key={si}
          id={s.id}
          frame={timing.frames[s.id]}
          active={cue === s.id}
          compact
          echo={echo.has(si)}
          onClick={() => park(s.id)}
          onRemove={() => {
            // Refused where a `%%` left over would pair across the marker's place, its words hidden: a flash says why.
            let why = null as string | null;
            edit((d) => void (why = unplaceCue(d, sceneId, s.id)));
            if (why) useStore.getState().flash(why);
          }}
          drop={dropAt === `${bi}:${s.start}`}
          onShelfOver={dups.has(s.start) ? undefined : () => setDropAt(`${bi}:${s.start}`)}
          onShelfDrop={
            dups.has(s.start)
              ? undefined
              : (from) => {
                  setDropAt(null);
                  mergeShelfCue(sceneId, from, s.id);
                }
          }
        />
      );
    const wi = k++;
    const key = `${bi}:${s.start}`;
    return (
      <span
        key={si}
        data-wi={wi}
        className={`w${cued.has(si) ? ' cued' : ''}${dropAt === key ? ' drop' : ''}`}
        onClick={async (e) => {
          if (cuePick) await pickWord(bi, s.start);
          else if (e.altKey) {
            const id = await putCue(sceneId, bi, s.start);
            // Park against the target as it is after the edit: the new cue isn't in `t` yet.
            if (id) setTimeout(() => park(id), 0);
          } else if (wordFrames[wi] !== undefined) setFrame(wordFrames[wi]);
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes(CUE_MIME)) {
            e.preventDefault();
            setDropAt(key);
          }
        }}
        onDrop={onDropWord(bi, s.start)}
        title={cuePick ? `Map @${cuePick.cue} here` : `f${wordFrames[wi] ?? '?'} · Alt-click: new cue here`}
      >
        {s.text}
      </span>
    );
  };
  // An echo chip and its word kept on one line: an @ at a line's end, its word on the next, would read as no cue.
  const out: React.ReactNode[] = [];
  for (let si = 0; si < segs.length; si++) {
    const to = echo.get(si);
    if (to === undefined) {
      out.push(seg(segs[si], si));
      continue;
    }
    // The dot and its word together, in the word's tint: no space between, the dot's margin is the gap.
    const pair: React.ReactNode[] = [];
    for (let j = si; j <= to; j++) if (segs[j].kind !== 'space') pair.push(seg(segs[j], j));
    const c = segs[si];
    out.push(
      <span key={`pair${si}`} className={`echo-pair${c.kind === 'cue' && c.id === cue ? ' on' : ''}`}>
        {pair}
      </span>,
    );
    si = to;
  }
  return <div className="para">{out}</div>;
});

export const CueStrip: React.FC<{ t: CanvasTarget }> = ({ t }) => {
  const script = useStore((s) => s.doc.script);
  const sceneId = useStore((s) => s.sceneId);
  const scene = useStore((s) => (s.sceneId ? s.doc.lesson?.scenes[s.sceneId] : undefined));
  // Which shelf cues the scenes either side place, a label (shelfSides). As one string, so an edit in a scene that isn't
  // next to this one doesn't draw the strip again.
  const sided = useStore((s) => {
    const sc = s.sceneId ? s.doc.lesson?.scenes[s.sceneId] : undefined;
    const shelf = sc ? Object.keys(sc.cues).filter((c) => !(c in sc.timing.frames)) : [];
    return shelf.length && s.sceneId ? JSON.stringify(shelfSides(s.doc.script, s.sceneId, shelf, sc)) : '[]';
  });
  const edit = useStore((s) => s.edit);
  // The chip lit is the cue parked on. A word click jumps the playhead and parks nowhere, so it lights none; the
  // transport says which cue an edit there records at.
  const cue = useStore((s) => (s.parked !== null && activeCue(s, t) === s.parked ? s.parked : null));
  const library = useStore((s) => s.doc.library);
  const cuePick = useStore((s) => s.cuePick);
  const setCuePick = useStore((s) => s.setCuePick);
  const [dropAt, setDropAt] = useState<string | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const sec = sceneSection(script, sceneId);
  if (!sec || !scene || !sceneId) return null;

  const sides: ReturnType<typeof shelfSides> = JSON.parse(sided);
  const waits = waitsOn(scene, docsIn(library));

  // Picking words for an instance's internal cues: the instance a word click maps a cue of.
  const pickFor = cuePick ? scene.elements.find((e) => e.id === cuePick.path) : undefined;
  return (
    <>
      <div
        ref={strip}
        className={`cuestrip${cuePick ? ' picking' : ''}`}
        onDragOver={(e) => e.dataTransfer.types.includes(CUE_MIME) && e.preventDefault()}
        onDragLeave={() => setDropAt(null)}
      >
        {cuePick && (
          <div className="shelf picking">
            <span className="chip warn">
              Click a word for @{cuePick.cue} of {pickFor ? layerNames(scene.elements, library, t.args).get(pickFor.id) : 'the instance'}
              <button className="small ghost" onClick={() => setCuePick(null)} title="Stop picking (Esc)">
                ✕
              </button>
            </span>
          </div>
        )}
        {sides.map((g) => (
          <div className="shelf" key={g.where}>
            <span className="hint">{g.where ? `Shelf, ${g.where.charAt(0).toLowerCase()}${g.where.slice(1)}` : 'Shelf (not in the VO yet):'}</span>
            {g.cues.map((c) => (
              <CueChip
                key={c}
                id={c}
                shelf
                note={g.why ? `${g.where} ${g.why}` : undefined}
                waits={waitsLabel(waits.get(c))}
                // × deletes one nothing waits on, as in Script; the chip says what waits on the others.
                onRemove={waits.has(c) ? undefined : () => edit((d) => dropCueIfUnused(d, sceneId, c))}
              />
            ))}
            <ClearUnused cues={g.cues.filter((c) => !waits.has(c))} onClear={() => edit((d) => g.cues.forEach((c) => dropCueIfUnused(d, sceneId, c)))} />
            {g.why && <span className="hint">{g.why}</span>}
          </div>
        ))}
        <VoWords blocks={sec.blocks} sceneId={sceneId} timing={scene.timing} cue={cue} dropAt={dropAt} setDropAt={setDropAt} />
        {!sec.blocks.some((b) => b.kind === 'vo') && <div className="hint">This scene has no VO yet. Write it in the Script tab.</div>}
      </div>
      {/* After the strip, not in it: a child's layout effect runs before its parent's ref is set. */}
      <NowWord strip={strip} blocks={sec.blocks} timing={scene.timing} dropAt={dropAt} />
    </>
  );
};
