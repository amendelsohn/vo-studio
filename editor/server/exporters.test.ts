// What the core's exporters make of a video: captions grouped from its words, as SRT and WebVTT, its chapters, a
// transcript and its timings; and the data they are given, read from a scratch project.
// Run: node scripts/test.mjs editor/server/exporters
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import type { ExportInput } from '../../src/plugin/server';
import { installProject } from '../../src/plugin/registry';
import { scratchDir } from './test-scratch';

// The project the server reads is the one VO_STUDIO_PROJECT names when its paths are first imported: set here, before.
const SCRATCH = scratchDir('exporters');
const ROOT = SCRATCH.dir;
process.env.VO_STUDIO_PROJECT = ROOT;
after(() => SCRATCH.remove());
const { CORE_EXPORTERS, captionsOf, exportInput, toChapters, toSrt, toVtt } = await import('./exporters');
const { loadLesson } = await import('./lessons');
const { writeJson } = await import('./paths');

type Scene = ExportInput['scenes'][number];
/** Words said one after another from frame `at`, each `each` frames long; a number in the list is a pause of that many frames. */
const said = (parts: (string | number)[], at = 0, each = 10): Scene['words'] => {
  const out: Scene['words'] = [];
  let f = at;
  for (const p of parts) {
    if (typeof p === 'number') f += p;
    else for (const text of p.split(' ')) out.push({ text, from: f, to: (f += each) });
  }
  return out;
};
const scene = (words: Scene['words'], more: Partial<Scene> = {}): Scene => ({ id: 's', title: 'S1 · One', start: 0, frames: 3000, text: words.map((w) => w.text).join(' '), words, cues: {}, elements: [], ...more });
const video = (...scenes: Scene[]): ExportInput => ({ id: 'T1', title: 'Test Video', fps: 30, scenes });
const texts = (input: ExportInput) => captionsOf(input).map((c) => c.text);

describe('captions, grouped from the words', () => {
  test('a caption holds 84 characters at the most: the word that would take it past starts the next', () => {
    // Seventeen four-letter words and the spaces between are 84 characters exactly.
    const caps = texts(video(scene(said([Array(40).fill('word').join(' ')]))));
    assert.deepEqual(caps.map((c) => c.split(' ').length), [17, 17, 6]);
    assert.ok(caps.every((c) => c.length <= 84));
    assert.equal(caps[0].length, 84);
  });

  test('a pause of more than 20 frames in the voice starts a new caption; one of 20 does not', () => {
    assert.deepEqual(texts(video(scene(said(['one two', 20, 'three four', 21, 'five six'])))), ['one two three four', 'five six']);
  });

  test('a sentence that has run a while ends its caption, so the next opens on a capital; short ones stay together', () => {
    const long = 'This sentence runs on for a while.';
    assert.ok(long.length > 28);
    assert.deepEqual(texts(video(scene(said([`${long} And then the next one starts here`])))), [long, 'And then the next one starts here']);
    // Under a third of a caption, a sentence's end closes nothing.
    assert.deepEqual(texts(video(scene(said(['Yes. No. Maybe so.'])))), ['Yes. No. Maybe so.']);
    // A question, an exclamation, and an end inside a quote or a bracket count as one.
    for (const end of ['why?', 'now!', 'done."', "done.'", 'done.)', 'done!]']) {
      const first = `A sentence long enough to close, ${end}`;
      assert.deepEqual(texts(video(scene(said([`${first} More words`])))), [first, 'More words'], end);
    }
    // A full stop inside a word (a decimal) ends nothing.
    assert.deepEqual(texts(video(scene(said(['It costs about 3.5 or so, which is this much'])))), ['It costs about 3.5 or so, which is this much']);
  });

  test('each is on screen from its first word to its last, in seconds of the stitched video', () => {
    const caps = captionsOf(video(scene(said(['one two', 30, 'three']), { start: 0 }), scene(said(['four five'], 15), { id: 't', start: 300 })));
    assert.deepEqual(caps, [
      { from: 0, to: 20 / 30, text: 'one two' },
      { from: 50 / 30, to: 60 / 30, text: 'three' },
      { from: 315 / 30, to: 335 / 30, text: 'four five' },
    ]);
  });

  test('a caption never spans two scenes, however close they are', () => {
    assert.deepEqual(texts(video(scene(said(['one two'])), scene(said(['three four']), { id: 't', start: 20 }))), ['one two', 'three four']);
  });

  test('none runs under the next: one that would is cut where the next begins', () => {
    // The first scene's last word is still held when the second scene, under the seam, says its first.
    const caps = captionsOf(video(scene(said(['one two'], 80)), scene(said(['three four'], 0), { id: 't', start: 90 })));
    assert.deepEqual(caps.map((c) => [c.from, c.to]), [[80 / 30, 90 / 30], [90 / 30, 110 / 30]]);
    for (let i = 0; i + 1 < caps.length; i++) assert.ok(caps[i].to <= caps[i + 1].from);
  });

  test('a scene with no words has none', () => {
    assert.deepEqual(captionsOf(video(scene([]))), []);
    assert.equal(toSrt([]), '');
    assert.equal(toVtt([]), 'WEBVTT\n\n');
  });
});

describe('SRT and WebVTT', () => {
  const caps = [
    { from: 0, to: 1.5, text: 'Short.' },
    { from: 61.0334, to: 62, text: 'Second.' },
    { from: 3723.5, to: 3725.25, text: 'Past the hour.' },
  ];
  test('SRT numbers each caption from 1, with times as HH:MM:SS,mmm and a blank line between', () => {
    assert.equal(
      toSrt(caps),
      ['1\n00:00:00,000 --> 00:00:01,500\nShort.\n', '2\n00:01:01,033 --> 00:01:02,000\nSecond.\n', '3\n01:02:03,500 --> 01:02:05,250\nPast the hour.\n'].join('\n'),
    );
  });
  test('WebVTT opens with its header, has no numbers, and writes the milliseconds after a full stop', () => {
    assert.equal(
      toVtt(caps),
      `WEBVTT\n\n${['00:00:00.000 --> 00:00:01.500\nShort.\n', '00:01:01.033 --> 00:01:02.000\nSecond.\n', '01:02:03.500 --> 01:02:05.250\nPast the hour.\n'].join('\n')}`,
    );
  });
  test("words that read as markup stay words: WebVTT escapes them, SRT (which has no escapes) swaps < and > for ‹ and ›", () => {
    const text = 'If a < b & c > d, x --> y.';
    assert.ok(toVtt([{ from: 0, to: 1, text }]).endsWith('\nIf a &lt; b &amp; c &gt; d, x --&gt; y.\n'));
    assert.ok(toSrt([{ from: 0, to: 1, text }]).endsWith('\nIf a ‹ b & c › d, x --› y.\n'));
  });
  test('a time is rounded to the millisecond, and never below zero', () => {
    assert.match(toSrt([{ from: -0.2, to: 0.9996, text: 'x' }]), /^1\n00:00:00,000 --> 00:00:01,000\n/);
    // A frame at 30 a second.
    assert.match(toVtt([{ from: 1 / 30, to: 2 / 30, text: 'x' }]), /\n00:00:00\.033 --> 00:00:00\.067\n/);
  });

  describe('a caption on two lines', () => {
    const lines = (text: string) => toSrt([{ from: 0, to: 1, text }]).split('\n').slice(2, -1);
    test('up to half a caption long it stays on one', () => {
      const one = 'Exactly forty-two characters on this line.';
      assert.equal(one.length, 42);
      assert.deepEqual(lines(one), [one]);
    });
    test('longer, it breaks at the space nearest its middle, in both formats', () => {
      const text = 'The quick brown fox jumps over the lazy dog and runs away fast';
      assert.deepEqual(lines(text), ['The quick brown fox jumps over', 'the lazy dog and runs away fast']);
      assert.ok(toVtt([{ from: 0, to: 1, text }]).includes('The quick brown fox jumps over\nthe lazy dog and runs away fast\n'));
      // Never more than two lines, and no word is cut.
      const long = Array(17).fill('word').join(' ');
      assert.deepEqual(lines(long), [Array(9).fill('word').join(' '), Array(8).fill('word').join(' ')]);
    });
    test('one long word with no space to break at stays whole', () => {
      const word = 'x'.repeat(60);
      assert.deepEqual(lines(word), [word]);
    });
  });
});

describe('chapters', () => {
  test('a line per scene the video plays: the minute and second it starts on, then its title', () => {
    const input = video(
      scene([], { title: 'S1 · Opening', start: 0 }),
      scene([], { id: 'b', title: 'S2 · Middle', start: 30 * 59 + 29 }),
      scene([], { id: 'c', title: 'S3 · A minute in', start: 30 * 61 }),
      scene([], { id: 'd', title: 'S4 · Past the hour', start: 30 * (75 * 60 + 7) }),
    );
    assert.equal(toChapters(input), ['0:00 S1 · Opening', '0:59 S2 · Middle', '1:01 S3 · A minute in', '75:07 S4 · Past the hour'].join('\n'));
  });
  test('by the frame rate of the video', () => {
    assert.equal(toChapters({ ...video(scene([], { start: 0 }), scene([], { id: 'b', title: 'S2', start: 600 })), fps: 60 }), '0:00 S1 · One\n0:10 S2');
  });
  test('the first is at 0:00 though something plays before it (a cold open): a site ignores a list that starts later', () => {
    assert.equal(toChapters(video(scene([], { start: 120 }), scene([], { id: 'b', title: 'S2', start: 600 }))), '0:00 S1 · One\n0:20 S2');
  });
});

describe("the core's exporters", () => {
  const input = video(scene(said(['Hello there.']), { title: 'S1 · Opening' }), scene(said(['And goodbye.']), { id: 't', title: 'S2 · Close', start: 90 }));
  const paths = { root: ROOT, public: join(ROOT, 'public'), content: join(ROOT, 'content'), scripts: join(ROOT, 'scripts'), out: join(ROOT, 'out'), cache: join(ROOT, '.cache'), cwd: ROOT };
  const run = async (id: string) => {
    const out = join(ROOT, 'out/export', id);
    mkdirSync(out, { recursive: true });
    const exp = CORE_EXPORTERS.find((e) => e.id === id)!;
    const files = await exp.run(input, out, paths);
    return files.map((f) => ({ name: f.slice(out.length + 1), text: readFileSync(f, 'utf8') }));
  };
  test('are subtitles in two formats, a transcript with chapters, and the timings', () => {
    assert.deepEqual(CORE_EXPORTERS.map((e) => e.id), ['subtitles.srt', 'subtitles.vtt', 'transcript', 'timing.json']);
    assert.ok(CORE_EXPORTERS.every((e) => e.label));
  });
  test('each writes its files under the folder it is given, named for the video, and says which', async () => {
    assert.deepEqual(await run('subtitles.srt'), [{ name: 'T1.srt', text: toSrt(captionsOf(input)) }]);
    assert.deepEqual(await run('subtitles.vtt'), [{ name: 'T1.vtt', text: toVtt(captionsOf(input)) }]);
    assert.deepEqual(await run('transcript'), [
      { name: 'T1.transcript.txt', text: 'S1 · Opening\n\nHello there.\n\nS2 · Close\n\nAnd goodbye.\n' },
      { name: 'T1.chapters.txt', text: '0:00 S1 · Opening\n0:03 S2 · Close\n' },
    ]);
    const [timing] = await run('timing.json');
    assert.equal(timing.name, 'T1.timing.json');
    assert.deepEqual(JSON.parse(timing.text), input);
    assert.ok(timing.text.endsWith('\n'));
  });
});

describe('what an exporter is given, read from the project', () => {
  const write = (rel: string, text: string) => {
    mkdirSync(dirname(join(ROOT, rel)), { recursive: true });
    writeFileSync(join(ROOT, rel), text);
  };
  write(
    'scripts/T2 Export Me.md',
    [
      '# T2 Export Me',
      '## S1 · Opening %%scene:opening%%\n\n> A note that is not spoken.\n\n[NEW VO: not approved] Hello %%cue:wave%%there, and %%a comment%%welcome.',
      '## S2 · Left out %%scene:skipped%%\n\nNobody hears this.',
      '## S3 · Close %%scene:close%%\n\nThat is all. Goodbye.',
    ].join('\n\n') + '\n',
  );

  test('the scenes the video plays, in order, each where it starts in the stitched video; a scene left out and a coded clip are not among them', () => {
    installProject({ plugins: [{ name: 'test', clips: [{ id: 'test.outro', label: 'Outro', component: () => null, durationInFrames: 90 }] }] });
    const { lesson } = loadLesson('T2');
    lesson.video.exclude = ['skipped'];
    lesson.video.outro = 'test.outro';
    writeJson(join(ROOT, 'content/videos/T2.json'), lesson);
    const input = exportInput('T2');
    assert.deepEqual([input.id, input.title, input.fps], ['T2', 'Export Me', 30]);
    assert.deepEqual(input.scenes.map((s) => [s.id, s.title]), [['opening', 'S1 · Opening'], ['close', 'S3 · Close']]);
    const [a, b] = input.scenes;
    // The second starts under the seam into it: the default dip of 24 frames.
    assert.deepEqual([a.start, b.start], [0, a.frames - 24]);
    assert.equal(a.audio, undefined);
  });

  test('the words as spoken, cues, comments, notes and the NEW VO tag out, each with the frames it is said over', () => {
    const [a, b] = exportInput('T2').scenes;
    assert.equal(a.text, 'Hello there, and welcome.');
    assert.deepEqual(a.words.map((w) => w.text), ['Hello', 'there,', 'and', 'welcome.']);
    assert.equal(b.text, 'That is all. Goodbye.');
    for (const sc of [a, b]) {
      sc.words.forEach((w, i) => {
        assert.ok(w.to > w.from, `${w.text} lasts a frame at least`);
        if (sc.words[i + 1]) assert.ok(w.to <= sc.words[i + 1].from, `${w.text} ends by the next word`);
      });
      // The last word ends before the scene's held tail.
      assert.ok(sc.words.at(-1)!.to <= sc.frames - 30);
    }
    // The cue lands on the word after it.
    assert.deepEqual(a.cues, { wave: a.words[1].from });
  });

  test('a word followed by a long silence is held a second and a half at the most', () => {
    const { lesson } = loadLesson('T2');
    // Twenty words a minute: three seconds from one word to the next.
    lesson.wpm = 20;
    writeJson(join(ROOT, 'content/videos/T2.json'), lesson);
    const [a] = exportInput('T2').scenes;
    assert.ok(a.words[1].from - a.words[0].from > 45);
    assert.deepEqual(a.words.slice(0, 3).map((w) => w.to - w.from), [45, 45, 45]);
    // So its captions break at each pause.
    assert.deepEqual(captionsOf(exportInput('T2')).map((c) => c.text).slice(0, 4), ['Hello', 'there,', 'and', 'welcome.']);
  });

  test('a video with no script is refused by name', () => {
    assert.throws(() => exportInput('nope'), /no video nope/);
    assert.ok(!existsSync(join(ROOT, 'content/videos/nope.json')));
  });
});
