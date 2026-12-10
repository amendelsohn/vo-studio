import React from 'react';
import { assetKinds } from '../../../src/plugin/registry';
import { DocScene, cameraAt } from '../../../src/doc/DocScene';
import { Canvas } from '../canvas/Canvas';
import { extractToLibrary, saveSceneAsTemplate } from '../actions';
import { baseOf } from '../doc-ops';
import { CueStrip } from '../panels/CueStrip';
import { CueTab } from '../panels/CueTab';
import { ElementInspector, MultiInspector, SceneSettings } from '../panels/Inspector';
import { MultiTrack } from '../panels/MultiTrack';
import { LayersPart } from '../panels/Layers';
import { Palette } from '../panels/Palette';
import { useShallow } from 'zustand/react/shallow';
import { activeCue, currentScene, useCanvasTarget, useStore, type CanvasTarget } from '../store';
import { entranceGhost } from '../edits-where';
import type { SceneDoc } from '../../../src/doc/types';
import { scenesOf } from '../../shared/script-md';
import { layerNames } from '../names';
import { askText } from '../dialog';
import { IconClose, useColumns } from '../ui';
import { MoreMenu } from '../menu';
import { RAIL_PANEL, railShown, railTabId, useRail } from '../stage-rail';
import { RailTabs } from '../panels/RailTabs';

/** Stage: lay out one scene of the video on the real frame, cue by cue. */
export const StageMode: React.FC = () => {
  // The other modes' widths, so the panel lines stay put across a mode switch. The rail's bar runs its full height.
  const cols = useColumns('stage', { rows: { l: '1 / -1' } });
  // Only what the stage reads. Through the whole store, a save's status, the undo stack or a parked cue re-rendered the
  // stage and every panel in it.
  const s = useStore(
    useShallow((st) => ({
      open: !!st.doc.lesson,
      scene: currentScene(st),
      script: st.doc.script,
      library: st.doc.library,
      sceneId: st.sceneId,
      baseEdit: st.baseEdit,
      ghosts: st.ghosts,
      picked: st.selection.length > 0,
      selected: st.selection.length,
      picking: !!st.assetPick,
    })),
  );
  const t = useCanvasTarget();
  const { scene, library } = s;
  const scenes = React.useMemo(() => (s.script ? scenesOf(s.script) : []), [s.script]);
  // Stable unless the scene or library changes: the player re-renders its composition on new props.
  // Base mode draws the base: moves and camera off, so what is edited is what is shown.
  const shown = React.useMemo(() => (scene && s.baseEdit ? baseOf(scene) : scene), [scene, s.baseEdit]);
  const rail = useRail();
  const editor = railShown(rail.editor, s.selected);
  // Nothing selected (Esc, a click on empty stage, another scene): back to the scene's editor, so selecting again
  // doesn't jump into an element's.
  React.useEffect(() => {
    if (!s.selected && useRail.getState().editor === 'element') useRail.getState().open('scene');
  }, [s.selected]);
  // An asset pick (an element's or slot's "pick" in the element editor) needs the asset library: the rail shows it while it lasts.
  React.useEffect(() => useRail.getState().picking(s.picking), [s.picking]);
  const openElement = React.useCallback(() => {
    if (useStore.getState().selection.length) useRail.getState().open('element');
  }, []);
  // One selected element whose edits go to an entrance it isn't on for at the cue: drawn as it comes on, faintly, so
  // what is edited shows (the canvas only; a render never gets it).
  const focus = useStore((st) => (t ? entranceGhost(st.selection, t.elements, { cue: activeCue(st, t), parked: st.parked, baseEdit: st.baseEdit, t }) : undefined));
  const inputProps = React.useMemo(() => ({ scene: shown, library, editor: true, ghosts: s.ghosts, base: s.baseEdit, focus }), [shown, library, s.ghosts, s.baseEdit, focus]);
  if (!s.open) return <div className="empty">Open a video first.</div>;
  const sceneTitle = scenes.find((sc) => sc.id === s.sceneId)?.heading ?? scene?.title ?? '';
  // The scene editor's tabs. Over the element editor too, quieter and none current: a click on one closes it there.
  const tabs = <RailTabs editor={editor} />;
  // The tab's panel: what the selected tab shows, named by it.
  const panel = { id: RAIL_PANEL, role: 'tabpanel', 'aria-labelledby': railTabId(rail.tab) } as const;
  // The library actions, at the rail's head, beside the scene they act on.
  const menu = scene ? <StageMenu picked={s.picked} sceneTitle={scene.title} /> : null;
  return (
    // `center` too: the Timeline's splitter sizes itself against the stage it finds in the nearest .center (its old
    // column). The grid's display wins (stage-layout.css).
    <div className={`workspace stage-rail center${cols.className}`} style={cols.style}>
      <aside className={`panel rail ${editor}`} aria-label={editor === 'element' ? 'Element editor' : 'Scene editor'}>
        {t && scene && editor === 'element' ? (
          <>
            <RailHead
              level="Element editor"
              crumbs={
                <>
                  <BackCrumb title={sceneTitle} onClick={() => rail.open('scene')} />
                  <span className="crumb-sep" aria-hidden="true">
                    /
                  </span>
                  <SelectionName t={t} className="crumb here" />
                </>
              }
              end={
                <>
                  {menu}
                  <button className="small ghost rail-close" onClick={() => rail.open('scene')} title="Back to the scene editor (Esc)" aria-label="Back to the scene editor">
                    <IconClose />
                  </button>
                </>
              }
            />
            {tabs}
            <div className="scrollpart rail-body">
              {s.selected === 1 ? <ElementTab t={t} /> : <MultiInspector t={t} />}
            </div>
          </>
        ) : (
          <>
            <RailHead
              level="Scene editor"
              crumbs={
                <>
                  {/* Its name only: the top bar's scene picker is the one to switch with. */}
                  <span className="crumb here" title={sceneTitle}>
                    {sceneTitle}
                  </span>
                  {t && s.selected > 0 && (
                    <>
                      <span className="crumb-sep" aria-hidden="true">
                        /
                      </span>
                      <button className="crumb next" onClick={openElement} title="Open in the element editor (or double-click it)">
                        <SelectionName t={t} />
                      </button>
                    </>
                  )}
                </>
              }
              end={menu}
            />
            {tabs}
            {rail.tab === 'cue' && (
              <div className="scrollpart rail-body" {...panel}>
                {t && scene ? <CueTab t={t} scene={scene} onOpenElement={openElement} /> : <div className="empty">Pick a scene.</div>}
              </div>
            )}
            {rail.tab === 'library' && (
              <div className="scrollpart rail-body" {...panel}>
                {rail.pickFrom?.editor === 'element' && (
                  <div className="rail-note">
                    <button className="small ghost" onClick={() => useStore.getState().setAssetPick(null)} title="Stop picking and go back to the element editor">
                      ‹ Back to the element
                    </button>
                  </div>
                )}
                <Palette />
              </div>
            )}
            {rail.tab === 'scene' && (
              <div className="rail-pane" {...panel} onDoubleClick={(e) => (e.target as HTMLElement).closest('.layerspart .item') && openElement()}>
                <div className="scrollpart rail-body">{t && scene ? <SceneSettings scene={scene} t={t} /> : null}</div>
                <LayersPart id="stage" />
              </div>
            )}
          </>
        )}
      </aside>
      {t && scene ? (
        <>
          <div className="stage-main" onDoubleClick={(e) => (e.target as HTMLElement).closest('.overlay') && openElement()}>
            <Canvas
              playerKey={`scene:${s.sceneId}`}
              target={t}
              component={DocScene as unknown as React.ComponentType<Record<string, unknown>>}
              inputProps={inputProps}
              cameraAt={(f) => (s.baseEdit ? { x: 960, y: 540, zoom: 1 } : cameraAt(scene.camera ?? [], f, 30, t.cueFrame))}
              // The scene's length and what times it: at the transport's end, so the stage has the height a row of its
              // own took. The library actions' ⋯ is in the rail's head.
              transportEnd={
                <span className="stage-end">
                  <span className="hint scene-len" title={`${scene.title}: ${(scene.timing.end / 30).toFixed(1)}s, ${scene.timing.words} words, ${TIMING_SOURCE[timingSource(scene)]}`}>
                    {(scene.timing.end / 30).toFixed(1)}s · {timingSource(scene)}
                  </span>
                  {(scene.timing.problems ?? []).length > 0 && (
                    <span className="chip bad" title={scene.timing.problems!.join('\n')}>
                      ⚠ timing
                    </span>
                  )}
                </span>
              }
            />
          </div>
          <aside className="panel right script-side" aria-label="Script">
            <div className="side-head">
              <b>Script</b>
              <span className="hint">{scene.timing.words} words</span>
            </div>
            <CueStrip t={t} />
          </aside>
          {/* The timeline slot: the bottom of the stage column, under the stage and the script. */}
          <section className="stage-bottom" aria-label="Timeline">
            <MultiTrack t={t} />
          </section>
        </>
      ) : (
        <div className="empty stage-main">Pick a scene.</div>
      )}
      {cols.splitters}
    </div>
  );
};

/** The rail's header: which editor this is, over where it is (scene, then element). */
const RailHead: React.FC<{ level: string; crumbs: React.ReactNode; end?: React.ReactNode }> = ({ level, crumbs, end }) => (
  <header className="rail-head">
    <span className="rail-level">{level}</span>
    <div className="rail-crumbs">
      {crumbs}
      {end && <span className="spacer" />}
      {end}
    </div>
  </header>
);

/**
 * The element editor's way back: the scene's name, or only its number ("S3") when the whole name and the element's
 * don't both fit, the name whole in the title. Measured against the row: the name's width, beside what the rest wants.
 */
const BackCrumb: React.FC<{ title: string; onClick: () => void }> = ({ title, onClick }) => {
  const ref = React.useRef<HTMLButtonElement>(null);
  const [tight, setTight] = React.useState(false);
  const short = /^(S\d+)\s*·/.exec(title)?.[1];
  React.useLayoutEffect(() => {
    const b = ref.current;
    const row = b?.parentElement;
    if (!b || !row || !short) return;
    const fit = () => {
      const cs = getComputedStyle(b);
      const ctx = document.createElement('canvas').getContext('2d');
      if (!ctx) return;
      ctx.font = cs.font;
      const full = ctx.measureText(title).width + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.marginLeft);
      const kids = [...row.children].filter((k) => k !== b && !k.classList.contains('spacer')) as HTMLElement[];
      // The element's name wants all of itself (its overflow is hidden, so its scrollWidth is its text).
      const rest = kids.reduce((n, k) => n + (k.classList.contains('here') ? k.scrollWidth : k.offsetWidth), 0);
      const gaps = (parseFloat(getComputedStyle(row).columnGap) || 0) * kids.length;
      setTight(full > row.clientWidth - rest - gaps);
    };
    fit();
    const ro = new ResizeObserver(fit);
    // The row, and what is in it: another element's name is another width.
    for (const k of [row, ...row.children]) ro.observe(k);
    return () => ro.disconnect();
  });
  return (
    <button ref={ref} className={`crumb back${tight && short ? ' short' : ''}`} onClick={onClick} title={`Back to the scene editor: ${title} (the selection stays)`}>
      {tight && short ? short : title}
    </button>
  );
};

/** What is selected, by its Layers name: one element, or how many. */
const SelectionName: React.FC<{ t: CanvasTarget; className?: string }> = ({ t, className }) => {
  const selection = useStore((st) => st.selection);
  const library = useStore((st) => st.doc.library);
  const name = React.useMemo(() => {
    if (selection.length !== 1) return `${selection.length} selected`;
    const [top, ...rest] = selection[0].split('/');
    const n = layerNames(t.elements, library, t.args).get(top) ?? top;
    return rest.length ? `${n} › ${rest[rest.length - 1]}` : n;
  }, [selection, library, t]);
  return (
    <span className={className} title={name}>
      {name}
    </span>
  );
};

/** One element's inspector, keyed so a field typed in belongs to one element (as Inspector keys it). */
const ElementTab: React.FC<{ t: CanvasTarget }> = ({ t }) => {
  const path = useStore((st) => st.selection[0]);
  return path ? <ElementInspector key={path} path={path} t={t} /> : null;
};

/** What a scene is timed by, in a word or two for the transport; TIMING_SOURCE says it whole. */
const timingSource = (scene: SceneDoc) => (scene.timing.source === 'aligned' ? 'aligned' : scene.audio ? 'take length' : 'word clock');
const TIMING_SOURCE: Record<ReturnType<typeof timingSource>, string> = {
  aligned: 'aligned to the take',
  'take length': 'timed to the take\'s length, not aligned yet',
  'word clock': 'timed by the word clock, no take yet',
};

/**
 * The ⋯ at the top of the scene and element editors: the library actions, rare next to what the stage is for. Make component and Make layout need a
 * selection. The other modes' ⋯ (MoreMenu): Esc or a click outside shuts it, and Esc does nothing else.
 */
const StageMenu: React.FC<{ picked: boolean; sceneTitle: string }> = ({ picked, sceneTitle }) => (
  <MoreMenu label="Library actions" className="stage-menu">
    {(close) => {
      const run = (f: () => Promise<void>) => () => {
        close();
        void f();
      };
      return (
        <>
          <button
            role="menuitem"
            disabled={!picked}
            onClick={run(async () => {
              const n = await askText('Name the new component', '', { hint: `The selection becomes a reusable component.${assetKinds().length ? ' The assets it shows become slots.' : ''}` });
              if (n) extractToLibrary('component', n);
            })}
            title="Turn the selected elements into a reusable component"
          >
            Make component
          </button>
          <button
            role="menuitem"
            disabled={!picked}
            onClick={run(async () => {
              const n = await askText('Name the new layout', '', { hint: `The selection becomes a full-frame layout.${assetKinds().length ? ' The assets it shows become slots.' : ''}` });
              if (n) extractToLibrary('layout', n);
            })}
            title="Turn the selected elements into a reusable full-frame layout"
          >
            Make layout
          </button>
          <button
            role="menuitem"
            onClick={run(async () => {
              const n = await askText('Name the template', sceneTitle.replace(/^S\d+\s*·\s*/, ''));
              if (n) saveSceneAsTemplate(n);
            })}
            title="Save this scene as a template, to start another scene from"
          >
            Save as template
          </button>
        </>
      );
    }}
  </MoreMenu>
);
