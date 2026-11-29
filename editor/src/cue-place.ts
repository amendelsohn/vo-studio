import { useStore } from './store';
import { newCueName, placeCue, sceneSection } from './vo-ops';

/**
 * Put a cue on the word at `offset` of VO block `blockIndex`: cue `id` moved
 * there, or a new one named after its word. It goes inline, at the word, in
 * any paragraph: a cue marker is staging, not words, so an approved line
 * takes one as a draft does, in the locked editor too (`lessComments` in
 * shared/lock.ts lets it through). One undo step, or none if the cue is there
 * already. Refused with a flash where the words heard would change
 * (`placeCue`). Returns the cue's id, or null if nothing was placed.
 */
export const putCue = async (sceneId: string, blockIndex: number, offset: number, id: string | null = null): Promise<string | null> => {
  const b = sceneSection(useStore.getState().doc.script, sceneId)?.blocks[blockIndex];
  if (!b || b.kind !== 'vo') return null;
  let placed: string | null = id;
  let why = null as string | null;
  useStore.getState().edit((d) => {
    placed ??= newCueName(d, sceneId, blockIndex, offset, 'inline');
    if (placed) why = placeCue(d, sceneId, placed, blockIndex, offset, 'inline');
  });
  if (why) {
    useStore.getState().flash(why);
    return null;
  }
  return placed;
};
