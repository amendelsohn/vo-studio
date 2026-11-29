import React from 'react';
import { openLayer, patchBase } from '../actions';
import { useShallow } from 'zustand/react/shallow';
import { useCanvasTarget, useStore } from '../store';
import { plainText } from '../../../src/doc/render/tones';
import { scenesOf } from '../../shared/script-md';
import { layerMatches, sceneMatches } from '../layer-filter';
import { layerNames } from '../names';
import { IconEye, IconLock, IconToggle, Splitter, useKeptHeight } from '../ui';

export { layerName } from '../names';

/**
 * The element list, top of the stack first. Click to select, Shift-click for the rows from the last row clicked without
 * Shift (or what's selected, if that row isn't) to this one, Ctrl-click (Cmd on a Mac) to add or take away one; toggle
 * hide and lock.
 */
export const Layers: React.FC = () => {
  // Only what the list reads, not each change to the store (a save's status, the parked cue).
  const s = useStore(
    useShallow((st) => ({
      mode: st.mode,
      lessonId: st.lessonId,
      sceneId: st.sceneId,
      layout: st.libSel.layout,
      component: st.libSel.component,
      library: st.doc.library,
      lesson: st.doc.lesson,
      script: st.doc.script,
      selection: st.selection,
      select: st.select,
    })),
  );
  const [filter, setFilter] = React.useState('');
  const t = useCanvasTarget();
  // A filter is for the list it was typed over: another scene or doc starts unfiltered, unless a match there opened it.
  const where = `${s.mode}/${s.lessonId}/${s.sceneId}/${s.layout}/${s.component}`;
  const keep = React.useRef(false);
  // While a filter is in, the panel keeps the height it had when typing began. It sits at the foot of the column as
  // tall as its list, so a list that shrank as it was typed would take the box being typed in down with it.
  const root = React.useRef<HTMLDivElement>(null);
  const [hold, setHold] = React.useState<number | null>(null);
  // The row a Shift-click selects from: the last one clicked without Shift.
  const anchor = React.useRef<string | null>(null);
  const typed = (v: string) => {
    const n = root.current;
    if (!v) setHold(null);
    else if (hold === null && n) setHold(Math.min(n.offsetHeight, n.parentElement?.clientHeight ?? Infinity));
    setFilter(v);
  };
  React.useEffect(() => (keep.current ? void (keep.current = false) : (setFilter(''), setHold(null))), [where]);
  if (!t) return null;
  const names = layerNames(t.elements, s.library, t.args);
  // The filter matches a name, a type, a cue it acts on or a word it shows; in the Stage, the video's other scenes too.
  const q = filter.trim().toLowerCase();
  const els = [...t.elements].reverse().filter((e) => layerMatches(e, names.get(e.id) as string, q, s.library));
  const lesson = s.mode === 'stage' ? s.lesson : null;
  const elsewhere = lesson && q && s.script ? sceneMatches(scenesOf(s.script).filter((sc) => sc.id !== s.sceneId).map((sc) => ({ id: sc.id, title: sc.heading, elements: lesson.scenes[sc.id]?.elements ?? [] })), q, s.library) : [];
  const click = (ev: React.MouseEvent, id: string) => {
    const rows = els.map((e) => e.id);
    if (ev.shiftKey) {
      // From the anchor while it is still selected and listed. Selected some other way since (on the stage, or a row the
      // filter hides now), the range starts from the last of the selection the list shows.
      const from = [anchor.current, ...[...s.selection].reverse()].find((x) => x && rows.includes(x) && s.selection.includes(x)) ?? id;
      const [i, j] = [rows.indexOf(from), rows.indexOf(id)].sort((a, b) => a - b);
      return s.select(rows.slice(i, j + 1));
    }
    anchor.current = id;
    s.select(ev.ctrlKey || ev.metaKey ? (s.selection.includes(id) ? s.selection.filter((x) => x !== id) : [...s.selection, id]) : [id]);
  };
  return (
    <div ref={root} style={hold ? { height: hold } : undefined}>
      <h3>Layers</h3>
      {(s.mode === 'stage' || t.elements.length > 8 || filter) && (
        <div style={{ padding: '0 12px 6px' }}>
          <input
            placeholder="Filter: words, name, type or @cue"
            value={filter}
            onChange={(e) => typed(e.target.value)}
            onKeyDown={(e) => {
              // Esc leaves the filter, as it does an asset search, and the keys go back to the editor. What is typed
              // stays, and so does the list it filters.
              if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
              e.currentTarget.blur();
            }}
            style={{ width: '100%' }}
          />
        </div>
      )}
      <div className="list" style={{ paddingBottom: 12 }}>
        {els.map((e) => (
          <div
            key={e.id}
            className={`item${s.selection.includes(e.id) ? ' active' : ''}`}
            style={{ userSelect: 'none' }}
            onClick={(ev) => click(ev, e.id)}
          >
            <span style={{ opacity: e.hidden ? 0.4 : 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={e.type === 'text' || e.type === 'pill' ? plainText(e.text) : undefined}>
              {names.get(e.id)}
            </span>
            {e.enter?.cue && <span className="chip cue">@{e.enter.cue}</span>}
            {e.slot && <span className="chip">{e.slot}</span>}
            {/* The inspector's lock and eye: pressed while on. A click on one doesn't select the row. */}
            <span className="meta layer-toggles" onClick={(ev) => ev.stopPropagation()}>
              <IconToggle value={e.hidden} onChange={(v) => patchBase(e.id, (x) => (x.hidden = v || undefined))} label="Hide" title={e.hidden ? 'Show' : 'Hide'}>
                <IconEye off={!!e.hidden} />
              </IconToggle>
              <IconToggle value={e.locked} onChange={(v) => patchBase(e.id, (x) => (x.locked = v || undefined))} label="Lock" title={e.locked ? 'Unlock' : 'Lock'}>
                <IconLock open={!e.locked} />
              </IconToggle>
            </span>
          </div>
        ))}
        {!els.length && <div className="hint" style={{ padding: '0 12px' }}>{q ? `Nothing${lesson ? ' in this scene' : ''} matches the filter.` : 'Empty. Drag something from above onto the stage.'}</div>}
        {elsewhere.map((sc) => (
          <React.Fragment key={sc.id}>
            <div className="hint" style={{ padding: '8px 12px 2px' }}>{sc.title}</div>
            {sc.hits.map((h) => (
              <div key={h.id} className="item" onClick={() => ((keep.current = true), openLayer(sc.id, h.id))} title={h.words.join('\n') || undefined}>
                <span>{h.name}</span>
              </div>
            ))}
          </React.Fragment>
        ))}
      </div>
    </div>
  );
};

/**
 * Layers under the palette in a left panel, with a bar over it to size it against the palette (kept per mode, `id`). The
 * palette above takes what is left; a double-click gives Layers its own height back.
 */
export const LayersPart: React.FC<{ id: string }> = ({ id }) => {
  const pane = React.useRef<HTMLDivElement>(null);
  const [h, setH] = useKeptHeight(`vo-studio.${id}.layersH`);
  return (
    <>
      <Splitter
        pane={pane}
        from={() => pane.current?.parentElement?.querySelector<HTMLElement>(':scope > .scrollpart')}
        onSize={setH}
        min={60}
        keep={120}
        title="Drag to size Layers against the palette"
      />
      <div ref={pane} className="layerspart" style={h ? { height: h, maxHeight: '70%' } : undefined}>
        <Layers />
      </div>
    </>
  );
};
