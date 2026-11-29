import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { SceneBackground } from '../../../src/doc/DocScene';
import { defaultBackground } from '../../../src/doc/migrate';
import { ElementsLayer } from '../../../src/doc/render/Elements';
import type { Library, LibraryDoc } from '../../../src/doc/types';
import { libCueFrame } from '../../../src/doc/lib-timing';

/** A layout or component on its own, its internal cues a second apart, slots showing their defaults. `board`: on the project's backdrop, as a scene would have it. */
export const LibraryPreview: React.FC<{ doc: LibraryDoc; library: Library; editor?: boolean; ghosts?: boolean; base?: boolean; board?: boolean }> = ({
  doc,
  library,
  editor,
  ghosts,
  base,
  board,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  // Kept while the doc's cues and slots stand still, so a drag draws again only the element it moves (ElementView).
  const { cues, params } = doc;
  const cue = React.useMemo(() => libCueFrame({ cues }), [cues]);
  const args = React.useMemo(() => Object.fromEntries(params.filter((p) => p.default !== undefined).map((p) => [p.name, p.default])), [params]);
  const ctx = React.useMemo(() => ({ frame, fps, cue, library, args, depth: 0, editor, ghosts, base }), [frame, fps, cue, library, args, editor, ghosts, base]);
  return (
    <AbsoluteFill style={{ background: '#0b0e14', overflow: 'hidden' }}>
      {doc.kind === 'layout' || board ? (
        <SceneBackground bg={defaultBackground()} />
      ) : (
        <AbsoluteFill style={{ backgroundImage: 'radial-gradient(#1c2230 1px, transparent 1px)', backgroundSize: '24px 24px' }} />
      )}
      <ElementsLayer elements={doc.elements} ctx={ctx} />
    </AbsoluteFill>
  );
};
