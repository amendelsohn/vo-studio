import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { SceneDoc } from '../../../src/doc/types';
import { EVENT_VERB, atCue, cuePlace, cueWord, eventDetail } from '../cue-tab';
import { layerNames } from '../names';
import { activeCue, useStore, type CanvasTarget } from '../store';
import { IconCamera, IconChevron, Num, tc } from '../ui';
import { sceneSection } from '../vo-ops';
import { askCueRename } from './Inspector';

/**
 * Stage's Cue tab: the cue the playhead is on (parked there, or the last one it has passed), with back and on, its word
 * and where it lands, its offset, what the staging does there, and the element selected with the way into its editor.
 * The scene's cues live in the script beside the stage; this is the one of them edits record at.
 */
export const CueTab: React.FC<{ t: CanvasTarget; scene: SceneDoc; onOpenElement: () => void }> = ({ t, scene, onOpenElement }) => {
  const s = useStore(
    useShallow((st) => ({
      cue: activeCue(st, t),
      parked: st.parked,
      baseEdit: st.baseEdit,
      sceneId: st.sceneId,
      script: st.doc.script,
      library: st.doc.library,
      selection: st.selection,
      parkStep: st.parkStep,
      park: st.park,
      select: st.select,
      edit: st.edit,
    })),
  );
  const { cue } = s;
  const blocks = React.useMemo(() => sceneSection(s.script, s.sceneId)?.blocks ?? [], [s.script, s.sceneId]);
  const names = React.useMemo(() => layerNames(t.elements, s.library, t.args), [t.elements, s.library, t.args]);
  const events = React.useMemo(() => atCue(t.elements, t.camera, cue), [t.elements, t.camera, cue]);
  const place = cuePlace(t.cueOrder, cue);
  const word = cue ? cueWord(blocks, cue) : null;
  const at = cue ? t.cueFrame(cue) : 0;
  const setOffset = (c: string, v: number) =>
    s.edit((d) => {
      const sc = d.lesson?.scenes[s.sceneId ?? ''];
      if (sc) sc.cues[c] = { ...sc.cues[c], offset: v || undefined };
    }, `off-${c}`);
  const one = s.selection.length === 1 ? s.selection[0] : null;
  const oneEl = one ? t.elements.find((e) => e.id === one.split('/')[0]) : undefined;

  return (
    <div className="cuetab">
      <section className="rail-sec">
        <div className="cue-nav">
          <button className="round" onClick={() => s.parkStep(-1)} disabled={!t.cueOrder.length} title="Previous cue (,)" aria-label="Previous cue">
            <IconChevron dir="left" />
          </button>
          <span className={`cue-now${s.baseEdit ? ' base' : !cue ? ' start' : s.parked === cue ? ' parked' : ''}`} title={s.baseEdit ? 'Base mode (B): edits change the base state' : cue ? (s.parked === cue ? `Parked on @${cue}: edits record here` : `The playhead is past @${cue}: edits record here`) : 'Start, before the first cue: edits change the base state'}>
            {s.baseEdit ? 'Base mode' : cue ? `@${cue}` : 'Start'}
          </span>
          <button className="round" onClick={() => s.parkStep(1)} disabled={!t.cueOrder.length} title="Next cue (.)" aria-label="Next cue">
            <IconChevron dir="right" />
          </button>
          <span className="spacer" />
          <span className="hint">{place ? `${place.n} of ${place.of}` : `${t.cueOrder.length} cue${t.cueOrder.length === 1 ? '' : 's'}`}</span>
        </div>
        {cue ? (
          <>
            <div className="hint cue-where">
              {word ? <>On “{word}” · </> : null}
              <span className="tnum" title={`Lands at frame ${at} of the scene, its offset included`}>
                {tc(at, 30)} · f{at}
              </span>
            </div>
            <label className="cue-offset" title="A deliberate lead (−) or lag (+) from the word it is on, in frames, kept across re-timing">
              <span>Offset</span>
              <Num int width={72} title={`Offset of @${cue} in frames: a deliberate lead (−) or lag (+) from the word it is on`} value={scene.cues[cue]?.offset ?? 0} onChange={(v) => setOffset(cue, v)} />
              <span className="hint" title="frames">
                frames
              </span>
              <span className="spacer" />
              <button className="small rename" title="Rename everywhere (or double-click its chip in the script)" onClick={() => void askCueRename(cue)}>
                Rename
              </button>
            </label>
          </>
        ) : (
          <div className="hint">{t.cueOrder.length ? 'At Start: edits change how the scene opens.' : 'No cues yet. Alt-click a word in the script.'}</div>
        )}
      </section>

      <section className="rail-sec">
        <h4>{cue ? 'At this cue' : 'At Start'}</h4>
        {events.map((ev, i) => {
          const name = ev.kind === 'camera' ? 'Camera' : (names.get(ev.id) ?? ev.id);
          const on = ev.kind !== 'camera' && s.selection.includes(ev.id);
          return (
            <button
              key={`${ev.kind}:${ev.id}:${i}`}
              className={`cue-event ${ev.kind}${on ? ' sel' : ''}`}
              onClick={() => s.select(ev.kind === 'camera' ? [] : [ev.id])}
              onDoubleClick={() => ev.kind !== 'camera' && onOpenElement()}
              title={ev.kind === 'camera' ? 'The camera’s shots are in the Scene tab' : 'Click to select, double-click to open in the element editor'}
            >
              <span className="ev-mark" aria-hidden="true">
                {ev.kind === 'camera' ? <IconCamera /> : { enters: '+', leaves: '−', moves: '◆', pulse: '●' }[ev.kind]}
              </span>
              <span className="ev-text">
                <b>{name}</b>{' '}
                <span className="hint">
                  {EVENT_VERB[ev.kind]}
                  {eventDetail(ev) ? ` · ${eventDetail(ev)}` : ''}
                </span>
              </span>
            </button>
          );
        })}
        {!events.length && <div className="hint">Nothing changes here yet.</div>}
      </section>

      <section className="rail-sec">
        {oneEl && one ? (
          <>
            <h4>
              {names.get(oneEl.id) ?? oneEl.id}
              <span className="hint">{one.includes('/') ? 'inside it' : oneEl.type}</span>
            </h4>
            <div className="sel-anims">
              <span className="hint">Enters</span>
              <span>{oneEl.enter ? <><span className="chip cue">@{oneEl.enter.cue ?? 'start'}</span> {oneEl.enter.preset}</> : <span className="hint">from the start</span>}</span>
              <span className="hint">Exits</span>
              <span>{oneEl.exit ? <><span className="chip cue">@{oneEl.exit.cue ?? 'start'}</span> {oneEl.exit.preset}</> : <span className="hint">stays</span>}</span>
            </div>
          </>
        ) : (
          <h4>{s.selection.length > 1 ? `${s.selection.length} selected` : 'Nothing selected'}</h4>
        )}
        {s.selection.length ? (
          <button className="open-el" onClick={onOpenElement} title="Its full inspector (or double-click it on the stage or in Layers)">
            Open in element editor <IconChevron dir="right" />
          </button>
        ) : (
          <div className="hint">Select one on the stage or in Layers.</div>
        )}
      </section>
    </div>
  );
};
