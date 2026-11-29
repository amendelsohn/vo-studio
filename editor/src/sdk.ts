/**
 * `vo-studio/editor`: what a plugin's editor extension is built from.
 *
 *   import { defineEditor, Field, Num, patchElement, useStore } from 'vo-studio/editor';
 *
 * The inspector's own widgets, the store, the editing actions and the asset
 * pick API, re-exported from where they live. Browser only: a plugin names its
 * editor module in `VoStudioPlugin.editor`, and nothing here loads in a render
 * or on the server.
 */
// The editor's modules are Vite's (`import.meta.hot`, stylesheet imports): a plugin typechecked against this entry gets those types with it.
/// <reference path="./vite-env.d.ts" />

// The extension itself
export { defineEditor } from '../../src/plugin/editor';
export type { AssetClient, EditorExtension, InspectorProps, MultiInspectorProps, PaletteTabDef, SnapCtx, SnapPoint, StageOverlayProps } from '../../src/plugin/editor';
export * from './extensions';

// Inspector widgets: rows, inputs, icons
export {
  Check,
  Disclosure,
  Field,
  IconCamera,
  IconChevron,
  IconClose,
  IconDisclose,
  IconDuplicate,
  IconEmpty,
  IconEye,
  IconFolder,
  IconLayer,
  IconLock,
  IconMore,
  IconToggle,
  IconTrash,
  Modal,
  Num,
  Select,
  Text,
  plural,
  tc,
  useRovingToolbar,
} from './ui';
export { AssetPickRow, AssetSlotRow, AssetSource, AssetThumb, CueSelect, SymbolSelect, assetName, useAssetPick } from './panels/Inspector';
export { FieldsEditor } from './panels/FieldsEditor';
export { askChoice, askConfirm, askText } from './dialog';

// The store
export { activeCue, canvasTarget, childTarget, currentLibDoc, useCanvasTarget, useStore } from './store';
export type { AssetPick, CanvasTarget } from './store';

// Editing
export {
  addElements,
  comesOn,
  dropAsset,
  dropPoint,
  flashWhereEdited,
  lockedIn,
  namesNow,
  newElement,
  partFrame,
  patchBase,
  patchElement,
  patchElements,
  pointInPart,
  pointOnStage,
  renameSlot,
  saysLocked,
  setSlotArg,
  setSlotAsset,
  unlocked,
  withTarget,
} from './actions';
export type { ShelfRule } from './actions';
export {
  dropIfEmpty,
  editPose,
  editStep,
  editsBase,
  elementLabel,
  makeElement,
  newId,
  nextRound,
  ownStep,
  poseAt,
  poseBefore,
  resolvePath,
  scopeAt,
  setProps,
  setTransform,
  showingStep,
  slotsIn,
  splitPath,
  stepAt,
} from './doc-ops';
export type { Clock, SlotScope } from './doc-ops';

// The script: a scene's section of it, block by block
export { sceneSection } from './vo-ops';
export type { ScriptBlock } from '../shared/script-md';

// Assets: picks, libraries, names, drag and drop (a tile's drop heard with `onTileDrop`), parts on the stage
export * from './picks';
export * from './assets';
export * from './names';
export * from './dnd';
export * from './canvas/parts';

// The server
export { api, apiFetch } from './api';
