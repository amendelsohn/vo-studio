import React from 'react';
import './doc/project';
import { EditorCompositions } from './doc/compositions';
import { SpecimenCompositions } from './doc/specimens';

/**
 * Everything the project can render: each video's scenes and stitched cuts
 * (`Ed-...`), and each library doc on its own (`Lib-...`). The project's
 * plugins are installed by `./doc/project` before either is built.
 */
export const RemotionRoot: React.FC = () => (
  <>
    <EditorCompositions />
    <SpecimenCompositions />
  </>
);
