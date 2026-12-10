# Files

A VO Studio project is a folder of plain files. This page says what each one is, which ones you can edit by hand, what belongs in git, and what the staging JSON looks like inside.

One naming point first. The editor and these docs call the thing you make a video. The code and the JSON call it a lesson, for historical reasons: the staging type is `LessonDoc`, the API routes say `lesson`, and some messages still use the word. They mean the same thing.

## Project layout

```
my-channel/
  vo-studio.config.ts        project settings and plugins
  package.json             depends on vo-studio
  scripts/                 one Markdown file per video
    welcome.md
  content/
    videos/                staging, one JSON per video
      welcome.json
    library/
      components/          one JSON per component
      layouts/             one JSON per layout
      templates/           one JSON per scene template
    vo-chain.json          voiceover sound settings (made when you first save them)
  public/                  everything a video draws or plays
    images/                pictures dropped on the stage
    vo/<video>/            the take in use for each scene
      <scene>.m4a
      <scene>.words.json   word timings from the aligner
      takes/               every take, kept on this machine
  plugins/                 your own plugins, if any
  out/                     renders, storyboards, exports
  .cache/                  plugin downloads
```

`vo-studio init` makes this layout. A folder that is missing is made the first time something is written to it. A project with no `vo-studio.config.ts` still works, on the defaults: a `scripts/` folder with one Markdown file in it is enough for `vo-studio sync` to make a video of.

| Path | Written by | Notes |
|---|---|---|
| `scripts/*.md` | you and the editor | The file of record for each video. See [Script format](script-format.md). |
| `content/videos/<id>.json` | the editor, `vo-studio sync` | Staging: what is on screen in each scene, and the frame each cue lands on. |
| `content/library/**.json` | the editor | Reusable pieces. The file name is the doc's id. |
| `content/vo-chain.json` | the editor's Effects dialog | The processing every take goes through, and your saved presets. |
| `public/images/` | the editor | A picture dropped on the stage is saved here under its own name as a slug (`Team Logo.PNG` becomes `team-logo.png`). |
| `public/` (elsewhere) | you | Video clips, sounds, fonts and anything else an element names by path. |
| `public/<folder>/` | a plugin | A plugin's asset library downloads into a folder of its own, with a `manifest.json` beside the files. See [Plugins](plugins.md#assets). |
| `public/vo/<video>/<scene>.m4a` | the editor | The take in use. Renders play this file. |
| `public/vo/<video>/takes/` | the editor | Every take and the original recording it was made from. |
| `out/` | renders and exports | Safe to delete. See below. |

### Takes on disk

Each recording or upload becomes a take in `public/vo/<video>/takes/`, named for the scene and the moment it was saved:

| File | What it is |
|---|---|
| `<scene>.<time>.m4a` | the take, after sound processing |
| `<scene>.<time>.orig.<ext>` | the recording as it came in, so the take can be made again with other settings |
| `<scene>.<time>.words.json` | the aligner's word timings, once the take has been aligned |
| `<scene>.<time>.read` | a fingerprint of the words the scene had when the take was made |
| `<scene>.<time>.chain` | a fingerprint of the sound settings that made it |
| `<scene>.<time>.level.json` | the recording's peak level and clip count |

Putting a take in use copies its `.m4a` (and its `.words.json`, if it has one) up one level to `<scene>.m4a` and `<scene>.words.json`.

### What is in `out/`

| Path | What it is |
|---|---|
| `Ed-<video>-Video.mp4` | the preview render of the whole video |
| `Ed-<video>-Video-master.mp4` | the master render, at 4/3 the frame size |
| `Ed-<video>-<scene>.mp4` | one scene |
| `*.mp4.inputs` | a record of what an editor render was made from, so the home page can tell when it is out of date |
| `.chunks/` | pieces of video renders and their encoded sound, kept so the next render only redraws what changed |
| `.storyboard/` | stills of earlier storyboards, kept so the next one draws only what changed |
| `.specimens/` | stills of earlier specimen sheets, kept the same way |
| `.tmp/` | working files of a render in progress |
| `storyboard/<video>.html` | the storyboard page |
| `export/<video>/` | subtitles and other exports |
| `specimens/` | stills of every library doc |
| `vo-preview/` | short previews made by the Effects dialog |

Deleting `out/` loses nothing you cannot make again. The next render starts from scratch.

## What to commit

Commit everything that defines the videos:

- `vo-studio.config.ts`, `package.json` and your lockfile, `tsconfig.json`
- `scripts/`
- `content/`
- `plugins/`
- `public/`, apart from the `takes/` folders

Ignore what can be rebuilt or is only useful on your machine. The `.gitignore` that `vo-studio init` writes does this:

```
node_modules/
out/
.cache/
public/vo/*/takes/
.DS_Store
.env*
*.log
```

The take in use (`public/vo/<video>/<scene>.m4a`) and its word timings are committed; the other takes and the original recordings are not. That keeps the repository to one audio file per scene. It also means that on a fresh clone you cannot switch back to an older take or reprocess takes with new sound settings, because the recordings are not there.

Video clips and long audio files in `public/` are committed like any other file. They make a repository heavy; that is a trade-off to decide for your own project.

The editor's **Commit…** button is described in [Saving](saving.md#committing-from-the-editor).

## What is safe to edit by hand

| File | By hand? |
|---|---|
| Scripts | Yes. This is expected. Run `vo-studio sync <video>` afterwards if the editor is not open. |
| `vo-studio.config.ts` | Yes. A running editor reads it again when you save it and reloads the page. See [Configuration](configuration.md#the-config-file) for the one case that needs a restart. |
| Staging JSON | Yes, with care. Keep it valid JSON, keep element ids unique within a scene, and leave `timing`, `order` and each scene's `title` alone: they are rewritten from the script. |
| Library JSON | Yes, with care. Keep the file name equal to the `id` inside. |
| `content/vo-chain.json` | Better through the Effects dialog, which also remakes takes. |
| Anything under `public/vo/` | No. Use the Voiceover step. |

If the editor is open on a video while you change its files, it merges your change in: the script paragraph by paragraph, the JSON field by field. Where both sides changed the same thing it asks which to keep. See [Saving](saving.md).

A JSON file that does not parse stops every render, because the renderer bundles all of `content/`. `vo-studio check` reports it with the file name and the parse error.

## The staging file

`content/videos/<id>.json` holds one video's staging. Its type in the code is `LessonDoc` (`src/doc/types.ts`).

```json
{
  "version": 3,
  "id": "welcome",
  "title": "Welcome",
  "script": "scripts/welcome.md",
  "fps": 30,
  "width": 1920,
  "height": 1080,
  "wpm": 150,
  "scenes": { "the-idea": { ... } },
  "order": ["the-idea", "timed-to-words", "your-turn"],
  "video": {
    "defaultTransition": { "kind": "dip", "dur": 24 },
    "transitions": {},
    "exclude": [],
    "outro": null,
    "inserts": [],
    "endsFade": 12
  }
}
```

| Field | Meaning |
|---|---|
| `version` | The format version. See [Versions and migrations](#versions-and-migrations). |
| `id`, `title` | The video's id and title, from the script's file name. |
| `script` | Path of the script, from the root of the git repository the project is in, or from the project folder when it is in none. Updated when the script moves. |
| `fps`, `width`, `height` | Frame rate and frame size. Set when the staging is first made, from the config's `frame` or 1920x1080 at 30. |
| `wpm` | Words per minute for the word clock. |
| `scenes` | Scene id to scene staging. Ids come from the `%%scene:id%%` markers. |
| `order` | Scene ids in script order. Mirrored from the script on every save. A scene in `scenes` and not in `order` is an orphan: staging kept for a scene the script no longer has. |
| `video.defaultTransition` | The transition at every seam that has none of its own. |
| `video.transitions` | Scene id (or `comp:<clip id>`) to the transition into it, where set by hand. |
| `video.exclude` | Scene ids left out of the video. |
| `video.outro` | Id of the registered clip the video ends on, or `null`. |
| `video.inserts` | Coded clips placed in the running order: `{ id, ref: "comp:<clip id>", before: <scene id or "end">, transition? }`. |
| `video.endsFade` | Frames of fade from black at the start and to black at the end. |

A transition is `{ "kind": "cut" | "dip" | "fade" | "slide" | "wipe" | "flip", "dur": <frames>, "direction"?: "from-left" | "from-right" | "from-top" | "from-bottom" }`.

### A scene

```json
{
  "title": "S1 · The idea",
  "background": { "kind": "color" },
  "camera": [],
  "cues": { "write": {}, "mark": { "offset": -3 } },
  "elements": [ ... ],
  "timing": { "source": "clock", "frames": { "write": 0, "mark": 48 }, "end": 474, "words": 37, "wordFrames": [0, 12, ...], "lead": 0 },
  "audio": { "src": "vo/welcome/the-idea.m4a", "duration": 14.2, "words": "vo/welcome/the-idea.words.json", "take": "2026-03-14T09-12-30-123Z", "read": "37-1q1b7x" },
  "lead": 0,
  "tail": 30,
  "wpm": 140
}
```

| Field | Meaning |
|---|---|
| `title` | The scene's heading. Mirrored from the script. |
| `background` | `kind` is `color` (the theme's gradient, or a flat `color` if one is set), `none` (black), or a kind a plugin registered. A kind nothing registered draws the theme's gradient. `wash` darkens a plugin's backdrop, 0 to 1. A new scene gets the config's `background`, which is `{ "kind": "color" }` unless set. |
| `camera` | Camera shots: `{ id, cue, x, y, zoom, dur? }`. `x` and `y` are the centre of the shot, `zoom` 1 is the whole frame, `dur` is frames (default 30). |
| `cues` | One entry per cue the scene knows. `offset` is a deliberate lead (negative) or lag in frames. A cue listed here and not in the script's voiceover is on the shelf. |
| `elements` | What is on screen, drawn in order, so the last one is on top. |
| `timing` | Derived. Do not edit. See below. |
| `audio` | The take in use: paths under `public/`, its length in seconds, the take's id and the fingerprint of the words it read. Absent with no take. |
| `lead`, `tail` | Frames before the first word, and of hold after the last. Defaults 0 and 30. |
| `wpm` | The scene's own word-clock pace. Absent, the video's is used. |

`timing` is worked out from the script, the take and its alignment every time the staging is saved or synced:

| Field | Meaning |
|---|---|
| `source` | `clock` (no take), `recorded` (a take, not aligned or its alignment not usable) or `aligned`. |
| `frames` | Cue id to the frame it lands on, offsets applied. |
| `end` | The scene's length in frames. |
| `words` | Number of spoken words. |
| `wordFrames` | The frame each word starts on. |
| `lead` | Frames before the first word as used: the scene's own `lead`, or the transition into it if that is longer. |
| `matchRate` | With an alignment, the share of the script's words found in the take. |
| `problems` | What the timing could not do, in words: a cue used twice, an alignment that was not used. |

### Elements

Every element has the same base fields.

| Field | Meaning |
|---|---|
| `id` | Unique within its scene or library doc. |
| `type` | `text`, `pill`, `counter`, `shape`, `image`, `video`, `audio`, `icon`, `table`, `instance`, or a plugin's type (`barchart.bars`). |
| `name` | Optional. What the Layers list calls it. |
| `x`, `y` | The centre of the element, in stage pixels. |
| `w`, `h` | Its box. |
| `rotation` | Degrees, about the centre. |
| `scale`, `opacity` | Multiplier, and 0 to 1. |
| `hidden`, `locked` | Not drawn; not selectable on the stage. |
| `enter`, `exit` | How and when it comes on and leaves. Absent: on from the start, stays to the end. |
| `steps` | Moves pinned to cues. |
| `pulses` | Beats of emphasis pinned to cues. |
| `slot` | In a library doc only: the name of the parameter that fills this element's main content. |

An entrance or exit is `{ "cue": <cue id or null>, "preset": ..., "dur"?: <frames>, "delay"?: <frames> }`. A `cue` of `null` is the start of the scene. The presets are `none`, `fade`, `pop`, `rise`, `drop`, `slide-left`, `slide-right`, `grow` and `flip`. `dur` defaults to 18. A negative `delay` leads the cue.

A step is a move:

```json
{ "id": "st1a2b", "cue": "mark", "set": { "x": 970, "opacity": 0.4 }, "props": { "text": "Done" }, "dur": 24, "delay": 0, "ease": "spring", "arc": 0 }
```

`set` holds the base fields the move changes; they ease from wherever the previous move left them. `props` holds the type's own fields it changes; numbers ease, a counter's `value` ticks, and anything else switches at the cue. `ease` is `spring` (the default), `smooth`, `linear` or `snap`. `arc` bends a change of position into a curve.

A pulse is `{ "cue": <cue id>, "kind": "pop" | "shake" | "nod", "dur"?: <frames>, "delay"?: <frames> }`.

The core types add these fields:

| Type | Fields |
|---|---|
| `text` | `text`, `size`, `weight`, `tone`, `align` (`left`, `center`, `right`), `uppercase`, `letterSpacing`, `plate` (a dark panel behind it), `fit` (shrink to fit the box instead of wrapping), `font` (`"chalk"` for the handwritten face). `minH` is the editor's own bookkeeping. |
| `pill` | `text`, `label`, `symbol`, `icon`, `tone`, `variant` (`stamp` or `chip`), `size`, `faded` |
| `counter` | `value`, `label`, `symbol`, `tone` |
| `shape` | `shape` (`rect`, `ellipse`, `line`, `arrow`), `stroke`, `strokeWidth`, `fill`, `fillAlpha`, `dashed`, `radius`, `label`, `bend`, `twoWay`, `heightOf` |
| `image` | `src` (a path under `public/`), `fit` (`contain` or `cover`) |
| `video` | `src`, `fit`, `from` (seconds into the file), `rate`, `volume` (0 to 1, default 0), `loop`, `radius` |
| `audio` | `src`, `volume` (default 1), `from`, `loop`, `fade` (frames), `duck` (volume multiplier while the narration plays) |
| `icon` | `icon` (`check`, `cross`, `lock`, `unlock`, `warn`, `question`, `eye`, `clock`, `pause`, `plus`, `minus`, `up`, `down`), `tone`, `ring` |
| `table` | `header` (cells), `rows` (`{ cells, cue?, mark? }`), `cols` (`{ align?, w? }` per column), `size` |
| `instance` | `ref` (a library doc's id), `args` (slot fills), `cueMap` (the doc's cue names to this scene's cues), `clockFrom`, `overrides` (per-part changes, by the part's id) |

A plugin's type has the fields its plugin defines. An element whose type no plugin in the project registers is kept in the file as it is: the editor draws a dashed box in its place, and a render is refused until the plugin is back. See [Plugins](plugins.md).

Text in a `text`, a `pill` and a table cell takes a small markup: `*3*`, `{good:+1}`, `{check}` and `{@cue}`. See [Design system](design-system.md#text-markup).

In an instance's `args`, a value of `{ "$param": "name" }` passes the enclosing doc's slot through. In `overrides`, a value of `{ "$cleared": true }` means the field was removed for this use.

## Library files

A component or a layout is a `LibraryDoc`:

```json
{
  "version": 1,
  "id": "cp-caption",
  "kind": "component",
  "name": "Caption",
  "description": "A line of text on a plate",
  "tags": ["text"],
  "folder": "Text",
  "size": { "w": 900, "h": 160 },
  "cues": ["in"],
  "params": [{ "name": "words", "kind": "text", "default": "Caption" }],
  "elements": [ ... ]
}
```

| Field | Meaning |
|---|---|
| `kind` | `component` (its own frame) or `layout` (the full stage). |
| `folder` | Where it sits in the library list, names joined by `/`. Organisation only. |
| `size` | The doc's own frame. Element positions inside are relative to it. |
| `home` | Optional `{ x, y }`: where a click on its palette tile puts it. |
| `cues` | The doc's internal cue names, in order. |
| `params` | Its slots: `{ name, kind, default? }`. `kind` is `text`, `number`, or an asset kind a plugin registered. |
| `elements` | As in a scene. An element with a `slot` is filled by the parameter of that name. |

A scene template is a `SceneTemplateDoc`: `version`, `id`, `kind: "template"`, `name`, `description`, `cues`, `background`, `camera` and `elements`. It is a copy of a scene's staging without its timing.

New docs made in the editor get ids from their names, prefixed `cp-` for a component, `ly-` for a layout and `tp-` for a template. How these are used is in [Library](library.md).

## Versions and migrations

Every staging file and library doc carries a `version`. Staging is at version 3; library docs are at version 1. These numbers change only when the shape of the file changes.

Every reader (the editor, the commands, the renderer) passes a file through a migration as it reads it, so an older file opens in a newer VO Studio without any step from you. Missing fields get their defaults, and a plugin's own migrations run on its elements. The file on disk is rewritten in the current shape the next time the editor saves it or `vo-studio sync` runs. Until then, `vo-studio check` reports the video as out of step.

A file whose version is newer than the VO Studio reading it is refused with a message that says to update VO Studio. Nothing is written in that case.
