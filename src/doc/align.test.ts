// Reading aligner output: seconds or milliseconds; matching it to the script; when a take's alignment is used.
// Run: node scripts/test.mjs src/doc/align
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { alignSequences, alignVO, readTranscript, unitsOf, type TranscriptWord } from './align';
import { computeTiming, MAX_EXTRA } from './timing';
import { voTokens } from './vo';

// A three-word scene with a long think-pause before the answer, as the aligner writes it.
const take = { engine: 'qwen', duration: 33, words: [{ word: 'Pause', start: 0.4, end: 0.9 }, { word: 'now', start: 0.9, end: 1.2 }, { word: 'Answer', start: 31.1, end: 31.8 }] };
const inMs = (x: typeof take.words) => x.map((w) => ({ ...w, start: w.start * 1000, end: w.end * 1000 }));
const starts = (raw: unknown) => readTranscript(raw).map((w) => w.start);

describe('readTranscript units', () => {
  test("the aligner's seconds stay seconds, long pause and all", () => {
    assert.deepEqual(starts(take), [0.4, 0.9, 31.1]);
    const t = computeTiming({ vo: 'Pause now. %%cue:answer%%Answer.', fps: 30, wpm: 140, transcript: readTranscript(take), audioDuration: 33 });
    assert.equal(t.source, 'aligned');
    assert.equal(t.frames.answer, 933);
  });
  test('milliseconds against a duration in seconds are divided', () => {
    assert.deepEqual(starts({ ...take, words: inMs(take.words) }), [0.4, 0.9, 31.1]);
  });
  test('milliseconds with the duration in milliseconds too', () => {
    assert.deepEqual(starts({ duration: 33000, words: inMs(take.words) }), [0.4, 0.9, 31.1]);
  });
  test('no duration: seconds by how long the words last', () => {
    assert.deepEqual(starts({ words: take.words }), [0.4, 0.9, 31.1]);
    assert.deepEqual(starts(take.words.map((w) => ({ text: w.word, start_time: w.start, end_time: w.end }))), [0.4, 0.9, 31.1]);
  });
  test('no duration: milliseconds by how long the words last', () => {
    assert.deepEqual(starts({ words: inMs(take.words) }), [0.4, 0.9, 31.1]);
  });
  test('starts only: the word count decides', () => {
    assert.deepEqual(starts([{ text: 'a', start: 0.5 }, { text: 'b', start: 1.5 }, { text: 'c', start: 2.5 }]), [0.5, 1.5, 2.5]);
    assert.deepEqual(starts([{ text: 'a', start: 500 }, { text: 'b', start: 1500 }, { text: 'c', start: 2500 }]), [0.5, 1.5, 2.5]);
  });
  test('a long take in seconds', () => {
    const words = Array.from({ length: 300 }, (_, i) => ({ word: `w${i}`, start: i * 0.4, end: i * 0.4 + 0.3 }));
    assert.equal(readTranscript({ engine: 'whisperx', duration: 121, words })[299].start, 299 * 0.4);
  });
});

/** A take read word for word: each word 0.4 s after the last, edge punctuation trimmed, as the aligner writes it. */
const said = (text: string): TranscriptWord[] =>
  text
    .split(/\s+/)
    .map((w) => w.replace(/^[^\w']+|[^\w']+$/g, ''))
    .filter(Boolean)
    .map((text, k) => ({ text, start: 0.5 + k * 0.4, end: 0.8 + k * 0.4 }));

// A scene after its last paragraph was moved into the next one with the ↓ button; the take was recorded and aligned before.
const S2 = 'Here is a %%cue:menu%%menu of four. We want to start with Rising Tide, which costs three.\n\n%%cue:lift%%Lift it out of the menu so we can see the price. To pay, we %%cue:spend%%spend two tokens, a yellow for two and a red for one.';
const MOVED = 'Three tokens leave the menu for one start, so count what the start brings back before you commit to it.';
const heard = (vo: string) => voTokens(vo).toks.join(' ');

describe('a take with words the script does not have', () => {
  test('a paragraph moved out of the scene: every script word matches, and the alignment still is not used', () => {
    const t = computeTiming({ vo: S2, fps: 30, wpm: 140, transcript: said(`${heard(S2)} ${MOVED}`), audioDuration: 17 });
    assert.equal(t.matchRate, 1);
    assert.equal(t.source, 'recorded');
    assert.deepEqual(t.problems, [
      `the take has 20 words in a row the script doesn't ("Three tokens leave the menu…"), which aligning it again would only hide: timed by the take's length instead. Re-record, or fix the script.`,
    ]);
  });
  test("the moved paragraph is one run: the script's own \"for one\" is not paired inside it", () => {
    const words = said(`${heard(S2)} ${MOVED}`);
    const a = alignVO(voTokens(S2).toks, words);
    assert.deepEqual(a?.extra, MOVED.replace(/[,.]/g, '').split(' '));
    const one = words.findIndex((w, k) => w.text === 'one' && words[k - 1].text === 'for');
    assert.equal(a?.voEnd, words[one].end);
  });
  test('a stray um, a "you know" and a short ad-lib still pass, and the cues land on their words', () => {
    const take = 'Here is um a menu of four. We want to start with Rising Tide, you know, which costs three. Lift it out of the menu so we can see the price. And that is important. To pay, we spend two tokens, a yellow for two and a red for one.';
    const words = said(take);
    const t = computeTiming({ vo: S2, fps: 30, wpm: 140, transcript: words, audioDuration: 20 });
    assert.equal(t.source, 'aligned');
    assert.deepEqual(t.problems, []);
    assert.equal(t.frames.spend, Math.round(words.find((w) => w.text === 'spend')!.start! * 30));
    assert.equal(alignVO(voTokens(S2).toks, words)?.extra.length, MAX_EXTRA);
  });
  test('five words in a row the script lacks are a line, not an ad-lib', () => {
    const take = heard(S2).replace('see the price.', 'see the price. And that is really important.');
    const t = computeTiming({ vo: S2, fps: 30, wpm: 140, transcript: said(take), audioDuration: 20 });
    assert.equal(t.source, 'recorded');
    assert.match(t.problems[0], /^the take has 5 words in a row the script doesn't \("And that is really important"\)/);
  });
  test('a take that matches too little says so first, as before', () => {
    const t = computeTiming({ vo: `${MOVED}\n\n${S2}`, fps: 30, wpm: 140, transcript: said(heard(S2)), audioDuration: 15 });
    assert.match(t.problems[0], /^the take matches 68% of the script, under 80%: timed by the take's length instead/);
  });
});

describe('scripts in other alphabets', () => {
  // Each read word for word: the aligner hands back one word a script word, as the script splits them.
  const cases: Record<string, string> = {
    French: 'Le %%cue:a%%marché a baissé hier soir.',
    German: 'Die %%cue:a%%Straße ist heute geschlossen.',
    Russian: 'Сегодня %%cue:a%%рынок упал очень сильно.',
    Greek: 'Σήμερα η %%cue:a%%αγορά έπεσε πολύ.',
    Hindi: 'आज %%cue:a%%बाज़ार बहुत गिरा।',
    Korean: '오늘 %%cue:a%%시장이 크게 떨어졌다.',
    Japanese: '今日は %%cue:a%%市場が 大きく 下がりました。',
  };
  for (const [lang, vo] of Object.entries(cases))
    test(`${lang}: the take is aligned and the cue lands on its word`, () => {
      const words = vo.replace(/%%[^%]*%%/g, '').split(/\s+/).filter(Boolean);
      const transcript = words.map((w, i) => ({ text: w, start: 1 + i * 0.5, end: 1.4 + i * 0.5 }));
      const t = computeTiming({ vo, fps: 30, wpm: 150, audioDuration: 1 + words.length * 0.5, transcript });
      assert.equal(t.source, 'aligned', JSON.stringify(t.problems));
      const at = vo.split('%%cue:a%%')[0].split(/\s+/).filter(Boolean).length;
      assert.equal(t.frames.a, Math.round((1 + at * 0.5) * 30));
    });
  test('a word in another alphabet is a word, its marks and all', () => {
    assert.deepEqual(unitsOf(['рынок,', 'が', 'बाज़ार']).map((u) => u.w), ['рынок', 'が', 'बाज़ार'].map((w) => w.normalize('NFKD')));
  });
});

describe('alignSequences', () => {
  // Words under four letters, so a pair costs 0 or 3 (no near-misses) and the cheapest alignment is plain edit distance.
  const VOCAB = ['the', 'a', 'for', 'one', 'two', 'red', 'so', 'it', 'um'];
  const cheapest = (a: string[], b: string[]) => {
    let prev = Array.from({ length: b.length + 1 }, (_, j) => 2 * j);
    for (let i = 1; i <= a.length; i++) {
      const cur = [2 * i];
      for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 3), prev[j] + 2, cur[j - 1] + 2);
      prev = cur;
    }
    return prev[b.length];
  };
  const costOf = (a: string[], b: string[]) => {
    const pair = alignSequences(unitsOf(a), unitsOf(b));
    const paired = pair.filter(Boolean).length;
    return pair.reduce((c, p, i) => c + (p ? (a[i] === b[p.j] ? 0 : 3) : 2), 0) + 2 * (b.length - paired);
  };
  test('still finds the cheapest alignment: the fewest gaps only breaks ties', () => {
    let seed = 7;
    const rnd = (n: number) => Math.floor(((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31) * n);
    for (let t = 0; t < 500; t++) {
      const a = Array.from({ length: 1 + rnd(25) }, () => VOCAB[rnd(VOCAB.length)]);
      const b = a.flatMap((w) => (rnd(10) === 0 ? [] : rnd(10) === 0 ? [VOCAB[rnd(VOCAB.length)]] : [w, ...Array.from({ length: rnd(12) === 0 ? rnd(6) : 0 }, () => VOCAB[rnd(VOCAB.length)])]));
      assert.equal(costOf(a, b), cheapest(a, b), `${a.join(' ')} | ${b.join(' ')}`);
    }
  });
});
