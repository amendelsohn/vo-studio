/**
 * `vo-studio/testing`: what a plugin's tests of its editor half stand on, run under Node.
 *
 *   import { elementsIn, runComponent } from 'vo-studio/testing';
 *   import { useStore } from 'vo-studio/editor';
 *
 * Importing it puts just enough of a browser in place for the editor's store and actions to load (storage in memory,
 * no server, no other tabs), so it has to be a test file's first import: before `vo-studio/editor`, and before anything
 * that imports it. The rest is what such a test drives the editor with and reads it back by, beyond what
 * `vo-studio/editor` gives an extension: a component run with stand-in hooks, the inspector as the editor mounts it, the
 * actions of the inspector's own buttons, and a scene drawn as a render draws it. Tests only: nothing here ships in an
 * editor or a render.
 */
// The editor's modules are Vite's (`import.meta.hot`, stylesheet imports): a test typechecked against this entry gets those types with it.
/// <reference path="./vite-env.d.ts" />
import './test-browser';

// One component run without a DOM: what it returns, with its handlers to call
export { elementsIn, mountComponent, runComponent } from './test-hooks';

// The inspector, from the top: what it shows for the selection, a plugin's panel included
export { Inspector } from './panels/Inspector';

// What the inspector's own buttons do to the selection
export { backAtNextCue, continueFromPrevious, detachInstance, extractToLibrary } from './actions';

// A scene as a render draws it, and an element with its slot filled as the renderer fills it
export { DocScene } from '../../src/doc/DocScene';
export { withSlot } from '../../src/doc/render/slots';
