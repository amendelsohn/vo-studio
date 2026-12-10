# Writing a plugin

The core draws text, pills, counters, shapes, tables and media. Anything that belongs to your subject is a plugin: a chess board, a code block, a chart, a catalogue of pictures to pull from. This page shows how to write one. It starts with a worked example, then covers how an element is drawn, every hook of an element definition, assets, the editor and server halves, and packaging.

It assumes you have done the [quick start](quick-start.md) and know TypeScript and React.

A plugin is a plain object. Nothing registers itself by side effect: the project's `vo-studio.config.ts` lists its plugins and the core reads them from there. A plugin has up to three parts, each loaded only where it is needed.

| Part | Import | Loaded by | Holds |
|---|---|---|---|
| Shared | `vo-studio/plugin` | renders, the editor page, the editor's server and every command | Element types and everything else a render needs. It must not touch the DOM or the file system when it is imported. |
| Editor half | `vo-studio/editor` | the editor page only | Inspector panels, palette tabs, stage tools. |
| Server half | `vo-studio/server` | the editor's server and the commands (Node) | Downloads, routes, importers, exporters, commands. |

One naming point. These docs call the thing you make a video. The code calls it a lesson: `LessonDoc`, `loadLesson`, `listLessons`. They are the same thing.

## Contents

- [What a plugin can add](#what-a-plugin-can-add)
- [Your first plugin](#your-first-plugin)
- [How an element is drawn](#how-an-element-is-drawn)
- [The element definition](#the-element-definition)
- [Assets](#assets)
- [The editor half](#the-editor-half)
- [The server half](#the-server-half)
- [Symbols, tones, theme, fonts, backgrounds, clips, checks and migrations](#symbols-tones-theme-fonts-backgrounds-clips-checks-and-migrations)
- [Packaging](#packaging)
- [Rules and limits](#rules-and-limits)

## What a plugin can add

The shared part is a `VoStudioPlugin` (`src/plugin/types.ts`), made with `definePlugin`.

| Field | Adds |
|---|---|
| `name` | Required. Lower-case letters, digits and hyphens, starting with a letter. By convention it prefixes what the plugin registers. It also names the plugin's routes, commands and cache folder. |
| `version`, `description` | Shown by `vo-studio plugins`. |
| `elements` | Element types: what you can place on the stage. |
| `assets` | Asset kinds: things a document holds by key, such as a card or a clip from a catalogue. |
| `symbols` | Inline icons for `{name}` in text, pills and table cells. |
| `tones` | Named colours for `{name:words}` and tone pickers. |
| `theme` | Overrides of the theme tokens. The project's own `theme` wins over a plugin's. |
| `fonts` | Font files to load before anything is drawn. |
| `backgrounds` | Scene backdrops for the Background menu. |
| `clips` | Coded clips for the video's running order: an intro, an outro. |
| `checks` | Checks that run with `vo-studio check` and before every render. |
| `migrate` | Rewrites of saved elements and slot parameters as they are read. |
| `manifests` | JSON files under `public/` to read before anything is drawn. |
| `editor` | Module specifier of the editor half. |
| `server` | Module specifier of the server half. |

The editor half is an `EditorExtension` (`src/plugin/editor.ts`), made with `defineEditor`.

| Field | Adds |
|---|---|
| `inspectors` | A whole inspector panel for an element type, in place of its declared `fields`. |
| `multiInspectors` | Extra controls shown when several elements are selected. |
| `paletteTabs` | Tabs in the Stage palette: an asset browser, usually. |
| `stageOverlays` | Components drawn over the stage: a toolbar beside a picked part. |
| `assets` | The browser half of an asset library, by kind: thumbnails, and what to do when an asset arrives. |
| `snaps` | Points of an element that small things snap onto when dragged near. |
| `init` | A function run once when the editor starts. |

The server half is a `ServerExtension` (`src/plugin/server.ts`), made with `defineServer`.

| Field | Adds |
|---|---|
| `assets` | The Node half of an asset library, by kind: search and download. |
| `routes` | HTTP routes under `/api/x/<plugin>/<route>`. |
| `importers` | Ways to start a video from pasted text or a file, offered in the New video dialog. |
| `exporters` | Files made from a finished video, offered in the Video step and by `vo-studio export`. |
| `library` | A pack of layouts, components and templates for `vo-studio library add <plugin>`. |
| `commands` | Commands run as `vo-studio <plugin> <command>`. |
| `init` | A function run once when the project is loaded. |

`npx vo-studio plugins` lists the project's plugins and what each one registers.

## Your first plugin

This section builds one element, a meter: a bar that fills to a percentage, with marks along it that land on cues. Every code block here was typechecked and rendered in a project made by `vo-studio init`.

### The smallest element

An element needs four things: a `type`, a `label`, what a new one holds (`create`), and how to draw it (`Body`). Save this as `plugins/meter.tsx` in your project.

```tsx
// plugins/meter.tsx
import { defineElement, definePlugin, theme, type ElementBase } from 'vo-studio/plugin';

export interface MeterEl extends ElementBase {
  type: 'meter.bar';
  /** 0 to 100. */
  percent: number;
  label: string;
}

const meter = defineElement<MeterEl>({
  type: 'meter.bar',
  label: 'Meter',
  create: () => ({ w: 900, h: 160, percent: 40, label: 'Done' }),
  Body: ({ el, w, h }) => {
    const share = Math.min(1, Math.max(0, el.percent / 100));
    const bar = h * 0.3;
    const track = { position: 'absolute', left: 0, top: h * 0.35, height: bar, borderRadius: bar / 2 } as const;
    return (
      <div style={{ position: 'absolute', inset: 0, fontFamily: theme.fontUi, color: theme.textDim, fontWeight: 700, fontSize: h * 0.2 }}>
        <div style={{ position: 'absolute', left: 0, top: 0 }}>{el.label}</div>
        <div style={{ ...track, width: w, background: theme.plate(0.85) }} />
        <div style={{ ...track, width: w * share, background: theme.accent }} />
      </div>
    );
  },
});

export default definePlugin({ name: 'meter', elements: [meter] });
```

List it in the config, beside the starter's bar chart:

```ts
// vo-studio.config.ts
import { defineConfig } from 'vo-studio/plugin';
import barchart from './plugins/barchart';
import meter from './plugins/meter';

export default defineConfig({
  plugins: [barchart, meter],
});
```

Some points about the file:

- `ElementBase` carries what every element has: `id`, `x`, `y`, `w`, `h`, `rotation`, `scale`, `opacity`, its entrance, exit and moves. Your interface adds the type's own fields.
- `create` returns the size and content of a new element. The editor adds the id and the position.
- `Body` draws inside a box `w` by `h`. The core has already placed, turned, scaled and faded that box, so the body never draws its own position or entrance.
- Sizes come from `w` and `h`, colours and the typeface from `theme`. An element drawn this way follows a resize and the project's theme.
- The type is `<plugin name>.<type>`: two names with a dot between. A type without a dot is refused, so a plugin can never take over one of the core's types, and two plugins that register the same type stop the project from loading.

Run `npx vo-studio plugins` to see that it loads, then start the editor. A running editor reloads the page when you save the config or the plugin file.

That file is already a working element. With no more code:

- It has a tile in the Library tab's Elements, under a group called **More**.
- You can drag, resize, rotate and fade it, give it an entrance and exit, and move it at cues.
- Layers calls it "meter", the label in lower case.
- It can be copied, pasted, made into a component and rendered.

What it lacks is an inspector. The element editor says "Meter has no settings of its own."

### A palette tile and an inspector

Add a `palette` entry and a list of `fields` to the definition:

```tsx
  palette: { group: 'Charts', glyph: '▰▱', hint: 'A bar that fills to a value' },

  fields: [
    { kind: 'number', key: 'percent', label: 'Percent', min: 0, max: 100 },
    { kind: 'text', key: 'label', label: 'Label' },
    { kind: 'tone', key: 'tone', label: 'Colour', clearable: true },
  ],
```

Add `tone?: string` to `MeterEl`, import `tone` from `vo-studio/plugin`, and draw the fill with `tone(el.tone, 'accent')` in place of `theme.accent`.

The tile moves to a **Charts** group, which the starter's bar chart also uses. Groups from plugins are listed above the core's. The element editor now shows three fields under **Content**.

### Changes at cues

Nothing more is needed for the meter to change during a scene. Park on a cue in Stage and type a new number in **Percent**. The edit is recorded as a move at that cue, the same way a drag is. In the staging file it looks like this:

```json
"steps": [{ "id": "st1", "cue": "shortcut", "set": {}, "props": { "percent": 66 } }]
```

When the frame is drawn, the core hands `Body` the element with its moves applied. A number is eased from its old value to its new one over the move, so `el.percent` runs from 40 to 66 and the bar grows. A field that is not a number, such as `label` or `tone`, switches at the cue.

A numeric field eases from its old value to its new one when a move changes it. To make one tick a unit at a time instead, the way a counter does, list it in `counts`.

### Parts that land on their own cues

Entrances and moves time the element as a whole. A part inside the element that lands on its own cue (a row, a bar, a mark) takes three more things:

- the part stores a cue name, and `Body` asks the clock for its frame,
- a `cues` hook tells the core which cue names the element holds, so renaming a cue in the script renames it here,
- a `spans` hook says when the parts are moving, so the editor parks the playhead where they have settled.

This is the whole file with marks added:

```tsx
// plugins/meter.tsx
import { defineElement, definePlugin, partAt, progress, putIfChanged, theme, tone, type CueRef, type ElementBase } from 'vo-studio/plugin';

export interface MeterEl extends ElementBase {
  type: 'meter.bar';
  /** 0 to 100. */
  percent: number;
  label: string;
  tone?: string;
  /** Ticks along the bar. Each lands on its own cue, or with the meter. */
  marks: { at: number; label: string; cue?: CueRef }[];
}

// So that `DocElement` narrows on the type wherever this plugin is used.
declare module 'vo-studio/doc' {
  interface ElementTypeMap {
    'meter.bar': MeterEl;
  }
}

/** How long a mark takes to land, in frames. */
const LAND = 12;

const meter = defineElement<MeterEl>({
  type: 'meter.bar',
  label: 'Meter',
  palette: { group: 'Charts', glyph: '▰▱', hint: 'A bar that fills to a value' },

  create: () => ({ w: 900, h: 160, percent: 40, label: 'Done', marks: [] }),

  Body: ({ el, w, h, ctx }) => {
    const share = Math.min(1, Math.max(0, el.percent / 100));
    const bar = h * 0.3;
    const track = { position: 'absolute', left: 0, top: h * 0.35, height: bar, borderRadius: bar / 2 } as const;
    // `at(cue)` is the frame a part lands on: its own cue, or with the element when it has none.
    const { at } = partAt(el, ctx);
    return (
      <div style={{ position: 'absolute', inset: 0, fontFamily: theme.fontUi, color: theme.textDim, fontWeight: 700, fontSize: h * 0.2 }}>
        <div style={{ position: 'absolute', left: 0, top: 0 }}>{el.label}</div>
        <div style={{ ...track, width: w, background: theme.plate(0.85) }} />
        <div style={{ ...track, width: w * share, background: tone(el.tone, 'accent') }} />
        {el.marks.map((m, i) => {
          const p = progress(ctx.frame, ctx.fps, at(m.cue), LAND, 'smooth');
          return (
            <div key={i} style={{ position: 'absolute', left: (w * m.at) / 100, top: h * 0.3, opacity: p }}>
              <div style={{ width: 4, height: bar + h * 0.1, marginLeft: -2, background: theme.text }} />
              <div style={{ position: 'absolute', top: bar + h * 0.14, transform: 'translateX(-50%)', whiteSpace: 'nowrap' }}>{m.label}</div>
            </div>
          );
        })}
      </div>
    );
  },

  // The cues its marks name: renaming a cue in the script renames it here, and the editor knows the meter waits on it.
  cues: (o, map) => {
    const marks = o.marks as MeterEl['marks'] | undefined;
    marks?.forEach((m) => putIfChanged(m, 'cue', map(m.cue)));
  },
  // When its marks are moving, so the editor parks where they have settled.
  spans: (el, cue) => el.marks.flatMap((m): [number, number][] => (m.cue == null ? [] : [[cue(m.cue), LAND]])),
  // What it puts on screen in words, for the Layers filter.
  words: (o) => [o.label, ...((o.marks as MeterEl['marks'] | undefined) ?? []).map((m) => m.label)].filter((s): s is string => typeof s === 'string'),
  name: (el) => `meter "${el.label}"`,
  // In a layout or component, a slot fills the value.
  slot: { field: 'percent', kind: 'number' },

  fields: [
    { kind: 'number', key: 'percent', label: 'Percent', min: 0, max: 100 },
    { kind: 'text', key: 'label', label: 'Label' },
    { kind: 'tone', key: 'tone', label: 'Colour', clearable: true },
    {
      kind: 'list',
      key: 'marks',
      label: 'Marks',
      itemLabel: 'Mark',
      create: () => ({ at: 50, label: 'Half' }),
      item: [
        { kind: 'number', key: 'at', label: 'At', min: 0, max: 100 },
        { kind: 'text', key: 'label', label: 'Label' },
        { kind: 'cue', key: 'cue', label: 'Lands on', startLabel: 'with the meter' },
      ],
    },
  ],
});

export default definePlugin({ name: 'meter', version: '0.1.0', description: 'A bar that fills to a value.', elements: [meter] });
```

What changed:

- `partAt(el, ctx)` returns `at`, which turns a part's cue into a frame. A part with no cue lands with the element's entrance. If the element has no entrance, such a part is there from the first frame.
- `progress(frame, fps, start, length, ease)` is 0 before `start` and reaches 1 after `length` frames. It is the easing the core's own moves use.
- `cues` is called with the element, and again with the `props` of each move, so `o` holds only the fields that state sets. Call `map` with every cue name and write back what it returns. `putIfChanged` writes only when the value differs, which keeps the hook safe on a frozen document.
- `spans` returns `[start frame, length]` pairs. `cue` is the clock: a cue name in, a frame out.
- The `list` field gives each mark a row of its own in the inspector, with a cue picker.

The starter's `plugins/barchart.tsx` is the same pattern at about a hundred lines: bars in place of marks.

### Check it and look at it

```sh
npx vo-studio check
npx vo-studio storyboard welcome
```

`vo-studio check` loads the config and every plugin, so a plugin that throws on import fails here. It does not typecheck. The storyboard renders a still per cue through the same code as a full render, which makes it the quickest way to see an element drawn outside the editor.

To typecheck, run the starter's `typecheck` script. `vo-studio init` puts TypeScript and React's types in the project's `devDependencies`:

```sh
npm run typecheck
```

The starter's `tsconfig.json` covers `vo-studio.config.ts` and `plugins/`. Add `@types/node` when you write a server half.

Two things to know while you iterate:

- A running editor reloads when the shared part or the editor half changes. A changed server half is loaded again when you save `vo-studio.config.ts` or restart the editor. A plugin newly added to the config needs a restart for its editor half to load.
- A whole-video render keeps chunks from earlier renders and redraws only what changed. A change to any code the render draws with (the config, a plugin's drawing code, or what they import) redraws every chunk. A plugin's server or editor half is code no render takes in, so a change to it redraws nothing. `--fresh` redraws everything.

## How an element is drawn

### The body

`Body` is a React component. The same component draws the editor's stage, the storyboard and the final render. It gets these props (`BodyProps`):

| Prop | What it is |
|---|---|
| `el` | The element as it is at this frame: its slot filled, and the props its moves have set so far applied. Draw from this. |
| `raw` | The element with its slot filled and no move applied, for a body that plays its moves itself. |
| `w`, `h` | The box to draw in, in stage pixels. The element's centre is at `(w / 2, h / 2)`. |
| `ctx` | The render context: time, the clock, and what is around the element. |
| `path` | The element's path: ids joined by `/`. A part of an instance is under its instance. |
| `rotation` | The element's rotation in degrees, for a part that has to stay upright. |

The core wraps the body in a box at the element's position and size, with its rotation, scale and opacity applied, and with the entrance, exit and pulse of the moment. The box ignores the pointer. Fill it with `position: 'absolute', inset: 0` and draw inside.

If the body draws several parts that can be picked one at a time (the cards of a row, the squares of a board), put a `data-part` attribute of the form `<path>#<key>` on each part's node. The editor then finds the part under the pointer for a click or a dropped tile. See [Picks and assets](#picks-and-assets).

### Time

Read time from `ctx`, not from Remotion's `useCurrentFrame`. The editor sometimes draws an element at another frame than the playhead's, for example while its entrance is being edited.

| Field | What it is |
|---|---|
| `ctx.frame` | The frame being drawn, counted from the start of the scene. |
| `ctx.fps` | The video's frame rate. |
| `ctx.cue(name)` | The frame a cue lands on. `null` is the start of the scene, or of the instance when the element is inside a layout or component. A cue the voiceover does not have yet lands on `NEVER`, a frame that is never reached. |
| `ctx.args` | The slot fills in scope, by slot name, when the element is inside an instance. |
| `ctx.layer` | The elements drawn alongside this one. Set `readsLayer` on the definition if the body reads it. |
| `ctx.library` | The project's library docs. |
| `ctx.editor` | True in the editor's preview. Use it to draw an authoring aid, such as the outline of an empty slot, that a render leaves out. |
| `ctx.voice` | The frames the narration plays over, `{ from, to }`. Absent in a library doc's preview. |

Inside an instance, `ctx.cue` is the instance's own clock: the doc's internal cues land where that use maps them. A body does not need to know which it is in.

Helpers from `vo-studio/plugin`:

| Function | Returns |
|---|---|
| `progress(frame, fps, start, length, ease)` | 0 to 1 through a stretch. `ease` is `spring`, `smooth`, `linear` or `snap`. A spring can pass 1 for a few frames before it settles. |
| `partAt(el, ctx)` | `{ base, at }`. `base` is the frame the element comes on. `at(cue)` is the frame a part lands on. |
| `animStart(el.enter, ctx)` | The frame an entrance or exit starts, or the start of the scene when there is none. |
| `elementState(el, ctx)` | Any element's state at this frame: `visible`, its transform `tf`, and the `props` its moves have set. Use it to read an element in `ctx.layer`. |
| `turnAt(frame, fps, at, length)` | `{ turned, flipY }` for something turning over: which face shows, and how far it is edge-on. |
| `appear`, `vanish`, `phase`, `springAt`, `journey`, `ramp` | Fades, springs and multi-leg paths from `src/lib/motion.ts`. |

`DEFAULT_ENTER` (18), `DEFAULT_STEP` (24) and `REVEAL_FRAMES` (10) are the core's default lengths in frames.

### Moves

A move is a `Step` on the element: `{ id, cue, set, props, dur, delay, ease, arc }`. `set` holds base fields such as `x` and `opacity`. `props` holds the type's own fields. See [Files](files.md#elements) for the JSON.

Before `Body` runs, the core has worked out the element at this frame:

- A numeric prop eases from where the last move left it. If the base leaves the field unset, it eases from what `drawn[key]` returns. With neither, it jumps at the cue.
- A prop listed in `counts` ticks one unit every three frames. Every other numeric prop eases.
- A prop the definition's `tween` hook answers for is eased the way the hook says.
- Anything else switches at the cue. An object prop listed in `mergeProps` is merged by key with what earlier moves set.

The result is laid over the element (through `applyProps` on the definition, if it has one) and handed to the body as `el`. Most bodies never read `el.steps`.

### Theme and tones

`theme` is one object, rewritten in place when a project installs its tokens. Read it where you draw. A module-level `const gold = theme.accent` keeps the default and misses the project's colour.

| Field | Value |
|---|---|
| `theme.text`, `textDim`, `ink` | Text colours. `ink` is for text on a bright fill. |
| `theme.accent`, `good`, `warn`, `bad` | The named colours. |
| `theme.bg.top`, `theme.bg.bottom` | The background gradient. |
| `theme.plate(alpha)` | The dark plate under pills and captions, at an alpha. |
| `theme.zoneStroke` | A faint outline colour. |
| `theme.fontUi`, `theme.fontChalk` | The main typeface and the handwritten one, as CSS `font-family`. |

Documents store tone names, never colour values, so a field that picks a colour should hold a tone:

- `tone(name, fallback)` returns the colour of a tone, or of the fallback when the name is unset or unknown.
- `toneNames()` lists every tone: the theme's, then the plugins'.
- `withAlpha(hex, a)` returns a theme hex at an alpha.

### Text markup

`richText(text)` draws the core's markup as React nodes: `*3*`, `{good:+1}` and `{check}`, with symbols and tones from plugins included. `plainText(text)` returns the words with the markup removed, for measuring or for a name.

`richText(text, undefined, reveal)` also handles reveal marks. `reveal` is a function from a cue name to an opacity from 0 to 1 for the words after `{@cue}`. Without it the marks are dropped and all the words show. An element that offers reveal marks in its own text has to report those cue names from its `cues` hook as well.

`Pill`, `Counter`, `Table`, `Icon`, `InlineIcon` and `SymbolArt` are the core's own blocks, exported for reuse.

### Measuring text

`textWidth(text, size, weight, letterSpacing, family)` and `lineWidths(text, ...)` measure on a canvas and return pixels. They return `null` outside a browser, so handle that case.

A width measured before the font has loaded is the width of a fallback face. Call `useInterLoaded()` in a body that measures: it redraws the component once Inter is in, and holds a render on that frame until then. It covers Inter only. There is no exported hook for a face you register through `fonts`, so avoid layout that depends on measuring text in such a face.

### What a render needs from your code

A render draws frames in several browser tabs at once, in chunks, in no fixed order, and keeps chunks between renders. A frame must come out the same every time it is drawn, from the element, `ctx.frame` and the clock alone.

- Do not read `Date.now()` or `Math.random()`. Use Remotion's `random(seed)` when you need noise.
- Do not carry state from one frame to the next. That rules out a `useState` that accumulates, `setTimeout`, and CSS transitions and animations. Work everything out from `ctx.frame`.
- Draw pictures with Remotion's `<Img>` and `staticFile()`. `<Img>` holds the frame until the file has loaded. A plain `<img>` can be captured half loaded.
- Keep what you draw in the document or under `public/`. A fetch at draw time is not part of the chunk cache's key, and a frame can be captured before it answers.
- Fonts are handled for you. The core registers Inter from a file in the package and holds a render until it has loaded. Every face listed in a `fonts` field is loaded the same way, and a render fails if one cannot load, so text is never drawn in a fallback face by accident. Name your face in `fonts` and use it through `theme.font` or your own `font-family`. Do not load fonts from a stylesheet.

Tell the core which files under `public/` an element draws (`files` on the definition). The render check then reports a missing one before the render starts.

## The element definition

Every hook of `ElementDef`, grouped by purpose. Only `type`, `label`, `create` and `Body` are required.

Hooks that only a complex element needs name an element that uses them in [`editor/src/test-plugin.ts`](../editor/src/test-plugin.ts), the plugin the core's own tests run against. Its elements are neutral stand-ins: `test.poster` holds one picture, `test.rack` holds a row of them, and `test.gauge` shows a number that can follow what is in a slot.

### Creating and sizing

| Hook | What it is for | Example |
|---|---|---|
| `type` | The element's `type` in saved documents. Prefix it with the plugin's name. | `type: 'meter.bar'` |
| `label` | What the editor calls one. Also its Layers name, in lower case, when there is no `name` hook. | `label: 'Meter'` |
| `create()` | Called when a tile is clicked or dropped. Returns the size and content of a new element. Return `x` and `y` too for one that always lands in the same place, such as a full-frame board. | `create: () => ({ w: 900, h: 160, percent: 40 })` |
| `Body` | The component that draws it. See [The body](#the-body). | |
| `heightFor(el, w)` | A fixed aspect. The core calls it wherever it needs the box's height and ignores the element's own `h`. Corner handles then keep the aspect. | `heightFor: (_el, w) => (w * 762) / 546` |
| `keepAspect` | A corner handle keeps the box's proportions, without a fixed aspect. | `keepAspect: true` |
| `sizing` | `'scale'` for an element that draws at its own size whatever its box, like a pill. Only its scale sizes it. Default `'box'`. | `sizing: 'scale'` |
| `natural` | It draws at its own size inside its box. The editor measures what is drawn for the selection outline. | `natural: true` |
| `bounds(el, size)` | What it draws about its centre when that is not its box: badges past its corners, a number that floats up. Used for the selection outline, for clicks and for the off-frame warning. | `bounds: (el, { w, h }) => ({ x0: -w / 2, y0: -h, x1: w / 2, y1: h / 2 })` |
| `fillBy` | How **fill frame** grows it: `'size'` changes `w` and `h`, `'scale'` (the default) changes its scale. | `fillBy: 'size'` |
| `shrink(el, k)` | Called for a new element going into a frame too small for it, such as a new component's. Returns the fields at `k` of its size when shrinking is more than scaling the box. See `test.rack`. | `shrink: (el, k) => ({ w: el.w * k, h: el.h * k, gap: el.gap * k })` |
| `resize` | Says the element draws at its box's size. When a scaled instance is detached, its parts are resized by that factor: the box and the numeric `fields` listed here are multiplied, in the base and in the moves. `apply` resizes the base your own way. Without `resize`, the part takes the factor as its scale. See `test.rack`, which also has an `apply`. | `resize: { fields: ['spacing'] }` |
| `readsLayer` | The body reads `ctx.layer`. The element is then redrawn when any element beside it changes. | `readsLayer: true` |
| `snapsToParts` | Dragged on its own, it snaps onto the points other elements offer through an editor extension's `snaps`. For a small marker that is put on a part of something else. | `snapsToParts: true` |

### Slots and library docs

A slot is the part of a layout or component that each use fills. See [Library](library.md#slots).

| Hook | What it is for | Example |
|---|---|---|
| `slot` | The field the element's own slot fills, and the kind of parameter that makes: `'text'`, `'number'` or an asset kind. `coerce` converts the fill. The renderer applies it before the body runs. | `slot: { field: 'percent', kind: 'number' }` |
| `slots(el)` | Slots beyond `slot`, for an element with several places: a row with a slot per item. Listed as the library doc's parameters. `held` is what the place shows unfilled. See `test.rack`. | `slots: (el) => el.posters.flatMap((p) => (p.slot ? [{ name: p.slot, kind: 'test.print', held: p.pic }] : []))` |
| `fill(el, args, emptied)` | Returns the element with the slots from `slots` filled from `args`. Called by the renderer, and by the editor to see what the renderer draws. | See `test.rack`. |
| `renameSlot(el, from, to)` | Rename every slot `from` the element holds beyond `slot`. `to` undefined removes it. Mutates. Called when a slot is renamed or deleted in a master. | See `test.rack`. |
| `reads(el, name)` | Whether the element reads slot `name` without holding it, such as a gauge that follows the size of the picture in that slot. Return `{ lands }` with the cues it shows the slot from, when that is later than its entrance. Used to tell whether a slot reaches anything. | See `test.gauge`. |
| `extractSlots(el, name)` | Called by **Make component** and **Make layout**. Give the places that should vary per use a slot each (`name('pic')` returns a free name) and return what each held. | See `test.poster`. |
| `detach(el, ctx)` | Called when an instance is detached. Bake in what the instance's slots gave the slots this element holds beyond its own. `ctx.fill(slot)` says what a slot was given. | See `test.rack`, `test.gauge`. |

### Cues and timing

| Hook | What it is for | Example |
|---|---|---|
| `cues(o, map)` | Visit every cue name the element's content holds. Called with the element and with each move's `props`. Used to rename a cue, to find what waits on a cue, to put an unplaced cue on the shelf, and to turn cues into a component's internal cues. | See the meter above. |
| `spans(el, cue)` | The stretches its own parts animate over, as `[start frame, length]`. The editor parks on a cue once everything that started there has settled, and the storyboard takes its still there. The check warns when a stretch runs past the end of the scene. | See the meter above. |
| `waits(o, on)` | Names for the parts that wait on a cue, for messages: "row 2", "the total". `on(cue)` says whether a cue is one being asked about. | `waits: (o, on) => (on(o.totalCue as CueRef \| undefined) ? ['the total'] : [])` |
| `enter` | The entrance preset an element gets when it is added while parked on a cue. Default `fade`. | `enter: 'pop'` |

### Moves and props

| Hook | What it is for | Example |
|---|---|---|
| `counts` | Numeric props that tick a whole unit at a time, one every three frames. | `counts: ['count']` |
| `drawn` | What is drawn for a numeric prop the base leaves unset, so a move that sets it eases from there. | `drawn: { glow: () => 0 }` |
| `mergeProps` | Props a later move merges into by key. A move then names only the parts it changes. See `test.rack`. | `mergeProps: ['swaps', 'seats']` |
| `staggered` | A merged prop whose entries each carry their own `delay` in frames after the move. See `test.rack`. | `staggered: 'seats'` |
| `tween(args)` | Ease a prop the core cannot. It gets the prop's `key`, the values it goes `from` and `to`, the eased progress `p` and the move's timing. Return `{ value }` for this frame, or undefined to leave the prop to the core. `flipY` turns the whole element edge-on, for something turning over. | See below the table. |
| `moveProp(key, value)` | What a move keeps of a prop, when that is less than the base holds. | See `test.rack`. |
| `applyProps(el, props)` | Returns the element with its moves' props applied, when that is more than laying them over it. | See `test.rack`. |
| `propBefore(...)` | What a prop was before a move, when that is more than the prop as it stood. Called by **↩ next cue**, which puts back what a move changed. | See `test.rack`. |
| `moveLabel(el, key, value)` | What a move that sets a prop is called in the element editor's Moves list. Default: the prop's name. | ``moveLabel: (_el, key, v) => (key === 'face' ? `turns to ${String(v)}` : undefined)`` |

The test plugin has no `tween`. This one turns an element over to show another face. The `face` prop switches halfway through the move, and `flipY` turns the element edge-on and back. `turnAt` comes from `vo-studio/plugin`.

```ts
  tween: ({ key, from, to, snap, frame, fps, at, dur }) => {
    if (key !== 'face' || from === to || snap) return undefined;
    const turn = turnAt(frame, fps, at, dur);
    return { value: turn.turned ? to : from, flipY: turn.flipY };
  },
```

`src/doc/render/state.test.ts` in the repository tests a hook like this one.

### Continuing from the previous scene

`continues` says how **continue from last scene** treats the element. See [Manual](manual.md#continuing-from-the-previous-scene) for what the button does. Without it, the match is an element of the same type whose own fields are all equal, and the element is taken to read the clock as it draws.

| Field | What it is for |
|---|---|
| `unclocked` | The body reads no clock: started at any frame it looks the same. |
| `timing` | Fields that time what it shows to its own scene's cues. A continued element keeps its own. |
| `lists` | Fields holding lists whose items each land on an optional `cue`. Items that had come in show from the cut. |
| `same(a, b)` | Two elements show the same thing though other fields differ. |
| `shows(el)` | What it shows, for the comparison, when that is less than all its fields. |
| `inside` | It also matches the same thing drawn inside another element of the scene before. |
| `inner(...)` | What it draws inside itself, as parts another element type can continue from. |
| `carry(...)` | Finish the copy your own way after the earlier element's look was laid on. |
| `late(...)` | Parts timed here to a later cue that had already shown by the end of the scene before. |

In `editor/src/test-plugin.ts`, `test.poster` uses `unclocked`, `inside` and `same`. `test.rack` uses `unclocked` and `inner`. `test.gauge` uses `timing`, `lists` and `late`. `test.tally` uses `timing`, `lists`, `shows`, `carry` and `late`. `editor/src/actions-continue.test.mts` and `editor/src/continue-cut.test.tsx` show what each one does to a continued element.

### Picks and assets

`picks` says how the element takes assets of one kind. Each place that holds an asset is a `PickTarget` with a `key`, the `value` it holds now, an optional `slot`, and a `label` for messages. With `picks` declared, a tile dropped on the element fills the place under the pointer, a pick moves on to the next empty place, and a place with a slot fills from an instance. The check also reports an asset the project does not have.

| Field | What it is for |
|---|---|
| `kind` | The asset kind it takes. |
| `targets(el, shown)` | Every place, in the order a pick goes through them. An element with one place uses the key `''`. |
| `empty(target, ctx)` | Whether a place counts as empty for a pick. Default: its value is `null`. |
| `at(el, shown, point, size)` | The place at a point of the element's own box, `(0, 0)` its centre. Default: the first place, anywhere on the element. Not asked when the body stamps `data-part` on its places. |
| `set(el, key, value, ctx)` | Put a value in a place. Mutates `el`. Return a sentence to flash. Default, for one place: the slot's field is set, as a move when parked on a cue. |
| `add(el, value, ctx)` | Add a place for a tile dropped when none is empty. Return the new key, or nothing to decline. |
| `outline(el, key, size)` | A place's corners, drawn on the stage while it is picked. |

`ctx` is a `PickCtx`: the parked `cue`, the `clock`, whether the edit goes to the `base`, and the slot `args` in scope. To record a move inside `set` or `add`, use the helpers `vo-studio/plugin` exports for that: `stepAt`, `ownStep`, `showingStep`, `editsBase`, `poseBefore`, `startsIn`, `dropIfEmpty` and `newId`.

```tsx
  picks: {
    kind: PRINT_KIND,
    targets: (el, shown) => [{ key: '', value: shown.pic || null, slot: el.slot, label: 'The poster' }],
  },
```

That is the whole of `test.poster`'s `picks`: one place, filled by the default `set`. `test.rack` has a place per poster, with `empty`, `at`, `set`, `add` and `outline`. `test.trio` stamps `data-part` on its places, so it has a `set` and no `at`.

A core `image`, `video` or `audio` element takes picks without any of this. See `AssetKind.element` under [Assets](#assets).

### Inspector and palette

| Hook | What it is for | Example |
|---|---|---|
| `palette` | The tile: its `group`, `order` within the group, a `hint` and a `glyph` of a character or two. Left out, the tile goes in a group called More. `false` keeps the type out of the palette. | `palette: { group: 'Charts', glyph: '▰▱' }` |
| `fields` | The inspector, as a list of `FieldDef`. An inspector from the editor half replaces it. | See below. |

`FieldDef` kinds:

| `kind` | Draws | Extra keys |
|---|---|---|
| `text` | A text input | `multiline`, `hint` |
| `number` | A number input | `min`, `max`, `step`, `hint` |
| `toggle` | A checkbox | `hint` |
| `select` | A menu of `options`: strings, or `{ value, label }` | `clearable`, `hint` |
| `tone` | A menu of every tone | `clearable` |
| `symbol` | A menu of the registered symbols. Hidden when there are none. | `clearable` |
| `cue` | A cue picker. `startLabel` names the choice that unsets it. | `hint` |
| `asset` | An asset picker for the kind in `asset` | |
| `list` | Rows, each with its own `item` fields, a remove button, and an add button that calls `create()`. `itemLabel` names a row. | |

Every field has a `key` and a `label`. Where an edit goes follows the core's own inspectors:

- A text, number, toggle, select, tone or symbol field of the element is edited at the parked cue, as a move there. With nothing parked, or when the element comes on at that cue, it changes the base.
- A cue field, and everything inside a list's rows, changes the base. Rows are not per cue.
- An asset field goes through the element's `picks`.

### Names and layers

| Hook | What it is for | Example |
|---|---|---|
| `name(el, ctx)` | What Layers calls one with no name of its own. `ctx` has the slot `args` and the `layer`. | ``name: (el) => `meter "${el.label}"` `` |
| `nameFollows` | Its name follows what it shows. A part detached from a layout then keeps no fixed name. | `nameFollows: true` |
| `words(o)` | The words it puts on screen, for the Layers filter. `o` is the element, or a move's props. | `words: (o) => (typeof o.label === 'string' ? [o.label] : [])` |

### Files and checks

| Hook | What it is for | Example |
|---|---|---|
| `files(el)` | Paths under `public/` the element draws. Called for the element as drawn and as each move leaves it. A missing file is an error in the render check. | ``files: (el) => [`flags/${el.country}.svg`]`` |

Checks of your own go in the plugin's `checks`. See [Checks](#checks).

## Assets

An asset is something a document holds by key and a plugin knows how to fetch: a card from a card database, a piece set, a stock clip. Four pieces work together.

| Piece | Where | What it does |
|---|---|---|
| `AssetKind` | shared, `assets` | Names the kind, and says whether a key is known and what to call it. |
| `manifests` | shared | Reads the list of assets the project already has, wherever the plugin is running. |
| `AssetLibrary` | server half, `assets[kind]` | Searches the catalogue and downloads a file into `public/`. |
| `AssetClient` and a palette tab | editor half | Shows the catalogue and draws thumbnails. |

### The asset kind

| Field | What it is for |
|---|---|
| `kind` | Its id, `<plugin>.<name>`. Also the parameter kind of a slot that takes one. |
| `label`, `plural` | "Piece", "Pieces". |
| `has(key)` | Whether a key is known: its file is on disk. The check reports a key this is false for. |
| `name(key)` | What to call a key in lists and messages. |
| `specials` | Values that are not assets but mean something, such as a face-down card. Each gets a button in the inspector. |
| `element` | The element type a tile dropped on empty stage makes. Either one of the plugin's own that takes this kind through `picks`, or a core `image`, `video` or `audio`. For a core type, the key is the file's path under `public/`. |

### The manifest

A render cannot ask a server which assets exist, so the list lives in a JSON file under `public/` and the plugin declares it:

```ts
manifests: [{ path: 'cards/manifest.json', load: loadManifest, reset: resetManifest }],
```

The core reads each file where it is running and hands the JSON to `load`: bundled into a render, read from disk under Node, fetched in the editor. A file that does not exist yet is skipped. The server reads a manifest again after a download and after a commit, and calls `reset` first so entries that are gone are forgotten.

The shape of the file is yours, with one exception described under [Pruning](#pruning).

### The server's library

| Field | What it is for |
|---|---|
| `ensure(id, paths)` | Make an entry usable: download its file into `public/` if it is not there, record it in the manifest, and return `{ key, entry, created }`. `key` is what documents hold. `entry` is the manifest entry. |
| `search(query, { limit, offset }, paths)` | Optional. Find entries, as `AssetItem`s: `id`, `name`, and optionally `thumb`, `detail` and `credit`. Reached from the editor with `api.searchAssets(kind, query)`. |
| `manifest` | Optional. `{ dir }` opts in to pruning. |

Wrap what writes the manifest in `serial` from `vo-studio/server`. It runs one such job at a time, so two downloads never write the file over each other.

### The editor's client

| Field | What it is for |
|---|---|
| `Thumb` | A small picture of a key or a special value, for the inspector's asset rows. |
| `added(entry)` | Called with the entry `ensure` returned, so the stage can draw the asset without a reload. |
| `forget(keys)` | Called when a commit dropped unused assets. |

A palette tab with `asset: '<kind>'` is the kind's browser. When a pick of that kind starts, the palette opens that tab.

### From a click to the document

This is what happens when you click **Star** in the Stickers tab of the library in the next section, [A small library](#a-small-library). The names in parentheses are its files.

1. The tile's click handler calls `dropAsset(STICKER, id, null, x, y)` from `vo-studio/editor`, with `dropPoint()` for the position (`plugins/stickers.editor.tsx`). A dragged tile calls `setDrag(e, { kind: 'asset', asset, id, name })` instead, and the stage calls `dropAsset` when it lands.
2. `dropAsset` works out what the tile fills: the place a pick is on, the element or place it was dropped on, one selected empty element, or a new element of the kind's `element` type. For a sticker that type is the core's `image`.
3. The editor posts the id to its server, which calls the library's `ensure` (`plugins/stickers.server.ts`). That writes the file into `public/stickers/` and adds the sticker to `public/stickers/manifest.json`. A library with a remote catalogue downloads the file here.
4. The server reads the manifests again, so its own check knows the new sticker.
5. Back in the browser, the client's `added` is called with the entry (`plugins/stickers.editor.tsx`). It hands the entry to `known` in `plugins/stickers.ts`, so `has(key)` is true and the stage can draw it.
6. The key goes into the document: through the element's `picks.set`, into an instance's slot, or into the new element's slot field. A new image holds it as its `src`. It is one undo step.

### A small library

A complete asset library can be three short files. This one offers two stickers. A sticker is a core image, so the key is the file's path.

```ts
// plugins/stickers.ts
import { definePlugin, type AssetKind } from 'vo-studio/plugin';

/** The stickers the project has, by the key documents hold: the file's path under `public/`. */
const have = new Map<string, string>();

export const STICKER = 'stickers.sticker';

/** Take in manifest entries: the file as read, or one the server has just made. */
export const known = (entries: unknown) => {
  for (const e of entries as { key: string; name: string }[]) have.set(e.key, e.name);
};

const sticker: AssetKind = {
  kind: STICKER,
  label: 'Sticker',
  plural: 'Stickers',
  has: (key) => have.has(key),
  name: (key) => have.get(key) ?? key,
  // A tile dropped on empty stage makes a core image, whose file the key is.
  element: 'image',
};

export default definePlugin({
  name: 'stickers',
  assets: [sticker],
  manifests: [{ path: 'stickers/manifest.json', load: known, reset: () => have.clear() }],
  editor: './plugins/stickers.editor.tsx',
  server: './plugins/stickers.server.ts',
});
```

```ts
// plugins/stickers.server.ts
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { defineServer, readJson, serial, writeAtomic, writeJson } from 'vo-studio/server';

const ART: Record<string, { name: string; path: string }> = {
  star: { name: 'Star', path: 'M50 5 61 38 96 38 68 59 79 93 50 72 21 93 32 59 4 38 39 38Z' },
  heart: { name: 'Heart', path: 'M50 88 12 50a22 22 0 0 1 38-28 22 22 0 0 1 38 28Z' },
};

type Entry = { key: string; name: string };

export default defineServer({
  assets: {
    'stickers.sticker': {
      search: async (query, { limit, offset }) => {
        const all = Object.entries(ART).filter(([, a]) => a.name.toLowerCase().includes(query.toLowerCase()));
        return { items: all.slice(offset, offset + limit).map(([id, a]) => ({ id, name: a.name })), total: all.length };
      },
      // One at a time (`serial`), so two drops never write the manifest over each other.
      ensure: (id, paths) =>
        serial(async () => {
          const art = ART[id];
          if (!art) throw new Error(`no sticker "${id}"`);
          const entry: Entry = { key: `stickers/${id}.svg`, name: art.name };
          const manifest = join(paths.public, 'stickers', 'manifest.json');
          const entries = existsSync(manifest) ? readJson<Entry[]>(manifest) : [];
          const created = !entries.some((e) => e.key === entry.key);
          if (created) {
            writeAtomic(join(paths.public, entry.key), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path fill="#e0a83c" d="${art.path}"/></svg>`);
            writeJson(manifest, [...entries, entry]);
          }
          return { key: entry.key, entry, created };
        }),
    },
  },
});
```

```tsx
// plugins/stickers.editor.tsx
import { useEffect, useState } from 'react';
import { api, defineEditor, dropAsset, dropPoint, setDrag } from 'vo-studio/editor';
import type { AssetItem } from 'vo-studio/plugin';
import { STICKER, known } from './stickers';

const Panel = () => {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<AssetItem[]>([]);
  useEffect(() => {
    api.searchAssets(STICKER, q).then((r) => setItems(r.items), () => setItems([]));
  }, [q]);
  // A click puts the sticker where a pick points, else in the middle of the stage.
  const place = (id: string) => {
    const at = dropPoint();
    void dropAsset(STICKER, id, null, at.x, at.y);
  };
  return (
    <>
      <div className="search">
        <input value={q} placeholder="Search stickers" onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="palette-body">
        <div className="asset-grid">
          {items.map((it) => (
            <div
              key={it.id}
              className="asset-tile"
              draggable
              onDragStart={(e) => setDrag(e, { kind: 'asset', asset: STICKER, id: it.id, name: it.name })}
              onClick={() => place(it.id)}
            >
              <div className="lbl">{it.name}</div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
};

export default defineEditor({
  paletteTabs: [{ id: 'stickers.all', label: 'Stickers', asset: STICKER, Panel }],
  assets: {
    [STICKER]: {
      Thumb: ({ value, size = 54 }) => (value ? <img src={`/${value}`} width={size} alt="" /> : <span className="hint">empty</span>),
      // The entry `ensure` returned: known at once, without reading the manifest again.
      added: (entry) => known([entry]),
    },
  },
});
```

Click **Star** in the Stickers tab and the project gains `public/stickers/star.svg`, an entry in `public/stickers/manifest.json`, and an image element whose `src` is `stickers/star.svg`.

### Pruning

An asset placed and then removed leaves a file nobody uses. A library that declares `manifest: { dir: 'cards' }` has those cleaned up when you commit from the editor: entries downloaded since the last commit that no document uses are left out of the commit and their files deleted. Placing one again downloads it again.

Declare `manifest` only if all of this holds:

- `public/<dir>/manifest.json` is an array of `{ file, ext?, name }`.
- Each entry's file is `public/<dir>/<file>.<ext or png>`.
- The key documents hold is the entry's `file`.

The sticker library above does not qualify, because its keys are paths. One library per project is pruned this way: the first that declares `manifest`.

### What not to commit to your plugin

If the assets belong to someone else, the plugin should fetch them into the project and ship none itself: no art, no symbols, no logos. Have `ensure` download each file into a folder of the plugin's own under the project's `public/` on first use, the way the sticker library's `ensure` writes into `public/stickers/`. Say in the plugin's README which other files the project has to supply and under whose terms. Whether those files then go into the project's own repository is the project's decision.

## The editor half

Name the module in the plugin and export an `EditorExtension` from it:

```ts
export default definePlugin({
  name: 'meter',
  elements: [meter],
  editor: './plugins/meter.editor.tsx',
});
```

A specifier that starts with `.` is a path from the project folder, not from the plugin's own file. A bare specifier (`my-plugin/editor`) is resolved from the project's `node_modules`.

The module can import anything from `vo-studio/editor` (`editor/src/sdk.ts`). An element with nothing here still works: its tile, its Layers name and its inspector come from its definition.

### Inspectors

An inspector is a component that gets `{ path, el, shown }`: the element's path, the element as saved, and the element as drawn at the playhead. It replaces the declared `fields`. Use `FieldsEditor` to keep them and add to them.

This inspector puts a row of preset buttons above the declared fields. The presets come from a route of the plugin's server half, shown in the next section.

```tsx
// plugins/meter.editor.tsx
import { useEffect, useState } from 'react';
import { Field, FieldsEditor, api, defineEditor, patchElement, type InspectorProps } from 'vo-studio/editor';
import type { MeterEl } from './meter';
import './meter.css';

/** The declared fields, with a row of buttons over them that set the percentage in one click. */
const MeterInspector = ({ path, el, shown }: InspectorProps<MeterEl>) => {
  const [presets, setPresets] = useState<number[]>([]);
  useEffect(() => {
    api.plugin<{ presets: number[] }>('meter', 'presets').then((r) => setPresets(r.presets), () => setPresets([]));
  }, []);
  return (
    <>
      <Field label="Set to" wide>
        <div className="meter-presets">
          {presets.map((p) => (
            <button key={p} className={`small${shown.percent === p ? ' on' : ''}`} onClick={() => patchElement(path, { props: { percent: p } })}>
              {p}%
            </button>
          ))}
        </div>
      </Field>
      <FieldsEditor path={path} el={el} shown={shown} />
    </>
  );
};

export default defineEditor({
  inspectors: { 'meter.bar': MeterInspector },
});
```

```css
/* plugins/meter.css */
.meter-presets { display: flex; gap: 4px; }
.meter-presets button { flex: 1; }
```

The two ways to edit an element:

- `patchElement(path, { props })` changes the type's own fields at the parked cue: a move there, or the base when nothing is parked or the element comes on at that cue. `{ tf }` does the same for position, size, rotation, scale and opacity. A third argument, a string key, makes a run of calls one undo step.
- `patchBase(path, (el) => { ... })` changes fields that are not per cue: rows, cue names, a slot. On a part of an instance it is kept as that instance's override.

Show values from `shown`, so the fields read as the stage draws at the playhead.

### What the SDK exports

| Group | Exports |
|---|---|
| Rows and inputs | `Field`, `Num`, `Text`, `Select`, `Check`, `Disclosure`, `Modal`, and the `Icon...` components |
| Pickers | `CueSelect`, `SymbolSelect`, `AssetPickRow`, `AssetSlotRow`, `AssetSource`, `AssetThumb`, `useAssetPick`, `assetName` |
| Declared fields | `FieldsEditor` |
| Dialogs | `askConfirm`, `askText`, `askChoice` |
| The store | `useStore`, `useCanvasTarget`, `canvasTarget`, `childTarget`, `activeCue`, `currentLibDoc` |
| Edits | `patchElement`, `patchElements`, `patchBase`, `addElements`, `newElement`, `withTarget`, `setSlotArg`, `setSlotAsset`, `renameSlot` |
| Reading a pose | `editPose`, `poseAt`, `poseBefore`, `editsBase`, `stepAt`, `resolvePath`, `splitPath`, `scopeAt` |
| Assets and drag and drop | `dropAsset`, `dropPoint`, `ensureAssetKey`, `setDrag`, `onTileDrop`, `nextPick`, `setPart`, `fillerFor`, `pickAt` |
| Names | `layerName`, `layerNames`, `assetLabel`, `elementLabel` |
| The server | `api`, `apiFetch` |

`useStore` is a Zustand store. `useStore((s) => s.selection)` is the selected paths, `s.part` the parts picked inside an element, `s.assetPick` the asset pick under way, and `s.flash(text)` shows a message.

### Multi-select inspectors

`multiInspectors` is a list of components that get `{ paths, elements }` for the selection. They are drawn among the controls the rail shows for several elements, under **Fill frame**. Each one decides whether it has anything to show and returns `null` otherwise. A typical one sets the same field on every selected element of the plugin's own type, such as a toggle ticked on several of them at once.

### Palette tabs

A palette tab is `{ id, label, asset?, Panel }`. Tabs from plugins come first in the palette, before Elements. `Panel` takes no props and reads what it needs from the store. See the sticker panel above.

### Stage overlays

A stage overlay is a component drawn in a layer over the stage. It gets `{ box }`, a ref to that layer, and positions itself in the layer's pixels. The stage's drawn nodes are inside it, so an overlay can find an element by `[data-el="<path>"]` and a part by `[data-part="<path>#<key>"]`. A typical one is a small toolbar that floats beside the parts picked inside an element, which it reads from `s.part` in the store.

### Snaps

`snaps` maps an element type to a function `(el, size, ctx) => SnapPoint[]`. The points are in the element's own box, `(0, 0)` its centre. Small elements dragged near one snap onto it: the core's pill, icon, text, shape and counter, and any plugin element with `snapsToParts`. `ctx.inside` says whether the element is a part of an instance, and `ctx.args` holds the slot fills in scope.

### Starting up and hearing drops

`init` runs once when the editor page starts, before anything is drawn. It may return a promise, which is waited for. One that throws is logged and the editor carries on.

`onTileDrop(listener)` tells a panel about asset tiles dropped on the stage. The listener gets the asset kind and the id before the drop changes anything. If it returns a function, that function is called afterwards with whether the drop took.

### Styling

A plugin can ship CSS in two ways.

- Import a stylesheet from the editor half, as `meter.editor.tsx` does. The editor is served by Vite, which handles the import. A module that imports CSS cannot be loaded under plain Node, so a test run with tsx cannot import it.
- Add a `<style>` element from `init`. The editor half then imports no CSS, so a test run with tsx can import it.

The editor's own classes and custom properties are there to use: `.row`, `.hint`, `.chip`, `button.small`, `.section`, and for an asset panel `.search`, `.asset-grid`, `.asset-tile` and `.asset-preview`. An asset tile is square unless you set `--asset-aspect`. Colours are custom properties such as `var(--accent)`, `var(--dim)` and `var(--line)`. None of these names are a stable interface yet. Prefix your own classes with the plugin's name.

## The server half

Name the module in the plugin's `server` field and export a `ServerExtension` from it. It runs under Node, in the editor's server and in every command. A render never loads it.

```ts
// plugins/meter.server.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineServer } from 'vo-studio/server';

export default defineServer({
  // GET /api/x/meter/presets: the percentages the inspector offers, from a file the project may keep.
  routes: {
    presets: async (_req, paths) => {
      const file = join(paths.root, 'meter-presets.json');
      return { presets: existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as number[]) : [0, 50, 100] };
    },
  },

  // A button in the Video step's Export section, and `vo-studio export <video> meter.cues`.
  exporters: [
    {
      id: 'meter.cues',
      label: 'Cue times (CSV)',
      run: async (video, outDir) => {
        const rows = video.scenes.flatMap((sc) => Object.entries(sc.cues).map(([cue, frame]) => `${sc.id},${cue},${((sc.start + frame) / video.fps).toFixed(2)}`));
        const file = join(outDir, `${video.id}.cues.csv`);
        writeFileSync(file, ['scene,cue,seconds', ...rows].join('\n') + '\n');
        return [file];
      },
    },
  ],

  // A choice under "Start from" in the New video dialog.
  importers: [
    {
      id: 'meter.outline',
      label: 'An outline, one scene per line',
      hint: 'One line per scene: its title.',
      accept: ['.txt'],
      run: async ({ text, fileName }) => {
        const titles = text.split('\n').map((l) => l.trim()).filter(Boolean);
        const markdown = titles.map((t) => `## ${t}\n\n> What is on screen.\n\n%%cue:start%%Say something about ${t.toLowerCase()}.\n`).join('\n');
        return { title: fileName?.replace(/\.txt$/, '') ?? titles[0] ?? 'Outline', markdown };
      },
    },
  ],

  // `vo-studio meter where`
  commands: {
    where: {
      summary: 'Print where the project keeps its files',
      run: async (_args, paths) => {
        console.log(`scripts in ${paths.scripts}\nstaging in ${paths.content}\nrenders in ${paths.out}`);
      },
    },
  },
});
```

### Project paths

Every hook gets a `ProjectPaths`. Read and write through it, never relative to the plugin's own file or the current folder.

| Field | Folder |
|---|---|
| `root` | The project folder, where `vo-studio.config.ts` is. |
| `public` | `public/`: what videos draw from. An asset library downloads into a folder of its own here. |
| `content` | `content/`: staging and the library. |
| `scripts` | The scripts folder. |
| `out` | `out/`: renders and exports. |
| `cache` | `.cache/<plugin>` in the project, for the plugin's own downloads and indexes. `vo-studio init` git-ignores `.cache/`. |
| `cwd` | The folder the command was run from, for paths in arguments and messages. |

`vo-studio/server` also exports `writeAtomic`, `writeJson`, `readJson`, `listJson`, `inside` and `serial`, and readers of the project's documents: `listLessons`, `loadLesson`, `sidecarPath` and `exportInput`.

### Routes

A route is a function `(req, paths) => Promise<unknown>`. It is served at `/api/x/<plugin name>/<route key>`, for GET and POST, and what it returns is sent as JSON. `req` has the `method`, the `query` as `URLSearchParams`, the parsed JSON `body`, and `rest`: whatever follows the route's key in the path.

From the editor half, call it with `api.plugin<T>(plugin, route, body?, query?)`. Without a body it is a GET, with one a POST.

The editor's API answers only the editor page: a request needs the `X-Vo-Studio-Editor` header and has to come from the page, opened on localhost or by a name the editor answers to ([Self-hosting](self-hosting.md)). `api` and `apiFetch` add the header.

### Importers

An importer turns pasted text, or the text of a picked file, into a new video's script. When a project has any importer, the New video dialog shows **Start from**, with "An empty script" and one choice per importer.

`run` returns the video's `title`, the script as `markdown`, and optionally `scenes`: staging to start each scene from, as `{ elements }` by scene id. A scene's id is the one in its `%%scene:id%%` marker, or the one made from its heading when you write no marker. Write the Markdown the way the [script format](script-format.md) describes: `##` headings, `>` notes, and `%%cue:id%%` markers where something should happen. `accept` lists file extensions for the file picker. Without it the importer takes pasted text only.

### Exporters

An exporter writes files about a finished video and returns their paths. It gets an `ExportInput`: the video's `id`, `title` and `fps`, and for each scene the video plays, in order:

| Field | What it is |
|---|---|
| `id`, `title` | The scene. |
| `start`, `frames` | The frame the scene starts on in the stitched video, and its length. |
| `text` | The voiceover as spoken. |
| `words` | Each spoken word with the frames, in the scene, it starts and ends on. From the take's alignment where there is one, else the word clock. |
| `cues` | Cue id to frame in the scene. |
| `elements` | The scene's staging, as saved. |
| `audio` | Path under `public/` of the take in use, if any. |

`outDir` is `out/export/<video>/`. Each exporter is a button in the Video step's **Export** section and an id for `vo-studio export <video> <id>`. `captionsOf`, `toSrt` and `toVtt` from `vo-studio/server` are what the core's subtitle exporters use.

### Commands

`commands` maps a name to `{ summary, run(args, paths) }`. Run one as `vo-studio <plugin> <command> [args]`. `run` returns the exit code, or nothing for 0. `vo-studio <plugin>` alone lists the plugin's commands.

A plugin whose name is also a core command (`render`, `check`, `export` and so on) cannot be reached this way.

### A library pack

`library` is the absolute path of a folder that holds `components/`, `layouts/` and `templates/` of library JSON. `vo-studio library add <plugin>` copies the docs into the project's `content/library/`, where they become the project's own. A doc the project already has, by file name, is left as it is. If the folder also has a `public/` folder, its files are copied into the project's `public/` without replacing any.

```ts
library: fileURLToPath(new URL('../../library', import.meta.url)),
```

## Symbols, tones, theme, fonts, backgrounds, clips, checks and migrations

The plugin below registers one of each. All of it is the shared part.

```tsx
// plugins/extras.tsx
import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { definePlugin, plainText, theme, type BackgroundDef, type CheckDef, type ClipDef, type SymbolDef } from 'vo-studio/plugin';

// `{bolt}` in a text, a pill or a table cell.
const bolt: SymbolDef = {
  w: 0.7,
  h: 1,
  label: 'Bolt',
  render: (box) => (
    <svg viewBox="0 0 14 20" style={box}>
      <path d="M8 0 0 11h6l-2 9 10-13H8z" fill={theme.accent} />
    </svg>
  ),
};

// A backdrop for the Scene tab's Background menu.
const grid: BackgroundDef = {
  kind: 'extras.grid',
  label: 'Grid',
  render: (bg) => (
    <AbsoluteFill
      style={{
        backgroundColor: theme.bg.bottom,
        backgroundImage: `linear-gradient(${theme.zoneStroke} 2px, transparent 2px), linear-gradient(90deg, ${theme.zoneStroke} 2px, transparent 2px)`,
        backgroundSize: '120px 120px',
      }}
    >
      <AbsoluteFill style={{ background: `rgba(0,0,0,${bg.wash ?? 0})` }} />
    </AbsoluteFill>
  ),
};

// A coded clip: three seconds of end card.
const Outro = () => {
  const frame = useCurrentFrame();
  const opacity = interpolate(frame, [0, 15], [0, 1], { extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill style={{ background: theme.bg.bottom, color: theme.text, fontFamily: theme.fontUi, fontSize: 96, fontWeight: 800, alignItems: 'center', justifyContent: 'center', opacity }}>
      Thanks for watching
    </AbsoluteFill>
  );
};
const outro: ClipDef = { id: 'extras.outro', label: 'Outro', component: Outro, durationInFrames: 90 };

// A pre-render check: warn about a text that runs long.
const longText: CheckDef = {
  id: 'extras.long-text',
  element(el, ctx) {
    const text = el.type === 'text' ? (el as { text?: unknown }).text : undefined;
    if (typeof text !== 'string' || plainText(text).length <= 80) return [];
    return [{ level: 'warn', message: `${ctx.name} is ${plainText(text).length} characters: more than a viewer reads in one beat` }];
  },
};

export default definePlugin({
  name: 'extras',
  symbols: { bolt },
  tones: { brand: '#3aa0ff' },
  theme: { accent: '#e0a83c' },
  backgrounds: [grid],
  clips: [outro],
  checks: [longText],
  migrate: {
    // Saved before the element took the plugin's prefix.
    element: (raw) => (raw.type === 'gauge' ? { ...raw, type: 'meter.bar' } : raw),
  },
});
```

### Symbols

A symbol is an icon for `{name}` in the text markup. `w` and `h` are its box in em: `w` is how much of the line it takes. `render(box, use)` draws it in the style it is given. `use` says where: `'inline'` in a line of text, `'beside'` a pill's words (a height in pixels, a width that follows the art), or `'fill'` behind a counter's number. `files` lists the paths under `public/` it draws, for the render check. `label` names it in a symbol picker.

Symbol names are not prefixed. `{bolt}` is `bolt` for every plugin in the project, and two plugins that register the same name stop the project from loading. The same goes for tones. A name the core already uses keeps its core meaning: an icon such as `check`, a tone such as `good`.

### Tones

`tones` maps a name to a colour. The name works in `{brand:words}`, in every tone picker and in `tone('brand')`.

### Theme and fonts

`theme` overrides tokens for every project that lists the plugin. Later plugins override earlier ones, and the project's own `theme` overrides them all. The tokens are listed in [Design system](design-system.md#theme-tokens).

`fonts` is a list of `{ family, src, weights?, style? }`. `src` is a path under `public/` or a URL. `weights` defaults to 400 and 700. To make a face the main one, also set `theme.font`.

### Backgrounds

A background is `{ kind, label, render(bg), files?(bg) }`. `bg` is the scene's saved background: its `kind`, plus `wash` and `color` when set and any fields of your own. It fills the frame and is drawn under the camera, so it does not move with a camera push. A project can make it the default for new scenes with `background: { kind: 'extras.grid' }` in its config.

### Clips

A clip is a coded Remotion component with a fixed length: `{ id, label, component, durationInFrames, files? }`. The component gets no props and reads time with Remotion's own hooks. In the Video step a registered clip can be inserted before a scene, and one can be the video's outro. A project sets `outro: 'extras.outro'` in its config to give every new video that clip as its last.

To take options, export a function that returns the plugin. A plugin whose outro shows the channel's name could export `(options: { channel: string }) => definePlugin({ name: 'extras', clips: [outroFor(options.channel)] })`, where `outroFor` returns the `ClipDef`. The project then lists it as `plugins: [extras({ channel: 'My Channel' })]`.

### Checks

A `CheckDef` has an `id` and up to three hooks. Each returns a list of `{ level: 'error' | 'warn', message }`. An error stops a render. The core puts the scene or `library/<doc id>` in front of each message.

| Hook | Called | Gets |
|---|---|---|
| `element(el, ctx)` | Once per element as drawn, parts of instances included. | `ctx.name` is its Layers name. `ctx.args` are the slot fills. `ctx.placed` is false for a part drawn inside an instance, and `ctx.inside` then names the instance and its doc. |
| `scene(scene, ctx)` | Once per scene, for a check across several elements or at a moment in time. | `ctx.fps`, and `ctx.nameOf(el)`. |
| `doc(doc, ctx)` | Once per library doc and scene template, for what belongs to the doc as a whole: a slot's default. | |

Every `ctx` has `hasFile(path)`, which says whether a path under `public/` exists, and `docOf(ref)`, which returns a library doc. A check that throws is reported as an error of its own and the other checks still run.

### Migrations

`migrate.element(raw)` is called for every saved element as it is read, including the parts an instance overrides. `migrate.param(raw)` is called for every slot parameter of a library doc. Return the object unchanged when there is nothing to do. Plugins' migrations run in the order the config lists them.

Use them when you rename a type, move a field or rename an asset kind. Files on disk are rewritten the next time the editor saves them or `vo-studio sync` runs. Until then `vo-studio check` reports the video as out of step.

## Packaging

A plugin can stay a file in the project. To share it, make it an npm package.

### The package

A `package.json` for a plugin:

```json
{
  "name": "vo-studio-plugin-chess",
  "type": "module",
  "keywords": ["vo-studio-plugin"],
  "exports": {
    ".": "./src/index.ts",
    "./editor": "./src/editor/index.tsx",
    "./server": "./src/server/index.ts",
    "./package.json": "./package.json"
  },
  "files": ["src", "library", "README.md", "LICENSE"],
  "peerDependencies": {
    "vo-studio": "*",
    "react": "^19.0.0",
    "remotion": "4.0.536"
  }
}
```

- Ship TypeScript source. There is no build step: the editor loads the package through Vite, a render through Remotion's bundler, and the commands through tsx.
- `vo-studio`, `react` and `remotion` are peer dependencies. The core makes every importer use its own copy of React, Remotion and the store, because a second copy breaks hooks. Pin `remotion` to the exact version in the core's `package.json`, as the example does.
- Name the halves by package specifier in the plugin object:

```ts
export default definePlugin({
  name: 'chess',
  elements,
  editor: 'vo-studio-plugin-chess/editor',
  server: 'vo-studio-plugin-chess/server',
});
```

- Keep the three parts apart. The shared entry must not import the editor half or the server half, or a render would try to bundle Node code.
- A package can be loaded twice in one process, once by name and once by path. State that has to be shared, such as the registry a manifest fills, belongs on `globalThis` under a `Symbol.for` key. The core keeps its own registry this way, in `src/plugin/registry.ts`.

### Element types in TypeScript

Declare each element type by merging into `ElementTypeMap`, as the meter does:

```ts
declare module 'vo-studio/doc' {
  interface ElementTypeMap {
    'chess.board': ChessBoardEl;
  }
}
```

In a project that uses the plugin, `DocElement` then includes the type and `el.type === 'chess.board'` narrows to it.

### Naming

- The plugin's `name` is short and unique in a project: lower-case letters, digits and hyphens.
- Element types, asset kinds, background kinds, clip ids, check ids, importer ids and exporter ids are `<plugin>.<name>`.
- Symbols and tones are bare names shared by the whole project. Pick ones that will not collide.
- Do not register a type the core has: `text`, `pill`, `counter`, `shape`, `image`, `video`, `audio`, `icon`, `table` or `instance`.

### Testing

Tests run under Node's test runner through tsx. The shared part needs no browser. Install the plugin, draw a scene, and read the markup:

```tsx
// plugins/meter.test.tsx
import { DocScene } from 'vo-studio/testing';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { Thumbnail } from '@remotion/player';
import { elementDef, installProject, type SceneDoc } from 'vo-studio/plugin';
import meter, { type MeterEl } from './meter';

installProject({ plugins: [meter] });

const el: MeterEl = {
  id: 'm1', type: 'meter.bar', x: 960, y: 540, w: 900, h: 160, rotation: 0, scale: 1, opacity: 1,
  percent: 20, label: 'Done', marks: [{ at: 50, label: 'Half', cue: 'half' }],
  steps: [{ id: 's1', cue: 'half', set: {}, props: { percent: 50 } }],
};

/** The scene's markup at a frame, drawn as a render draws it. */
const draw = (frame: number): string => {
  const scene: SceneDoc = { title: 't', background: { kind: 'none' }, camera: [], cues: {}, elements: [el], timing: { source: 'clock', frames: { half: 100 }, end: 300, words: 0 } };
  return renderToStaticMarkup(
    <Thumbnail component={DocScene} inputProps={{ scene, library: { components: {}, layouts: {}, templates: {} } }} compositionWidth={1920} compositionHeight={1080} durationInFrames={300} fps={30} frameToDisplay={frame} />,
  );
};

test('the bar fills to the value a move sets', () => {
  assert.match(draw(0), /width:180px/);
  assert.match(draw(200), /width:450px/);
});

test('its definition names the cues its marks wait on', () => {
  const seen: unknown[] = [];
  elementDef('meter.bar')?.cues?.(el as unknown as Record<string, unknown>, (c) => (seen.push(c), c));
  assert.deepEqual(seen, ['half']);
});
```

```sh
npm install --save-dev tsx @types/node @types/react-dom
npx tsx --test plugins/meter.test.tsx
```

npm lifts `react-dom` and `@remotion/player` out of vo-studio's own dependencies into the project, where the test finds them. pnpm does not, so with pnpm add them too, at vo-studio's versions so the project still has one React: `pnpm add -D react-dom@19 @remotion/player@4.0.536`.

`vo-studio/testing` puts enough of a browser in place for the editor's store and actions to load under Node. Import it first in a test file, before `vo-studio/editor` and before anything that imports it. It exports:

| Export | What it is for |
|---|---|
| `DocScene` | A scene as a render draws it. |
| `withSlot` | An element with its slot filled, as the renderer fills it. |
| `Inspector` | The inspector as the editor mounts it, a plugin's panel included. |
| `runComponent`, `mountComponent`, `elementsIn` | Run one component without a DOM and read what it returned, with its handlers to call. |
| `continueFromPrevious`, `detachInstance`, `extractToLibrary`, `backAtNextCue` | What the inspector's own buttons do to the selection. |

To test an editor half, install it with `installEditorExtensions([editor])` from `vo-studio/editor`.

The core's own tests are worked examples of both kinds. They run against `editor/src/test-plugin.ts`. The test plugin ships with the package; the tests themselves are in the repository only.

| Test file | What it shows |
|---|---|
| `editor/src/continue-cut.test.tsx` | Scenes drawn with a plugin's element, compared across a cut. |
| `editor/src/actions-picks.test.mts`, and the other `editor/src/actions-*.test.mts` files | The stage's actions on a plugin's elements: picks, slots, resizing, detaching, continuing. |
| `editor/src/fields-editor.test.tsx` | An inspector drawn from declared `fields`, one test per field kind, and an editor half that replaces it. |
| `editor/src/palette.test.tsx` | An editor half with a palette tab for an asset kind. |

These files import the core by relative path. Your tests import `vo-studio/plugin`, `vo-studio/editor` and `vo-studio/testing` instead.

## Rules and limits

The plugin interface is version 0.x. It was drawn out of one real plugin, and it will change before 1.0. Pin the version of VO Studio your plugin was written against, and expect to adjust on an upgrade.

Rules the core enforces when it loads a project:

- A plugin's name must match `[a-z][a-z0-9-]*`, and a plugin cannot be listed twice.
- An element type, asset kind, symbol, tone, background kind or clip id registered twice is an error that names the plugin and the id.

Things that will surprise you:

- A changed server half is loaded again only when the config file is saved or the editor restarts. An editor half added to the config needs a restart.
- VO Studio ships as TypeScript source with no declaration files. Your `tsc` typechecks the parts of the core you import, under your `tsconfig.json`.

What a plugin cannot do yet:

- Add a field kind to `FieldDef`. A colour picker or a file picker needs an inspector in the editor half.
- Take more than one asset kind in one element: `picks` has a single `kind`.
- Have more than one asset library pruned at commit, or one whose manifest has another shape.
- Serve a route for a method other than GET and POST, or answer with anything but JSON.
- Import a binary file. An importer gets text.
- Measure text in a registered font with a hook that waits for it. `useInterLoaded` covers Inter only.
- Add a transition kind, a step to the top bar, a lane to the timeline, or a rule to the script parser. None of these has a registry.
- Hook into saving or committing.
- Stage a clip in the editor. A clip is code with a fixed length.

The editor itself still assumes a 1920 by 1080 frame in a few places (see the [roadmap](roadmap.md)). Draw from `w` and `h`, and do not assume the stage's size.

There is no plugin catalogue and no `vo-studio plugin add`. A plugin is a file in the project or a package you install. If the interface cannot express the element you are building, open an issue that describes the element: gaps in the interface are the most useful reports this project can get.
