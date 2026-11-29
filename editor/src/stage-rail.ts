import { create } from 'zustand';
import { rovingKey } from './ui';

/**
 * Stage's left rail: which editor it shows (the scene's, or the selected element's), and which of the scene editor's
 * tabs. Kept apart from the editor's store: none of it is the video's and nothing undoes it. The tab is kept for this
 * browser; the editor isn't, since an element has to be selected to open its editor.
 */
export type RailEditor = 'scene' | 'element';
export type RailTab = 'cue' | 'library' | 'scene';
export const RAIL_TABS: { id: RailTab; label: string; hint: string }[] = [
  { id: 'cue', label: 'Cue', hint: 'The cue the playhead is on: its word, offset, and what happens there' },
  { id: 'library', label: 'Library', hint: 'Assets, elements, components, layouts and templates to drag onto the stage' },
  { id: 'scene', label: 'Scene', hint: 'Background, timing, camera and layers' },
];

const TAB = 'vo-studio.stage.tab';
const readTab = (): RailTab => {
  try {
    const v = localStorage.getItem(TAB);
    return v === 'library' || v === 'scene' ? v : 'cue';
  } catch {
    return 'cue';
  }
};

interface RailState {
  editor: RailEditor;
  tab: RailTab;
  /** Where the rail was when an asset pick took it to Library: it goes back there when the pick ends. */
  pickFrom: { editor: RailEditor; tab: RailTab } | null;
  setTab: (tab: RailTab) => void;
  open: (editor: RailEditor) => void;
  /** An asset pick started (the Library shows the assets) or ended. */
  picking: (on: boolean) => void;
}

export const useRail = create<RailState>((set, get) => ({
  editor: 'scene',
  tab: readTab(),
  pickFrom: null,
  setTab: (tab) => {
    try {
      localStorage.setItem(TAB, tab);
    } catch {
      // Private windows: the tab just isn't kept.
    }
    set({ tab, editor: 'scene', pickFrom: null });
  },
  open: (editor) => set({ editor, pickFrom: null }),
  picking: (on) => {
    const s = get();
    if (on) {
      if (s.pickFrom || (s.editor === 'scene' && s.tab === 'library')) return;
      // Not setTab: the tab kept for this browser is the one picked, and it comes back after.
      set({ pickFrom: { editor: s.editor, tab: s.tab }, editor: 'scene', tab: 'library' });
    } else if (s.pickFrom) set({ ...s.pickFrom, pickFrom: null });
  },
}));

/** The editor to draw: the element editor needs something selected, and with nothing it is the scene's. */
export const railShown = (editor: RailEditor, selected: number): RailEditor => (editor === 'element' && selected > 0 ? 'element' : 'scene');

/** The tab a key moves to in the rail's tab row (the ARIA tabs pattern): ← and → wrap round, Home and End the ends. */
export const tabKey = (key: string, from: RailTab): RailTab | null => {
  const to = rovingKey(key, RAIL_TABS.findIndex((x) => x.id === from), RAIL_TABS.length);
  return to === null ? null : RAIL_TABS[to].id;
};

/** The ids that tie a tab to the panel it shows. */
export const railTabId = (tab: RailTab) => `rail-tab-${tab}`;
export const RAIL_PANEL = 'rail-tabpanel';
