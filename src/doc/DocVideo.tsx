import React from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { TransitionSeries, linearTiming, type TransitionPresentation, type TransitionPresentationComponentProps } from '@remotion/transitions';
import { fade } from '@remotion/transitions/fade';
import { slide } from '@remotion/transitions/slide';
import { wipe } from '@remotion/transitions/wipe';
import { flip } from '@remotion/transitions/flip';
import { clipDef } from '../plugin/registry';
import { DocScene } from './DocScene';
import { clipDuration, clipId, flowOf, transitionInto, videoDuration } from './flow';
import type { Library, LessonDoc, Transition } from './types';

export { clipDuration, clipId, clipRef, clipStarts, flowOf, outroRef, transitionInto, videoDuration } from './flow';

/**
 * A video: its scenes in flow order, with a transition at each seam.
 *
 * Transitions overlap the two scenes by their length (the outgoing scene's held
 * tail plays under the incoming one), so the video is the sum of the scenes
 * minus the transitions. `dip` goes to black and back over the same overlap;
 * `cut` overlaps nothing.
 */

const DipPresentation: React.FC<TransitionPresentationComponentProps<Record<string, unknown>>> = ({
  children,
  presentationDirection,
  presentationProgress: p,
}) => {
  const exiting = presentationDirection === 'exiting';
  const shown = exiting ? p < 0.5 : p >= 0.5;
  const black = exiting ? Math.min(1, p * 2) : Math.min(1, Math.max(0, 2 - p * 2));
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ opacity: shown ? 1 : 0 }}>{children}</AbsoluteFill>
      {shown && <AbsoluteFill style={{ background: '#000', opacity: black }} />}
    </AbsoluteFill>
  );
};

const dip = (): TransitionPresentation<Record<string, unknown>> => ({ component: DipPresentation, props: {} });

const presentationFor = (t: Transition): TransitionPresentation<Record<string, unknown>> => {
  const direction = t.direction ?? 'from-right';
  switch (t.kind) {
    case 'fade':
      return fade() as TransitionPresentation<Record<string, unknown>>;
    case 'slide':
      return slide({ direction }) as TransitionPresentation<Record<string, unknown>>;
    case 'wipe':
      return wipe({ direction }) as TransitionPresentation<Record<string, unknown>>;
    case 'flip':
      return flip({ direction }) as TransitionPresentation<Record<string, unknown>>;
    default:
      return dip();
  }
};

const EndsFade: React.FC<{ total: number; fade: number }> = ({ total, fade: f }) => {
  const frame = useCurrentFrame();
  if (f <= 0) return null;
  const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
  const o = Math.max(interpolate(frame, [0, f], [1, 0], clamp), interpolate(frame, [total - 1 - f, total - 1], [0, 1], clamp));
  return <AbsoluteFill style={{ background: '#000', opacity: o, pointerEvents: 'none' }} />;
};

export type DocVideoProps = {
  lesson: LessonDoc;
  library: Library;
  editor?: boolean;
};

export const DocVideo: React.FC<DocVideoProps> = ({ lesson, library }) => {
  const flow = flowOf(lesson).filter((c) => clipDuration(lesson, c) > 0);
  const total = videoDuration(lesson);
  const stage = { w: lesson.width, h: lesson.height };
  const items: React.ReactNode[] = [];
  flow.forEach((clip, i) => {
    const t = transitionInto(lesson, flow, i);
    if (t) items.push(<TransitionSeries.Transition key={`t${i}`} presentation={presentationFor(t)} timing={linearTiming({ durationInFrames: t.dur })} />);
    const dur = clipDuration(lesson, clip);
    let body: React.ReactNode;
    const coded = clipId(clip.ref);
    if (coded !== null) {
      const C = clipDef(coded)?.component;
      body = C ? <C /> : null;
    } else body = <DocScene scene={lesson.scenes[clip.ref]} library={library} stage={stage} />;
    items.push(
      <TransitionSeries.Sequence key={`s${i}`} durationInFrames={dur}>
        {body}
      </TransitionSeries.Sequence>,
    );
  });
  return (
    <AbsoluteFill style={{ background: '#000' }}>
      <TransitionSeries>{items}</TransitionSeries>
      <EndsFade total={total} fade={lesson.video.endsFade} />
    </AbsoluteFill>
  );
};

/** The master is the video at 4/3 its stage size (1920x1080 gives 2560x1440), drawn at that size, not upscaled. */
export const MASTER_SCALE = 4 / 3;
export const masterSize = (lesson: Pick<LessonDoc, 'width' | 'height'>) => ({ width: 2 * Math.round((lesson.width * MASTER_SCALE) / 2), height: 2 * Math.round((lesson.height * MASTER_SCALE) / 2) });

/** The master: the video scaled to fill, rasterized at full size. */
export const DocVideoMaster: React.FC<DocVideoProps> = (props) => (
  <AbsoluteFill style={{ overflow: 'hidden' }}>
    <div style={{ position: 'absolute', top: 0, left: 0, width: props.lesson.width, height: props.lesson.height, transform: `scale(${masterSize(props.lesson).width / props.lesson.width})`, transformOrigin: 'top left' }}>
      <DocVideo {...props} />
    </div>
  </AbsoluteFill>
);
