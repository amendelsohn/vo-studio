import React from 'react';
import { Composition, Folder } from 'remotion';
import { LESSONS, LIBRARY } from './content';
import { DocScene } from './DocScene';
import { DocVideo, DocVideoMaster, masterSize, videoDuration } from './DocVideo';
import { compName, sceneComp, videoComp } from './comp-id';

/**
 * Every video saved in the editor, as compositions:
 *   Ed-<Video>-<scene>        one scene, at the video's frame size
 *   Ed-<Video>-Video          the stitched video, preview
 *   Ed-<Video>-Video-master     the master, at 4/3 the frame size (2560x1440 for 1920x1080)
 * Ids are what scripts/render-video.ts and `vo-studio storyboard` take, named in comp-id.ts.
 */

/** A video whose timing can't be computed is left out (and logged) rather than breaking every composition. */
const usable = LESSONS.filter((lesson) => {
  try {
    videoDuration(lesson);
    for (const id of lesson.order) if (lesson.scenes[id] && !(lesson.scenes[id].timing.end > 0)) throw new Error(`scene ${id} has no length`);
    return true;
  } catch (e) {
    console.error(`Video ${lesson.id} skipped: ${(e as Error).message}`);
    return false;
  }
});

export const EditorCompositions: React.FC = () => (
  <Folder name="Editor">
    {usable.map((lesson) => (
      <Folder key={lesson.id} name={compName(lesson.id)}>
        {lesson.order
          .filter((id) => lesson.scenes[id])
          .map((id) => (
            <Composition
              key={id}
              id={sceneComp(lesson.id, id)}
              component={DocScene}
              durationInFrames={Math.max(1, lesson.scenes[id].timing.end)}
              fps={lesson.fps}
              width={lesson.width}
              height={lesson.height}
              defaultProps={{ scene: lesson.scenes[id], library: LIBRARY, stage: { w: lesson.width, h: lesson.height } }}
            />
          ))}
        <Composition
          id={videoComp(lesson.id)}
          component={DocVideo}
          durationInFrames={videoDuration(lesson)}
          fps={lesson.fps}
          width={lesson.width}
          height={lesson.height}
          defaultProps={{ lesson, library: LIBRARY }}
        />
        <Composition
          id={videoComp(lesson.id, true)}
          component={DocVideoMaster}
          durationInFrames={videoDuration(lesson)}
          fps={lesson.fps}
          {...masterSize(lesson)}
          defaultProps={{ lesson, library: LIBRARY }}
        />
      </Folder>
    ))}
  </Folder>
);
