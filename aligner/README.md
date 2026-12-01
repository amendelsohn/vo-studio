# aligner

Per-word timestamps for a recorded voiceover whose script text is known (forced alignment). The VO Studio editor runs it on a scene's take so that every cue lands on its word as spoken.

The full guide, including what works without it and how the editor uses it, is in [docs/aligner.md](../docs/aligner.md).

## Setup

```sh
npx vo-studio aligner install
```

From a checkout of VO Studio, run `node bin/vo-studio.mjs aligner install`. Either makes an environment in `~/.cache/vo-studio/aligner` with Python 3.12, PyTorch 2.8 (CUDA 12.8 builds; CPU builds on macOS), qwen-asr and whisperx. The environment is about 7.5 GB. Models, about 2.2 GB, download on first use into your home folder's caches.

On a Mac it needs Apple silicon; see [docs/aligner.md](../docs/aligner.md#on-macos).

## Usage

```sh
UV_PROJECT_ENVIRONMENT=~/.cache/vo-studio/aligner uv run --frozen --project aligner python aligner/align.py \
  --audio take.wav --text vo.txt --out words.json \
  [--engine auto|qwen|whisperx] [--language English] [--device auto|cuda|cpu]
```

- `--audio`: anything ffmpeg can read.
- `--text`: UTF-8 text of what was read.
- `--out`: the words JSON. Its folder is created if missing.

On success the only line on stdout is

```
aligned 90/90 words with qwen on cuda in 7.3 s -> words.json
```

Exit status is 0 on success, 1 on any failure (with an `align: error: ...` line on stderr), 2 on bad arguments.

## Output

```json
{
  "engine": "qwen",
  "duration": 36.82,
  "words": [
    { "word": "After", "start": 1.6, "end": 2.0 },
    { "word": "one", "start": 2.0, "end": 2.08 }
  ]
}
```

Times are seconds, one entry per spoken script word, in script order.

## Tests

The tests need no models and no environment:

```sh
python3 -m unittest aligner/test_align.py
```
