import type React from 'react';
import type { AnyElement, CueRef, EnterPreset, LibraryDoc, SceneDoc, SceneTemplateDoc, Transform } from '../doc/types';
import type { CueClock, TimeCtx } from '../doc/render/state';
import type { RenderCtx } from '../doc/render/Elements';

/**
 * The plugin contract.
 *
 * A plugin is a plain object (`definePlugin`). The part of it in this file is
 * isomorphic: it loads in the render bundle (Remotion), the editor (the
 * browser) and the server and command line (Node), so it must not touch the
 * DOM or the file system at import time. What only one of those needs lives in
 * two further modules the plugin names by specifier:
 *
 *   editor   browser only: inspector panels, palette tabs, stage tools
 *            (`EditorExtension`, src/plugin/editor.ts)
 *   server   Node only: routes, downloads, importers, exporters
 *            (`ServerExtension`, src/plugin/server.ts)
 *
 * Nothing here is registered by side effect. The project's `vo-studio.config.ts`
 * lists its plugins, and the core reads them from there.
 */

/* ---------------------------------------------------------------- elements */

/** What a plugin's element body is drawn with. The box is `w` by `h`, the element's centre at (w/2, h/2). */
export interface BodyProps<E extends AnyElement = AnyElement> {
  /** The element as it is at this frame: slot filled, the props its moves have set so far applied. */
  el: E;
  /** The element with its slot filled and no move applied, for one that plays its moves itself. */
  raw: E;
  w: number;
  h: number;
  ctx: RenderCtx;
  /** The element's path (ids joined by "/"), for `data-` attributes the editor reads back. */
  path: string;
  /** Its rotation in degrees, for a part that has to stay upright. */
  rotation: number;
}

/** A prop a move sets, being eased. Return a value to draw at this frame, or undefined to leave it to the core. */
export interface TweenArgs<E extends AnyElement = AnyElement> {
  el: E;
  key: string;
  from: unknown;
  to: unknown;
  /** 0 to 1 through the move, eased. */
  p: number;
  frame: number;
  fps: number;
  /** The frame the move starts on. */
  at: number;
  dur: number;
  snap: boolean;
  /** The props set so far, for a tween that keeps state across moves. Mutable. */
  props: Record<string, unknown>;
}

export interface TweenResult {
  value: unknown;
  /** Degrees the whole element is turned edge-on (a card turning over), 0 to 90. */
  flipY?: number;
  /** More props to set alongside. */
  also?: Record<string, unknown>;
}

/** One place in an element that takes an asset: a card element's card, the third card of a row, a square of a board. */
export interface PickTarget {
  /** Stable within the element: '' for an element with one target. */
  key: string;
  /** What it holds now: an asset key, a special value, or null for empty. */
  value: string | null;
  /** The slot that fills it, in a layout or component. */
  slot?: string;
  /**
   * What a flash calls it: "Card 3 of the row". A fill is flashed as "<label> is now <asset>", unless the element is
   * one place on its own (key ''): there the element shows the change itself, and only what its `set` returns is said.
   */
  label: string;
  /** What the stage's outline calls it while it is picked, where that is shorter than the flash's words: "Hero". Default: `label`. */
  tag?: string;
}

/** The clock an edit is made against: each cue's frame, the cues in frame order, and how long it runs. */
export interface EditClock {
  cueFrame: (c: CueRef) => number;
  cueOrder: readonly string[];
  /** In frames: nothing plays from then on. None: it runs on. */
  duration?: number;
}

export interface PickCtx {
  /** The cue parked on; null at the start or in base mode. */
  cue: CueRef;
  clock: EditClock;
  /** Whether an edit here changes the element's base rather than recording a move at the cue. */
  base: boolean;
  /**
   * The slot fills the element is drawn with, where there are any: inside an instance, what that use fills its doc's
   * slots with (defaults included); in a layout or component open on its own, its slots' defaults. By slot name.
   */
  args?: Record<string, unknown>;
}

/**
 * How an element takes assets of one kind. With it, the core does the rest: a
 * tile dropped on the element fills the place under the pointer, a pick moves
 * on to the next empty place, and a place with a slot fills from an instance.
 */
export interface PickDef<E extends AnyElement = AnyElement> {
  /** The asset kind (`AssetKind.kind`). */
  kind: string;
  /** Every place, in the order a pick goes through them. `shown` is the element as drawn at the parked cue. */
  targets(el: E, shown: E): PickTarget[];
  /** Whether a place counts as empty for a pick at this cue (a face-down card, parked on a cue, is there to be turned over). Default: its value is null. */
  empty?(target: PickTarget, ctx: PickCtx): boolean;
  /**
   * The place drawn at a point of the element's own box (0,0 its centre, before its turn and scale), or null off them
   * all. Default: the first place, anywhere on the element. Not asked where the body stamps `data-part="<path>#<key>"`
   * on each place it draws: the editor then finds the one under the pointer itself.
   */
  at?(el: E, shown: E, point: { x: number; y: number }, size: { w: number; h: number }): string | null;
  /**
   * Put `value` in a place. Mutates `el` (an immer draft, or a copy that becomes an instance's override, where `ctx.base`
   * is true). Return what to flash, if anything. Default, for an element with one place: its slot's field is set, as
   * a move at the cue when parked.
   */
  set?(el: E, key: string, value: string | null, ctx: PickCtx): string | void;
  /**
   * Add a place holding `value`: asked when a tile is dropped on the element with no place named and none empty (a
   * row with no free seat takes one more). Mutates `el` (an immer draft), at the cue as `set` does. Return the new
   * place's key, or nothing to decline: the tile then fills the first place, as it does without this. Only an element
   * of the scene's or the open doc's own is asked, not a part of an instance.
   */
  add?(el: E, value: string | null, ctx: PickCtx): string | void;
  /** A place's outline in the element's own box (0,0 its centre), clockwise from top-left, drawn on the stage while it is picked. */
  outline?(el: E, key: string, size: { w: number; h: number }): { x: number; y: number }[] | null;
}

/** Something an element draws inside itself, as an element of its own would stand: one card of a row of cards. */
export interface InnerPart {
  /** Stable within the element. */
  key: string;
  /** The type of element it is. */
  type: string;
  /** The fields that say what it shows. */
  el: Record<string, unknown>;
  /** Its centre in the element's own box (0,0 the box's centre), its turn in degrees, and its width there. */
  x: number;
  y: number;
  rotation?: number;
  w: number;
  opacity?: number;
}

export interface ContinueDef<E extends AnyElement = AnyElement> {
  /** Fields that time what it shows to its own scene's cues (when the parts of a diagram land). A continued one keeps its own. */
  timing?: readonly string[];
  /** Fields holding lists whose items each land on an optional `cue` (rows, blocks): what came in there shows from the cut. */
  lists?: readonly string[];
  /** It reads no clock as it draws: started at any frame it looks the same. */
  unclocked?: boolean;
  /** It also matches the same thing drawn inside something in the scene before (a card in a row of cards, in a layout's slot). */
  inside?: boolean;
  /** Two show the same thing though other fields differ: the same card, whatever its badges. */
  same?(a: E, b: E): boolean;
  /** What it shows, for telling whether two show the same, when that is less than all its fields (leave out what Continue sets). */
  shows?(el: E): E;
  /** What it draws inside itself at a time, for an element of that type to continue from. */
  inner?(a: { shown: E; raw: E; w: number; h: number; time: TimeCtx }): InnerPart[];
  /**
   * After the earlier element's look was copied onto `el` (a draft): finish its own way. `was` is `el` before the copy,
   * `match` the earlier element as saved and `shown` as it stood on the last frame `at` of its scene; `here` is this
   * scene's clock. Return a clause for the flash, if there is something to say.
   */
  carry?(a: { el: E; was: E; match: E; shown: E; at: TimeCtx; here: (c: CueRef) => number }): string | void;
  /**
   * Parts timed here to a later cue that had shown there by the end: set each to the start (mutating `el`) and return
   * the cues let go. `hidden(c)`: the cue lands after this scene's start. `shownBy(c, base)`: there, a part on cue `c`
   * (undefined: with the element, at frame `base`) had landed by the end.
   */
  late?(a: { el: E; shown: E; hidden(c: CueRef | undefined): c is string; shownBy(c: CueRef | undefined, base: number): boolean; at: TimeCtx }): string[];
}

/** What `ElementDef.detach` is given. */
export interface DetachCtx {
  /**
   * What the instance gives a slot: `value` to bake in; `passOn`, the slot of the doc being edited it is passed through
   * from, to keep following under that name; neither when nothing fills it.
   */
  fill(slot: string | undefined): { value?: unknown; passOn?: string };
  /** Whether the element's own slot was filled (and already baked). */
  ownFill: boolean;
  /** The doc's parts as the instance drew them, for one that reads what is beside it. */
  layer: readonly AnyElement[];
  /** The frame a move of the doc plays on, as the instance clocks it. */
  when(x: { cue: CueRef; delay?: number }): number;
  newId(prefix?: string): string;
}

/** A declarative inspector field. Enough for most elements; a plugin's editor extension can replace the lot. */
export type FieldDef =
  | { kind: 'text'; key: string; label: string; multiline?: boolean; hint?: string }
  | { kind: 'number'; key: string; label: string; min?: number; max?: number; step?: number; hint?: string }
  | { kind: 'toggle'; key: string; label: string; hint?: string }
  | { kind: 'select'; key: string; label: string; options: readonly (string | { value: string; label: string })[]; clearable?: boolean; hint?: string }
  | { kind: 'tone'; key: string; label: string; clearable?: boolean }
  | { kind: 'cue'; key: string; label: string; startLabel?: string; hint?: string }
  | { kind: 'asset'; key: string; label: string; asset: string }
  | { kind: 'symbol'; key: string; label: string; clearable?: boolean }
  /** A list of rows, each with its own fields (a ledger's rows, a chart's series). */
  | { kind: 'list'; key: string; label: string; item: readonly FieldDef[]; create(): Record<string, unknown>; itemLabel?: string };

export interface ElementDef<E extends AnyElement = AnyElement> {
  /** The element's `type`. A plugin's are prefixed with its name: `chess.board`. */
  type: string;
  /** What the editor calls one: "Board". */
  label: string;

  /* ---- drawing */
  Body: React.ComponentType<BodyProps<E>>;
  /** A fixed aspect: the box's height for a width. The element's own `h` is then ignored. */
  heightFor?(el: E, w: number): number;
  /** Reads the elements drawn alongside it (`ctx.layer`), so it redraws when any of them changes. */
  readsLayer?: boolean;

  /* ---- model */
  /** A new one's fields beyond its place: size and content. `x`, `y`: where it always lands, for one that belongs in one place (a full-frame board), whatever the drop point. */
  create(): { w: number; h: number; x?: number; y?: number } & Record<string, unknown>;
  /** The field an instance's slot fills, and the kind of parameter that makes ('text', 'number', or an asset kind). */
  slot?: { field: string; kind: string; coerce?(v: unknown): unknown };
  /** Slots beyond `slot`: a row of cards has one for each card. Listed for the library doc's parameters. `held`: what it shows unfilled. */
  slots?(el: E): { name: string; kind: string; held?: unknown }[];
  /**
   * Whether it reads slot `name` without holding it (a bar that follows the number on a card in that slot). `lands`:
   * the cues it shows the slot from, when that is later than its entrance (undefined in the list: with its entrance).
   */
  reads?(el: E, name: string): boolean | { lands: (CueRef | undefined)[] };
  /** Rename every slot `from` the element holds beyond `slot`. Mutates. */
  renameSlot?(el: E, from: string, to: string | undefined): void;
  /** The element with the slots beyond `slot` filled from `args`. */
  fill?(el: E, args: Record<string, unknown>, emptied: ReadonlySet<string>): E;
  /**
   * Visit every cue the element's content names (a row that lands on a cue), on the element or on a move's props:
   * call `map` with each and write back what it returns. `o` holds only the fields that state sets.
   */
  cues?(o: Record<string, unknown>, map: (c: CueRef | undefined) => CueRef | undefined): void;
  /**
   * The stretches its own parts animate over, as [start frame, length]: a row landing, a card flying. The editor
   * parks on a cue once everything that started there has settled, and the storyboard takes its still there.
   */
  spans?(el: E, cue: CueClock): [number, number][];
  /** What to call each part that waits on a cue, for a flash: "row 2", "the total". `on` says whether a cue is one asked about. */
  waits?(o: Record<string, unknown>, on: (c: CueRef | undefined) => boolean): string[];
  /** Numeric props that tick a whole unit at a time rather than ease (a counter's value). */
  counts?: readonly string[];
  /** What is drawn for a numeric prop left unset, so a move that sets it eases from there. */
  drawn?: Record<string, (el: E) => number>;
  /** Props a later move merges into by key instead of replacing. */
  mergeProps?: readonly string[];
  /** A merged prop whose entries each carry their own `delay`, in frames after the move (the cards of a row landing in turn). */
  staggered?: string;
  /** Ease a prop the core doesn't know how to (a card turning over to another face). */
  tween?(a: TweenArgs<E>): TweenResult | undefined;
  /** What a move keeps of a prop, when that is less than the base holds (a fan's move keeps each card's lift, not the card). */
  moveProp?(key: string, value: unknown): unknown;
  /** The element with its moves' props applied, when that is more than a spread. */
  applyProps?(el: E, props: Record<string, unknown>): E;
  /**
   * It draws at its box's size: resized by a factor (detached from a scaled instance), its box and these numeric
   * fields are multiplied, in the base and in its moves. Without this it takes the factor as its scale. `apply`:
   * resize the base its own way instead (a default that has to be written out first).
   */
  resize?: { fields: readonly string[]; apply?(el: E, k: number): void };
  /**
   * Made into a layout or component: give the places that should vary per use a slot each (mutates `el`; `name(base)`
   * gives a free slot name, `card1`, `card2`), and return what each held, by slot.
   */
  extractSlots?(el: E, name: (base: string) => string): Record<string, unknown>;
  /**
   * Detached from an instance (its parts become loose elements): bake in what the instance's slots gave the slots this
   * element holds or follows beyond its own, which the core bakes itself. Mutates `el`.
   */
  detach?(el: E, ctx: DetachCtx): void;
  /**
   * What prop `key` was before a move that sets it to `value`, when that is more than the prop as it stood (a move
   * that places some of a row's cards puts back only those). `before` is the props set before the move.
   */
  propBefore?(el: E, key: string, value: unknown, before: Record<string, unknown>, propsBefore: (stepId: string) => Record<string, unknown>): { value: unknown } | undefined;
  /** How it picks up where the same thing ended in the scene before ("continue from last scene"). */
  continues?: ContinueDef<E>;
  /** Paths under `public/` the element draws, so the render check can say when one is missing. */
  files?(el: E): string[];

  /* ---- editor, declared */
  /** Its palette tile. `false` keeps it out of the palette (made only by code). */
  palette?: { group: string; order?: number; hint?: string; /** A character or two drawn on the tile. */ glyph?: string } | false;
  /** How one added at a cue comes on. Default: fade. */
  enter?: EnterPreset;
  /** What a move that sets prop `key` to `value` is called in the element's list of moves ("Fireball to the stack"). Default: the prop's name. */
  moveLabel?(el: E, key: string, value: unknown): string | undefined;
  /** Its Layers name follows what it shows (a card's is the card): a part detached from a layout then keeps no fixed name. */
  nameFollows?: boolean;
  /** What the Layers list calls one with no name of its own. */
  name?(el: E, ctx: { args: Record<string, unknown>; layer: readonly AnyElement[] }): string;
  /** The words it puts on screen, for the Layers filter. `o` is the element or a move's props over it. */
  words?(o: Record<string, unknown>): string[];
  /** Its inspector, as fields. */
  fields?: readonly FieldDef[];
  /** A new one going into a frame too small for it: its fields at `k` of its size (0 to 1), when shrinking is more than scaling its box (a fan's cards). */
  shrink?(el: E, k: number): Record<string, unknown>;
  /** It draws at its own size inside its box (a badge, a row of pips): the editor measures what is drawn, not the box. */
  natural?: boolean;
  /** What it draws about its box's centre (0,0), when that isn't its box: badges past its corners, a number that floats up. */
  bounds?(el: E, size: { w: number; h: number }): { x0: number; y0: number; x1: number; y1: number };
  /** How "Fill frame" grows it: by its width and height, or by its scale (the default). */
  fillBy?: 'size' | 'scale';
  /** A corner handle keeps its aspect (a picture's frame, a board). One with `heightFor` always does. */
  keepAspect?: boolean;
  /** `scale`: only its scale sizes it (it draws at its own size, like a pill). Default `box`. */
  sizing?: 'box' | 'scale';
  /**
   * Dragged on its own, it snaps onto the points other elements offer (an editor extension's `snaps`: the corners of a
   * card, the squares of a board), as the core's small elements do (a pill, an icon, a text, a shape, a counter). For
   * something small that is put on a part of something else: a badge, a marker.
   */
  snapsToParts?: boolean;
  /** How it takes assets. */
  picks?: PickDef<E>;
}

/* ------------------------------------------------------------------ assets */

/** One entry of an asset library, as its tile shows it. */
export interface AssetItem {
  /** The library's id for it. `ensure` turns it into a key a document can hold. */
  id: string;
  name: string;
  /** A small picture for the tile: a URL or a path under `public/`. */
  thumb?: string;
  /** A line under the name. */
  detail?: string;
  /** Carried through to the document's credits. */
  credit?: { author?: string; license?: string; source?: string };
}

/**
 * A kind of asset documents can hold by key: a trading card, a chess piece
 * set, a stock clip. Declared here so the renderer can resolve a key; searched
 * and downloaded through the plugin's editor and server extensions.
 */
export interface AssetKind {
  /** `chess.piece`. Also the parameter kind of a slot that takes one. */
  kind: string;
  /** "Piece", "Pieces". */
  label: string;
  plural: string;
  /** Whether a key is known (its file is on disk). */
  has(key: string): boolean;
  /** What to call a key in lists and flashes. */
  name(key: string): string;
  /** Values that are not assets but mean something: a face-down card. */
  specials?: readonly { value: string; label: string }[];
  /**
   * The element type a tile dropped on empty stage makes: one of the plugin's own that takes this kind (`picks`), or a
   * core `image`, `video` or `audio`, whose file the key then is (a path under `public/`).
   */
  element?: string;
}

/* ------------------------------------------------------- text, theme, look */

/** An icon drawn in a line of text for `{name}`. Sized in em. */
export interface SymbolDef {
  /** Its box in em: `w` is how much of the line it takes. */
  w: number;
  h: number;
  /**
   * Draws it in the box given. `use` says where: `inline` in a line of text (the box is in em), `beside` a pill's words
   * (a height in pixels; a width that follows the art), `fill` behind a counter's number.
   */
  render(box: React.CSSProperties, use: 'inline' | 'beside' | 'fill'): React.ReactNode;
  /** Paths under `public/` it draws, for the render check. */
  files?: readonly string[];
  /** What it is called in a picker. */
  label?: string;
}

/** The colours and faces everything is drawn with. A project or a plugin overrides any of them. */
export interface ThemeTokens {
  /** Scene background when none is set: top and bottom of a gradient. */
  bgTop: string;
  bgBottom: string;
  text: string;
  textDim: string;
  /** Text on a bright fill. */
  ink: string;
  accent: string;
  good: string;
  warn: string;
  bad: string;
  /** The dark plate under pills and captions, as r,g,b. */
  plateRgb: string;
  /** CSS font-family for everything. The core loads Inter; another face has to be loaded by `fonts`. */
  font: string;
  /** The handwritten face (`font: 'chalk'` on a text). */
  fontHand: string;
}

export interface FontDef {
  family: string;
  /** A path under `public/`, or a URL. */
  src: string;
  weights?: readonly string[];
  style?: 'normal' | 'italic';
}

/** A scene background kind beyond `color` and `none`. */
export interface BackgroundDef {
  kind: string;
  label: string;
  render(bg: { kind: string; wash?: number; color?: string } & Record<string, unknown>): React.ReactNode;
  /** Paths under `public/` it draws, for the render check. */
  files?(bg: { kind: string } & Record<string, unknown>): string[];
}

/* ------------------------------------------------------------------- clips */

/** A coded clip the video's flow can hold: an intro, an outro, a cold open. */
export interface ClipDef {
  /** `mychannel.outro`. */
  id: string;
  label: string;
  component: React.ComponentType;
  durationInFrames: number;
  /** Paths under `public/` it draws, so the render check can say when one is missing. */
  files?: readonly string[];
}

/* ------------------------------------------------------------------ checks */

export interface Problem {
  level: 'error' | 'warn';
  /** Where: a scene id, or `library/<doc id>`. */
  where: string;
  message: string;
}

export interface CheckCtx {
  /** Whether a path under `public/` exists. */
  hasFile(publicRel: string): boolean;
  docOf(ref: string): LibraryDoc | undefined;
}

/**
 * A pre-render check a plugin adds to the core's own. Both hooks return what they found; the core says where (the
 * scene, or `library/<doc id>`) in front of each message.
 */
export interface CheckDef {
  id: string;
  /**
   * Called once per element as drawn (its slot filled from `args`), parts of instances included. `name` is what the
   * Layers panel calls it, for the message.
   */
  element?(
    el: AnyElement,
    ctx: CheckCtx & {
      args: Record<string, unknown>;
      path: string;
      name: string;
      /** Placed in the scene or doc being checked itself, rather than drawn inside an instance there. */
      placed: boolean;
      /** The instance it is drawn inside, and that instance's doc, when it is not `placed`. */
      inside?: { el: AnyElement; doc: LibraryDoc };
    },
  ): { level: 'error' | 'warn'; message: string }[];
  /** Called once per scene, for a check that looks at several elements together or at a moment in time. */
  scene?(scene: SceneDoc, ctx: CheckCtx & { fps: number; nameOf(el: AnyElement): string }): { level: 'error' | 'warn'; message: string }[];
  /** Called once per library doc and scene template, for what belongs to the doc as a whole: a slot's default, its name. */
  doc?(doc: LibraryDoc | SceneTemplateDoc, ctx: CheckCtx): { level: 'error' | 'warn'; message: string }[];
}

/* ------------------------------------------------------------------ plugin */

export interface VoStudioPlugin {
  /** Short and unique: the prefix of everything it registers. */
  name: string;
  version?: string;
  description?: string;

  elements?: readonly ElementDef<any>[];
  assets?: readonly AssetKind[];
  /** Inline icons for `{name}` in text, pills and table cells. */
  symbols?: Record<string, SymbolDef>;
  /** Named colours beyond the theme's, for `{name:words}` and tone pickers. */
  tones?: Record<string, string>;
  theme?: Partial<ThemeTokens>;
  fonts?: readonly FontDef[];
  backgrounds?: readonly BackgroundDef[];
  clips?: readonly ClipDef[];
  checks?: readonly CheckDef[];
  /** Rewrites saved documents as they are read: a renamed element type, a field that moved, a parameter kind renamed. */
  migrate?: {
    element?(raw: Record<string, unknown>): Record<string, unknown>;
    /** A library doc's parameter (`{ name, kind, default }`). */
    param?(raw: Record<string, unknown>): Record<string, unknown>;
  };
  /**
   * JSON files under the project's `public/` this plugin reads before anything is drawn: an asset library's manifest
   * (`cards/manifest.json`). The core loads each where it is running (bundled into a render, read from disk under
   * Node, fetched in the editor) and hands it to `load`; a file that isn't there yet is skipped.
   * The server reads a manifest again after it changes (a download, a commit that drops unused entries), calling
   * `reset` first when there is one, so entries that are gone are forgotten.
   */
  manifests?: readonly { path: string; load(json: unknown): void; reset?(): void }[];

  /** Module specifier of the browser part, resolved from the project: its default export is an `EditorExtension`. */
  editor?: string;
  /** Module specifier of the Node part, resolved from the project: its default export is a `ServerExtension`. */
  server?: string;
}

export const definePlugin = <P extends VoStudioPlugin>(plugin: P): P => plugin;

/** One element definition, typed by its element. */
export const defineElement = <E extends AnyElement>(def: ElementDef<E>): ElementDef<E> => def;

/* ----------------------------------------------------------------- project */

export interface ProjectConfig {
  /** Shown in the editor's top bar. */
  name?: string;
  plugins?: readonly VoStudioPlugin[];
  /** Where the scripts are, relative to the project. Default `scripts`. */
  scripts?: string;
  /**
   * Which files in the scripts folder are scripts, as a regular expression on the file name. Default: every `.md`. For a
   * folder that keeps other notes beside its scripts: `"- Script\\.md$"`.
   */
  scriptPattern?: string;
  theme?: Partial<ThemeTokens>;
  fonts?: readonly FontDef[];
  /** Frame for new videos. Default 1920x1080 at 30. */
  frame?: { width: number; height: number; fps: number };
  /** Words per minute of the word clock for new videos. Default 150. */
  wpm?: number;
  /** What a new script's file name ends with before `.md`, for a project whose `scriptPattern` asks for one (`" - Script"`). */
  scriptSuffix?: string;
  /** A new scene's background. Default `{ kind: 'color' }` in the theme's colours. */
  background?: { kind: string } & Record<string, unknown>;
  /** The clip appended to every new video (`ClipDef.id`). Default none. */
  outro?: string | null;
  /** Review workflow, for drafting with an AI agent or a co-writer. Off unless set. */
  review?: {
    /** Track which VO lines the author has approved (by git authorship and reviewed markers) and lock them for agents. */
    approvals?: boolean;
    /** A file of lines approved outside any script (a path from the project folder), read after its first `---` rule. */
    approvedLines?: string;
    /**
     * The tag the locked editor puts in front of a line it writes, until the author approves it. It must open with
     * `[NEW VO` and close with `]`. Default `[NEW VO: not approved]`.
     */
    tag?: string;
  };
  /** The language the voiceover is spoken in, for the aligner: its English name or ISO code (`Japanese`, `fr`). Default English. */
  language?: string;
  /**
   * An Obsidian vault that holds the scripts: adds "open in Obsidian" links. Its name, or its name with the folder
   * (from the project) that is the vault's root, when that isn't the project folder itself.
   */
  obsidianVault?: string | { name: string; root?: string };
}

export const defineConfig = (config: ProjectConfig): ProjectConfig => config;
