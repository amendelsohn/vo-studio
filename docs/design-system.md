# Design system

VO Studio's built-in look is small: a dark stage, one typeface, seven named colours and a short text markup. This page lists what the core draws with and how to change it. The values are in `src/lib/theme.ts` and `src/doc/render/tones.ts`.

## The frame

Positions are in stage pixels. A new video's stage is 1920 by 1080 unless the config's `frame` says otherwise. An element's `x` and `y` are its centre, and rotation and scale turn about that centre.

## Theme tokens

Everything is drawn from twelve tokens. Override any of them in `vo-studio.config.ts` under `theme`; a plugin can set them too, and the project's own values win.

| Token | Default | Used for |
|---|---|---|
| `bgTop` | `#1c2333` | Top of the background gradient. |
| `bgBottom` | `#0b0e16` | Bottom of the background gradient. |
| `text` | `#e8e4d8` | Body text. |
| `textDim` | `#9aa3b5` | Labels and secondary lines. |
| `ink` | `#151313` | Text that sits on a bright fill. |
| `accent` | `#e0a83c` | The thing to look at: a marked number, a stamp. |
| `good` | `#5fbf77` | A gain, the better option, a check. |
| `warn` | `#e6803a` | Caution. |
| `bad` | `#d64545` | A cost, the worse option, a cross. |
| `plateRgb` | `10,13,20` | The dark plate under pills and captions, as `r,g,b`. It is always drawn part transparent. |
| `font` | Inter | The typeface for everything. |
| `fontHand` | Shantell Sans | The handwritten face, for text set to the chalk font. |

```ts
export default defineConfig({
  theme: { accent: '#3aa0ff', bgTop: '#101820', bgBottom: '#05080c' },
});
```

Theme changes apply to every video in the project, in the editor and in renders, without touching any staging file. Documents store token names, never colour values.

## Tones

A tone is a named colour an element can take. The core's tones map straight onto the theme:

| Tone | Token |
|---|---|
| `accent` | `accent` |
| `good` | `good` |
| `warn` | `warn` |
| `bad` | `bad` |
| `dim` | `textDim` |
| `text` | `text` |
| `ink` | `ink` |

Tone pickers in the element editor list these. A plugin can register more under names of its own. A tone name that nothing defines falls back to a default colour, so a document made with a plugin you do not have still draws.

## Type

Inter ships with the package and is registered at four weights: 400, 700, 800 and 900. Any other weight you set draws at the nearest of those. A render waits for the font to load and fails if it cannot, so text is never drawn in a fallback face.

The handwritten face is opt-in per text element (**Font: chalk**). It ships with the package too, as the Latin subset of Shantell Sans at weights 400, 700 and 800, and is loaded the first time a video draws it. No network connection is needed. A character outside the subset is drawn in the next face of the stack.

To use a face of your own, set `theme.font` and list the file under `fonts` in the config. See [Configuration](configuration.md#theme-and-fonts).

## Text markup

Text elements, pills and table cells read a small markup. Anything else is plain text.

| Write | Get |
|---|---|
| `*3*` | "3" in the accent colour |
| `{good:+1}` | "+1" in a named tone. Any tone name works: `{bad:-2}`, `{dim:approx.}` |
| `{check}` | an icon in the line, sized to the text |
| `{@sum}` | nothing drawn; the words after it are held back until cue `@sum` |

The icon names are `check`, `cross`, `lock`, `unlock`, `warn`, `question`, `eye`, `clock`, `pause`, `plus`, `minus`, `up` and `down`. A plugin can register symbols of its own under other names. A name in braces that is neither an icon nor a tone is left as written.

A reveal mark keeps the held-back words in their place, so the line does not reflow as they fade in. This builds a sum as it is said:

```
4 boxes × 3 each {@total}= {good:12}
```

Table cells take colours and icons but ignore reveal marks; a table reveals row by row instead, each row on its own cue.

## Elements the core draws

| Element | What it is |
|---|---|
| Text | A box of text. It wraps, or shrinks to fit with **shrink to fit the box**. **plate** puts the dark plate behind it. |
| Pill / stamp | A short label on a plate, as wide as its words. Two shapes, stamp and chip, and an optional icon. |
| Counter | A number in a disc with a label. Its value ticks when a move changes it. |
| Table | Rows of cells that land one by one. One row can be marked as the pick. |
| Shape | A rectangle, ellipse, line or arrow, stroked or filled in a tone. |
| Icon | One of the line icons, optionally on a dark disc. |
| Image, Video clip, Sound | Media from `public/`. |

## Motion

Entrances and exits use one of nine presets: `fade`, `pop`, `rise`, `drop`, `slide-left`, `slide-right`, `grow`, `flip`, and `none` for an instant cut. An exit that has a direction keeps going the way it points.

Something added while parked on a cue gets an entrance by default: a pill or a counter pops, everything else fades, and an instance enters the way its parts do when they all share one preset.

Moves ease with a spring unless you choose smooth, linear or snap. Defaults and lengths are in [Timing](timing.md#how-an-element-changes-over-a-scene).

## Backgrounds

A scene's background is the theme gradient (`color`), a flat colour of your choosing, or black (`none`). A plugin can register other backdrops, which then appear in the **Background** menu of Stage's Scene tab. A new scene starts with the config's `background`.

Tones, symbols, fonts and backgrounds from a plugin are covered in [Plugins](plugins.md#symbols-tones-theme-fonts-backgrounds-clips-checks-and-migrations).
