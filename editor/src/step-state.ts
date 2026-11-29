import React from 'react';
import type { LessonStatus } from '../server/overview';
import { api } from './api';
import { STEPS } from './modes/Home';
import type { Mode } from './store';

/** How far the open video is at a step, for the top bar's dot: every scene done, some, or none. */
export type StepState = 'done' | 'part' | 'none';

export const stepStates = (lesson: LessonStatus | undefined): Partial<Record<Mode, { state: StepState; done: number; of: number; label: string }>> => {
  const scenes = lesson?.scenes;
  if (!scenes?.length) return {};
  return Object.fromEntries(
    STEPS.map((st) => {
      const segs = scenes.map((s) => st.seg(s));
      const done = segs.filter((x) => x === 'done').length;
      const state: StepState = done === scenes.length ? 'done' : segs.some((x) => x !== 'none') ? 'part' : 'none';
      return [st.mode, { state, done, of: scenes.length, label: st.label.toLowerCase() }];
    }),
  );
};

/**
 * The open video's row of the homepage's overview, read when the video opens, when a render or alignment finishes,
 * when the window comes back, and after a save at most every 15 seconds: the step dots needn't follow each keystroke.
 */
export const useLessonStatus = (lessonId: string | null, finished: number, saved: boolean): LessonStatus | undefined => {
  const [row, setRow] = React.useState<LessonStatus | undefined>(undefined);
  const last = React.useRef(0);
  const load = React.useCallback(() => {
    if (!lessonId) return setRow(undefined);
    last.current = Date.now();
    api.overview().then(
      (d) => setRow(d.units.flatMap((u) => u.lessons).find((l) => l.script && l.id === lessonId)),
      () => undefined,
    );
  }, [lessonId]);
  React.useEffect(load, [load, finished]);
  React.useEffect(() => {
    if (saved && Date.now() - last.current > 15000) load();
  }, [saved, load]);
  React.useEffect(() => {
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, [load]);
  return row;
};
