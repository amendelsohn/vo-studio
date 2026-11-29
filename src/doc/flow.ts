import { clipDef } from '../plugin/registry';
import type { LessonDoc, Transition, VideoClip } from './types';

/**
 * The stitched video's running order and timing, without React, so the
 * sidecar sync (Node) and the renderer share it.
 *
 * The order is always the script's: scenes in `order`, minus `exclude`, then
 * the outro if the video names one. Transitions overlap the two clips by
 * their length, so the video is the sum of the clips minus the transitions.
 *
 * A clip that isn't a scene is a coded one a plugin or the project registered
 * (`ClipDef`): `comp:<id>` in the flow.
 */

/** A coded clip's ref in the flow, from its id. */
export const clipRef = (id: string) => `comp:${id}`;
/** A coded clip's id from a flow ref, or null for a scene's. */
export const clipId = (ref: string): string | null => (ref.startsWith('comp:') ? ref.slice(5) : null);

/** The ref of a video's outro in its flow, or null when it has none. */
export const outroRef = (lesson: LessonDoc): string | null => (lesson.video.outro ? clipRef(lesson.video.outro) : null);

/** A coded clip that isn't registered still takes its place, this long, so the seams around it don't move when its plugin is installed. */
const MISSING_CLIP = 150;

/**
 * The running order: the script's scenes (minus excluded ones), with coded
 * inserts (a cold open) before the scene they name or at the end, then the outro.
 * One before a scene left out plays before the next scene in the video, or at the end.
 */
export const flowOf = (lesson: LessonDoc): VideoClip[] => {
  const v = lesson.video;
  const exclude = new Set(v.exclude ?? []);
  const inserts = v.inserts ?? [];
  const before = (at: string) => inserts.filter((x) => x.before === at).map((x) => ({ ref: x.ref, transition: x.transition, insert: x.id }));
  const clips: VideoClip[] = [];
  let held: VideoClip[] = [];
  for (const id of lesson.order) {
    if (!lesson.scenes[id]) continue;
    if (exclude.has(id)) {
      held.push(...before(id));
      continue;
    }
    clips.push(...held, ...before(id), { ref: id, transition: v.transitions?.[id] });
    held = [];
  }
  clips.push(...held, ...before('end'));
  const outro = outroRef(lesson);
  if (outro) clips.push({ ref: outro, transition: v.transitions?.[outro] });
  return clips;
};

export const clipDuration = (lesson: LessonDoc, clip: VideoClip): number => {
  const coded = clipId(clip.ref);
  if (coded !== null) return clipDef(coded)?.durationInFrames ?? MISSING_CLIP;
  return lesson.scenes[clip.ref]?.timing.end ?? 0;
};

/** The transition into clip `i`, clamped so it never outlasts either neighbour. Null for a cut. */
export const transitionInto = (lesson: LessonDoc, flow: VideoClip[], i: number): Transition | null => {
  if (i <= 0 || i >= flow.length) return null;
  const t = flow[i].transition ?? lesson.video.defaultTransition;
  if (!t || t.kind === 'cut' || t.dur <= 0) return null;
  // Never longer than either clip, nor than the outgoing scene's held tail: its last words stay clear of the seam.
  const prev = flow[i - 1];
  const prevTail = prev.ref.startsWith('comp:') ? Infinity : Math.round(lesson.scenes[prev.ref]?.tail ?? 30);
  const max = Math.min(clipDuration(lesson, prev) - 1, clipDuration(lesson, flow[i]) - 1, prevTail);
  return max >= 2 ? { ...t, dur: Math.round(Math.min(t.dur, max)) } : null;
};

const playable = (lesson: LessonDoc) => flowOf(lesson).filter((c) => clipDuration(lesson, c) > 0);

export const videoDuration = (lesson: LessonDoc): number => {
  const flow = playable(lesson);
  let total = 0;
  flow.forEach((c, i) => {
    total += clipDuration(lesson, c) - (transitionInto(lesson, flow, i)?.dur ?? 0);
  });
  return Math.max(1, total);
};

/** Frame each clip starts on in the stitched video. */
export const clipStarts = (lesson: LessonDoc): { clip: VideoClip; start: number; dur: number; transition: Transition | null }[] => {
  const flow = playable(lesson);
  let at = 0;
  return flow.map((c, i) => {
    const transition = transitionInto(lesson, flow, i);
    at -= transition?.dur ?? 0;
    const out = { clip: c, start: at, dur: clipDuration(lesson, c), transition };
    at += out.dur;
    return out;
  });
};

/**
 * Frames of the transition that plays over the start of a scene (0 for the
 * first scene or a cut). The sync holds the scene's first word until after it,
 * so no VO is lost under a dip or a wipe. Uses the configured length,
 * clamped as transitionInto clamps it on the outgoing side; the scene's own
 * length is what is being computed. `flow` is the video's flowOf, for a
 * caller that asks for every scene (the sync, on each edit).
 */
export const transitionLeadFor = (lesson: LessonDoc, sceneId: string, flow: VideoClip[] = flowOf(lesson)): number => {
  const v = lesson.video;
  const i = flow.findIndex((c) => c.ref === sceneId && !c.insert);
  if (i <= 0) return 0;
  const t = v.transitions?.[sceneId] ?? v.defaultTransition;
  if (!t || t.kind === 'cut') return 0;
  // The clamp transitionInto applies on the outgoing side, so the first word doesn't wait out a longer seam than plays.
  const prev = flow[i - 1];
  const cap = prev.ref.startsWith('comp:') ? clipDuration(lesson, prev) - 1 : Math.round(lesson.scenes[prev.ref]?.tail ?? 30);
  const dur = Math.min(t.dur, cap);
  return dur >= 2 ? Math.round(dur) : 0;
};
