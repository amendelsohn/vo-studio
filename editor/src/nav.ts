import type { LibKind } from './lib-folders';
import { useStore, type Crumb } from './store';

/** Where the editor is now, as a place to come back to. */
export const here = (): Crumb => {
  const s = useStore.getState();
  if (s.mode === 'layouts' || s.mode === 'components') {
    const kind: LibKind = s.mode === 'layouts' ? 'layout' : 'component';
    const id = s.libSel[kind];
    const d = id ? s.doc.library[s.mode][id] : undefined;
    return { mode: s.mode, sceneId: s.sceneId, lib: d ? { kind, id: d.id } : undefined, label: d?.name ?? s.mode };
  }
  // Scene titles carry their own S-number ("S2 · Blocking").
  const sc = s.sceneId ? s.doc.lesson?.scenes[s.sceneId] : undefined;
  return { mode: s.mode, sceneId: s.sceneId, label: sc ? sc.title || s.sceneId! : s.mode };
};

/** "Edit master": open a library doc, with where it was opened from added to the breadcrumbs. */
export const openMaster = (kind: LibKind, id: string) => {
  const s = useStore.getState();
  const from = here();
  if (from.lib?.id === id) return;
  useStore.setState({ trail: [...s.trail, from] });
  s.setLib(kind, id);
  s.setMode(kind === 'layout' ? 'layouts' : 'components');
};

/**
 * Back to breadcrumb `i`; the ones after it go. Back on the scene it came from, the Stage is where it was left,
 * parked on the same cue: the scene is picked again only if it is another one, which starts it at its beginning.
 */
export const goCrumb = (i: number) => {
  const s = useStore.getState();
  const c = s.trail[i];
  if (!c) return;
  useStore.setState({ trail: s.trail.slice(0, i) });
  if (!c.lib && c.sceneId && c.sceneId !== s.sceneId) s.setScene(c.sceneId);
  if (c.lib) s.setLib(c.lib.kind, c.lib.id);
  s.setMode(c.mode);
};

/**
 * A jump that isn't down into an instance (the folder tree, a tab, "used in"):
 * the library steps of the trail no longer lead here. The scene it started
 * from stays, as the way back.
 */
export const leaveTrail = () => {
  const s = useStore.getState();
  if (s.trail.some((c) => c.lib)) useStore.setState({ trail: s.trail.filter((c) => !c.lib) });
};

/** Open a library doc from the tree or a list, not through an instance. */
export const openLib = (kind: LibKind, id: string) => {
  leaveTrail();
  const s = useStore.getState();
  s.setLib(kind, id);
  const mode = kind === 'layout' ? 'layouts' : 'components';
  if (s.mode !== mode) s.setMode(mode);
};
