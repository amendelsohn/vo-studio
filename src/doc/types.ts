/**
 * The editor's document model.
 *
 * Everything the WYSIWYG editor (`editor/`) saves is one of these shapes, as JSON
 * under `content/`. The same JSON is what Remotion renders (`DocScene`,
 * `DocVideo`), so the editor preview and the final render are one code path.
 *
 *   Component   a small reusable part with parameters (a stamp, a labelled figure)
 *   Layout      a frame arrangement with slots (two columns, a row of four)
 *   Template    a starter scene: elements and cue names, slots left open
 *   Scene       staging for one `##` section of a video script
 *   Video       one video's staging (`LessonDoc`): the sidecar for its script, its scenes plus the video flow
 *
 * Positions are stage pixels on the 1920x1080 frame. An element's `x`/`y` is its
 * CENTRE, as the built-in components place themselves (a Pill, a Counter). Rotation and scale turn about that centre.
 */

export const DOC_VERSION = 1;

export type Ref = string; // a library doc id

/* ------------------------------------------------------------- animation */

/** `null` is the start of the scene (or of the instance, inside a library doc). */
export type CueRef = string | null;

/**
 * The frame an unplaced cue resolves to: never reached. A cue on the shelf
 * (not yet in the VO) must not fire at frame 0, so whatever waits on it waits.
 */
export const NEVER = 10_000_000;

export type EnterPreset = 'none' | 'fade' | 'pop' | 'rise' | 'drop' | 'slide-left' | 'slide-right' | 'grow' | 'flip';
export type ExitPreset = EnterPreset;
export type Ease = 'spring' | 'smooth' | 'linear' | 'snap';

export interface Anim {
  cue: CueRef;
  preset: EnterPreset;
  /** Frames. Default 18. */
  dur?: number;
  /** Frames after the cue. Negative leads the cue. */
  delay?: number;
}

/**
 * A beat of emphasis at a cue that leaves the element where it was: `pop`
 * swells and settles, `shake` wobbles side to side, `nod` bobs up. For "this
 * one" in the VO, without a move to undo.
 */
export interface Pulse {
  cue: string;
  kind: 'pop' | 'shake' | 'nod';
  /** Frames. Default 18. */
  dur?: number;
  delay?: number;
}

/** The numeric fields a step can move. */
export interface Transform {
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  scale: number;
  opacity: number;
}

/**
 * A change pinned to a cue: "at `reveal`, this picture slides left and dims".
 * Numeric transform fields ease; `props` switch at the cue (a counter's `value`
 * ticks instead of jumping).
 */
export interface Step {
  id: string;
  cue: string;
  delay?: number;
  dur?: number;
  ease?: Ease;
  /**
   * Bend an x/y move into an arc: the share of the distance it bows out at
   * the middle, halved (1 is a half circle). Positive bows up, or left for a
   * straight-down move; negative the other way.
   */
  arc?: number;
  set: Partial<Transform>;
  props?: Record<string, unknown>;
}

/* ---------------------------------------------------------------- elements */

export interface ElementBase extends Transform {
  id: string;
  name?: string;
  hidden?: boolean;
  locked?: boolean;
  enter?: Anim;
  exit?: Anim;
  steps?: Step[];
  pulses?: Pulse[];
  /**
   * In a layout or component: the parameter that fills this element's main
   * content (a text element's text, a picture's image). Instances supply it.
   */
  slot?: string;
}

/** The theme's named colours. A plugin can add its own (`tones`), so any string is allowed and an unknown one falls back. */
export type CoreTone = 'accent' | 'good' | 'warn' | 'bad' | 'dim' | 'text' | 'ink';
export type ToneName = CoreTone | (string & {});

/** The name of a registered inline symbol (a plugin's `symbols`). */
export type SymbolKey = string;

export interface TextEl extends ElementBase {
  type: 'text';
  text: string;
  size: number;
  weight?: number;
  tone?: ToneName;
  align?: 'left' | 'center' | 'right';
  uppercase?: boolean;
  letterSpacing?: number;
  /** Dark plate behind the text, like a caption. */
  plate?: boolean;
  /** Shrink the size so the text fits the box on its own lines, rather than wrap. For slots whose text varies. */
  fit?: boolean;
  /** Written by hand: the theme's handwritten face with a chalk grain, instead of its main face. */
  font?: 'chalk';
  /**
   * The editor's alone, never drawn (the renderer draws `h`): the height the box had before the editor grew it to fit
   * its words. As they come off lines the box comes back down to it and no further, and back at it this goes. Unset,
   * the editor never shrinks the box; a height set by hand clears it.
   */
  minH?: number;
}

export interface PillEl extends ElementBase {
  type: 'pill';
  /** Takes the text markup (`*3*`, `{good:+1}`, `{check}`). */
  text: string;
  label?: string;
  /** A registered symbol before the text. */
  symbol?: SymbolKey;
  /** A line icon before the text, in the pill's tone. */
  icon?: IconEl['icon'];
  tone?: 'accent' | 'good' | 'warn' | 'bad' | 'dim';
  variant?: 'stamp' | 'chip';
  size?: number;
  faded?: boolean;
}

export interface CounterEl extends ElementBase {
  type: 'counter';
  value: number;
  label: string;
  symbol?: SymbolKey;
  tone?: ToneName;
}

export interface ShapeEl extends ElementBase {
  type: 'shape';
  shape: 'rect' | 'ellipse' | 'line' | 'arrow';
  stroke?: ToneName;
  strokeWidth?: number;
  fill?: ToneName | 'plate' | 'none';
  fillAlpha?: number;
  dashed?: boolean;
  radius?: number;
  /** A label drawn at the top edge, naming the region. */
  label?: string;
  /** A line or arrow curves: how far its middle bows, as a share of its length (0.5 bows by half). Positive bows up. */
  bend?: number;
  /** An arrow with a head at both ends. */
  twoWay?: boolean;
  /**
   * A bar of a chart: the slot of the text whose number sets its height (the text's own words while it is unfilled,
   * as its moves change them). The largest number among the bars beside it stands as tall as the tallest of their
   * boxes, the rest in proportion, each on its own box's bottom edge, and the text rides on its bar's top. Below 0, or
   * no number, is 0, a pixel high; with no number in any of their words, the bars keep their boxes.
   */
  heightOf?: string;
}

export interface ImageEl extends ElementBase {
  type: 'image';
  /** A path under `public/`. */
  src: string;
  fit?: 'contain' | 'cover';
}

/** A video file playing in a box: a screen recording, b-roll, gameplay. It starts when the element enters. */
export interface VideoEl extends ElementBase {
  type: 'video';
  /** A path under `public/`. */
  src: string;
  fit?: 'contain' | 'cover';
  /** Seconds into the file to start from. */
  from?: number;
  /** Playback speed. Default 1. */
  rate?: number;
  /** 0 to 1. Default 0: a clip under narration is silent unless asked. */
  volume?: number;
  /** Start again when the file ends, for as long as the element is on. */
  loop?: boolean;
  /** Corner radius in pixels. */
  radius?: number;
}

/** A sound that plays from the cue the element enters on: a music bed, a sound effect. Nothing is drawn in a render. */
export interface AudioEl extends ElementBase {
  type: 'audio';
  /** A path under `public/`. */
  src: string;
  /** 0 to 1. Default 1. */
  volume?: number;
  /** Seconds into the file to start from. */
  from?: number;
  loop?: boolean;
  /** Frames to fade in over and, when it has an exit, out over. Default 0. */
  fade?: number;
  /** While the narration plays, the volume is multiplied by this (0.25 ducks a music bed under the voice). Default 1. */
  duck?: number;
}

/** A line icon: a verdict (check, cross), a padlock, a warning, a question... */
export interface IconEl extends ElementBase {
  type: 'icon';
  icon: 'check' | 'cross' | 'lock' | 'unlock' | 'warn' | 'question' | 'eye' | 'clock' | 'pause' | 'plus' | 'minus' | 'up' | 'down';
  tone?: ToneName;
  /** A dark disc with a rim behind it, to sit on a picture or a busy frame. */
  ring?: boolean;
}

/** Rows of text landing one by one: options compared, a spread of numbers, steps in order. */
export interface TableEl extends ElementBase {
  type: 'table';
  header?: string[];
  /** Cells take the text markup (`*3*`, `{good:+1}`, `{check}`). `mark` outlines the row the video picks. */
  rows: { cells: string[]; cue?: CueRef; mark?: boolean }[];
  /** Per column: alignment (first left, the rest right, by default) and relative width. */
  cols?: { align?: 'left' | 'center' | 'right'; w?: number }[];
  /** Font size of a row. */
  size?: number;
}

/** A placed component or layout. Linked: the library doc renders through it. */
export interface InstanceEl extends ElementBase {
  type: 'instance';
  ref: Ref;
  /** Slot / parameter fills. */
  args: Record<string, unknown>;
  /** The library doc's own cue names mapped to this scene's cues. Unmapped = when the instance enters. */
  cueMap?: Record<string, CueRef>;
  /**
   * Where the doc's own clock starts when that is before the instance comes on: a cue of the scene (null, its start)
   * and frames after it. The doc's start, and its cues unmapped or mapped to the entrance, count from there. A copy made
   * at a later cue keeps the original's clock this way (its entrance's cue), so it comes on as the original stands then
   * rather than playing the doc through again, and stays with it when the VO is timed again. An anchor that lands after
   * the entrance, or on a cue the scene doesn't have (nor, nested, the doc it is in), counts from the entrance.
   */
  clockFrom?: { cue: CueRef; delay?: number };
  /** Per-child edits that survive library changes: child id -> fields. */
  overrides?: Record<string, Partial<DocElement>>;
}

/**
 * Every element type, by its `type`. The core's are here; a plugin adds its own by declaration merging, so that in a
 * project that uses it `DocElement` narrows on them too:
 *
 *   declare module 'vo-studio/doc' {
 *     interface ElementTypeMap { 'chess.board': ChessBoardEl }
 *   }
 */
export interface ElementTypeMap {
  text: TextEl;
  pill: PillEl;
  counter: CounterEl;
  shape: ShapeEl;
  image: ImageEl;
  video: VideoEl;
  audio: AudioEl;
  icon: IconEl;
  table: TableEl;
  instance: InstanceEl;
}

export type DocElement = ElementTypeMap[keyof ElementTypeMap];

export type ElementType = DocElement['type'];

/** The core's own types. Anything else is a plugin's, drawn and edited through its `ElementDef`. */
export const CORE_TYPES = ['text', 'pill', 'counter', 'shape', 'image', 'video', 'audio', 'icon', 'table', 'instance'] as const;
export type CoreElement = TextEl | PillEl | CounterEl | ShapeEl | ImageEl | VideoEl | AudioEl | IconEl | TableEl | InstanceEl;
export const isCoreElement = (el: { type: string }): el is CoreElement => (CORE_TYPES as readonly string[]).includes(el.type);

/** An element of a type this code doesn't know: a plugin's. Its own fields are read through its definition. */
export type AnyElement = ElementBase & { type: string };

/** A document element seen as its fields, for code that handles every type alike. */
export const fieldsOf = (el: DocElement | AnyElement): Record<string, unknown> => el as unknown as Record<string, unknown>;

/* ------------------------------------------------------------------ library */

export interface ParamSpec {
  name: string;
  /** `text`, `number`, or an asset kind a plugin registered (`chess.piece`). */
  kind: 'text' | 'number' | (string & {});
  default?: unknown;
}

export interface LibraryDoc {
  version: number;
  id: Ref;
  kind: 'component' | 'layout';
  name: string;
  description?: string;
  tags?: string[];
  /** Where it sits in the library's folders: names joined by `/` ("Value/Ledgers"). Absent: the top level. Organisation only; renders ignore it. */
  folder?: string;
  /** The doc's own frame. Layouts are full stage; components are their own box. */
  size: { w: number; h: number };
  /** Where a click on its palette tile puts it on the stage, when that isn't the middle: a caption's band, a corner. */
  home?: { x: number; y: number };
  /** The doc's internal cue names, in order. Instances map them onto scene cues. */
  cues: string[];
  params: ParamSpec[];
  elements: DocElement[];
}

/** `color` (the theme's gradient, or `color` if set), `none` (black), or a kind a plugin registered. */
export interface Background {
  kind: 'color' | 'none' | (string & {});
  wash?: number;
  color?: string;
}

export interface CameraShot {
  id: string;
  cue: CueRef;
  x: number;
  y: number;
  zoom: number;
  dur?: number;
}

export interface CueInfo {
  label?: string;
  /** Deliberate lead (negative) or lag (positive) in frames, kept across re-timing. */
  offset?: number;
}

export interface SceneTemplateDoc {
  version: number;
  id: Ref;
  kind: 'template';
  name: string;
  description?: string;
  cues: string[];
  background: Background;
  camera: CameraShot[];
  elements: DocElement[];
}

/* ------------------------------------------------------------------- scenes */

/** Derived from the VO (word clock or a forced alignment). Written by the editor. */
export interface SceneTiming {
  /** aligned: word timestamps; recorded: a take, not aligned (word clock stretched to it); clock: no take. */
  source: 'clock' | 'recorded' | 'aligned';
  /** Cue id -> frame, offsets applied. */
  frames: Record<string, number>;
  /** Composition length in frames. */
  end: number;
  words: number;
  /** Frame each VO word starts on, for the editor's word strip. */
  wordFrames?: number[];
  /**
   * Frames before the first word, as used: the scene's own `lead`, or the
   * transition into it if that is longer, so the VO never plays under a seam.
   */
  lead?: number;
  /** Share of the script the aligner matched, when a take is aligned. */
  matchRate?: number;
  /** What the timing could not do (a poor alignment, a cue used twice). */
  problems?: string[];
}

export interface SceneAudio {
  /** Path under `public/`. */
  src: string;
  duration: number;
  /** Path under `public/` of the aligner output, when aligned. */
  words?: string;
  /** The take in use, by its id in `takes/` (when it was recorded). The editor adds it to the URL, so a new take is heard rather than the cached one. */
  take?: string;
  /** What the scene's VO read when the take was recorded or uploaded (the editor's `readKey`). None on a take from before it was kept. */
  read?: string;
}

export interface SceneDoc {
  title: string;
  background: Background;
  camera: CameraShot[];
  cues: Record<string, CueInfo>;
  elements: DocElement[];
  timing: SceneTiming;
  audio?: SceneAudio;
  /** Frames of hold after the last word. Default 30. */
  tail?: number;
  /** Frames before the first word. Default 0. */
  lead?: number;
  /** Words per minute for the word clock. Defaults to the video's. */
  wpm?: number;
}

export type TransitionKind = 'cut' | 'dip' | 'fade' | 'slide' | 'wipe' | 'flip';

export interface Transition {
  kind: TransitionKind;
  /** Frames. */
  dur: number;
  direction?: 'from-left' | 'from-right' | 'from-top' | 'from-bottom';
}

/** One clip in the stitched video: a scene id, or `comp:<Id>` for a coded clip (an outro). */
export interface VideoClip {
  ref: string;
  /** Transition INTO this clip from the previous one. */
  transition?: Transition;
  /** Set on a coded insert: its id in `video.inserts`. */
  insert?: string;
}

export interface LessonDoc {
  version: number;
  id: string;
  title: string;
  /** The path of the script this sidecar stages, from the repository (or the project, when it is in none). */
  script: string;
  fps: number;
  width: number;
  height: number;
  wpm: number;
  /** Scene id -> staging. Ids come from `%%scene:id%%` on the script's `##` headings. */
  scenes: Record<string, SceneDoc>;
  /** Scene ids in script order, mirrored from the markdown on every save. */
  order: string[];
  video: {
    defaultTransition: Transition;
    /** Transition into a scene (by scene id, or `comp:<Id>` for a coded clip) where it differs from the default. */
    transitions: Record<string, Transition>;
    /** Scenes left out of the video; still in the script. The order is always the script's. */
    exclude: string[];
    /** The clip appended after the last scene: a registered clip's id, or null for none. */
    outro: string | null;
    /** Coded compositions slotted into the flow (a cold open): before a scene id, or 'end' (before the outro). */
    inserts: { id: string; ref: string; before: string; transition?: Transition }[];
    /** Fade up from and down to black at the ends, in frames. */
    endsFade: number;
  };
}

export interface Library {
  components: Record<Ref, LibraryDoc>;
  layouts: Record<Ref, LibraryDoc>;
  templates: Record<Ref, SceneTemplateDoc>;
}

export const emptyLibrary = (): Library => ({ components: {}, layouts: {}, templates: {} });

export const findLibraryDoc = (lib: Library, ref: Ref): LibraryDoc | undefined => lib.layouts[ref] ?? lib.components[ref];

/**
 * In an instance's override, a field the scene cleared (no tone, no total line): the element doesn't have it. JSON
 * would drop an undefined, and null can't say it: for a cue field null is a value (with the entrance).
 */
export const CLEARED = { $cleared: true } as const;
export const isCleared = (v: unknown): boolean => !!v && typeof v === 'object' && (v as Record<string, unknown>).$cleared === true;

/** A library doc's element with an instance's override for it on top, cleared fields taken out. */
export const withOverride = <E extends DocElement>(el: E, ov: Partial<DocElement> | undefined): E => {
  if (!ov) return el;
  const out = { ...el, ...ov } as Record<string, unknown>;
  for (const [k, v] of Object.entries(ov)) if (isCleared(v)) delete out[k];
  return out as E;
};
