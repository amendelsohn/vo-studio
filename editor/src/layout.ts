import { create } from 'zustand';

/**
 * How the side panels are laid out, for this browser: each mode's panel widths as dragged, and whether the side panels
 * are folded away (`\`, or the button in the top bar) to give the stage or the script the whole window. Kept apart from
 * the editor's store: none of it is the video's, nothing undoes it, and a drag re-renders only the workspace.
 */
export type Side = 'l' | 'r';

const WIDTHS = 'vo-studio.cols';
const FOLD = 'vo-studio.fold';

const read = <T>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
};
const write = (key: string, v: unknown) => {
  try {
    if (v === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // Private windows and full storage: the layout just isn't kept.
  }
};

interface LayoutState {
  /** `<mode>.<side>` → px. A width not here is the panel's own. */
  widths: Record<string, number>;
  fold: boolean;
  setWidth: (key: string, w: number | null) => void;
  toggleFold: () => void;
}

export const useLayout = create<LayoutState>((set, get) => ({
  widths: read<Record<string, number>>(WIDTHS, {}),
  fold: read<boolean>(FOLD, false) === true,
  setWidth: (key, w) => {
    const widths = { ...get().widths };
    if (w === null) delete widths[key];
    else widths[key] = Math.round(w);
    write(WIDTHS, widths);
    set({ widths });
  },
  toggleFold: () => {
    const fold = !get().fold;
    write(FOLD, fold);
    set({ fold });
  },
}));

/** A side panel's own width, as the grid gives it before any drag. */
export const OWN: Record<Side, string> = { l: 'minmax(210px, 300px)', r: 'minmax(250px, 330px)' };
/** The window width at and under which the side panels start narrower, for the stage or the script. */
export const NARROW_AT = 1360;
/** A side panel's own width in a window `NARROW_AT` wide or less. */
export const OWN_NARROW: Record<Side, string> = { l: 'minmax(200px, 272px)', r: 'minmax(230px, 300px)' };
/** How narrow and how wide a dragged panel goes: wide enough for a field and its label, and never most of the window. */
export const MIN_W = 180;
export const maxW = () => Math.max(MIN_W, Math.min(640, window.innerWidth * 0.4));
