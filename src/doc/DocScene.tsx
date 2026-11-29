import React from 'react';
import { AbsoluteFill, Audio, Sequence, getRemotionEnvironment, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { theme } from '../lib/theme';
import { backgroundDef } from '../plugin/registry';
import { ElementsLayer } from './render/Elements';
import { progress } from './render/state';
import { NEVER, type Background, type CameraShot, type CueRef, type Library, type SceneDoc } from './types';

/** The stage every position is on, unless a video says otherwise (`LessonDoc.width`, `height`). */
export const STAGE = { w: 1920, h: 1080 } as const;
export type StageSize = { w: number; h: number };

const centre = (stage: StageSize) => ({ x: stage.w / 2, y: stage.h / 2 });

/** The camera at a frame: each shot eases in from wherever the last one left it. */
export const cameraAt = (shots: CameraShot[], frame: number, fps: number, cue: (c: CueRef) => number, stage: StageSize = STAGE) => {
  let { x, y } = centre(stage);
  let zoom = 1;
  const sorted = shots.map((s) => ({ s, at: cue(s.cue) })).sort((a, b) => a.at - b.at);
  for (const { s, at } of sorted) {
    const p = progress(frame, fps, at, s.dur ?? 30, 'smooth');
    x += (s.x - x) * p;
    y += (s.y - y) * p;
    zoom += (s.zoom - zoom) * p;
  }
  return { x, y, zoom };
};

export const cameraTransform = (c: { x: number; y: number; zoom: number }, stage: StageSize = STAGE) =>
  `translate(${(stage.w / 2 - c.x) * c.zoom}px, ${(stage.h / 2 - c.y) * c.zoom}px) scale(${c.zoom})`;

/**
 * A scene's backdrop: a plugin's (a chalkboard, a parchment), a flat colour, the theme's gradient, or nothing (black).
 * A kind no plugin in the project has draws the theme's gradient, so a document made elsewhere still reads.
 */
export const SceneBackground: React.FC<{ bg: Background | undefined }> = ({ bg }) => {
  const kind = bg?.kind ?? 'color';
  if (kind === 'none') return null;
  const def = backgroundDef(kind);
  if (def) return <>{def.render(bg as Background & Record<string, unknown>)}</>;
  return <AbsoluteFill style={{ background: bg?.color ?? `linear-gradient(180deg, ${theme.bg.top}, ${theme.bg.bottom})` }} />;
};

export type DocSceneProps = {
  scene: SceneDoc;
  library: Library;
  /** Editor preview: keep hidden elements pickable, mute nothing. */
  editor?: boolean;
  /** Editor preview: drop the VO track (the editor plays it separately when it wants). */
  mute?: boolean;
  /** Editor preview: elements not on screen at this frame drawn faintly. */
  ghosts?: boolean;
  /** Editor base mode: entrances and exits instant. */
  base?: boolean;
  /** Editor preview: the element whose entrance is being edited, drawn as it comes on though it isn't on yet. */
  focus?: string;
  /** The stage's size, when it isn't 1920 by 1080 (a vertical video). */
  stage?: StageSize;
};

/** A take keeps its file name when another is put in use; outside a render the take id tells players to load the new one. */
const audioUrl = (a: NonNullable<SceneDoc['audio']>) => staticFile(a.src) + (a.take && !getRemotionEnvironment().isRendering ? `?take=${a.take}` : '');

/** A scene's own elements fill no slots: one object, so the render context stays the same from one draw to the next. */
const NO_ARGS: Record<string, unknown> = {};

/** One editor scene as a composition. Its length is `scene.timing.end`. */
export const DocScene: React.FC<DocSceneProps> = ({ scene, library, editor, mute, ghosts, base, focus, stage = STAGE }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const frames = scene.timing.frames;
  const cue = React.useCallback((c: CueRef): number => (c === null ? 0 : (frames[c] ?? NEVER)), [frames]);
  // The same context while the frame and the cues stand still (an edit in the editor), so the elements the edit
  // didn't touch aren't drawn again (ElementView).
  // Where the narration plays, for a music bed that ducks under it: from the lead to the take's end (or the tail).
  const lead = scene.timing.lead ?? scene.lead ?? 0;
  const voiceTo = scene.audio ? lead + Math.round(scene.audio.duration * fps) : scene.timing.end - (scene.tail ?? 30);
  const voice = React.useMemo(() => ({ from: lead, to: voiceTo }), [lead, voiceTo]);
  const ctx = React.useMemo(() => ({ frame, fps, cue, library, args: NO_ARGS, depth: 0, editor, ghosts, base, focus, voice }), [frame, fps, cue, library, editor, ghosts, base, focus, voice]);
  const cam = cameraAt(scene.camera ?? [], frame, fps, cue, stage);
  const c = centre(stage);
  return (
    <AbsoluteFill style={{ background: '#000', overflow: 'hidden' }}>
      <SceneBackground bg={scene.background} />
      <div data-camera style={{ position: 'absolute', inset: 0, transformOrigin: `${c.x}px ${c.y}px`, transform: cameraTransform(cam, stage) }}>
        <ElementsLayer elements={scene.elements} ctx={ctx} />
      </div>
      {scene.audio && !mute && (
        <Sequence from={lead} layout="none">
          <Audio src={audioUrl(scene.audio)} />
        </Sequence>
      )}
    </AbsoluteFill>
  );
};
