# Roadmap

What is planned, roughly in order, and what is deliberately left out of the core. The list comes from the
[simulated focus group](research/focus-group.md) (eight AI personas, not real users) and from splitting the original tool into a core and a plugin.

## Next

**One long recording, split across scenes.** People who record a whole script in one session should not have to cut it
up. The aligner already handles long audio. The editor's take model is one file per scene, so this needs a take that
spans scenes and an alignment that is divided between them.

**Layered export.** ProRes with alpha, the voice and the music as separate stems, and one file per scene, for people who
finish in Premiere or Resolve. Remotion can render these. The chunk cache in `scripts/lib/chunks.ts` assumes one codec.

**Layouts for other frame shapes.** A video has its own width and height, and the editor and the renders follow it.
The starter layouts are drawn for 1920 by 1080, and a layout does not reflow when it is placed in a taller frame.

**A lighter aligner.** The current one is a Python environment of several gigabytes, and its lockfile pins PyTorch
builds for CUDA (it runs on a CPU too; macOS needs the pins removed). A smaller default (a WebAssembly or ONNX
wav2vec2 model run from Node) with the large one as an option would remove the biggest install step.

**A second language on the same staging.** A translated script that shares the original's cue ids, with takes keyed by
language. The staging file would not change.

**Burned-in captions and word highlighting.** The exporters write SRT and VTT. Drawing the same captions in the render,
with the current word lit, is an element type the core should own.

## Later

**A packaged app.** Three of the eight personas in the simulated focus group would not open a terminal. Packaging means bundling
Node, ffmpeg, a browser for renders and the aligner, which is a project of its own.

**Review without git.** Review mode reads authorship from git blame and commit trailers. Comments and approvals from
someone who does not use git need another store.

**A plugin catalogue.** Plugins are npm packages or files in the project today. A list people can browse, and
`vo-studio plugin add <name>`, come after there is more than one plugin to list.

## Left to plugins

These came up often and do not belong in the core, because each one is a subject's vocabulary:

- Charts from data (line, bar, candlestick), with reveals on cues. The starter's `barchart.tsx` is the seed of one.
- Typeset equations revealed term by term.
- Code blocks with line focus and diffs, and terminal sessions.
- Game boards: chess from PGN, card games.
- Maps and timelines.
- Asset sources with licence and credit filled in (Wikimedia Commons, stock libraries).
- Importers from other writing tools (Google Docs, Notion).

If you write one, the plugin guide is [plugins.md](plugins.md). If the plugin interface cannot express what you need,
open an issue with the element you are trying to build: gaps in the interface are the most useful bug reports this
project can get right now.

## Not planned

- A general-purpose timeline. VO Studio times things to words. If a video has no narration, another tool fits better.
- A hosted service. Everything runs locally and your files stay in your folder.
