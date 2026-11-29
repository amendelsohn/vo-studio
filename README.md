# VO Studio

VO Studio is an editor for narrated explainer videos (VO is short for voiceover). You write the script first, mark the words where something should
happen on screen, and stage each scene against those marks. When you record the voiceover, a forced-alignment model
finds where you said each word and every mark moves to it. Change a sentence, record that scene again, and the
animation follows without you touching a timeline.

![The Stage step: a scene's voiceover along the bottom, its cues on the words, the frame above](docs/img/stage.png)

It runs on your machine: a local web editor, plain files in a folder you can keep in git, and renders through
[Remotion](https://www.remotion.dev).

## How a video is made

1. **Script.** A video is one Markdown file. Each `##` heading is a scene, and the text under it is what you say.
2. **Cues.** A cue is a marker in the voiceover, written `%%cue:name%%`. It lands on the word after it.
3. **Stage.** In the editor you place text, pictures, clips, tables and shapes on the frame, and pin each entrance and
   move to a cue. Until there is a recording, a word clock (150 words a minute by default) stands in for your voice.
4. **Voiceover.** Record or upload a take per scene. The aligner times every word, the scene takes the length of the
   take, and each cue sits on its word as spoken.
5. **Video.** Scenes are stitched with a transition at each seam and rendered to MP4. Subtitles, a transcript and
   chapter times come out of the same alignment.

```markdown
## Why the sky is blue %%scene:why-blue%%

> The sun on the left, a ray crossing to the right.

Sunlight looks white, %%cue:split%%but it is every colour at once. %%cue:scatter%%Air scatters the blue end of it
about ten times more than the red.
```

## Quick start

You need Node 22.15 or newer, git, and ffmpeg on your PATH. It is developed and tested on Linux. macOS should work.
Windows is untested.

```bash
npx github:amendelsohn/vo-studio init my-channel
```

```bash
cd my-channel && npm install
```

```bash
npx vo-studio editor
```

Open http://localhost:5180. The project comes with a three-scene sample video and a small example plugin.
[docs/quick-start.md](docs/quick-start.md) walks through it in about ten minutes, ending with a rendered file.

Everything the editor does to time and render a video also runs from the command line:

```bash
npx vo-studio check
```

```bash
npx vo-studio render welcome
```

## What is in the core

- Elements: text with inline markup, pills and stamps, counters that tick, shapes and arrows, images, video clips,
  sounds (a music bed that ducks under the voice, an effect on a cue), icons, and tables whose rows land one at a time.
- Steps: at any cue an element can move, resize, fade or change a property. Camera shots work the same way.
- A library of your own components, layouts with open slots, and scene templates.
- "Continue from the previous scene", so a board you built up in one scene is still standing in the next.
- Takes: record in the browser or upload a file, keep every take, pick the one in use.
- A storyboard page with a still per cue, for review before you record anything.
- Exports: SRT, WebVTT, a transcript with chapter times, and the word and cue timings as JSON.
- Checks that say when a video's staging has drifted from its script or a file is missing.
- An optional review mode for people who draft with an AI assistant. Lines you have approved are locked against
  rewrites, and new machine-written lines are tagged until you approve them. See [docs/review.md](docs/review.md).

## Plugins

The core knows nothing about your subject. A plugin adds what a channel needs: element types (a chess board, a code
block, a chart), searchable asset libraries, inline symbols for text, colours and fonts, backgrounds, coded clips such
as an outro, importers and exporters, checks, server routes and command-line commands.

A plugin is a TypeScript object. This is a whole one:

```tsx
import { defineElement, definePlugin, theme, type ElementBase } from 'vo-studio/plugin';

interface BadgeEl extends ElementBase {
  type: 'demo.badge';
  text: string;
}

const badge = defineElement<BadgeEl>({
  type: 'demo.badge',
  label: 'Badge',
  create: () => ({ w: 300, h: 120, text: 'New' }),
  Body: ({ el }) => <div style={{ fontFamily: theme.fontUi, fontSize: 64, color: theme.accent }}>{el.text}</div>,
  fields: [{ key: 'text', label: 'Text', kind: 'text' }],
});

export default definePlugin({ name: 'demo', elements: [badge] });
```

List it in `vo-studio.config.ts` and the element shows up in the palette, takes cues, and renders.
[docs/plugins.md](docs/plugins.md) is the guide. Two plugins to read:

- [`templates/starter/plugins/barchart.tsx`](templates/starter/plugins/barchart.tsx): one element, about a hundred
  lines, with bars that grow on cues.
- [`editor/src/test-plugin.ts`](editor/src/test-plugin.ts): the plugin the core's own tests run against. It exercises
  nearly every hook of an element definition with neutral elements: a poster, a rack of posters, a gauge, a form with
  one field of every kind.

The plugin interface was extracted against a full plugin for a card game, which is not public.

## Status

Version 0.1. VO Studio was built as one channel's private tool, then split into a generic core and a plugin. The
editing model has had real use on real videos. The plugin interface has had one real customer. Expect the
plugin interface to change before 1.0. Known rough edges:

- You run it from a terminal. There is no packaged app.
- The aligner is a Python install of several gigabytes, and a GPU helps on long takes. VO Studio works without it: cues
  are spread evenly over the length of each take, which is close enough to stage against and not close enough to
  publish.
- Alignment is per scene, one take per scene. One long recording split across scenes is not done yet.

[docs/roadmap.md](docs/roadmap.md) has the list of what is planned and what is deliberately left to plugins.
[docs/research/focus-group.md](docs/research/focus-group.md) is where much of that list came from: a simulated focus
group of eight AI personas, each playing a creator with a different kind of channel. It found the obvious objections
early. It is no substitute for real users.

## Documentation

| | |
|---|---|
| [Quick start](docs/quick-start.md) | From nothing to a rendered sample |
| [Manual](docs/manual.md) | The editor, by task |
| [Script format](docs/script-format.md) | Scenes, cues and notes in Markdown |
| [Project files](docs/files.md) | The folder layout and the staging JSON |
| [Configuration](docs/configuration.md) | `vo-studio.config.ts` and environment variables |
| [Command line](docs/cli.md) | Every `vo-studio` command |
| [Timing](docs/timing.md) | The word clock, takes and alignment |
| [Library](docs/library.md) | Components, layouts, templates and slots |
| [Saving](docs/saving.md) | Autosave, merging, undo and committing |
| [Design system](docs/design-system.md) | Theme tokens, tones and the text markup |
| [Aligner](docs/aligner.md) | Installing and running forced alignment |
| [Writing a plugin](docs/plugins.md) | The plugin interface, with examples |
| [Review mode](docs/review.md) | Approved lines and the locked editor |
| [Scope](docs/scope.md) | What belongs in the core, what is a plugin, and why |
| [Roadmap](docs/roadmap.md) | What is planned and what is left to plugins |

## Development

```bash
git clone https://github.com/amendelsohn/vo-studio && cd vo-studio && pnpm install
```

```bash
node bin/vo-studio.mjs init ../sandbox && node bin/vo-studio.mjs editor --project ../sandbox
```

`pnpm typecheck` and `pnpm test` are the checks. The editor is in `editor/`, the renderer and document model in
`src/doc/`, the plugin interface in `src/plugin/`, and the command-line scripts in `scripts/`.

## Licence

VO Studio is MIT licensed. It renders with Remotion, which has
[its own licence](https://www.remotion.dev/docs/license): free for individuals and small teams, paid for larger
companies. Read it before you use VO Studio commercially. The bundled typefaces (Inter and Shantell Sans for videos, Figtree for
the editor's own interface) are under the SIL Open Font License; each folder of fonts carries its licence text.
