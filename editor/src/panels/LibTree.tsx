import React from 'react';
import type { LibraryDoc } from '../../../src/doc/types';
import { askConfirm, askText } from '../dialog';
import { renameLibDoc } from '../actions';
import {
  buildTree,
  cleanFolder,
  deleteFolder,
  filterTree,
  folderDeleteNote,
  folderOf,
  isOpen,
  joinFolder,
  leafOf,
  libKey,
  moveDocs,
  moveFolder,
  newFolder,
  parentOf,
  reveal,
  setOpen,
  useFolders,
  type FolderNode,
  type LibKind,
} from '../lib-folders';
import { usesHere } from '../lib-uses';
import { openLib } from '../nav';
import { useStore } from '../store';
import { plural } from '../ui';

/** Drags inside the tree (a doc or a folder), kept apart from the palette's drags onto the stage. */
const TREE = 'application/x-vo-studio-libtree';
type TreeDrag = { kind: LibKind; doc?: string; folder?: string };

type Row = { t: 'folder'; node: FolderNode; depth: number; open: boolean } | { t: 'doc'; doc: LibraryDoc; depth: number };
type Cursor = { t: 'folder'; path: string } | { t: 'doc'; id: string } | null;

const rowKey = (r: Row) => (r.t === 'folder' ? `f:${r.node.path}` : `d:${r.doc.id}`);
const sameRow = (r: Row, c: Cursor) => !!c && (r.t === 'folder' ? c.t === 'folder' && c.path === r.node.path : c.t === 'doc' && c.id === r.doc.id);

/**
 * The Layouts or Components list as folders. Click a folder to open it, drag
 * docs and folders to move them, arrow keys to walk it. "+ New" and "+ Folder"
 * go in the folder last clicked, or beside the open doc.
 */
export const LibTree: React.FC<{ kind: LibKind; onCreate: (folder: string) => void }> = ({ kind, onCreate }) => {
  const key = libKey(kind);
  const lib = useStore((s) => s.doc.library[key]);
  const lesson = useStore((s) => s.doc.lesson);
  const selected = useStore((s) => s.libSel[kind]);
  const folders = useFolders();
  const kept = useStore((s) => s.doc.folders?.[kind]);
  const [q, setQ] = React.useState('');
  const [cursor, setCursor] = React.useState<Cursor>(null);
  const [over, setOver] = React.useState<string | null>(null);
  const box = React.useRef<HTMLDivElement>(null);

  const docs = React.useMemo(() => Object.values(lib), [lib]);
  const tree = React.useMemo(() => buildTree(docs, kept ?? []), [docs, kept]);
  const shown = React.useMemo(() => filterTree(tree, q.trim()), [tree, q]);
  const rows = React.useMemo(() => {
    const out: Row[] = [];
    const walk = (n: FolderNode, depth: number) => {
      for (const f of n.folders) {
        const open = !!q.trim() || isOpen(folders, kind, f.path);
        out.push({ t: 'folder', node: f, depth, open });
        if (open) walk(f, depth + 1);
      }
      for (const d of n.docs) out.push({ t: 'doc', doc: d, depth });
    };
    if (shown) walk(shown, 0);
    return out;
  }, [shown, folders, kind, q]);

  // The open doc is always in view: its folders open, and the cursor on it.
  const current = selected ? lib[selected] : undefined;
  React.useEffect(() => {
    if (!current) return;
    reveal(kind, folderOf(current));
    setCursor({ t: 'doc', id: current.id });
  }, [kind, current?.id, current && folderOf(current)]);
  React.useEffect(() => {
    if (current) box.current?.querySelector(`[data-row="d:${CSS.escape(current.id)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [current?.id, rows.length]);

  /** Where "+ New" and "+ Folder" put things. */
  const target = cursor?.t === 'folder' ? cursor.path : current ? folderOf(current) : '';

  // Uses here: this video's scenes and the library's docs and templates. The doc's "used in" chip adds every video.
  const library = useStore((s) => s.doc.library);
  const usedHere = (id: string) => usesHere(id, lesson, library).length;

  const addFolder = async (parent: string) => {
    const name = await askText(parent ? `New folder in ${parent.split('/').join(' / ')}` : 'New folder', '', { hint: 'A / in the name makes folders inside folders.' });
    if (!name) return;
    const p = newFolder(kind, parent, name);
    if (p) setCursor({ t: 'folder', path: p });
  };

  const renameFolder = async (path: string) => {
    const name = await askText('Rename the folder', leafOf(path), { hint: 'A / moves it: "Value/Ledgers" puts it in Value.' });
    // Empty after trimming (a bare "/") would merge it into its parent.
    if (!name || !cleanFolder(name) || cleanFolder(name) === leafOf(path)) return;
    const to = joinFolder(parentOf(path), name);
    if (moveFolder(kind, path, to)) setCursor({ t: 'folder', path: to });
  };

  const removeFolder = async (n: FolderNode) => {
    const note = folderDeleteNote(n, kind);
    if (n.count && note && !(await askConfirm(`Delete the folder "${n.name}"?`, { message: `${note} Nothing is deleted but the folder.`, ok: 'Delete folder' }))) return;
    deleteFolder(kind, n.path);
    setCursor(parentOf(n.path) ? { t: 'folder', path: parentOf(n.path) } : null);
  };

  const renameDoc = async (d: LibraryDoc) => {
    const name = await askText(`Rename the ${kind}`, d.name);
    if (name && name !== d.name) renameLibDoc(kind, d.id, name);
  };

  const pick = (r: Row) => {
    if (r.t === 'doc') {
      setCursor({ t: 'doc', id: r.doc.id });
      openLib(kind, r.doc.id);
    } else setCursor({ t: 'folder', path: r.node.path });
  };

  const onKey = (e: React.KeyboardEvent) => {
    const handled = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    // Keys meant for the list never reach the canvas behind it (arrows would nudge, Delete would delete).
    const ours = /^(Arrow|Home$|End$|Enter$|F2$|Delete$|Backspace$)/.test(e.key);
    // Nor do the canvas's other single keys (Space plays, g ghosts, = zooms, . parks). The mode digits, ?, Esc and
    // anything with Ctrl, Cmd or Alt (undo, save) still go on to the whole editor.
    if (!ours && !e.ctrlKey && !e.metaKey && !e.altKey && !/^([1-6?]|Escape)$/.test(e.key)) e.stopPropagation();
    const at = rows.findIndex((r) => sameRow(r, cursor));
    // No cursor on a visible row (a filter hid it, its doc was deleted): only the keys that put one there.
    if (at < 0) {
      if (rows.length && (e.key === 'ArrowDown' || e.key === 'Home')) pick(rows[0]);
      else if (rows.length && (e.key === 'ArrowUp' || e.key === 'End')) pick(rows[rows.length - 1]);
      if (ours) handled();
      return;
    }
    const i = at;
    const r = rows[i];
    const go = (j: number) => pick(rows[Math.max(0, Math.min(rows.length - 1, j))]);
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(rows.length - 1);
    else if (e.key === 'ArrowRight' && r.t === 'folder') r.open ? go(i + 1) : setOpen(kind, r.node.path, true);
    else if (e.key === 'ArrowLeft') {
      if (r.t === 'folder' && r.open && !q.trim()) setOpen(kind, r.node.path, false);
      else {
        const up = r.t === 'folder' ? parentOf(r.node.path) : folderOf(r.doc);
        if (up) setCursor({ t: 'folder', path: up });
      }
    } else if (e.key === 'Enter' && r.t === 'folder') setOpen(kind, r.node.path, !r.open);
    else if (e.key === 'F2') void (r.t === 'folder' ? renameFolder(r.node.path) : renameDoc(r.doc));
    else if ((e.key === 'Delete' || e.key === 'Backspace') && r.t === 'folder') void removeFolder(r.node);
    else if (!ours) return;
    handled();
  };

  // The cursor follows the keys into view.
  React.useEffect(() => {
    if (cursor?.t === 'folder') box.current?.querySelector(`[data-row="f:${CSS.escape(cursor.path)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  const dragStart = (e: React.DragEvent, p: TreeDrag) => {
    e.stopPropagation();
    e.dataTransfer.setData(TREE, JSON.stringify(p));
    e.dataTransfer.effectAllowed = 'move';
  };
  const dragOver = (e: React.DragEvent, folder: string) => {
    if (!e.dataTransfer.types.includes(TREE)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    if (over !== folder) setOver(folder);
  };
  const drop = (e: React.DragEvent, folder: string) => {
    setOver(null);
    const raw = e.dataTransfer.getData(TREE);
    if (!raw) return;
    e.preventDefault();
    e.stopPropagation();
    const p = JSON.parse(raw) as TreeDrag;
    if (p.kind !== kind) return;
    if (p.doc) moveDocs(kind, [p.doc], folder);
    else if (p.folder && parentOf(p.folder) !== folder) {
      const to = joinFolder(folder, leafOf(p.folder));
      if (moveFolder(kind, p.folder, to)) setCursor({ t: 'folder', path: to });
    }
  };

  return (
    <>
      <h3
        className={over === '' ? 'drop' : ''}
        onDragOver={(e) => dragOver(e, '')}
        onDragLeave={() => setOver(null)}
        onDrop={(e) => drop(e, '')}
        title="Drop here for the top level"
      >
        {key === 'layouts' ? 'Layouts' : 'Components'}
        <span className="spacer" />
        <button className="small" onClick={() => void addFolder(target)} title={target ? `New folder in ${target}` : 'New folder'}>
          + Folder
        </button>
        <button className="small" onClick={() => onCreate(target)} title={target ? `New ${kind} in ${target}` : `New ${kind}`}>
          + New
        </button>
      </h3>
      {(docs.length > 6 || tree.folders.length > 0 || q) && (
        <div className="search">
          <input
            placeholder={`Find a ${kind}…`}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              // Esc leaves the filter, as it does an asset search, the Layers filter and the palette's, and the keys go
              // back to the editor. What is typed stays, and so does the list it filters.
              if (e.key === 'Escape' && !e.nativeEvent.isComposing) e.currentTarget.blur();
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                box.current?.focus();
                if (rows[0]) pick(rows[0]);
              }
            }}
          />
        </div>
      )}
      <div
        ref={box}
        className={`list tree${over === '' ? ' drop' : ''}`}
        tabIndex={0}
        onKeyDown={onKey}
        onDragOver={(e) => dragOver(e, '')}
        onDragLeave={(e) => e.currentTarget === e.target && setOver(null)}
        onDrop={(e) => drop(e, '')}
      >
        {rows.map((r) => {
          const pad = { paddingLeft: 10 + r.depth * 14 };
          const cur = sameRow(r, cursor) ? ' cursor' : '';
          if (r.t === 'folder') {
            const n = r.node;
            return (
              <div
                key={rowKey(r)}
                data-row={rowKey(r)}
                className={`item folder${cur}${over === n.path ? ' drop' : ''}`}
                style={pad}
                draggable
                onDragStart={(e) => dragStart(e, { kind, folder: n.path })}
                onDragEnd={() => setOver(null)}
                onDragOver={(e) => dragOver(e, n.path)}
                onDrop={(e) => drop(e, n.path)}
                onClick={() => {
                  setCursor({ t: 'folder', path: n.path });
                  if (!q.trim()) setOpen(kind, n.path, !r.open);
                }}
                title={`${n.path.split('/').join(' / ')}: click to ${r.open ? 'close' : 'open'}, drag to move, F2 to rename`}
              >
                <span className={`twisty${r.open ? ' open' : ''}`} aria-hidden="true">
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M9 6l6 6-6 6" />
                  </svg>
                </span>
                {/* A folder as a line drawing in the text's dim, centred on the name. */}
                <svg className="ficon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 6.5A1.5 1.5 0 014.5 5h4.6l2 2.2h8.4A1.5 1.5 0 0121 8.7v9.8a1.5 1.5 0 01-1.5 1.5h-15A1.5 1.5 0 013 18.5z" />
                </svg>
                <span className="fname">{n.name}</span>
                <span className="meta">{n.count || 'empty'}</span>
                <span className="tools">
                  <button className="small ghost" title="New folder inside" onClick={(e) => (e.stopPropagation(), void addFolder(n.path))}>
                    +
                  </button>
                  <button className="small ghost" title="Rename (F2)" onClick={(e) => (e.stopPropagation(), void renameFolder(n.path))}>
                    ✎
                  </button>
                  <button className="small ghost danger" title="Delete the folder; what's in it moves up" onClick={(e) => (e.stopPropagation(), void removeFolder(n))}>
                    ✕
                  </button>
                </span>
              </div>
            );
          }
          const d = r.doc;
          const uses = usedHere(d.id);
          return (
            <div
              key={rowKey(r)}
              data-row={rowKey(r)}
              className={`item${selected === d.id ? ' active' : ''}${cur}`}
              style={{ paddingLeft: pad.paddingLeft + 14 }}
              draggable
              onDragStart={(e) => dragStart(e, { kind, doc: d.id })}
              onDragEnd={() => setOver(null)}
              onDragOver={(e) => dragOver(e, folderOf(d))}
              onDrop={(e) => drop(e, folderOf(d))}
              onClick={(e) => {
                pick(r);
                // A doc opened with the mouse leaves the keys to the editor, as a click on a row of Layers does: Space
                // previews it, . parks, = zooms. The list (its parent) took the focus on the press. The keys walk the
                // list from its filter's ↓ or a Tab, and a folder clicked keeps them for F2 and Delete.
                e.currentTarget.parentElement?.blur();
              }}
              title={[d.description, q.trim() && folderOf(d) ? `in ${folderOf(d).split('/').join(' / ')}` : ''].filter(Boolean).join('\n') || undefined}
            >
              <span>{d.name}</span>
              <span className="meta" title={uses ? `Used in ${plural(uses, 'place')} here: this video's scenes and the library's docs and templates. Open it to see every video's.` : undefined}>
                {[d.params.length ? plural(d.params.length, 'slot') : '', uses ? `${uses} here` : ''].filter(Boolean).join(' · ')}
              </span>
            </div>
          );
        })}
        {!docs.length && !tree.folders.length && <div className="hint" style={{ padding: '0 12px 8px' }}>No {key} yet.</div>}
        {q.trim() && !rows.length && <div className="hint" style={{ padding: '0 12px 8px' }}>Nothing matches “{q.trim()}”.</div>}
      </div>
    </>
  );
};
