import type React from 'react';
import type { AnyElement } from '../doc/types';

/**
 * The browser side of a plugin: panels and tools for the editor. The plugin
 * names this module in `VoStudioPlugin.editor`; its default export is an
 * `EditorExtension`. It can import the editor's own building blocks from
 * `vo-studio/editor` (the inspector's fields, the store, the editing actions).
 *
 * An element with nothing here still works: its palette tile, its name in
 * Layers and its inspector come from its `ElementDef` (`palette`, `name`,
 * `fields`). This module is for what a list of fields can't say.
 */

/** What an inspector panel is given. */
export interface InspectorProps<E extends AnyElement = AnyElement> {
  /** The element's path on the canvas (ids joined by "/"; a part of an instance is under its instance). */
  path: string;
  /** The element as saved. */
  el: E;
  /** The element as drawn at the playhead: its slot filled, the moves so far applied. */
  shown: E;
}

/** What the panel shown for several selected elements is given. */
export interface MultiInspectorProps {
  paths: string[];
  elements: AnyElement[];
}

export interface PaletteTabDef {
  /** Unique: `chess.pieces`. */
  id: string;
  /** The tab's label: "Pieces". */
  label: string;
  /** The asset kind it browses, if any: a pick of that kind opens this tab. */
  asset?: string;
  Panel: React.ComponentType;
}

/** The browser half of an asset library. */
export interface AssetClient {
  /** A small picture of what a key (or a special value) shows, for the inspector. */
  Thumb?: React.ComponentType<{ value: string | null | undefined; size?: number }>;
  /** Called with the manifest entry `ensure` returned, so the stage can draw the asset without a reload. */
  added?(entry: unknown): void;
  /** Called when a commit dropped keys nothing used (their files deleted): placing one again downloads it again. */
  forget?(keys: string[]): void;
}

/** What a stage overlay is given. */
export interface StageOverlayProps {
  /** The overlay's own box, in whose pixels it positions itself; the stage's drawn nodes are inside it (`[data-el]`, `[data-part]`). */
  box: React.RefObject<HTMLDivElement | null>;
}

/** A point on the stage an element offers to snap to: a corner of a card where a badge belongs. */
export interface SnapPoint {
  x: number;
  y: number;
  /** What it is, for the guide's label. */
  label?: string;
}

/** Where an element stands as its snap points are asked for. */
export interface SnapCtx {
  /** It is a part of an instance (a layout or component placed on the stage), not an element of the scene's or the open doc's own. */
  inside: boolean;
  /**
   * The slot fills it is drawn with, by slot name: inside an instance, what that use fills its doc's slots with
   * (defaults included); in a layout or component open on its own, its slots' defaults; none in a scene. A part of an
   * instance is given as its doc holds it (the use's overrides merged), its slots not filled: these are what fills them.
   */
  args: Record<string, unknown>;
}

export interface EditorExtension {
  /** A whole inspector for an element type, in place of its `fields`. */
  inspectors?: Record<string, React.ComponentType<InspectorProps<any>>>;
  /** Extra controls when several elements are selected. Each decides from the selection whether it has anything to show. */
  multiInspectors?: readonly React.ComponentType<MultiInspectorProps>[];
  /** Tabs in the Stage palette, ahead of the core's. */
  paletteTabs?: readonly PaletteTabDef[];
  /** Drawn in the stage's overlay while the canvas is up: a bar beside the parts picked inside an element (`store.part`). */
  stageOverlays?: readonly React.ComponentType<StageOverlayProps>[];
  /** Asset libraries' browser halves, by kind. */
  assets?: Record<string, AssetClient>;
  /**
   * Points of an element (as drawn at the parked cue, in its own box: 0,0 its centre) that small things snap onto when
   * dragged near: a badge onto a card's corner, an arrow's end onto a square. `ctx` says where the element stands: in
   * an instance or not, and the slot fills in scope there.
   */
  snaps?: Record<string, (el: AnyElement, size: { w: number; h: number }, ctx: SnapCtx) => SnapPoint[]>;
  /** Run once when the editor starts. */
  init?(): void | Promise<void>;
}

export const defineEditor = (ext: EditorExtension): EditorExtension => ext;
