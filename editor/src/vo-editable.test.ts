// A VO paragraph's edits over a selection (typing, Backspace or Delete, Enter) and how a selection's ends on a chip
// read. Shift+Home in a NEW VO line leaves the selection's end on the tag's chip, where Chrome types nothing.
// Run: node scripts/test.mjs editor/src/vo-editable.test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chipBack, chipEdge, editRange, offsetOf, overSelection, toHTML, untagAll, untagBare } from './vo/VoEditable';

const TAG = '[NEW VO: not approved] ';

test('typed over a whole tagged line (End, Shift+Home), the words go and the tag stays in front', () => {
  const t = `${TAG}TK the first line.`;
  assert.deepEqual(overSelection(t, 0, t.length, 'Every'), { text: `${TAG}Every`, at: TAG.length + 5 });
  // From inside the tag's text, as the selection's end on the chip used to read.
  assert.deepEqual(overSelection(t, 6, t.length, 'E'), { text: `${TAG}E`, at: TAG.length + 1 });
  // Backspace or Delete: the tag goes with the words, so no line is left holding only the tag.
  assert.deepEqual(overSelection(t, 0, t.length), { text: '', at: 0 });
  // Enter splits where the words start, never inside the tag.
  assert.deepEqual(editRange(t, 0, t.length), { start: TAG.length, end: t.length });
  // Part of a line, from its start: only those words go.
  const mid = t.indexOf('line.');
  assert.deepEqual(overSelection(t, 0, mid, 'X'), { text: `${TAG}Xline.`, at: TAG.length + 1 });
});

test('a selection that ends before a later line’s words leaves that line and its tag as they are', () => {
  const t = `${TAG}Line one.\n${TAG}Line two.`;
  const nl = t.indexOf('\n');
  // Shift+↓ from line one's words to line two's start (on its tag's chip).
  assert.deepEqual(editRange(t, TAG.length, nl + 1), { start: TAG.length, end: nl });
  assert.equal(overSelection(t, TAG.length, nl + 1, 'X').text, `${TAG}X\n${TAG}Line two.`);
  // Into line two's words: the lines join, and line two's tag goes, as a Backspace join takes it.
  assert.equal(overSelection(t, TAG.length + 5, nl + 1 + TAG.length + 5, 'X').text, `${TAG}Line Xtwo.`);
});

test('a tagged line joined to an untagged one keeps its tag in front of its words', () => {
  const t = `Author words here.\n${TAG}Agent words.`;
  const nl = t.indexOf('\n');
  assert.equal(overSelection(t, nl - 5, nl + 1 + TAG.length + 6).text, `Author words ${TAG}words.`);
  assert.equal(overSelection(t, nl - 5, nl + 1 + TAG.length + 6, 'X').text, `Author words X ${TAG}words.`);
});

test('a line whose words all go loses its tag with them: no line is left holding only the tag', () => {
  const two = `${TAG}Line one.\n${TAG}Line two.`;
  const nl = two.indexOf('\n');
  // End, Shift+Home on either line, then Backspace: that line is left empty, the other as it was.
  assert.deepEqual(overSelection(two, nl + 1, two.length), { text: `${TAG}Line one.\n`, at: nl + 1 });
  assert.deepEqual(overSelection(two, 0, nl), { text: `\n${TAG}Line two.`, at: 0 });
  // Its cues stay, ahead of where the tag was.
  assert.deepEqual(overSelection(`%%cue:a%% ${TAG}Words.`, 0, `%%cue:a%% ${TAG}Words.`.length), { text: '%%cue:a%% ', at: '%%cue:a%% '.length });
  // A tagged line whose words all go, joined to an untagged one: its tag goes too, not left at the line's end.
  const mixed = `Author words here.\n${TAG}Agent words.`;
  assert.equal(overSelection(mixed, mixed.indexOf('here.'), mixed.length).text, 'Author words ');
  // Typed over, the tag stays for the words typed, and a line with words left keeps it.
  assert.equal(overSelection(two, 0, nl, 'New').text, `${TAG}New\n${TAG}Line two.`);
  assert.equal(overSelection(two, 0, TAG.length + 5).text, `${TAG}one.\n${TAG}Line two.`);
  // untagBare itself: only the line holding the offset, and only when it has no words.
  assert.deepEqual(untagBare(`${TAG}\n${TAG}`, 0), { text: `\n${TAG}`, at: 0 });
  assert.deepEqual(untagBare(`${TAG}A.`, TAG.length), { text: `${TAG}A.`, at: TAG.length });
  assert.deepEqual(untagBare('Plain.\n', 7), { text: 'Plain.\n', at: 7 });
});

test('Mark reviewed takes every NEW VO tag off a paragraph, as each chip’s ✕ does, and none a `%%` comment holds', () => {
  assert.equal(untagAll(`%%cue:a%%${TAG}One.\n${TAG}Two %%[NEW VO kept]%%.`), '%%cue:a%%One.\nTwo %%[NEW VO kept]%%.');
  assert.equal(untagAll('Plain.'), 'Plain.');
});

test('typed over, a cue in the selection stays in front of what is typed; deleted, it goes', () => {
  const t = `${TAG}Now the %%cue:pan%%camera pans.`;
  const a = t.indexOf('the');
  const b = t.indexOf(' pans');
  assert.deepEqual(overSelection(t, a, b, 'they'), { text: `${TAG}Now %%cue:pan%%they pans.`, at: `${TAG}Now %%cue:pan%%they`.length });
  assert.equal(overSelection(t, a, b).text, `${TAG}Now  pans.`);
});

test('Backspace under cues put on lines of their own takes them out one by one, never the tag or the line break', () => {
  const words = (t: string) => t.indexOf('Next');
  const stacked = `%%cue:next%%\n%%cue:next-2%%\n${TAG}Next turn.`;
  // Where the tagged line's words start (the caret can't go ahead of its tag): the chip on the line above, and its line.
  const one = chipBack(stacked, words(stacked));
  assert.deepEqual(one, { text: `%%cue:next%%\n${TAG}Next turn.`, at: words(`%%cue:next%%\n${TAG}Next turn.`), id: 'next-2' });
  const two = chipBack(one!.text, one!.at);
  assert.deepEqual(two, { text: `${TAG}Next turn.`, at: TAG.length, id: 'next' });
  // None left: Backspace there joins, as before.
  assert.equal(chipBack(two!.text, two!.at), null);
  // Just after a chip on a line of its own: that one, its line too, the caret where the line was.
  assert.deepEqual(chipBack(stacked, '%%cue:next%%'.length), { text: `%%cue:next-2%%\n${TAG}Next turn.`, at: 0, id: 'next' });
  // Two on one line of their own: the last, and the space between.
  const pair = `%%cue:a%% %%cue:b%%\n${TAG}Words.`;
  assert.deepEqual(chipBack(pair, pair.indexOf('Words')), { text: `%%cue:a%%\n${TAG}Words.`, at: `%%cue:a%%\n${TAG}`.length, id: 'b' });
  // Joined into the tagged line, in front of its tag (as a Backspace there once left them): the last of them.
  const joined = `%%cue:next%% %%cue:next-2%% ${TAG}Next turn.`;
  const j = chipBack(joined, words(joined));
  assert.deepEqual(j, { text: `%%cue:next%% ${TAG}Next turn.`, at: words(`%%cue:next%% ${TAG}Next turn.`), id: 'next-2' });
  assert.deepEqual(chipBack(j!.text, j!.at), { text: `${TAG}Next turn.`, at: TAG.length, id: 'next' });
  // A line under one with words: no chip there, so null (Backspace joins the lines).
  const under = `${TAG}Line one.\n${TAG}Line two.`;
  assert.equal(chipBack(under, under.lastIndexOf('Line')), null);
});

test('Backspace just after a chip in the words takes it out and leaves one space', () => {
  const inline = `${TAG}Next %%cue:turn%%turn you draw.`;
  const after = inline.indexOf('turn you');
  assert.deepEqual(chipBack(inline, after), { text: `${TAG}Next turn you draw.`, at: `${TAG}Next `.length, id: 'turn' });
  const spaced = `${TAG}Next %%cue:turn%% turn.`;
  assert.deepEqual(chipBack(spaced, spaced.indexOf(' turn.')), { text: `${TAG}Next turn.`, at: `${TAG}Next `.length, id: 'turn' });
  // Mid-word: no chip.
  assert.equal(chipBack(inline, inline.indexOf('raw')), null);
});

/** Just enough of a DOM node for `offsetOf` and `chipEdge`. */
type N = { nodeType: number; nodeName: string; nodeValue?: string; dataset?: Record<string, string>; childNodes: N[]; parentNode: N | null; contains: (n: N) => boolean };
const g = globalThis as Record<string, unknown>;
g.Node ??= { TEXT_NODE: 3 };
const node = (name: string, kids: N[] = [], dataset: Record<string, string> = {}): N => {
  const n: N = { nodeType: 1, nodeName: name, dataset, childNodes: kids, parentNode: null, contains: (x) => x === n || kids.some((k) => k.contains(x)) };
  kids.forEach((k) => (k.parentNode = n));
  return n;
};
const text = (s: string): N => {
  const n: N = { nodeType: 3, nodeName: '#text', nodeValue: s, childNodes: [], parentNode: null, contains: (x) => x === n };
  return n;
};

test('a selection end on or inside the tag’s chip reads as its edge, and goes there', () => {
  const label = text('NEW VO ');
  const untag = node('B', [text('✕')], { untag: '1' });
  const chip = node('SPAN', [label, untag], { raw: TAG });
  const words = text('TK the first line.');
  const root = node('DIV', [chip, words]);
  const at = (n: N, o: number) => offsetOf(root as unknown as HTMLElement, n as unknown as Node, o);
  const edge = (n: N, o: number) => chipEdge(root as unknown as HTMLElement, n as unknown as Node, o);
  // Where Shift+Home leaves the selection's end: on the chip, after its first child.
  assert.equal(at(chip, 1), TAG.length);
  assert.deepEqual(edge(chip, 1), { node: root, off: 1 });
  assert.equal(at(chip, 0), 0);
  assert.deepEqual(edge(chip, 0), { node: root, off: 0 });
  // In its text, or on its ✕ (the unlocked editor).
  assert.equal(at(label, 3), TAG.length);
  assert.deepEqual(edge(label, 3), { node: root, off: 1 });
  assert.deepEqual(edge(untag.childNodes[0], 1), { node: root, off: 1 });
  // In the words: no move.
  assert.equal(edge(words, 2), null);
  assert.equal(at(words, 2), TAG.length + 2);
});

test("a cue on a line of its own draws its dot in its word's highlight, with the line break hidden there", () => {
  // The marks and break of a cue on the line above its word, in the text's order: mark, break, word.
  const html = (t: string) => toHTML(t, {}, null, false).replace(/<span class="cuechip mark"[^>]*><\/span>/g, '•');
  assert.equal(html('%%cue:a%%\nThe simplest way.'), '<span class="cueword" data-tip="@a">•<br class="cuebreak">The</span> simplest way.');
  assert.equal(html('%%cue:a%%%%cue:b%%\nNow.'), '<span class="cueword" data-tip="@a\n@b">••<br class="cuebreak">Now</span>.');
  // Each line of a paragraph that holds several: the break between the lines stays.
  assert.equal(
    html('%%cue:a%%\nOne four.\n%%cue:b%%\nTwo five.'),
    '<span class="cueword" data-tip="@a">•<br class="cuebreak">One</span> four.<br><span class="cueword" data-tip="@b">•<br class="cuebreak">Two</span> five.',
  );
  // A cue at the end of a line of words stays there, and so does the break: hidden, it would join two words.
  assert.equal(html('One four.%%cue:a%%\nTwo.'), 'One four.•<br><span class="cueword" data-tip="@a">Two</span>.');
  // In front of its word, as before.
  assert.equal(html('One %%cue:a%%two.'), 'One <span class="cueword" data-tip="@a">•two</span>.');
});
