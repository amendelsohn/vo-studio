// A visual note's inline Markdown, read as Obsidian draws it. Run: node scripts/test.mjs editor/shared/note-md
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { noteRuns, shown } from './note-md';

/** The note's words with the marks taken off. */
const noteText = (s: string) => noteRuns(s).map((r) => r.text).join('');

describe('a visual note, without its marks', () => {
  test('bold, italic and code are runs, and the marks are gone', () => {
    assert.deepEqual(noteRuns('**Bold face.** Stamp `STEP = 3` on *each* _step_.'), [
      { text: 'Bold face.', bold: true },
      { text: ' Stamp ' },
      { text: 'STEP = 3', code: true },
      { text: ' on ' },
      { text: 'each', italic: true },
      { text: ' ' },
      { text: 'step', italic: true },
      { text: '.' },
    ]);
  });

  test('italic inside bold is both', () => {
    assert.deepEqual(noteRuns('**Wide *and* slow**'), [
      { text: 'Wide ', bold: true },
      { text: 'and', bold: true, italic: true },
      { text: ' slow', bold: true },
    ]);
  });

  test('marks inside code stay as typed', () => {
    assert.deepEqual(noteRuns('`**x**` here'), [{ text: '**x**', code: true }, { text: ' here' }]);
  });

  test('a mark with no partner, a spaced asterisk and snake_case are text', () => {
    for (const s of ['**Open. The title', '2 * 3 = 6', 'cp_stamp and cp_verdict_good', 'a ` stray tick']) assert.equal(noteText(s), s);
  });

  test('a note over two lines keeps its line break', () => {
    assert.equal(noteText('**Wide.** The table.\nThen the chart.'), 'Wide. The table.\nThen the chart.');
  });

  test('three marks are bold and italic, and two underscores are bold, as Obsidian draws them', () => {
    assert.deepEqual(noteRuns('Then ***both*** and ___both___ here'), [
      { text: 'Then ' },
      { text: 'both', bold: true, italic: true },
      { text: ' and ' },
      { text: 'both', bold: true, italic: true },
      { text: ' here' },
    ]);
    assert.deepEqual(noteRuns('Then __under__ here'), [{ text: 'Then ' }, { text: 'under', bold: true }, { text: ' here' }]);
    assert.equal(noteText('a __dunder__ in snake__case__ text'), 'a dunder in snake__case__ text');
  });

  test('a code span runs to the next run of as many backticks, as CommonMark reads it', () => {
    assert.deepEqual(noteRuns('``a ` b`` here'), [{ text: 'a ` b', code: true }, { text: ' here' }]);
    // One space trimmed from each end when it has both, so a span can start with a backtick.
    assert.deepEqual(noteRuns('`` `a` ``'), [{ text: '`a`', code: true }]);
    assert.deepEqual(noteRuns('`a``b`'), [{ text: 'a``b', code: true }]);
    for (const s of ['``a`', '``']) assert.equal(noteText(s), s);
  });

  test('code binds before emphasis: a mark inside a span pairs with none outside it', () => {
    assert.deepEqual(noteRuns('*a `b* c`'), [{ text: '*a ' }, { text: 'b* c', code: true }]);
    assert.deepEqual(noteRuns('*`x`*'), [{ text: 'x', code: true, italic: true }]);
  });

  test('three marks closed by two then one are italics around bold, and by one then two bold around italics', () => {
    assert.deepEqual(noteRuns('***a** b*'), [
      { text: 'a', bold: true, italic: true },
      { text: ' b', italic: true },
    ]);
    assert.deepEqual(noteRuns('***a* b**'), [
      { text: 'a', bold: true, italic: true },
      { text: ' b', bold: true },
    ]);
  });

  test("a note's comments are hidden, as Obsidian hides them", () => {
    assert.equal(shown('**Open.** Title %%todo: bigger%% slide.'), '**Open.** Title slide.');
    assert.equal(shown('%%only a comment%%'), '');
  });
});
