// Voiceover's prompter: each paragraph drawn again only when the lit word moves in or out of it, and drawn as the whole
// prompter always was. Run: node scripts/test.mjs editor/src/voice-prompter
import './test-browser';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PromptPara, Prompter } from './modes/VoiceMode';
import { runComponent } from './test-hooks';

const VO = 'One two three four.\n\n%%cue:mid%%\nFive six seven eight.\n\nNine ten eleven twelve.';
const seek = () => undefined;
type Props = { vo: string; spoken: number; lit: boolean; seekable: boolean; onSeek: (i: number) => void };
const inner = (Prompter as unknown as { type: React.FC<Props> }).type;
const paras = (spoken: number) =>
  (runComponent(inner, { vo: VO, spoken, lit: true, seekable: true, onSeek: seek }).out as React.ReactElement<{ children: React.ReactNode[] }>).props.children
    .flat()
    .filter((e): e is React.ReactElement<Record<string, unknown>> => React.isValidElement(e) && e.type === PromptPara)
    .map((e) => e.props);

test('as the lit word moves on inside one paragraph, the others get the same props, so they are not drawn again', () => {
  const [a, b] = [paras(5), paras(6)];
  // The words and cues are kept by a memo on the VO in React; the stand-in hooks make them again, so by value here.
  for (const i of [0, 2])
    for (const k of Object.keys(a[i])) {
      if (k === 'words' || k === 'cueAt') assert.deepEqual(a[i][k], b[i][k], `paragraph ${i + 1}'s ${k} changed`);
      else assert.equal(a[i][k], b[i][k], `paragraph ${i + 1}'s ${k} changed`);
    }
  assert.notEqual(a[1].spoken, b[1].spoken);
  // Nothing lit yet and the first word lit: the later paragraphs the same.
  const [none, first] = [paras(-1), paras(0)];
  assert.equal(none[1].spoken, first[1].spoken);
  assert.equal(none[2].spoken, first[2].spoken);
});

test('each word is lit as before: past up to the word spoken, the next one spoken, a cue word highlighted with its dot', () => {
  for (let spoken = -1; spoken <= 12; spoken++) {
    const html = renderToStaticMarkup(<Prompter vo={VO} frames={{ mid: 45 }} spoken={spoken} lit seekable onSeek={seek} />);
    const classes = [...html.matchAll(/<span data-w="(\d+)" class="([^"]*)"/g)].map((m) => [Number(m[1]), m[2]] as const);
    assert.equal(classes.length, 12);
    for (const [i, c] of classes) assert.equal(c, i <= spoken ? 'past' : i === spoken + 1 ? 'spoken' : '', `word ${i} with word ${spoken} spoken`);
    assert.match(html, /<span data-w="4"[^>]*><span class="cueword" data-tip="@mid · f45 · 1.5s"><span class="cuechip mark"><\/span>Five<\/span> <\/span>/);
  }
});

test("a cue word's trailing punctuation is left out of its highlight, and the Cues toggle hides them all", () => {
  const html = renderToStaticMarkup(<Prompter vo={'One two.\n\nThree %%cue:a%%%%cue:b%%four.'} spoken={-1} lit={false} seekable={false} onSeek={seek} />);
  // Two cues on one word: one dot (two read as a typo), the tip counting and naming them.
  assert.match(html, /<span class="cueword" data-tip="2 cues\n@a\n@b"><span class="cuechip mark"><\/span>four<\/span>\. <\/span>/);
  assert.match(html, /^<div class="prompter">/);
  assert.match(renderToStaticMarkup(<Prompter vo={VO} cues={false} spoken={-1} lit={false} seekable={false} onSeek={seek} />), /^<div class="prompter cues-hidden">/);
});

test('a word clicked seeks to it, through its paragraph', () => {
  const sought: number[] = [];
  const p = runComponent((PromptPara as unknown as { type: React.FC<React.ComponentProps<typeof PromptPara>> }).type, {
    words: ['Five', 'six'],
    start: 4,
    cueAt: new Map(),
    spoken: 2,
    lit: false,
    seekable: true,
    onSeek: (i) => sought.push(i),
  }).out as React.ReactElement<{ onClick: (e: unknown) => void }>;
  // On the word, or on its cue highlight or dot, which are inside it.
  const target = (w?: string) => ({ closest: () => (w === undefined ? null : { dataset: { w } }) });
  p.props.onClick({ target: target('5') });
  p.props.onClick({ target: target() });
  assert.deepEqual(sought, [5]);
});
