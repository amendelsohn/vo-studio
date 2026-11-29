import { Thumbnail } from '@remotion/player';
import React, { useLayoutEffect, useRef, useState } from 'react';
import type { LibraryDoc, SceneTemplateDoc } from '../../../src/doc/types';
import { addElements, addFromPayload, dropPoint, homePoint, newElement } from '../actions';
import { paletteGroups } from '../doc-ops';
import { pluginPaletteTabs } from '../extensions';
import { setDrag } from '../dnd';
import { LibraryPreview } from '../canvas/LibraryPreview';
import { DocScene } from '../../../src/doc/DocScene';
import { libDuration } from '../../../src/doc/lib-timing';
import { useFrame, useStore, type PaletteTab } from '../store';
import { askConfirm, askText } from '../dialog';
import { buildTree, docMatches, findNode, folderOf, libKey, useFolders, type LibKind } from '../lib-folders';
import { IconChevron, IconFolder, plural } from '../ui';
import { MoreMenu } from '../menu';

/**
 * Things to put on the canvas: drag a tile onto the stage, or click it to drop
 * it in the middle. A plugin's asset library has a tab of its own.
 */

const LibThumb: React.FC<{ doc: LibraryDoc }> = ({ doc }) => {
  const library = useStore((s) => s.doc.library);
  const dur = libDuration(doc);
  return (
    <Thumbnail
      component={LibraryPreview as unknown as React.FC<Record<string, unknown>>}
      inputProps={{ doc, library, editor: true }}
      compositionWidth={doc.size.w}
      compositionHeight={doc.size.h}
      durationInFrames={dur}
      frameToDisplay={dur - 1}
      fps={30}
      style={{ width: '100%', height: '100%' }}
    />
  );
};

const TemplateThumb: React.FC<{ tpl: SceneTemplateDoc }> = ({ tpl }) => {
  const library = useStore((s) => s.doc.library);
  const frame = useFrame();
  const scene = {
    title: tpl.name,
    background: tpl.background,
    camera: [],
    cues: {},
    elements: tpl.elements,
    timing: { source: 'clock' as const, frames: Object.fromEntries(tpl.cues.map((c, i) => [c, 10 + i * 10])), end: 20 + tpl.cues.length * 10, words: 0 },
  };
  return (
    <Thumbnail
      component={DocScene as unknown as React.FC<Record<string, unknown>>}
      inputProps={{ scene, library, stage: { w: frame.w, h: frame.h } }}
      compositionWidth={frame.w}
      compositionHeight={frame.h}
      durationInFrames={scene.timing.end}
      frameToDisplay={scene.timing.end - 1}
      fps={frame.fps}
      style={{ width: '100%', height: '100%' }}
    />
  );
};

/**
 * Whether a palette filter finds doc `d`: by its name, description, tags or folder, or by its id, as a
 * project's own notes may name docs (cp-callout, ly-row-3).
 */
export const paletteMatches = (d: LibraryDoc | SceneTemplateDoc, q: string): boolean => {
  const s = q.trim().toLowerCase();
  if (!s || d.id.toLowerCase().includes(s)) return true;
  if (d.kind !== 'template') return docMatches(d, s);
  const tags = (d as { tags?: string[] }).tags ?? [];
  return `${d.name} ${d.description ?? ''} ${tags.join(' ')}`.toLowerCase().includes(s);
};

const libTile = (d: LibraryDoc, where?: string) => (
  <div
    key={d.id}
    className="tile"
    draggable
    onDragStart={(e) => setDrag(e, { kind: 'library', ref: d.id })}
    onClick={() => {
      const p = homePoint(d.id);
      addFromPayload({ kind: 'library', ref: d.id }, p.x, p.y);
    }}
    // Named first, as a template's tile is, its description after.
    title={[d.description ? `${d.name}: ${d.description}` : d.name, where ? `in ${where}` : ''].filter(Boolean).join('\n')}
  >
    <div className="thumb" style={{ aspectRatio: `${d.size.w}/${d.size.h}` }}>
      <LibThumb doc={d} />
    </div>
    <div className="name">{d.name}</div>
    {where && <div className="where">{where}</div>}
  </div>
);

/**
 * Layouts or components to place, a folder at a time: click a folder to go in,
 * the path above to come back out. A filter searches every folder at once.
 */
export const LibBrowser: React.FC<{ kind: LibKind; q: string }> = ({ kind, q }) => {
  const lib = useStore((s) => s.doc.library[libKey(kind)]);
  const at = useFolders((s) => s.browsing[kind]);
  const browse = (p: string) => useFolders.setState((s) => ({ browsing: { ...s.browsing, [kind]: p } }));
  const docs = React.useMemo(() => Object.values(lib), [lib]);
  const tree = React.useMemo(() => buildTree(docs, []), [docs]);
  const node = findNode(tree, at) ?? tree;
  const parts = node.path ? node.path.split('/') : [];
  const plural_ = kind === 'component' ? 'components' : 'layouts';
  if (q.trim()) {
    const hits = docs.filter((d) => paletteMatches(d, q)).sort((a, b) => a.name.localeCompare(b.name));
    return (
      <div className="palette">
        {hits.map((d) => libTile(d, folderOf(d).split('/').join(' / ') || undefined))}
        {!hits.length && <div className="hint" style={{ gridColumn: '1 / -1' }}>No {plural_} match “{q.trim()}”.</div>}
      </div>
    );
  }
  return (
    <>
      {(tree.folders.length > 0 || parts.length > 0) && (
        <div className="pathbar">
          <button className="small ghost" disabled={!parts.length} onClick={() => browse('')}>
            All {plural_}
          </button>
          {parts.map((p, i) => (
            <React.Fragment key={i}>
              <span className="sep">/</span>
              <button className="small ghost" disabled={i === parts.length - 1} onClick={() => browse(parts.slice(0, i + 1).join('/'))}>
                {p}
              </button>
            </React.Fragment>
          ))}
        </div>
      )}
      <div className="palette">
        {parts.length > 0 && (
          <div className="tile folder up" onClick={() => browse(parts.slice(0, -1).join('/'))} title="Up a folder">
            <div className="thumb">↰</div>
            <div className="name">{parts.length > 1 ? parts[parts.length - 2] : `All ${plural_}`}</div>
          </div>
        )}
        {node.folders.map((f) => (
          <div key={f.path} className="tile folder" onClick={() => browse(f.path)} title={`${f.path.split('/').join(' / ')}: ${plural(f.count, kind)}`}>
            <div className="thumb">
              <IconFolder size={26} />
            </div>
            <div className="name">{f.name}</div>
            <div className="where">{plural(f.count, kind)}</div>
          </div>
        ))}
        {node.docs.map((d) => libTile(d))}
        {!docs.length && (
          <div className="hint" style={{ gridColumn: '1 / -1' }}>
            None yet. Build one in the {kind === 'component' ? 'Components' : 'Layouts'} tab, or select elements on a scene and use “Make {kind}”.
          </div>
        )}
      </div>
    </>
  );
};

const CORE_TAB_LABEL: Record<string, string> = { elements: 'Elements', components: 'Components', layouts: 'Layouts', templates: 'Templates' };
const tabLabel = (t: PaletteTab): string => CORE_TAB_LABEL[t] ?? pluginPaletteTabs().find((x) => x.id === t)?.label ?? t;

/** The palette's tabs: the plugins' asset libraries first (what a project installed them for), then the core's. `core`: which of the core's. */
export const paletteTabs = (core: PaletteTab[] = ['elements', 'components', 'layouts', 'templates']): PaletteTab[] => [...pluginPaletteTabs().map((t) => t.id), ...core];

/**
 * How many of the Library's tabs show on its row (`widths` each tab's own, in order): all of them when they fit in
 * `room`, else as many as fit beside the More button (`more` wide), at least one.
 */
export const tabFit = (widths: number[], room: number, gap: number, more: number): number => {
  const all = widths.reduce((a, w) => a + w, 0) + gap * Math.max(0, widths.length - 1);
  if (all <= room) return widths.length;
  let used = more;
  let n = 0;
  while (n < widths.length && used + gap + widths[n] <= room) used += gap + widths[n++];
  return Math.max(1, n);
};

export const Palette: React.FC<{ allow?: PaletteTab[] }> = ({ allow = paletteTabs() }) => {
  const stored = useStore((s) => s.paletteTab);
  const tab = allow.includes(stored) ? stored : allow[0];
  const setTab = (t: PaletteTab) => useStore.setState({ paletteTab: t });
  const library = useStore((s) => s.doc.library);
  // Each tab its own filter, as each browses its own folder: what was typed for layouts isn't a search of components.
  const [filters, setFilters] = useState<Partial<Record<PaletteTab, string>>>({});
  const q = filters[tab] ?? '';
  const PluginPanel = pluginPaletteTabs().find((t) => t.id === tab)?.Panel;
  // As many tabs as fit on the row, the rest in a More ▾ menu at its end (tabFit). A hidden copy of the row, every
  // tab at its own width, is what is measured, so the tabs shown may stretch to fill the row.
  const tabs = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(allow.length);
  const key = allow.join();
  useLayoutEffect(() => {
    const el = tabs.current;
    if (!el) return;
    const measure = () => {
      const cs = getComputedStyle(el);
      const room = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const widths = [...el.querySelectorAll<HTMLElement>('.tabs-measure > [data-tab]')].map((b) => b.offsetWidth);
      const more = Math.max(...[...el.querySelectorAll<HTMLElement>('.tabs-measure > .tabs-overflow')].map((b) => b.offsetWidth));
      setFit(tabFit(widths, room, parseFloat(cs.columnGap) || 0, more));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [key]);
  const label = tabLabel;
  const shown = allow.slice(0, fit);
  const over = allow.slice(fit);
  const inOver = over.includes(tab);
  // The tabs and the filter (an asset search too) stay put; only the tiles under them scroll.
  return (
    <div className="palette-pane">
      <div className={`tabs${over.length ? ' has-more' : ''}`} ref={tabs}>
        {shown.map((t) => (
          <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
            {label(t)}
          </button>
        ))}
        {over.length > 0 && (
          // The tab picked from it shows its name here, current; until then it says More.
          <MoreMenu
            className="tabs-more-wrap"
            label={`More tabs: ${over.map(label).join(', ')}`}
            buttonClass={`tabs-overflow${inOver ? ' active' : ''}`}
            face={
              <>
                {inOver ? label(tab) : 'More'}
                <IconChevron dir="down" size={10} />
              </>
            }
          >
            {(close) =>
              over.map((t) => (
                <button
                  key={t}
                  role="menuitemradio"
                  aria-checked={tab === t}
                  className={tab === t ? 'on' : ''}
                  onClick={() => {
                    setTab(t);
                    close();
                  }}
                >
                  {label(t)}
                </button>
              ))
            }
          </MoreMenu>
        )}
        {/* What is measured: every tab, and the More button at its widest. Not seen, not reached. */}
        <div className="tabs-measure" aria-hidden="true">
          {allow.map((t) => (
            <button key={t} tabIndex={-1} data-tab={t} className="active">
              {label(t)}
            </button>
          ))}
          {['More', ...allow.map(label)].map((w) => (
            <button key={w} tabIndex={-1} className="tabs-overflow active">
              {w}
              <IconChevron dir="down" size={10} />
            </button>
          ))}
        </div>
      </div>
      {PluginPanel && <PluginPanel />}
      {!PluginPanel && tab !== 'elements' && (
        <div className="search">
          <input
            placeholder={`Filter ${tab}…`}
            value={q}
            onChange={(e) => setFilters((f) => ({ ...f, [tab]: e.target.value }))}
            onKeyDown={(e) => {
              // Esc leaves the filter, as it does an asset search and the Layers filter, and the keys go back to the
              // editor. What is typed stays, and so do the tiles it finds.
              if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
              e.currentTarget.blur();
            }}
          />
        </div>
      )}
      {!PluginPanel && (
        <div className="palette-body">
          {tab === 'elements' &&
            paletteGroups().map((g) => (
              <div key={g.label}>
                <h3>{g.label}</h3>
                <div className="palette">
                  {g.types.map(({ type, label, glyph, hint }) => (
                    <div
                      key={type}
                      className="tile"
                      draggable
                      onDragStart={(e) => setDrag(e, { kind: 'element', type })}
                      onClick={() => {
                        const p = dropPoint();
                        addElements([newElement(type, p.x, p.y)]);
                      }}
                      title={`${hint ? `${hint}\n` : ''}Drag onto the stage, or click to add in the middle`}
                    >
                      <div style={{ fontSize: 18, textAlign: 'center' }}>{glyph ?? '◇'}</div>
                      <div className="name" style={{ textAlign: 'center' }}>
                        {label}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          {(tab === 'components' || tab === 'layouts') && <LibBrowser kind={tab === 'components' ? 'component' : 'layout'} q={q} />}
          {tab === 'templates' && (
            <div className="palette">
              {Object.values(library.templates)
                .filter((t) => paletteMatches(t, q))
                .map((t) => (
                  <div key={t.id} className="tile" draggable onDragStart={(e) => setDrag(e, { kind: 'template', ref: t.id })} onClick={() => addFromPayload({ kind: 'template', ref: t.id }, dropPoint().x, dropPoint().y)} title={t.description ? `${t.name}: ${t.description}` : t.name}>
                    <div className="thumb">
                      <TemplateThumb tpl={t} />
                    </div>
                    <div className="name">{t.name}</div>
                    <div className="tile-tools">
                      <button
                        className="small ghost"
                        title="Rename"
                        onClick={async (e) => {
                          e.stopPropagation();
                          const n = await askText('Rename the template', t.name);
                          if (n) useStore.getState().edit((d) => void (d.library.templates[t.id].name = n));
                        }}
                      >
                        ✎
                      </button>
                      <button
                        className="small ghost danger"
                        title="Delete"
                        onClick={async (e) => {
                          e.stopPropagation();
                          if (await askConfirm(`Delete the template "${t.name}"?`, { message: 'Scenes made from it keep their elements.', ok: 'Delete', danger: true }))
                            useStore.getState().edit((d) => void delete d.library.templates[t.id]);
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                ))}
              {!Object.keys(library.templates).length && (
                <div className="hint" style={{ gridColumn: '1 / -1' }}>
                  None yet. Stage a scene, then “Save as template” in the Stage toolbar.
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
