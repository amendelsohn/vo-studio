# Quick start

This page takes you from an empty folder to a rendered sample video in about ten minutes. You will open the sample, look at each of the four steps, change one thing in each, and render the result.

## What you need

- Node 22.15 or newer.
- ffmpeg on your PATH. VO Studio uses it to process voiceover takes and to join a rendered video. You can look around the editor without it.
- git, if you want to commit from the editor or use the [review workflow](review.md). Both are optional.
- [uv](https://docs.astral.sh/uv/), only if you install the [aligner](aligner.md). Skip it for now.

## Create a project

A project is a folder. `vo-studio init` makes one with a config file, a sample script and its staging, a starter library of layouts and components, and a small example plugin.

```sh
npx vo-studio@latest init my-channel
cd my-channel
npm install
git init && git add -A && git commit -m start
npx vo-studio editor
```

The git line is optional, but undo lasts only until the page reloads, and git keeps every version you commit.

`npm install` may warn about vulnerabilities reported in Remotion's dependencies, and about an install script it blocked for esbuild. Neither stops the editor or a render.

The last command starts the editor and prints its address. Open http://localhost:5180 in a browser. Leave the terminal running; the editor stops when you stop the command.

## The home page

The home page lists the project's videos. A new project has one, `welcome`. Each video has four bars: Written, Staged, Voiced and Rendered, with one segment per scene. Green means done. Point at a segment to read why it is not.

Click **welcome** to open it.

## The four steps

The top bar has the steps a video goes through, in order: **Script**, **Stage**, **Voiceover**, **Video**. The keys 1 to 4 switch between them. Each step works from the one before, so it pays to settle the script before you stage it, and the staging before you record.

The sample has three scenes:

| Scene | What it shows |
|---|---|
| S1 · The idea | A title, then four numbered steps. Each step comes on at a cue. |
| S2 · Timed to words | A bar chart from the example plugin. Each bar grows as its number is said. |
| S3 · Your turn | A table whose rows land one by one, then a check mark. |

### Script

You are in Script now. The scene list is on the left, the open scene in the middle, and a preview with the scene's cues on the right.

A scene is a `##` heading in the Markdown file `scripts/welcome.md`. Under it you see two kinds of block. The line with a coloured edge is a visual note: a reminder to yourself of what should be on screen. It is never drawn. The paragraph below it is the voiceover.

Some words in the voiceover are marked in purple. Each one carries a cue: a named point in the narration that things on screen are timed to. Point at one to see its name and frame.

Add a cue:

1. Open **S3 · Your turn** from the scene list.
2. Click inside the word "watch" in the last sentence.
3. Press Ctrl+K.

The word turns purple and a cue called `@watch` appears in the Cues list. In the file, the sentence now reads `and %%cue:watch%%watch the scene re-time itself.` The editor saves as you go; the top bar says **Saved** when the file is written.

### Stage

Press 2, or click **Stage it →**. The stage in the middle is the video frame, drawn by the same code that renders the video. On the left is the scene editor with three tabs: **Cue**, **Library** and **Scene**. The script runs down the right side, and the timeline sits underneath.

Press Space to play the scene. Press Home to go back to the start.

Move something:

1. Press `,` (comma) to park on the start. The title fades in, so the playhead stops where it has come in rather than on the empty first frame. Drag the title down a little. The **Cue** tab says "At Start", so this changes how the scene opens.
2. Press `.` (full stop) to step to the first cue. The button in the transport under the stage now reads **Editing @try**. The playhead is parked on that cue.
3. Drag the title sideways. This time the change is a move: the title starts where you first put it and slides to the new place when the narration reaches "Open".
4. Press Home, then Space, and watch it.

Ctrl+Z undoes each change. That difference between the start and a cue is the main idea of the stage: where the playhead is parked decides whether an edit changes the opening picture or records a move.

Add something:

1. Press `.` until the transport reads **Editing @watch**, the cue you made.
2. Open the **Library** tab and click the **Text** tile. A text box appears in the middle of the frame.
3. Double-click it to open the element editor, and change its words under **Content**.

Because you were parked on `@watch`, the new text comes on at that cue.

Inside **Library**, the **Components** and **Layouts** tabs beside **Elements** (under **More ▾** when the panel is narrow) hold the starter library: ready-made notes, lists, a bar chart and more. Click one to place it. To fill in its words, select it, click **Open in element editor** on the **Cue** tab, and type under **Slots**. Double-clicking a component on the stage selects one part inside it instead, which has no **Slots**. See [Library](library.md).

### Voiceover

Press 3. The middle of the screen is a prompter with the scene's words. The right panel says how the scene is timed. With no recording it reads "No take yet: the word clock at 150 wpm": every cue lands where its word would fall at 150 words per minute.

Record or upload a take:

- Click **Record take** (or press R), read the scene, and press R again to stop. The browser asks for the microphone the first time.
- Or click **Upload…** and pick an audio file of yourself reading the scene.

The take appears under the prompter and goes into use. The scene is now as long as your recording, and the Timing panel reads "Take recorded, not aligned: cues are spread over the take by word count."

That is as far as timing goes without the aligner. The **Align** button is greyed out until you install it. With the aligner, VO Studio finds where you said each word, and every cue lands on its word as spoken. See [Aligner](aligner.md) for what it costs to install. Until then the word-count spread is close enough to stage and review with.

### Video

Press 4. The player shows the whole video: the scenes in script order, joined by transitions. Under it is a strip with one clip per scene. The chip between two clips, **dip 24**, is the transition between them. Click it to change its kind or length. Untick **in** on a clip to leave that scene out of the video without touching the script.

The panel on the right has the render buttons, an **Export** section with a button for subtitles and each other export, and a Jobs list that shows progress.

## Render, review, export

You can render from the Video step with **Render video · preview**, or from a second terminal in the project folder:

```sh
npx vo-studio render welcome
```

This writes `out/Ed-welcome-Video.mp4`. The first render downloads the headless browser Remotion draws frames with, so it takes longer than later ones. Later renders only redraw what changed.

**Render video · master** (or `--master`) renders the same video at a larger frame size: the one to publish. The home page's Rendered bar follows the master render, so a preview render leaves it empty.

Two more commands are worth knowing now:

```sh
npx vo-studio storyboard welcome
npx vo-studio export welcome
```

The first writes `out/storyboard/welcome.html`, one page with a still for every cue and the words said over it. It is the thing to send someone for review. The second writes subtitles to `out/export/welcome/welcome.srt`. `npx vo-studio export --list` names the other formats. Both are also buttons in the Video step: **Export storyboard**, and the **Export** section.

## Make your own video

Click **+** in the top bar (New video), type a title, and press Enter. VO Studio makes a Markdown file in `scripts/` with one empty scene and opens it in Script. Write the voiceover, add scenes with **+ Scene**, and carry on through the steps.

You can also write the script in any text editor. Save a `.md` file in `scripts/` with a `##` heading per scene, and it appears on the home page. The grammar is short; see [Script format](script-format.md).

When you no longer need the sample, delete `scripts/welcome.md`, `content/videos/welcome.json` and the sample's takes in `public/vo/welcome/`. The example plugin in `plugins/barchart.tsx` can go too, once you take it out of `vo-studio.config.ts`.

## Where next

- [Manual](manual.md): every part of the editor, by task.
- [Script format](script-format.md): the Markdown the editor reads and writes.
- [Timing](timing.md): how cue frames are worked out.
- [Files](files.md): what is in a project, and what to commit.
- [Command line](cli.md): every `vo-studio` command.
- [Configuration](configuration.md): `vo-studio.config.ts` and environment variables.
- [Aligner](aligner.md): timing cues to the words as you spoke them.
- [Review](review.md): keeping your approved lines safe when you draft with an AI assistant.
- [Plugins](plugins.md): adding your own element types.
