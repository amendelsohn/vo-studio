import React from 'react';
import type { LibraryDoc } from '../../../src/doc/types';
import { Canvas } from '../canvas/Canvas';
import { LibraryPreview } from '../canvas/LibraryPreview';
import { baseOfDoc, libId } from '../doc-ops';
import { Inspector } from '../panels/Inspector';
import { LayersPart } from '../panels/Layers';
import { Palette, paletteTabs } from '../panels/Palette';
import { useEditor, canvasTarget, currentLibDoc, frameOf, takenLibIds, useStore, type Crumb } from '../store';
import { askConfirm, askText } from '../dialog';
import { Disclosure, plural, useColumns } from '../ui';
import { api, type LibraryUse } from '../api';
import { LibTree } from '../panels/LibTree';
import { deleteDoc, folderOf, reveal, type LibKind } from '../lib-folders';
import { goCrumb, openLib } from '../nav';
import { openUse } from '../actions';
import { allUses, usesHere, useUsesMenu } from '../lib-uses';

/**
 * Layouts and Components: build the reusable pieces. Same canvas as a scene;
 * give an element a slot name and each use fills in its own content. Internal
 * cues let a layout carry its own beats (a list that lights row by row).
 */
export const LibraryMode: React.FC<{ kind: 'layout' | 'component' }> = ({ kind }) => {
  const s = useEditor();
  const key = kind === 'layout' ? 'layouts' : 'components';
  const cols = useColumns(key);
  const doc = currentLibDoc(s);
  const t = canvasTarget(s);
  const library = s.doc.library;
  const shown = React.useMemo(() => (doc && s.baseEdit ? baseOfDoc(doc) : doc), [doc, s.baseEdit]);
  const ghosts = useStore((x) => x.ghosts);
  // A component can be looked at on the backdrop it will sit on, or on the plain grid that shows its frame.
  const [board, setBoard] = React.useState(() => {
    try {
      return localStorage.getItem('vo-studio.compBoard') === '1';
    } catch {
      return false;
    }
  });
  const toggleBoard = () => {
    try {
      localStorage.setItem('vo-studio.compBoard', board ? '0' : '1');
    } catch {
      /* still toggles for this session */
    }
    setBoard(!board);
  };
  // The library browser under the tree: shut until opened, and kept as it was left, per kind, in this browser.
  const browserKey = `vo-studio.${key}.browser`;
  const [browser, setBrowser] = React.useState(() => {
    try {
      return localStorage.getItem(browserKey) === '1';
    } catch {
      return false;
    }
  });
  React.useEffect(() => {
    try {
      setBrowser(localStorage.getItem(browserKey) === '1');
    } catch {
      /* as it was */
    }
  }, [browserKey]);
  const toggleBrowser = () => {
    try {
      localStorage.setItem(browserKey, browser ? '0' : '1');
    } catch {
      /* still toggles for this session */
    }
    setBrowser(!browser);
  };
  const inputProps = React.useMemo(() => ({ doc: shown, library, editor: true, ghosts, base: s.baseEdit, board }), [shown, library, ghosts, s.baseEdit, board]);

  // Where this doc is used, across every video: an edit here shows up in all of them. Asked again when the list opens.
  const [uses, setUses] = React.useState<LibraryUse[] | null>(null);
  const [asked, setAsked] = React.useState(0);
  React.useEffect(() => setUses(null), [doc?.id]);
  React.useEffect(() => {
    // Walking the list opens a doc per key: an answer for the one before must not land on this one.
    let live = true;
    if (doc) api.libraryUsage(doc.id).then((r) => live && setUses(r.uses), () => undefined);
    return () => {
      live = false;
    };
  }, [doc?.id, asked]);

  const create = async (folder: string, from?: LibraryDoc) => {
    const name = await askText(`${from ? 'Name the copy' : `Name the new ${kind}`}`, from ? `${from.name} copy` : '', {
      hint: folder ? `In ${folder.split('/').join(' / ')}.` : undefined,
    });
    if (!name) return;
    const id = libId(kind === 'layout' ? 'ly' : 'cp', name, s.doc.library, takenLibIds(useStore.getState()));
    const d: LibraryDoc = from
      ? { ...structuredClone(from), id, name }
      : { version: 1, id, kind, name, size: kind === 'layout' ? { w: frameOf(useStore.getState()).w, h: frameOf(useStore.getState()).h } : { w: 600, h: 600 }, cues: [], params: [], elements: [] };
    if (folder) d.folder = folder;
    else delete d.folder;
    s.edit((x) => {
      x.library[key][d.id] = d;
    });
    openLib(kind, d.id);
  };

  const usedAnywhere = async (id: string) => (await api.libraryUsage(id)).uses.map((u) => u.label);

  return (
    <div className={`workspace three${cols.className}`} style={cols.style}>
      <div className="panel">
        <div className={`scrollpart libcol${browser ? ' open' : ''}`}>
          <div className="treepart">
            <LibTree kind={kind} onCreate={(folder) => void create(folder)} />
          </div>
          {doc && (
            <div className="section row" style={{ flexWrap: 'nowrap' }}>
              {/* The doc these act on: the open one, which a filter on the list can hide. */}
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600 }} title={`The open ${kind}: ${doc.name}`}>
                {doc.name}
              </span>
              <button className="small" onClick={() => void create(folderOf(doc), doc)}>
                Duplicate
              </button>
              <button
                className="small danger"
                onClick={async () => {
                  const n = await usedAnywhere(doc.id);
                  if (!(await askConfirm(`Delete "${doc.name}"?`, { message: n.length ? `Used in ${n.join(', ')}. ${n.length === 1 ? 'It keeps' : 'Those keep'} a red "missing" box where it was until you remove it there or undo this delete (Ctrl+Z).` : 'Nothing uses it.', ok: 'Delete', danger: true }))) return;
                  deleteDoc(kind, doc.id);
                  s.setLib(kind, null);
                }}
              >
                Delete
              </button>
            </div>
          )}
          <Disclosure
            className="lib-head"
            open={browser}
            onToggle={toggleBrowser}
            title={browser ? 'Hide the assets, elements and docs to place' : 'Assets, elements and docs to place in this one'}
          >
            Library
          </Disclosure>
          {browser && (
            <div className="libpart">
              <Palette allow={paletteTabs(kind === 'layout' ? ['elements', 'components', 'layouts'] : ['elements', 'components'])} />
            </div>
          )}
        </div>
        <LayersPart id="library" />
      </div>
      {doc && t ? (
        <Canvas
          playerKey={`doc:${doc.id}`}
          target={t}
          component={LibraryPreview as unknown as React.ComponentType<Record<string, unknown>>}
          inputProps={inputProps}
          toolbar={
            <div className="toolbar">
              <Crumbs kind={kind} doc={doc} />
              <UsedIn docId={doc.id} fetched={uses} refetch={() => setAsked((n) => n + 1)} />
              <span className="hint">
                {doc.size.w}×{doc.size.h} · {plural(doc.params.length, 'slot')} · cues:
              </span>
              <button className="small ghost" onClick={() => s.setFrame(0)} title="Before any cue">
                base
              </button>
              {doc.cues.length > 0 && (
                <span className="cue-pills">
                  {doc.cues.map((c) => (
                    <button key={c} className="small cue-pill" onClick={() => s.park(c)} title={`Park on @${c}`}>
                      @{c}
                    </button>
                  ))}
                </span>
              )}
              {doc.kind === 'component' && (
                <>
                  <span className="spacer" />
                  <button className={`small ${board ? 'on' : ''}`} onClick={toggleBoard} title="Show it on the backdrop it will sit on in a scene">
                    backdrop
                  </button>
                </>
              )}
            </div>
          }
        />
      ) : (
        <div className="empty">
          Pick a {kind} or make a new one. You can also select elements on a scene and use “Make {kind}”.
        </div>
      )}
      <div className="panel right">
        <Inspector />
      </div>
      {cols.splitters}
    </div>
  );
};

/** Where this doc sits: the way back (each "Edit master" it took to get here), then its folders. */
const Crumbs: React.FC<{ kind: LibKind; doc: LibraryDoc }> = ({ kind, doc }) => {
  const trail = useStore((s) => s.trail);
  const lib = useStore((s) => s.doc.library);
  const scenes = useStore((s) => s.doc.lesson?.scenes);
  // Names as they are now (a rename since doesn't leave an old one); a crumb whose doc is gone can't be followed.
  const live = (c: Crumb) => (c.lib ? (lib[c.lib.kind === 'layout' ? 'layouts' : 'components'][c.lib.id]?.name ?? null) : c.sceneId ? (scenes?.[c.sceneId]?.title ?? null) : c.label);
  const folder = folderOf(doc);
  const parts = folder ? folder.split('/') : [];
  return (
    <span className="crumbs">
      {trail.map((c, i) => (
        <React.Fragment key={i}>
          <button
            className="small ghost"
            disabled={live(c) === null}
            onClick={() => goCrumb(i)}
            title={live(c) === null ? 'Deleted since' : c.lib ? `Back to the ${c.lib.kind} this sits in` : 'Back to the scene'}
          >
            {i === 0 ? '← ' : ''}
            {live(c) ?? c.label}
          </button>
          <span className="sep">›</span>
        </React.Fragment>
      ))}
      {parts.map((p, i) => (
        <React.Fragment key={`f${i}`}>
          <button className="small ghost dim" onClick={() => reveal(kind, parts.slice(0, i + 1).join('/'))} title="Show this folder in the list">
            {p}
          </button>
          <span className="sep">/</span>
        </React.Fragment>
      ))}
      <b>{doc.name}</b>
    </span>
  );
};

/** "Used 2 here · 4 in all": a menu of them, each one a link. `fetched`: the server's list, for the other videos. */
const UsedIn: React.FC<{ docId: string; fetched: LibraryUse[] | null; refetch: () => void }> = ({ docId, fetched, refetch }) => {
  const open = useUsesMenu((m) => m.open);
  const setOpen = (o: boolean) => useUsesMenu.setState({ open: o });
  const lesson = useStore((s) => s.doc.lesson);
  const library = useStore((s) => s.doc.library);
  const here = React.useMemo(() => usesHere(docId, lesson, library), [docId, lesson, library]);
  const uses = React.useMemo(() => allUses(docId, lesson, library, fetched), [docId, lesson, library, fetched]);
  const box = React.useRef<HTMLSpanElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    // Esc shuts it and does nothing else: the stage keeps its selection. A dialog over it takes its own Esc.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || document.querySelector('.modal-back')) return;
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc, true);
    };
  }, [open]);
  // Opened on another doc, or left open: it starts shut.
  React.useEffect(() => () => setOpen(false), [docId]);
  const go = async (u: LibraryUse) => {
    setOpen(false);
    const s = useStore.getState();
    if (u.doc) return openLib(u.doc.kind, u.doc.id);
    if (!u.lesson || !u.scene) return;
    if (u.lesson !== s.lessonId) await s.openLesson(u.lesson);
    const now = useStore.getState();
    if (now.lessonId !== u.lesson) return;
    if (!now.doc.lesson?.scenes[u.scene]) return now.flash(`${u.label} isn't in the video any more.`);
    // The scene it came from is as it was left, parked and all; another starts at its beginning. Then the instance is
    // picked, and the playhead goes where it comes on if it isn't on yet.
    if (now.sceneId !== u.scene) now.setScene(u.scene);
    now.setMode('stage');
    openUse(u.scene, docId);
  };
  if (!uses.length) return null;
  return (
    <span className="menuwrap" ref={box}>
      <button
        className="uses"
        aria-expanded={open}
        onClick={() => {
          if (!open) refetch();
          setOpen(!open);
        }}
        title={`Edits here show up in all of these. ${here.length} here: this video's scenes and the library's docs and templates. ${uses.length} in all: every video's too. Click for the list.`}
      >
        used {here.length} here · {uses.length} in all ▾
      </button>
      {open && (
        <div className="menu">
          {uses.map((u, i) => (
            <button key={i} disabled={!u.doc && !u.scene} onClick={() => void go(u)} title={u.doc || u.scene ? 'Open it' : 'Templates open from the Stage palette'}>
              {u.label}
            </button>
          ))}
        </div>
      )}
    </span>
  );
};
