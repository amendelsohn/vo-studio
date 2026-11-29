"""Tests for align.py that need no models: python3 -m unittest aligner/test_align.py"""

import json
import shutil
import sys
import tempfile
import unittest
from argparse import Namespace
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).parent))
import align  # noqa: E402

SCRIPT = "We spent two hours and got four pages plus the notes we pulled out of them."


def fake_engine(said: int, duration: float):
    """An engine that finds the first `said` words and squeezes the rest onto the clip's end, as qwen does."""

    def run(wav, align_words, language, device):
        items = []
        for i, w in enumerate(align_words):
            items.append((w, 0.1 + i * 0.4, 0.4 + i * 0.4) if i < said else (w, duration, duration))
        return items

    return run


class Run(unittest.TestCase):
    def align(self, said: int, duration: float = 1.2):
        tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp)
        (tmp / "vo.txt").write_text(SCRIPT, encoding="utf-8")
        (tmp / "take.m4a").write_bytes(b"x")
        args = Namespace(audio=tmp / "take.m4a", text=tmp / "vo.txt", out=tmp / "words.json", engine="qwen", language="English", device="cpu")
        with (
            mock.patch.object(align, "transcode", lambda src, dst: None),
            mock.patch.object(align, "load_wav", lambda path: [0.0] * int(align.SR * duration)),
            mock.patch.object(align, "pick_device", lambda requested: "cpu"),
            mock.patch.dict(align.ENGINES, {"qwen": fake_engine(said, duration)}),
        ):
            line = align.run(args)
        return line, json.loads(args.out.read_text(encoding="utf-8"))

    def test_squeezed_words_are_omitted(self):
        line, out = self.align(said=2)
        self.assertEqual([w["word"] for w in out["words"]], ["We", "spent"])
        self.assertIn("aligned 2/16 words", line)

    def test_a_full_take_keeps_every_word(self):
        line, out = self.align(said=99, duration=8.0)
        self.assertEqual(len(out["words"]), len(SCRIPT.split()))

    def test_nothing_found_fails(self):
        with self.assertRaises(align.AlignError):
            self.align(said=0)


class DropSqueezed(unittest.TestCase):
    def test_two_short_words_stay(self):
        words = [{"word": "a", "start": 0.0, "end": 0.3}, {"word": "b", "start": 0.3, "end": 0.3}, {"word": "c", "start": 0.3, "end": 0.3}]
        kept, runs = align.drop_squeezed(words)
        self.assertEqual(kept, words)
        self.assertEqual(runs, [])

    def test_a_run_in_the_middle_goes(self):
        words = [{"word": "a", "start": 0.0, "end": 0.3}] + [{"word": w, "start": 0.3, "end": 0.3} for w in "bcd"] + [{"word": "e", "start": 0.4, "end": 0.8}]
        kept, runs = align.drop_squeezed(words)
        self.assertEqual([w["word"] for w in kept], ["a", "e"])
        self.assertEqual(len(runs), 1)


if __name__ == "__main__":
    unittest.main()
