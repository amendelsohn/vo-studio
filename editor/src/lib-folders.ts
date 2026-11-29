import { create } from 'zustand';
import type { LibraryDoc } from '../../src/doc/types';
import { KEPT_FOLDERS, useStore, type Docs } from './store';

/**
 * Library folders. A doc's folder is a field on the doc (`folder: "Value/Ledgers"`),
 * so moving one is an ordinary edit: it undoes, saves and merges like any other.
 * The files stay flat in content/library, where renders find them by id.
 *
 * A folder exists while something is in it. An empty one (just made, or just
 * emptied by a move) is kept in this browser (`Docs.folders`) until something
 * goes in it or it is deleted. Every folder change is one undo step.
 */

export type LibKind = 'layout' | 'component';
export const libKey = (k: LibKind) => (k === 'layout' ? 'layouts' : 'components');

/** A folder path: names trimmed and joined by `/`. '' is the top level. */
export const cleanFolder = (s: string | undefined): string =>
  (s ?? '')
    .split('/')
    .map((x) => x.trim())
    .filter(Boolean)
    .join('/');

export const parentOf = (path: string) => path.split('/').slice(0, -1).join('/');
export const leafOf = (path: string) => path.split('/').pop() ?? '';
export const joinFolder = (a: string, b: string) => cleanFolder(`${a}/${b}`);
/** `path` is `folder` or inside it. Everything is inside the top level. */
export const within = (path: string, folder: string) => !folder || path === folder || path.startsWith(`${folder}/`);
export const folderOf = (d: { folder?: string }) => cleanFolder(d.folder);

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
/** Folder paths a name at a time, so a folder's sub-folders sort right after it. */
const byPath = (a: string, b: string) => {
  const x = a.split('/');
  const y = b.split('/');
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const c = byName(x[i], y[i]) || (x[i] < y[i] ? -1 : x[i] > y[i] ? 1 : 0);
    if (c) return c;
  }
  return x.length - y.length;
};

/** Every folder: the ones docs sit in, their parents, and the empty ones kept here. Sorted, parents first. */
export const allFolders = (docs: LibraryDoc[], kept: string[]): string[] => {
  const out = new Set<string>();
  const add = (p: string) => {
    for (let q = cleanFolder(p); q; q = parentOf(q)) out.add(q);
  };
  docs.forEach((d) => add(folderOf(d)));
  kept.forEach(add);
  return [...out].sort(byPath);
};

export interface FolderNode {
  path: string;
  name: string;
  folders: FolderNode[];
  docs: LibraryDoc[];
  /** Docs in it and everything under it. */
  count: number;
}

export const buildTree = (docs: LibraryDoc[], kept: string[]): FolderNode => {
  const root: FolderNode = { path: '', name: '', folders: [], docs: [], count: 0 };
  const nodes = new Map<string, FolderNode>([['', root]]);
  const node = (p: string): FolderNode => {
    let n = nodes.get(p);
    if (!n) {
      n = { path: p, name: leafOf(p), folders: [], docs: [], count: 0 };
      nodes.set(p, n);
      node(parentOf(p)).folders.push(n);
    }
    return n;
  };
  allFolders(docs, kept).forEach(node);
  for (const d of docs) node(folderOf(d)).docs.push(d);
  const finish = (n: FolderNode): number => {
    n.folders.sort((a, b) => byName(a.name, b.name));
    n.docs.sort((a, b) => byName(a.name, b.name));
    n.count = n.docs.length + n.folders.reduce((t, f) => t + finish(f), 0);
    return n.count;
  };
  finish(root);
  return root;
};

/** A doc matches a filter on its name, about, tags or folder. */
export const docMatches = (d: LibraryDoc, q: string) =>
  !q || `${d.name} ${d.description ?? ''} ${(d.tags ?? []).join(' ')} ${folderOf(d)}`.toLowerCase().includes(q.toLowerCase());

/** The tree cut down to what matches: a folder whose name matches keeps all of it. */
export const filterTree = (n: FolderNode, q: string): FolderNode | null => {
  if (!q) return n;
  if (n.path && n.name.toLowerCase().includes(q.toLowerCase())) return n;
  const folders = n.folders.map((f) => filterTree(f, q)).filter((f): f is FolderNode => !!f);
  const docs = n.docs.filter((d) => docMatches(d, q));
  if (n.path && !folders.length && !docs.length) return null;
  return { ...n, folders, docs, count: docs.length + folders.reduce((t, f) => t + f.count, 0) };
};

export const findNode = (root: FolderNode, path: string): FolderNode | null => {
  if (root.path === path) return root;
  for (const f of root.folders) if (within(path, f.path)) return findNode(f, path);
  return null;
};

/* ------------------------------------------------- this browser's folder state */

const OPEN_KEY = 'vo-studio.libFolders.open';

interface FolderState {
  /** Which folders are open in the tree, by `kind:path`. */
  open: Record<string, true>;
  /** The folder the Stage palette is browsing, per kind. */
  browsing: Record<LibKind, string>;
}

const loadOpen = (): Record<string, true> => {
  try {
    return (JSON.parse(localStorage.getItem(OPEN_KEY) ?? 'null') as Record<string, true> | null) ?? {};
  } catch {
    return {};
  }
};

export const useFolders = create<FolderState>(() => ({ open: loadOpen(), browsing: { layout: '', component: '' } }));

const store = (key: string, v: unknown) => {
  try {
    const raw = JSON.stringify(v);
    if (localStorage.getItem(key) !== raw) localStorage.setItem(key, raw);
  } catch {
    /* private window: folders still work, empty ones just don't outlive the tab */
  }
};

useFolders.subscribe((s, prev) => s.open !== prev.open && store(OPEN_KEY, s.open));
// The kept empty folders live in the doc (so they undo); this browser keeps them, and other tabs follow.
useStore.subscribe((s, prev) => s.doc.folders !== prev.doc.folders && s.doc.folders && store(KEPT_FOLDERS, s.doc.folders));
window.addEventListener('storage', (e) => {
  if (e.key !== KEPT_FOLDERS || !e.newValue) return;
  try {
    const v = JSON.parse(e.newValue) as Docs['folders'];
    if (v) useStore.setState((s) => ({ doc: { ...s.doc, folders: { layout: v.layout ?? [], component: v.component ?? [] } } }));
  } catch {
    /* another tab wrote something unreadable: keep ours */
  }
});

const openKey = (kind: LibKind, path: string) => `${kind}:${path}`;
export const isOpen = (s: FolderState, kind: LibKind, path: string) => !path || !!s.open[openKey(kind, path)];

export const setOpen = (kind: LibKind, path: string, open: boolean) =>
  useFolders.setState((s) => {
    if (open === !!s.open[openKey(kind, path)]) return {};
    const next = { ...s.open };
    if (open) next[openKey(kind, path)] = true;
    else delete next[openKey(kind, path)];
    return { open: next };
  });

/** Open a folder and every folder above it. */
export const reveal = (kind: LibKind, path: string) =>
  useFolders.setState((s) => {
    const shut: string[] = [];
    for (let p = cleanFolder(path); p; p = parentOf(p)) if (!s.open[openKey(kind, p)]) shut.push(p);
    if (!shut.length) return {};
    return { open: { ...s.open, ...Object.fromEntries(shut.map((p) => [openKey(kind, p), true as const])) } };
  });

/** Carry the open folders through a rename or move. */
const remapOpen = (kind: LibKind, fn: (p: string) => string | null) =>
  useFolders.setState((s) => {
    const open: Record<string, true> = {};
    for (const k of Object.keys(s.open)) {
      if (!k.startsWith(`${kind}:`)) open[k] = true;
      else {
        const to = fn(k.slice(kind.length + 1));
        if (to) open[openKey(kind, to)] = true;
      }
    }
    return { open };
  });

export const keptOf = (d: Docs, kind: LibKind) => d.folders?.[kind] ?? [];
const docsIn = (d: Docs, kind: LibKind) => Object.values(d.library[libKey(kind)]);
const folderSet = (d: Docs, kind: LibKind) => new Set(allFolders(docsIn(d, kind), keptOf(d, kind)));
const existing = (kind: LibKind) => folderSet(useStore.getState().doc, kind);
/** An existing folder with this path: the exact one, else one typed in another case ("ledgers" is "Ledgers"). */
const clash = (kind: LibKind, path: string) => {
  const all = [...existing(kind)];
  return all.find((p) => p === path) ?? all.find((p) => p.toLowerCase() === path.toLowerCase());
};
/**
 * A typed path with each level spelt as the folder already there ("value/misc" goes in "Value"), unless that folder is
 * one `skip` rules out (the folder being renamed, so a change of case alone still goes through).
 */
const canonical = (kind: LibKind, path: string, skip: (p: string) => boolean = () => false) =>
  cleanFolder(path)
    .split('/')
    .filter(Boolean)
    .reduce((at, part) => {
      const p = joinFolder(at, part);
      const had = clash(kind, p);
      return had && !skip(had) ? had : p;
    }, '');

/**
 * One undo step for a folder change. `fn` edits the docs (and may rewrite the
 * kept list); a folder it empties stays, empty, unless `unkeep` says it went on
 * purpose. A kept folder that now holds a doc needs no entry.
 */
const folderEdit = (kind: LibKind, fn: (x: Docs) => void, unkeep: (p: string) => boolean = () => false) =>
  useStore.getState().edit((x) => {
    const before = folderSet(x, kind);
    fn(x);
    const after = folderSet(x, kind);
    const docs = docsIn(x, kind);
    const kept = [...new Set([...keptOf(x, kind), ...[...before].filter((p) => !after.has(p) && !unkeep(p))])].filter(
      (p) => !docs.some((d) => within(folderOf(d), p)),
    );
    const was = keptOf(x, kind);
    if (kept.length !== was.length || kept.some((p, i) => p !== was[i])) x.folders = { layout: [], component: [], ...x.folders, [kind]: kept };
  });

/* ------------------------------------------------------------------ actions */

/** A new empty folder inside `parent`. Returns its path, or null if the name is taken or empty. */
export const newFolder = (kind: LibKind, parent: string, name: string): string | null => {
  const path = canonical(kind, joinFolder(parent, name));
  if (!path || path === cleanFolder(parent)) return null;
  const had = clash(kind, path);
  if (had) {
    useStore.getState().flash(`There's already a folder "${had}".`);
    return null;
  }
  folderEdit(kind, (x) => void (x.folders = { layout: [], component: [], ...x.folders, [kind]: [...keptOf(x, kind), path] }));
  reveal(kind, path);
  return path;
};

/** Move docs into `to` ('' for the top level), as one undo step. A folder the move empties stays, empty. */
export const moveDocs = (kind: LibKind, ids: string[], to: string) => {
  // A folder typed in another case is the one that's there ("ledgers" goes in "Ledgers"), at every level of the path.
  const dest = canonical(kind, to);
  const st = useStore.getState();
  const moving = ids.filter((id) => {
    const d = st.doc.library[libKey(kind)][id];
    return d && folderOf(d) !== dest;
  });
  if (!moving.length) return;
  folderEdit(kind, (x) => {
    for (const id of moving) {
      const d = x.library[libKey(kind)][id];
      if (!d) continue;
      if (dest) d.folder = dest;
      else delete d.folder;
    }
  });
  reveal(kind, dest);
};

/** Delete a doc; a folder it leaves empty stays. */
export const deleteDoc = (kind: LibKind, id: string) => folderEdit(kind, (x) => void delete x.library[libKey(kind)][id]);

/**
 * Move or rename a folder: everything inside `from` goes to `to`, sub-folders
 * and all, as one undo step. A folder of that name already there is merged into.
 */
export const moveFolder = (kind: LibKind, from: string, to: string): boolean => {
  const src = cleanFolder(from);
  // Parents typed in another case are the ones there; the folder itself may be changing case.
  const dest = canonical(kind, to, (p) => within(p, src));
  const st = useStore.getState();
  if (!src || !dest || src === dest) return false;
  // Inside itself, however the path is typed ("value/sub" is inside "Value"); a change of case alone is a rename.
  if (dest.toLowerCase().startsWith(`${src.toLowerCase()}/`)) {
    st.flash(`"${leafOf(src)}" can't go inside itself.`);
    return false;
  }
  // "ledgers" onto "Ledgers" is the same folder: merge into the one there.
  const had = clash(kind, dest);
  const target = had && !within(had, src) ? had : dest;
  const re = (p: string) => (within(p, src) ? target + p.slice(src.length) : p);
  folderEdit(
    kind,
    (x) => {
      for (const d of docsIn(x, kind)) if (within(folderOf(d), src)) d.folder = re(folderOf(d));
      x.folders = { layout: [], component: [], ...x.folders, [kind]: keptOf(x, kind).map(re) };
    },
    (p) => within(p, src),
  );
  remapOpen(kind, re);
  reveal(kind, target);
  if (had && had !== src) st.flash(`Merged into the folder "${had}" that was already there.`);
  return true;
};

/**
 * What deleting folder `n` does, as its confirm says it: the docs right in it and its sub-folders move up a level, a
 * sub-folder with what is in it ("Its folder "Kit" (1 component) moves up to the top level."). Null when it's empty.
 */
export const folderDeleteNote = (n: FolderNode, kind: LibKind): string | null => {
  const count = (k: number) => `${k} ${k === 1 ? kind : `${kind}s`}`;
  const and = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : (xs[0] ?? ''));
  const subs = n.folders.map((f) => `"${f.name}" (${count(f.count)})`);
  const what = [n.docs.length ? count(n.docs.length) : '', subs.length ? `${subs.length === 1 ? 'folder' : 'folders'} ${and(subs)}` : ''].filter(Boolean);
  if (!what.length) return null;
  const up = parentOf(n.path) ? `"${parentOf(n.path)}"` : 'the top level';
  return `Its ${what.join(' and ')} ${n.docs.length + n.folders.length === 1 ? 'moves' : 'move'} up to ${up}.`;
};

/** Delete a folder, as one undo step: what's in it, docs and sub-folders, moves up one level. */
export const deleteFolder = (kind: LibKind, path: string) => {
  const src = cleanFolder(path);
  if (!src) return;
  const up = parentOf(src);
  const re = (p: string) => (within(p, src) ? joinFolder(up, p.slice(src.length)) : p);
  folderEdit(
    kind,
    (x) => {
      for (const d of docsIn(x, kind)) {
        if (!within(folderOf(d), src)) continue;
        const f = re(folderOf(d));
        if (f) d.folder = f;
        else delete d.folder;
      }
      x.folders = { layout: [], component: [], ...x.folders, [kind]: keptOf(x, kind).filter((p) => p !== src).map(re).filter(Boolean) };
    },
    (p) => within(p, src),
  );
  remapOpen(kind, (p) => (p === src ? null : re(p) || null));
};
