# Configuration

A project is configured by one file, `vo-studio.config.ts`, in the project folder. A few environment variables adjust how the commands run. Everything on this page is optional: a project with no config file runs on the defaults.

## The config file

```ts
import { defineConfig } from 'vo-studio/plugin';
import barchart from './plugins/barchart';

export default defineConfig({
  name: 'My channel',
  plugins: [barchart],
  theme: { accent: '#3aa0ff' },
  wpm: 150,
});
```

`defineConfig` only adds type checking, and nothing checks types when the file is read. A field vo-studio doesn't have, such as a misspelt `scriptsuffix` or `theme.acent`, does nothing, so every command and the editor name it when they read the file, with the field it was likely meant to be. The file may also be named `vo-studio.config.tsx`, `.mts`, `.js` or `.mjs`. Commands read it each time they run. A running editor watches the file: when you save it, the editor's server reads it again and the page reloads with the new values.

Restart the editor in one case: after you add a plugin that has an editor half, or change which module a plugin names for it. The page finds those modules when the editor starts. A plugin's server half is loaded again whenever the config file is saved, so saving the config is also how you pick up an edit to one. If a plugin still misbehaves after a config change, restart the editor. See [Plugins](plugins.md).

### Fields

| Field | Default | What it does |
|---|---|---|
| `name` | the folder's name | The project's name, shown on the home page and on the button at the top left of the editor. |
| `plugins` | none | The plugins the project uses, in order. See [Plugins](plugins.md). |
| `scripts` | `scripts` | The folder the scripts are in, relative to the project. |
| `scriptPattern` | every `.md` file | A regular expression, matched without regard to case against each file name in the scripts folder. Only matching files are scripts. |
| `scriptSuffix` | none | Text added to a new script's file name before `.md`, for a project whose `scriptPattern` needs it. |
| `theme` | the built-in theme | Colours and fonts to override. See [Design system](design-system.md#theme-tokens). |
| `fonts` | none | Font files to load. |
| `frame` | 1920x1080 at 30 | Frame size and rate for new videos. |
| `wpm` | 150 | Words per minute of the word clock for new videos. |
| `background` | `{ kind: 'color' }` | The backdrop a new scene starts with. |
| `outro` | none | The id of a registered clip that every new video ends on. |
| `language` | English | The language the voiceover is spoken in, for the aligner. |
| `review` | off | The optional review workflow. See [Review](review.md). |
| `obsidianVault` | none | Adds "open in Obsidian" links for scripts kept in an Obsidian vault. |

### `scripts`, `scriptPattern` and `scriptSuffix`

By default, scripts are the `.md` files under `scripts/`. A file named `README.md`, a file whose name starts with `_` or `.`, and anything inside a folder whose name starts with `_` or `.` are never scripts, whatever the pattern says.

Use the three settings together when your scripts live beside other notes. This keeps only files that end in ` - Script.md`, and makes the editor's New video dialog name new files to match:

```ts
export default defineConfig({
  scripts: 'notes/videos',
  scriptPattern: ' - Script\\.md$',
  scriptSuffix: ' - Script',
});
```

A trailing ` - Script` is left out of the video's title and id. If the pattern would not accept the file name the New video dialog is about to create, the dialog refuses and tells you to set `scriptSuffix`.

### `theme` and `fonts`

`theme` overrides any of the theme tokens: `bgTop`, `bgBottom`, `text`, `textDim`, `ink`, `accent`, `good`, `warn`, `bad`, `plateRgb`, `font` and `fontHand`. A plugin can set tokens too; the project's own win.

To use a typeface of your own, name it in the theme and load its file:

```ts
export default defineConfig({
  theme: { font: 'Atkinson Hyperlegible, sans-serif' },
  fonts: [{ family: 'Atkinson Hyperlegible', src: 'fonts/Atkinson.woff2', weights: ['400', '700'] }],
});
```

`src` is a path under `public/`, or a URL. `weights` defaults to 400 and 700. `style` may be `normal` or `italic`. A render waits for every listed font to load, and fails if one cannot, so a video is never drawn in a fallback face by accident.

### `frame` and `wpm`

These set the frame size, frame rate and word-clock pace a video gets when its staging is first made. A video that already has staging keeps its own. Change the pace in the Video step, or change either in the staging file and then run `vo-studio sync <video>` so its timing follows. Entrances, moves and transitions are counted in frames, so a new frame rate changes their speed: at 60 fps an 18-frame entrance takes half as long as at 30.

```ts
frame: { width: 1080, height: 1920, fps: 30 },   // vertical
```

Renders use the video's own size. The editor itself is rougher here: parts of it still assume a 16:9 frame at 30 frames a second (scene thumbnails, some time readouts, where a new layout lands), so a vertical or 60 fps project works less smoothly than a 1920x1080 one.

### `background`

A scene's backdrop is `color` (the theme's gradient, or one flat colour), `none` (black), or a kind a plugin registers. `background` is what a new scene starts with. It is also used where a scene or template was saved without one, and behind library docs in their previews and specimens. Each scene's own backdrop is set in Stage's **Scene** tab, and changing the config does not change scenes that already have one.

```ts
background: { kind: 'color', color: '#101820' },   // one flat colour
```

### `outro`

`outro` names a clip registered by a plugin (`ClipDef.id`). New videos get it as their last clip, with a row of its own in the Video step where it can be switched off per video. When a project names an outro and a video has it off, the master render says so before it starts. The core registers no clips, so without a plugin that provides one there is nothing to set here.

### `language`

The language the voiceover is spoken in, as its English name or its ISO code: `Japanese`, `fr`. The editor passes it to the aligner when you align a take. Unset, takes are aligned as English. [Aligner](aligner.md#the-standalone-command) lists the languages.

```ts
language: 'French',
```

### `review`

```ts
review: {
  approvals: true,
  approvedLines: 'notes/approved-lines.md',
  tag: '[NEW VO, for review]',
},
```

`approvals` turns on approval tracking for voiceover lines. It needs the project to be in a git repository. `approvedLines` is optional: a file of lines that count as approved wherever they appear. `tag` is optional too: the tag the locked editor puts in front of each line it writes, `[NEW VO: not approved]` by default. It has to open with `[NEW VO` and close with `]`. All three are explained in [Review](review.md).

### `obsidianVault`

If your scripts folder is inside an Obsidian vault, give the vault's name and the editor adds a link beside each script that opens it in Obsidian.

```ts
obsidianVault: 'My Vault',
// or, when the vault's root is not the project folder:
obsidianVault: { name: 'My Vault', root: 'notes' },
```

`root` is the folder, relative to the project, that is the vault's root.

## Environment variables

| Variable | Used by | What it does |
|---|---|---|
| `VO_STUDIO_PROJECT` | every command | The project folder, when it is not the current one. `--project <dir>` on the command line does the same and wins. |
| `VO_STUDIO_PORT` | `vo-studio editor` | The port to serve on. `--port` sets it. Default 5180, or 5181 for the locked editor. The editor does not fall back to another port if this one is taken. |
| `VO_STUDIO_LOCKED` | `vo-studio editor` | Set to `1` for the locked editor. `--locked` sets it. |
| `VO_STUDIO_BROWSER` | renders, storyboard, specimens | Path to a `chrome-headless-shell` binary already on the machine. Unset, Remotion downloads its own the first time. Set it only on a machine that cannot download one. |
| `VO_STUDIO_CONCURRENCY` | renders | How many tabs each browser draws frames in at once. Default: half the CPU cores, at most 6. Lower it if renders fail with Chrome running out of memory. |
| `VO_STUDIO_BROWSERS` | `vo-studio render`, the editor's Render | How many browsers draw a video's chunks at once, each with its own tabs and about 1 GB of memory. One browser hands back only so many frames a second, so a second one on a machine with the cores renders a video about half again as fast. Default: 2 on a machine with 24 or more CPU threads, else 1. |
| `VO_STUDIO_GL` | renders, storyboard, specimens | How the browser draws. Unset, Chrome's default, which draws the same pixels on every machine. `angle` draws on the GPU, which can be faster: on a 24-thread machine an 11-minute video rendered in 133 seconds instead of 182. Its pixels differ very slightly from the default's, so the first render with it, or without it again, draws every chunk. Try it on your machine before relying on it. |
| `VO_STUDIO_COMMIT_TIMEOUT_MS` | the editor's Commit | How long, in milliseconds, a git command started by **Commit…** may run before it is stopped. Default 120000. Raise it if a slow commit hook needs longer. |
| `VO_STUDIO_DEV` | `vo-studio editor` | Set to `1` to serve the editor with React's development build and hot reload, as a git checkout of VO Studio is. An installed copy serves the production build, which plays and edits faster. |
| `VO_STUDIO_ALIGNER` | the editor's Align, `vo-studio aligner` | The aligner's folder, when it is not the one inside the package: a copy you changed. Its environment is then its own `.venv`. See [Aligner](aligner.md#your-own-copy). |

The launcher also sets `VO_STUDIO_PKG` and `VO_STUDIO_CWD` for its own scripts. Do not set those yourself.

Example, on Linux or macOS:

```sh
VO_STUDIO_CONCURRENCY=2 npx vo-studio render welcome --master
```
