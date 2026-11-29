import type { ElementType } from '../../src/doc/types';

/** Drag payloads between the palette, an asset library's panel, and the canvas. */
export const DND = 'application/x-vo-studio';

export type DragPayload =
  | { kind: 'element'; type: ElementType | (string & {}) }
  | { kind: 'library'; ref: string }
  | { kind: 'template'; ref: string }
  /** An asset library's entry: `asset` is the kind (`AssetKind.kind`), `id` the library's id for it. */
  | { kind: 'asset'; asset: string; id: string; name: string };

export const setDrag = (e: React.DragEvent, p: DragPayload) => {
  e.dataTransfer.setData(DND, JSON.stringify(p));
  e.dataTransfer.effectAllowed = 'copy';
};

export const getDrag = (e: React.DragEvent): DragPayload | null => {
  const raw = e.dataTransfer.getData(DND);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as DragPayload;
  } catch {
    return null;
  }
};

export const hasDrag = (e: React.DragEvent) => e.dataTransfer.types.includes(DND);

/** Files dragged in from outside the page: a picture, a clip or a sound to import. */
export const hasFiles = (e: React.DragEvent | DragEvent) => !!e.dataTransfer?.types.includes('Files');

/**
 * What a panel hears of an asset tile dropped on the stage. Called as the drop begins, before it changes anything (the
 * canvas is still as it was), with the tile's asset kind and its library id; what it returns, if anything, is called
 * once the drop has landed or failed, with whether it took.
 */
export type TileDropListener = (asset: string, id: string) => ((ok: boolean) => void) | void;

const tileDropListeners = new Set<TileDropListener>();

/**
 * Hear of each asset tile dropped on the stage, before and after (TileDropListener): for a panel that tracks what its
 * tiles just placed. Every kind's drops are told, so a listener looks at `asset`. Returns what stops it.
 */
export const onTileDrop = (fn: TileDropListener): (() => void) => {
  tileDropListeners.add(fn);
  return () => void tileDropListeners.delete(fn);
};

/** The stage's side of onTileDrop: tell the listeners a tile's drop is beginning; what comes back tells them how it ended. */
export const tileDropping = (asset: string, id: string): ((ok: boolean) => void) => {
  const after = [...tileDropListeners].flatMap((fn) => fn(asset, id) ?? []);
  return (ok) => after.forEach((f) => f(ok));
};
