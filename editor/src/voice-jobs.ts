import { useSyncExternalStore } from 'react';

/**
 * Voice work under way (a take saving, going into use, aligning), by video and
 * scene. It holds only that scene's take buttons, and runs on when whoever is
 * recording moves to another scene: at the mic, R records the next scene at once while
 * the last one's take aligns.
 */

const doing = new Map<string, string[]>();
const subs = new Set<() => void>();
let rev = 0;
const tell = () => {
  rev++;
  subs.forEach((f) => f());
};

export const USING = 'Putting the take in use…';

/** Align jobs this page started: it applies their results itself. */
export const ownJobs = new Set<string>();

/** What a scene is doing, latest first; empty when nothing. */
export const voiceJobs = (lesson: string, scene: string): string[] => [...(doing.get(`${lesson}/${scene}`) ?? [])].reverse();

/** Start a piece of work on a scene; the function returned ends it (once, however often it is called). */
export const beginVoiceJob = (lesson: string, scene: string, what: string): (() => void) => {
  const key = `${lesson}/${scene}`;
  doing.set(key, [...(doing.get(key) ?? []), what]);
  tell();
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    const rest = [...(doing.get(key) ?? [])];
    rest.splice(rest.indexOf(what), 1);
    if (rest.length) doing.set(key, rest);
    else doing.delete(key);
    tell();
  };
};

/** Re-render when any scene's work starts or ends. */
export const useVoiceJobs = () =>
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => void subs.delete(f);
    },
    () => rev,
    () => rev,
  );
