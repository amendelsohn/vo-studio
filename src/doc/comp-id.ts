/**
 * The editor's composition ids, as compositions.tsx registers them and everything else asks for them (Video
 * mode's renders, the homepage's render state, the storyboard, the render lint):
 *   Ed-<Video>-<scene>        one scene, at the video's frame size
 *   Ed-<Video>-Video          the stitched video, at the frame size (the preview)
 *   Ed-<Video>-Video-master   the publish render, at 4/3 the frame size
 */

/**
 * An id as a composition id takes it: what isn't a letter, digit or hyphen made a hyphen. Two scenes that come out the
 * same, or one that comes out as `Video` or `Video-master` (the video's own renders), register one id twice, and
 * Remotion then refuses every render (the render lint says so).
 */
export const compName = (id: string) => id.replace(/[^A-Za-z0-9-]/g, '-');

/** What every composition of a video starts with. */
export const edPrefix = (lesson: string) => `Ed-${compName(lesson)}-`;

/**
 * The video (of the ids in `lessons`) a composition is of: the one whose prefix it starts with, the longest when two do (T1's and
 * T1-L2's both start Ed-T1-L2-opening, which is T1-L2's). Undefined when none does.
 */
export const lessonOfComp = (comp: string, lessons: Iterable<string>): string | undefined => {
  let best: string | undefined;
  for (const id of lessons) if (comp.startsWith(edPrefix(id)) && (best === undefined || edPrefix(id).length > edPrefix(best).length)) best = id;
  return best;
};

/** A scene's composition. */
export const sceneComp = (lesson: string, scene: string) => edPrefix(lesson) + compName(scene);

/** The stitched video's: the preview at the frame size, or with `hi` the publish render (the master) at 4/3 of it. */
export const videoComp = (lesson: string, hi = false) => `${edPrefix(lesson)}Video${hi ? '-master' : ''}`;
