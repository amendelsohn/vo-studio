# Aligner

The aligner listens to a take, compares it with the scene's script, and reports when each word was spoken. With that, every cue lands on its word as you said it. It is an optional part of VO Studio, and a heavy one, so this page starts with what you get without it.

## Without the aligner

Everything works. Only the precision of cue timing differs.

| You have | Cues land |
|---|---|
| no take | by the word clock: words spread evenly at the video's words per minute |
| a take, not aligned | spread evenly across the length of your recording |
| a take, aligned | on each word where you spoke it |

The middle row is often good enough to stage and review with. It drifts where your pace varies: a pause before a punchline, a list read quickly. If a cue has to hit a word within a few frames, you need alignment, or you can nudge single cues by hand with an offset (see [Timing](timing.md#offsets)).

Staging, renders, the storyboard and exports all run without the aligner.

## What it costs

- About 7.5 GB of disk for the Python environment, most of it PyTorch.
- About 2.2 GB more for the models, downloaded the first time each is used and kept in your home folder's caches (`~/.cache/huggingface`, `~/.cache/torch`, `~/nltk_data`).
- Python 3.12, which uv installs for you, and ffmpeg.
- A GPU helps but is not required. On the machine it was measured on, a 37-second take aligned in about 8 seconds with an NVIDIA GPU and about 9 on the CPU. The gap grows with length: a take over four minutes took 10 seconds on the GPU and 25 on the CPU.

The dependencies are pinned to PyTorch builds for CUDA 12.8. It has been run on Linux, with an NVIDIA GPU and on CPU. Other platforms are untested.

## Install

The aligner's code ships inside the VO Studio package, in its `aligner/` folder. Install its environment once with [uv](https://docs.astral.sh/uv/):

```sh
uv sync --project node_modules/vo-studio/aligner
```

Run that from your project folder. If you work from a checkout of VO Studio itself, the path is `aligner`.

The editor considers the aligner installed when `aligner/.venv/bin/python` exists in the package. Reload the editor page afterwards; the **Align** button in the Voiceover step is no longer greyed out.

Reinstalling the VO Studio package can remove `node_modules/vo-studio`, and the environment with it. If **Align** greys out after an update, run the command again. The downloaded models are kept elsewhere and are not fetched twice.

To keep the environment through reinstalls, copy the `aligner/` folder somewhere outside `node_modules`, install it there, and point `VO_STUDIO_ALIGNER` at it when you start the editor:

```sh
cp -r node_modules/vo-studio/aligner ~/vo-studio-aligner
uv sync --project ~/vo-studio-aligner
VO_STUDIO_ALIGNER=~/vo-studio-aligner npx vo-studio editor
```

The editor then looks for `align.py` and `.venv` in that folder.

## Using it in the editor

In the Voiceover step:

- **Align** runs the aligner on the take in use. It takes a few seconds and shows up in the Jobs list. An alignment cannot be cancelled.
- **Auto-align**, when ticked, aligns a take as soon as it goes into use.

Only the take in use is aligned. The result is saved beside the take, so switching back to a take you aligned before costs nothing.

When it finishes, the Timing panel says "Cues sit on the words as spoken in this take" and how much of the script matched. If the match is poor, the alignment is set aside and the panel says why; see [Timing](timing.md#when-an-alignment-is-not-used). Anything the aligner warned about, such as words it could not place, is listed there too.

The editor aligns as English unless the config names another language: `language: 'French'` in `vo-studio.config.ts`, as an English name or an ISO code. The languages are listed under [The standalone command](#the-standalone-command).

### How the editor runs it

For the curious, and for debugging: the editor's server writes the scene's spoken text to a temporary file and runs

```sh
uv run --frozen --project <aligner> python <aligner>/align.py \
  --audio public/vo/<video>/takes/<scene>.<time>.m4a --text <temp file> --out <the take's .words.json>
```

`<aligner>` is the package's `aligner/` folder, or the one `VO_STUDIO_ALIGNER` names. With a `language` in the config, `--language <language>` is added.

If the take is still the one in use when the job ends, the result is copied to `public/vo/<video>/<scene>.words.json` and the scene is timed from it.

## The standalone command

You can run the aligner on any recording whose text you have.

```sh
uv run --project node_modules/vo-studio/aligner python node_modules/vo-studio/aligner/align.py \
  --audio take.wav --text script.txt --out words.json
```

| Flag | Meaning |
|---|---|
| `--audio` | The recording. Anything ffmpeg can read. |
| `--text` | A UTF-8 text file of what was read. |
| `--out` | The JSON file to write. |
| `--engine` | `auto` (default), `qwen` or `whisperx`. |
| `--language` | English (default), Chinese, Cantonese, French, German, Italian, Japanese, Korean, Portuguese, Russian or Spanish, or the ISO code. |
| `--device` | `auto` (default), `cuda` or `cpu`. |

Progress goes to stderr. On success, one line goes to stdout:

```
aligned 90/90 words with qwen on cuda in 7.3 s -> words.json
```

Exit status is 0 on success, 1 on failure (with an `align: error:` line on stderr) and 2 for bad arguments.

### Output

```json
{
  "engine": "qwen",
  "duration": 36.82,
  "words": [
    { "word": "After", "start": 1.6, "end": 2.0 },
    { "word": "one", "start": 2.0, "end": 2.08 },
    { "word": "4", "start": 3.12, "end": 3.36 }
  ]
}
```

Times are seconds. There is one entry per script word that has something spoken in it, in script order, with punctuation trimmed from its edges. A word the engine could not time is left out, so the file can hold fewer words than the script.

VO Studio matches these words back to the script by content, not by position, so a missing or misheard word does not shift the cues after it. It can also read word timings from other tools, as long as the file holds a list of words with `start` and `end` times, in seconds or milliseconds.

### Engines

Two models do the work.

- `qwen` runs Qwen3-ForcedAligner-0.6B. Timestamps come in steps of 80 ms. It refuses recordings over five minutes, and its accuracy drops before that.
- `whisperx` runs WhisperX's alignment stage with a wav2vec2 model. It works in 20 ms frames and holds up on long recordings, but uses more GPU memory as they grow.

`auto` picks qwen for recordings up to two minutes and whisperx for longer ones. If the first engine fails, the other is tried. If the GPU runs out of memory, the same engine is tried again on the CPU.

On test recordings, the average error at a word's edge was about 20 to 40 ms with either engine on takes up to two minutes. A scene's take is usually well inside that.

### Numbers and symbols

For English, the script is turned into its spoken form before alignment, and each time is mapped back to the token it came from. `4` is timed even though the recording says "four". Digits, ordinals, percentages, simple currency, years, and the signs `=`, `+`, `×` and `&` are read this way. A number you read differently from the expected form ("a thousand" for `1,000`) misaligns only around that word. Other languages get no spelling out.

## Third-party models and packages

The aligner downloads and runs other people's work. None of it ships with VO Studio, and each part has its own licence,
which you accept by installing or downloading it:

- The Python packages `qwen-asr` and `whisperx`, and PyTorch with NVIDIA's CUDA libraries, installed by `uv sync`.
- The models they fetch on first use: Qwen3-ForcedAligner-0.6B, and the wav2vec2 alignment model WhisperX uses for
  the language you align.

Read each package's and each model card's licence before you use the aligner in commercial work.

## Limits

- The text has to be what was said. A forced aligner places every script word somewhere; it cannot tell you that you skipped a line. Where it has to squeeze several words into almost no time, it leaves them out and warns, and VO Studio then counts them as unmatched.
- Each alignment starts a fresh Python process: a few seconds of start-up before any work is done.
- The first GPU run on a machine spends extra time compiling, once.
- The two model packages pin exact versions of their dependencies. Upgrade them together, and test on a recording you know.
