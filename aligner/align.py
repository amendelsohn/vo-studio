#!/usr/bin/env python3
"""Word timestamps for a recorded VO clip whose script text is known.

    uv run --project aligner python aligner/align.py \
        --audio take.wav --text vo.txt --out words.json [--engine auto|qwen|whisperx]

Writes {"engine", "duration", "words": [{"word", "start", "end"}]} in seconds,
one entry per spoken script word found in the audio, in script order (words the
engine left untimed or squeezed to nothing are omitted). Progress goes to stderr; the
only line on stdout is the success line. Exit status is 0 on success, 1 on any
failure, 2 on bad arguments. See README.md.
"""

from __future__ import annotations

import argparse
import difflib
import gc
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unicodedata
import warnings
from pathlib import Path

SR = 16000
QWEN_MODEL = "Qwen/Qwen3-ForcedAligner-0.6B"
# The model card's limit. qwen-asr itself cuts ASR audio at 180 s before
# aligning, but plain forced alignment has no transcript per chunk to cut by.
QWEN_MAX_SECONDS = 300.0
# Past this, Qwen's timestamps drift (tested: clean to 120 s, one 0.4 s miss at
# 180 s, misses over 1 s at 260 s), so auto hands longer clips to WhisperX,
# which held 40 ms mean error out to 11 minutes.
QWEN_AUTO_SECONDS = 120.0

# Qwen3-ForcedAligner's languages, with the code WhisperX's align models use.
LANGUAGES = {
    "english": "en",
    "chinese": "zh",
    "cantonese": None,
    "french": "fr",
    "german": "de",
    "italian": "it",
    "japanese": "ja",
    "korean": "ko",
    "portuguese": "pt",
    "russian": "ru",
    "spanish": "es",
}


class AlignError(Exception):
    """A failure with a message fit for the user."""


def log(msg: str) -> None:
    print(f"align: {msg}", file=sys.stderr, flush=True)


# ---------------------------------------------------------------- text

ONES = (
    "zero one two three four five six seven eight nine ten eleven twelve thirteen "
    "fourteen fifteen sixteen seventeen eighteen nineteen"
).split()
TENS = "_ _ twenty thirty forty fifty sixty seventy eighty ninety".split()
SCALES = ((10**12, "trillion"), (10**9, "billion"), (10**6, "million"), (1000, "thousand"))
ORDINAL = {"one": "first", "two": "second", "three": "third", "five": "fifth", "eight": "eighth", "nine": "ninth", "twelve": "twelfth"}
# Whole tokens that are spoken as a word. Matches timings.mjs ("x" is "times").
SYMBOL_WORDS = {"=": "equals", "==": "equals", "+": "plus", "x": "times", "×": "times", "&": "and", "%": "percent"}
# Inside a token. A leading +/- before a digit is a sign, handled with the number.
INNER_SYMBOLS = {"=": " equals ", "×": " times ", "&": " and ", "@": " at "}
NUMBER = re.compile(
    r"(?P<sign>(?<![\w.])[+\-−])?(?P<cur>\$)?(?P<int>\d{1,3}(?:,\d{3})+(?!\d)|\d+)(?:\.(?P<frac>\d+))?(?P<suf>st|nd|rd|th|%)?",
    re.IGNORECASE,
)
# One aligner word: letters and digits in any script, inner apostrophes kept.
WORD = re.compile(r"[^\W_]+(?:'[^\W_]+)*")
# Trimmed off the ends of a script token to make the output "word".
EDGE_PUNCT = ".,;:!?…\"'“”‘’«»()[]{}<>—–-*_/\\"


def int_words(n: int) -> list[str]:
    if n < 20:
        return [ONES[n]]
    if n < 100:
        t, o = divmod(n, 10)
        return [TENS[t]] + ([ONES[o]] if o else [])
    if n < 1000:
        h, r = divmod(n, 100)
        return [ONES[h], "hundred"] + (int_words(r) if r else [])
    for value, name in SCALES:
        if n >= value:
            q, r = divmod(n, value)
            return int_words(q) + [name] + (int_words(r) if r else [])
    return [str(n)]


def year_words(n: int) -> list[str]:
    """1993 -> nineteen ninety three, 2026 -> twenty twenty six."""
    hi, lo = divmod(n, 100)
    return int_words(hi) + (["hundred"] if lo == 0 else ["oh", ONES[lo]] if lo < 10 else int_words(lo))


def ordinal(words: list[str]) -> list[str]:
    last = words[-1]
    if last in ORDINAL:
        last = ORDINAL[last]
    elif last.endswith("y"):
        last = last[:-1] + "ieth"
    else:
        last += "th"
    return words[:-1] + [last]


def number_words(m: re.Match) -> str:
    raw_int = m.group("int")
    n = int(raw_int.replace(",", ""))
    suf = (m.group("suf") or "").lower()
    if m.group("frac") is None and "," not in raw_int and len(raw_int) == 4 and not suf and (1100 <= n <= 1999 or 2010 <= n <= 2099):
        words = year_words(n)
    else:
        words = int_words(n)
    if m.group("frac") is not None:
        words += ["point"] + [ONES[int(d)] for d in m.group("frac")]
    if suf in ("st", "nd", "rd", "th"):
        words = ordinal(words)
    sign = m.group("sign")
    if sign == "+":
        words = ["plus"] + words
    elif sign in ("-", "−"):
        words = ["minus"] + words
    if m.group("cur"):
        words += ["dollar" if n == 1 and m.group("frac") is None else "dollars"]
    if suf == "%":
        words += ["percent"]
    return " " + " ".join(words) + " "


def spoken_words(token: str, english: bool) -> list[str]:
    """One script token -> the words the aligner is given for it (maybe none)."""
    t = unicodedata.normalize("NFKC", token)
    t = re.sub(r"[‘’ʼ`´]", "'", t)
    bare = t.strip(".,;:!?…\"“”«»()[]{}")
    if english:
        if bare.lower() in SYMBOL_WORDS:
            return [SYMBOL_WORDS[bare.lower()]]
        t = NUMBER.sub(number_words, t)
        for sym, spoken in INNER_SYMBOLS.items():
            t = t.replace(sym, spoken)
        t = re.sub(r"(?<=\w)\+(?=\w)", " plus ", t)
    return WORD.findall(t)


def display_word(token: str) -> str:
    stripped = token.strip(EDGE_PUNCT)
    sign = re.match(r"^[\"'“‘(\[]*([\-−])\d", token)  # keep the minus in "-1"
    if sign and stripped and stripped[0].isdigit():
        stripped = sign.group(1) + stripped
    return stripped or token


def split_script(text: str, english: bool) -> tuple[list[str], list[str], list[int]]:
    """Script -> (output words, aligner words, aligner word -> output word index).

    Tokens with nothing spoken in them (a bare dash) produce no output word.
    """
    out_words: list[str] = []
    align_words: list[str] = []
    owner: list[int] = []
    for token in text.split():
        spoken = spoken_words(token, english)
        if not spoken:
            continue
        out_words.append(display_word(token))
        for w in spoken:
            align_words.append(w)
            owner.append(len(out_words) - 1)
    return out_words, align_words, owner


def norm(s: str) -> str:
    return "".join(ch for ch in unicodedata.normalize("NFKC", s).lower() if ch.isalnum())


def map_items(align_words: list[str], items: list[tuple[str, float | None, float | None]]) -> list[tuple[float, float] | None]:
    """Engine items -> a (start, end) per aligner word, None where untimed.

    Engines echo the words they were given, so the usual case is one item per
    word. If an engine splits or merges words differently, match the two
    sequences by characters and give each word the span of the items its
    characters landed on.
    """
    if len(items) == len(align_words) and all(norm(a) == norm(t) for a, (t, _, _) in zip(align_words, items)):
        return [(s, e) if s is not None and e is not None else None for _, s, e in items]

    target, t_owner = [], []
    for i, w in enumerate(align_words):
        for ch in norm(w):
            target.append(ch)
            t_owner.append(i)
    got, g_owner = [], []
    for j, (t, _, _) in enumerate(items):
        for ch in norm(t):
            got.append(ch)
            g_owner.append(j)
    hits: dict[int, list[int]] = {}
    matched_chars = [0] * len(align_words)
    sm = difflib.SequenceMatcher(None, target, got, autojunk=False)
    for a, b, size in sm.get_matching_blocks():
        for k in range(size):
            w, j = t_owner[a + k], g_owner[b + k]
            matched_chars[w] += 1
            hits.setdefault(w, [])
            if j not in hits[w]:
                hits[w].append(j)
    spans: list[tuple[float, float] | None] = []
    for i, w in enumerate(align_words):
        js = [j for j in hits.get(i, []) if items[j][1] is not None and items[j][2] is not None]
        if not js or matched_chars[i] * 2 < len(norm(w)):
            spans.append(None)
            continue
        spans.append((min(items[j][1] for j in js), max(items[j][2] for j in js)))
    return spans


def build_words(out_words, owner, spans, duration):
    """Aligner spans -> output words with start/end, monotonic, inside the clip."""
    per: dict[int, list[tuple[float, float]]] = {}
    for i, span in enumerate(spans):
        if span is not None:
            per.setdefault(owner[i], []).append(span)
    words, untimed = [], []
    prev_start = 0.0
    for k, word in enumerate(out_words):
        if k not in per:
            untimed.append(word)
            continue
        start = min(s for s, _ in per[k])
        end = max(e for _, e in per[k])
        start = min(max(start, prev_start, 0.0), duration)
        end = min(max(end, start), duration)
        prev_start = start
        words.append({"word": word, "start": round(start, 3), "end": round(end, 3)})
    return words, untimed


def squeezed_runs(words, min_len=3, short=0.035):
    """Runs of 3+ words crushed to near-zero length, back to back.

    That is what an aligner does with script words it cannot find in the audio
    (an unrecorded line, an ad-lib, the wrong take). Good alignments in testing
    had none.
    """
    runs, cur = [], []
    for w in words:
        if w["end"] - w["start"] < short and (not cur or w["start"] - cur[-1]["end"] < short):
            cur.append(w)
            continue
        if len(cur) >= min_len:
            runs.append(cur)
        cur = [w] if w["end"] - w["start"] < short else []
    if len(cur) >= min_len:
        runs.append(cur)
    return runs


def drop_squeezed(words):
    """Words without the squeezed runs, and the runs.

    A squeezed word was not found in the audio, so it is left out like an
    untimed one: a reader matching the output against the script then counts
    it as unmatched, instead of seeing every script word and a 100% match.
    """
    runs = squeezed_runs(words)
    gone = {id(w) for run in runs for w in run}
    return [w for w in words if id(w) not in gone], runs


# --------------------------------------------------------------- audio

def transcode(src: Path, dst: Path) -> None:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise AlignError("ffmpeg not found on PATH")
    cmd = [ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", str(src), "-vn", "-ac", "1", "-ar", str(SR), "-c:a", "pcm_s16le", str(dst)]
    proc = subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if proc.returncode != 0 or not dst.exists():
        detail = (proc.stderr or "").strip().splitlines()
        raise AlignError(f"ffmpeg could not read {src}: {detail[-1] if detail else f'exit {proc.returncode}'}")


def load_wav(path: Path):
    import numpy as np
    import soundfile as sf

    wav, sr = sf.read(str(path), dtype="float32", always_2d=False)
    if sr != SR:
        raise AlignError(f"transcoded audio is {sr} Hz, expected {SR}")
    if wav.ndim > 1:
        wav = wav.mean(axis=1).astype(np.float32)
    if wav.size == 0:
        raise AlignError("the audio has no samples")
    return np.ascontiguousarray(wav)


# ------------------------------------------------------------- engines

def pick_device(requested: str) -> str:
    import torch

    if requested == "cpu":
        return "cpu"
    if torch.cuda.is_available():
        return "cuda:0"
    if requested == "cuda":
        raise AlignError("--device cuda: CUDA is not available to torch")
    log("CUDA not available, running on CPU")
    return "cpu"


def free_gpu() -> None:
    gc.collect()
    try:
        import torch

        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except Exception:
        pass


def run_qwen(wav, align_words, language, device):
    duration = len(wav) / SR
    if duration > QWEN_MAX_SECONDS:
        raise AlignError(f"clip is {duration:.1f} s; Qwen3-ForcedAligner takes at most {QWEN_MAX_SECONDS:.0f} s")
    if duration > QWEN_AUTO_SECONDS:
        log(f"warning: Qwen timestamps get less reliable past {QWEN_AUTO_SECONDS:.0f} s; consider --engine whisperx or a shorter clip")
    import torch

    with warnings.catch_warnings():
        warnings.simplefilter("ignore", SyntaxWarning)  # nagisa, on first import
        from qwen_asr import Qwen3ForcedAligner

    dtype = torch.bfloat16 if device.startswith("cuda") else torch.float32
    log(f"loading {QWEN_MODEL} on {device} (first run downloads about 1.8 GB)")
    t0 = time.monotonic()
    model = Qwen3ForcedAligner.from_pretrained(QWEN_MODEL, dtype=dtype, device_map=device)
    log(f"model loaded in {time.monotonic() - t0:.1f} s; aligning {len(align_words)} words to {duration:.2f} s of audio")
    try:
        t0 = time.monotonic()
        result = model.align(audio=(wav, SR), text=" ".join(align_words), language=language.capitalize())
        log(f"aligned in {time.monotonic() - t0:.2f} s")
        return [(it.text, float(it.start_time), float(it.end_time)) for it in result[0]]
    finally:
        del model
        free_gpu()


def run_whisperx(wav, align_words, language, device):
    code = LANGUAGES.get(language)
    if code is None:
        raise AlignError(f"WhisperX has no default align model for {language}")
    import whisperx

    log(f"loading WhisperX align model for '{code}' on {device} (first run downloads it)")
    t0 = time.monotonic()
    model, meta = whisperx.load_align_model(language_code=code, device=device)
    log(f"model loaded in {time.monotonic() - t0:.1f} s; aligning {len(align_words)} words to {len(wav) / SR:.2f} s of audio")
    try:
        t0 = time.monotonic()
        segments = [{"text": " ".join(align_words), "start": 0.0, "end": len(wav) / SR}]
        result = whisperx.align(segments, model, meta, wav, device, return_char_alignments=False)
        log(f"aligned in {time.monotonic() - t0:.2f} s")
        return [(w.get("word", ""), w.get("start"), w.get("end")) for w in result.get("word_segments", [])]
    finally:
        del model
        free_gpu()


ENGINES = {"qwen": run_qwen, "whisperx": run_whisperx}


# ----------------------------------------------------------------- main

def parse_args(argv):
    p = argparse.ArgumentParser(description="Per-word timestamps for a VO recording whose script text is known.")
    p.add_argument("--audio", required=True, type=Path, help="recording, any format ffmpeg reads")
    p.add_argument("--text", required=True, type=Path, help="the script text that was read, UTF-8")
    p.add_argument("--out", required=True, type=Path, help="words JSON to write")
    p.add_argument("--engine", default="auto", choices=["auto", "qwen", "whisperx"], help="auto tries qwen, then whisperx (default auto)")
    p.add_argument("--language", default="English", help="language name, e.g. English (default English)")
    p.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu"], help="default auto: CUDA if available")
    return p.parse_args(argv)


def resolve_language(name: str) -> str:
    key = name.strip().lower()
    if key in LANGUAGES:
        return key
    for lang, code in LANGUAGES.items():
        if code and key == code:
            return lang
    raise AlignError(f"--language {name}: not one of {', '.join(n.capitalize() for n in LANGUAGES)}")


def write_json(path: Path, engine: str, duration: float, words: list[dict]) -> None:
    # One word per line, so a re-run diffs as the words that moved.
    body = ",\n".join(f"    {json.dumps(w, ensure_ascii=False)}" for w in words)
    text = f'{{\n  "engine": {json.dumps(engine)},\n  "duration": {round(duration, 3)},\n  "words": [\n{body}\n  ]\n}}\n'
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def run(args) -> str:
    started = time.monotonic()
    if not args.audio.is_file():
        raise AlignError(f"--audio {args.audio}: no such file")
    if not args.text.is_file():
        raise AlignError(f"--text {args.text}: no such file")
    language = resolve_language(args.language)
    try:
        args.out.parent.mkdir(parents=True, exist_ok=True)
    except OSError as e:
        raise AlignError(f"--out {args.out}: cannot create its folder ({e.strerror})")
    if not os.access(args.out.parent, os.W_OK):
        raise AlignError(f"--out {args.out}: folder is not writable")
    try:
        script = args.text.read_text(encoding="utf-8-sig")
    except UnicodeDecodeError as e:
        raise AlignError(f"--text {args.text}: not UTF-8 ({e})")
    out_words, align_words, owner = split_script(script, english=language == "english")
    if not align_words:
        raise AlignError(f"--text {args.text}: no words to align")

    with tempfile.TemporaryDirectory(prefix="vo-studio-align-") as tmp:
        wav_path = Path(tmp) / "audio.wav"
        log(f"transcoding {args.audio} to 16 kHz mono")
        transcode(args.audio, wav_path)
        wav = load_wav(wav_path)
    duration = len(wav) / SR
    log(f"{duration:.2f} s of audio, {len(out_words)} script words ({len(align_words)} spoken)")

    device = pick_device(args.device)
    if args.engine != "auto":
        order = [args.engine]
    elif duration > QWEN_AUTO_SECONDS:
        log(f"clip is over {QWEN_AUTO_SECONDS:.0f} s, so auto uses WhisperX first")
        order = ["whisperx", "qwen"]
    else:
        order = ["qwen", "whisperx"]
    failures = []
    for name in order:
        items, used = None, device
        for used in [device, "cpu"] if device != "cpu" else [device]:
            try:
                items = ENGINES[name](wav, align_words, language, used)
                if not items:
                    raise AlignError("the engine returned no words")
                break
            except Exception as e:  # noqa: BLE001 - any engine failure falls through to the next
                items = None
                msg = str(e).strip().splitlines()[0] if str(e).strip() else type(e).__name__
                free_gpu()
                if used != "cpu" and "out of memory" in msg.lower():
                    log(f"{name} ran out of GPU memory, retrying on CPU")
                    continue
                failures.append(f"{name}: {msg}")
                log(f"{name} failed: {type(e).__name__}: {msg}")
                break
        if items is None:
            continue
        spans = map_items(align_words, items)
        words, untimed = build_words(out_words, owner, spans, duration)
        if not words:
            failures.append(f"{name}: no script word got a timestamp")
            log(failures[-1])
            continue
        if untimed:
            shown = ", ".join(untimed[:8]) + (" ..." if len(untimed) > 8 else "")
            log(f"warning: {len(untimed)} word(s) left untimed and omitted: {shown}")
        words, runs = drop_squeezed(words)
        for run in runs:
            text = " ".join(w["word"] for w in run)
            text = text if len(text) <= 60 else text[:57] + "..."
            log(f"warning: {len(run)} words squeezed into {run[-1]['end'] - run[0]['start']:.2f} s at {run[0]['start']:.2f} s "
                f"(\"{text}\") and omitted; the recording may not match the script there")
        if not words:
            # Not an engine failure: the recording doesn't hold the script, and another engine would only hide that.
            raise AlignError("none of the script was found in the recording (every word was squeezed to nothing)")
        write_json(args.out, name, duration, words)
        return f"aligned {len(words)}/{len(out_words)} words with {name} on {used.split(':')[0]} in {time.monotonic() - started:.1f} s -> {args.out}"
    raise AlignError("every engine failed: " + "; ".join(failures))


def main(argv=None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    # Libraries print to stdout (including from C code). Point fd 1 at stderr
    # for the whole run and keep the real stdout for the success line.
    sys.stdout.flush()
    real_stdout = os.dup(1)
    os.dup2(2, 1)
    os.environ.setdefault("TRANSFORMERS_VERBOSITY", "error")
    os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
    try:
        line = run(args)
    except AlignError as e:
        log(f"error: {e}")
        return 1
    except KeyboardInterrupt:
        log("interrupted")
        return 1
    except Exception as e:  # noqa: BLE001
        log(f"error: {type(e).__name__}: {e}")
        return 1
    finally:
        sys.stdout.flush()
    os.write(real_stdout, (line + "\n").encode())
    return 0


if __name__ == "__main__":
    sys.exit(main())
