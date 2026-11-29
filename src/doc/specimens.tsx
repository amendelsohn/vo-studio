import React from 'react';
import { AbsoluteFill, Composition, Folder, useCurrentFrame, useVideoConfig } from 'remotion';
import { LIBRARY } from './content';
import { libCueFrame, libDuration } from './lib-timing';
import { SceneBackground } from './DocScene';
import { defaultBackground } from './migrate';
import { ElementsLayer } from './render/Elements';
import type { Library, LibraryDoc, SceneTemplateDoc } from './types';

/**
 * Every library doc on its own, as a composition: `Lib-<doc id>`. The design
 * system's specimen sheet. Internal cues land a second apart after a short
 * lead, as the editor's Layouts preview plays them (lib-timing.ts), and slots
 * show their defaults. A component sits centred on the project's backdrop at its own size.
 *
 * `vo-studio specimens` renders the settled last frame of each to
 * `out/specimens/`, with a contact sheet.
 */
type Doc = LibraryDoc | SceneTemplateDoc;

const Specimen: React.FC<{ doc: Doc; library: Library }> = ({ doc, library }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const args: Record<string, unknown> = {};
  if (doc.kind !== 'template') for (const p of doc.params) if (p.default !== undefined) args[p.name] = p.default;
  const ctx = { frame, fps, cue: libCueFrame(doc), library, args, depth: 0 };
  const own = doc.kind === 'component' ? doc.size : { w: 1920, h: 1080 };
  return (
    <AbsoluteFill style={{ background: '#000', overflow: 'hidden' }}>
      <SceneBackground bg={doc.kind === 'template' ? doc.background : defaultBackground()} />
      <div style={{ position: 'absolute', left: (1920 - own.w) / 2, top: (1080 - own.h) / 2, width: own.w, height: own.h }}>
        <ElementsLayer elements={doc.elements} ctx={ctx} />
      </div>
    </AbsoluteFill>
  );
};

const docs = (): Doc[] => [...Object.values(LIBRARY.components), ...Object.values(LIBRARY.layouts), ...Object.values(LIBRARY.templates)];

export const SpecimenCompositions: React.FC = () => (
  <Folder name="Specimens">
    {docs().map((doc) => (
      <Composition
        key={doc.id}
        id={`Lib-${doc.id}`}
        component={Specimen}
        durationInFrames={libDuration(doc)}
        fps={30}
        width={1920}
        height={1080}
        defaultProps={{ doc, library: LIBRARY }}
      />
    ))}
  </Folder>
);
