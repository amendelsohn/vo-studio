// The script markdown: parse, write back, what the reviewed markers approve, and new scene titles.
// Run: node scripts/test.mjs editor/shared/script-md
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { PKG, findScripts } from '../server/paths';
import { cueIdsIn } from '../../src/doc/vo';
import { aboveReview, badMarkers, bareTitle, bookkeepingTitle, endingRule, escapePct, lessonFromFileName, lessonOrder, pairedApart, parseScript, renumber, reviewedVO, sceneVO, scenesOf, serializeScript, sNumber, type ScriptDoc } from './script-md';

const roundTrip = (text: string) => serializeScript(parseScript(text));
const section = (text: string, from: string, to: string) => text.slice(text.indexOf(from), text.indexOf(to));
/** The scripts this package ships: the starter project's. */
const shipped = () => findScripts(join(PKG, 'templates/starter/scripts'));

describe('the scripts the starter project ships', () => {
  test('write back byte for byte, but for the scene marker a heading without one gains', () => {
    const files = shipped();
    assert.ok(files.length > 0);
    for (const f of files) {
      const md = readFileSync(f, 'utf8');
      const doc = parseScript(md);
      const unmarked = new Map(scenesOf(doc).filter((s) => !s.hadMarker).map((s) => [s.raw?.split('\n')[0], s]));
      const want = md.split('\n').map((l) => (unmarked.has(l) ? `## ${unmarked.get(l)?.heading} %%scene:${unmarked.get(l)?.id}%%` : l)).join('\n');
      assert.equal(serializeScript(doc), want, f);
    }
  });
});

describe('untouched sections write back byte for byte', () => {
  const mixed = '# T\n\n## S1 · A %%scene:a%%\n\nline one\nline two\n\n## S2 · B %%scene:b%%\r\n\r\n> note\r\n\r\nVO here\r\n\r\n## S3 · C %%scene:c%%\n\ntext\n';
  test('a section of CRLF lines in an LF file', () => {
    assert.equal(roundTrip(mixed), mixed);
  });
  test('it stays put when another section is edited', () => {
    const doc = parseScript(mixed);
    scenesOf(doc)[0].blocks[0].text = 'line one, edited\nline two';
    const out = serializeScript(doc);
    assert.equal(section(out, '## S2', '## S3'), section(mixed, '## S2', '## S3'));
    assert.match(out, /line one, edited/);
  });
  test('an unmarked CRLF heading gains its marker and keeps its ending', () => {
    assert.equal(roundTrip('## S1 · A\n\nx\n\n## S2 · B\r\n\r\nVO\r\n'), '## S1 · A %%scene:a%%\n\nx\n\n## S2 · B %%scene:b%%\r\n\r\nVO\r\n');
  });
  test('a CRLF file', () => {
    const crlf = mixed.replace(/\r?\n/g, '\r\n');
    assert.equal(roundTrip(crlf), crlf);
  });
  test('a file Notepad saved, with a byte order mark before its first scene', () => {
    const bom = '\uFEFF## S1 · A %%scene:a%%\r\n\r\nVO one\r\n\r\n## S2 · B %%scene:b%%\r\n\r\nVO two\r\n';
    assert.deepEqual(scenesOf(parseScript(bom)).map((s) => s.id), ['a', 'b']);
    assert.equal(roundTrip(bom), bom);
  });
  test('a marked heading as written, spacing and all', () => {
    const odd = '## S1 · A  %%scene:a%% \n\nx\n';
    assert.equal(roundTrip(odd), odd);
  });
});

describe('an edited scene keeps the bytes of what was not edited', () => {
  // All of it spacing a fresh write would change: the heading's, a note with no space after its `>` right above its
  // VO, two blank lines and a line of spaces between paragraphs, an old escape, a note's `>` and indent, and two blank
  // lines before the next heading.
  const text = [
    '## S1 · A  %%scene:a%% ',
    '',
    '>No-space note.',
    'Alpha one %%cue:alpha%%begins.',
    '',
    '',
    'Bravo two, line one.',
    '\\1. Bravo two, line two.',
    '   ',
    '> Note two.',
    '>',
    '>  Indented.',
    '',
    'Charlie three.',
    '',
    '',
    '## S2 · B %%scene:b%%',
    '',
    'Delta.',
    '',
  ].join('\n');
  const edit = (change: (s: ScriptDoc['sections'][number] & { kind: 'scene' }) => void, from = text) => {
    const doc = parseScript(from);
    change(scenesOf(doc)[0]);
    return serializeScript(doc);
  };
  const type = (i: number, from: string, to: string) => edit((s) => (s.blocks[i].text = s.blocks[i].text.replace(from, to)));
  test('one letter typed changes only its line', () => {
    assert.equal(type(0, 'note.', 'note!'), text.replace('>No-space note.', '> No-space note!'));
    assert.equal(type(1, 'begins.', 'begins!'), text.replace('begins.', 'begins!'));
    assert.equal(type(2, 'line one.', 'line one!'), text.replace('line one.', 'line one!'));
    assert.equal(type(3, 'Note two.', 'Note two!'), text.replace('Note two.', 'Note two!'));
    assert.equal(type(4, 'three.', 'three!'), text.replace('three.', 'three!'));
  });
  test('so does a cue dropped or moved', () => {
    assert.equal(type(4, 'Charlie ', 'Charlie %%cue:c%%'), text.replace('Charlie ', 'Charlie %%cue:c%%'));
    assert.equal(type(1, 'one %%cue:alpha%%begins', '%%cue:alpha%%one begins'), text.replace('one %%cue:alpha%%begins', '%%cue:alpha%%one begins'));
  });
  test('a paragraph added, deleted or moved: the rest keep their bytes, and only blank lines its neighbours had change', () => {
    assert.equal(
      edit((s) => s.blocks.splice(2, 0, { kind: 'vo', text: 'New.' })),
      text.replace('begins.\n\n\nBravo', 'begins.\n\nNew.\n\nBravo'),
    );
    assert.equal(edit((s) => s.blocks.splice(2, 1)), text.replace('\n\nBravo two, line one.\n\\1. Bravo two, line two.\n   ', ''));
    assert.equal(
      edit((s) => s.blocks.splice(3, 2, s.blocks[4], s.blocks[3])),
      text.replace('   \n> Note two.\n>\n>  Indented.\n\nCharlie three.', '\nCharlie three.\n\n> Note two.\n>\n>  Indented.'),
    );
    assert.equal(edit((s) => s.blocks.push({ kind: 'vo', text: 'Last.' })), text.replace('three.\n', 'three.\n\nLast.\n'));
  });
  test('the heading as written while its title and id are the same', () => {
    assert.equal(edit((s) => (s.heading = 'S1 · Renamed')), text.replace('## S1 · A  %%scene:a%% ', '## S1 · Renamed %%scene:a%%'));
    // An unmarked heading gains its marker, as it does in an unedited scene.
    const bare = text.replace('## S1 · A  %%scene:a%% ', '## S1 · A');
    assert.equal(edit((s) => (s.blocks[4].text = 'Charlie three!'), bare), text.replace('A  %%scene:a%% ', 'A %%scene:a%%').replace('three.', 'three!'));
  });
  test('a scene that had no paragraphs keeps its heading line, and the blank lines after it, when one is added', () => {
    const add = (from: string) => edit((s) => s.blocks.push({ kind: 'vo', text: 'New.' }), from);
    assert.equal(add('## S1 · A %%scene:a%% \n\n## S2 · B %%scene:b%%\n\nTwo.\n'), '## S1 · A %%scene:a%% \n\nNew.\n\n## S2 · B %%scene:b%%\n\nTwo.\n');
    assert.equal(add('## S1 · A %%scene:a%%\n\n\n## S2 · B %%scene:b%%\n\nTwo.\n'), '## S1 · A %%scene:a%%\n\nNew.\n\n\n## S2 · B %%scene:b%%\n\nTwo.\n');
    // The scene that ends the file, with its final newline and without.
    assert.equal(add('## S1 · A %%scene:a%% \n'), '## S1 · A %%scene:a%% \n\nNew.\n');
    assert.equal(add('## S1 · A %%scene:a%% '), '## S1 · A %%scene:a%% \n\nNew.');
  });
  test('so does a scene whose paragraphs all go', () => {
    assert.equal(edit((s) => (s.blocks = []), '## S1 · A  %%scene:a%%\n\nOne.\n\n\n## S2 · B %%scene:b%%\n\nTwo.\n'), '## S1 · A  %%scene:a%%\n\n\n## S2 · B %%scene:b%%\n\nTwo.\n');
  });
  test('CRLF lines and a file without a final newline', () => {
    const crlf = text.replace(/\n/g, '\r\n');
    const doc = parseScript(crlf);
    scenesOf(doc)[0].blocks[2].text = scenesOf(doc)[0].blocks[2].text.replace('line one.', 'line one!');
    assert.equal(serializeScript(doc), crlf.replace('line one.', 'line one!'));
    const cut = '## A %%scene:a%%\n\n>x\nOne.\n\n\nTwo.';
    assert.equal(edit((s) => (s.blocks[1].text = 'One!'), cut), cut.replace('One.', 'One!'));
    assert.equal(edit((s) => (s.blocks[2].text = 'Two!'), cut), cut.replace('Two.', 'Two!'));
  });
  test('kept bytes that would read back otherwise give way to a fresh write', () => {
    // A list under a raw heading with no blank line between: kept, the heading edited into a list item would join it.
    const list = '## A %%scene:a%%\n\n- item\n### Sub\n\nVO.\n';
    assert.equal(edit((s) => (s.blocks[1].text = '- more'), list), '## A %%scene:a%%\n\n- item\n\n- more\n\nVO.\n');
  });
});

describe('mixed line endings: each line read either way, and written back with the ending it had', () => {
  // A CRLF scene and a CRLF line in an LF file, and the same file the other way round.
  const lf = '# T\n\n## S1 · A %%scene:a%%\n\n> note a\n\nLine %%cue:x%%one.\r\nLine two.\n\n## S2 · B %%scene:b%%\r\n\r\nVO %%cue:y%%b.\r\n\r\n## S3 · C %%scene:c%%\n\nMore.\n';
  const crlf = lf.replace(/\r?\n/g, '\r\n').replace('Line two.\r\n', 'Line two.\n').replace('## S3 · C %%scene:c%%\r\n\r\nMore.\r\n', '## S3 · C %%scene:c%%\n\nMore.\n');
  const edited = (text: string, from: string, to: string, more?: (doc: ScriptDoc) => void) => {
    const doc = parseScript(text);
    for (const s of scenesOf(doc)) for (const b of s.blocks) b.text = b.text.replace(from, to);
    more?.(doc);
    return serializeScript(doc);
  };
  test('lines are read without their \\r: headings, notes, VO and cues', () => {
    for (const text of [lf, crlf])
      assert.deepEqual(
        scenesOf(parseScript(text)).map((s) => [s.heading, s.blocks.map((b) => b.text)]),
        [
          ['S1 · A', ['note a', 'Line %%cue:x%%one.\nLine two.']],
          ['S2 · B', ['VO %%cue:y%%b.']],
          ['S3 · C', ['More.']],
        ],
      );
  });
  test('a save changes only the line edited: the other lines of its scene, paragraph and all, keep their endings', () => {
    for (const text of [lf, crlf]) assert.equal(roundTrip(text), text);
    assert.equal(edited(lf, 'Line two.', 'Line two, edited.'), lf.replace('Line two.', 'Line two, edited.'));
    assert.equal(edited(lf, 'VO %%cue:y%%b.', 'VO %%cue:y%%b, edited.'), lf.replace('b.', 'b, edited.'));
    assert.equal(edited(crlf, 'one.', 'one, edited.'), crlf.replace('one.', 'one, edited.'));
    assert.equal(edited(crlf, 'More.', 'More, edited.'), crlf.replace('More.', 'More, edited.'));
  });
  test("a new line takes the ending most of its scene's lines have; a new scene, the file's", () => {
    const para = (doc: ScriptDoc) => scenesOf(doc)[1].blocks.push({ kind: 'vo', text: 'New words.' });
    assert.equal(edited(lf, 'x', 'x', para), lf.replace('VO %%cue:y%%b.\r\n\r\n', 'VO %%cue:y%%b.\r\n\r\nNew words.\r\n\r\n'));
    const scene = (doc: ScriptDoc) => doc.sections.push({ kind: 'scene', id: 'd', heading: 'S4 · D', blocks: [{ kind: 'vo', text: 'Line d.' }] });
    assert.equal(edited(lf, 'x', 'x', scene), `${lf}\n## S4 · D %%scene:d%%\n\nLine d.\n`);
    // After S3, an LF scene in a CRLF file: the blank line the file's last newline becomes follows S3.
    assert.equal(edited(crlf, 'x', 'x', scene), `${crlf}\n## S4 · D %%scene:d%%\r\n\r\nLine d.\r\n`);
    const all = lf.replace(/\r?\n/g, '\r\n');
    assert.equal(edited(all, 'x', 'x', scene), `${all}\r\n## S4 · D %%scene:d%%\r\n\r\nLine d.\r\n`);
  });
  test('the last line of a scene, the preamble or a raw section keeps its ending, though the lines around it have the other', () => {
    for (const text of [
      '## A %%scene:a%%\r\n\r\ntext\r\n\n## B %%scene:b%%\r\n\r\nmore\r\n',
      '# T\r\n\n## A %%scene:a%%\r\n\r\nmore\r\n',
      '## A %%scene:a%%\r\n\r\nx\r\n\r\n## Open flags\r\n\r\n- f\r\n\n## B %%scene:b%%\r\n\r\nmore\r\n',
    ])
      assert.equal(roundTrip(text), text);
    const text = '## A %%scene:a%%\r\n\r\nWords.\r\n\n## B %%scene:b%%\n\nMore.\nAnd more.\nAnd more.\n';
    assert.equal(edited(text, 'Words.', 'Words, edited.'), text.replace('Words.', 'Words, edited.'));
  });
  test('the scene that ends a CRLF file, deleted, moved up or with one added after it, leaves no LF line and no lone \\r', () => {
    const text = '# T\r\n\r\n## A %%scene:a%%\r\n\r\nWords a.\r\n\r\n## B %%scene:b%%\r\n\r\nWords b.\r\n';
    const [a, b, c] = ['## A %%scene:a%%\r\n\r\nWords a.\r\n', '## B %%scene:b%%\r\n\r\nWords b.\r\n', '## C %%scene:c%%\r\n\r\nNew.\r\n'];
    // Each change, and what it gives with the file's final newline and without.
    const cases: [(doc: ScriptDoc) => unknown, string, string][] = [
      [(doc) => doc.sections.pop(), `# T\r\n\r\n${a}`, `# T\r\n\r\n${a}`],
      [(doc) => doc.sections.unshift(doc.sections.pop()!), `# T\r\n\r\n${b}\r\n${a}`, `# T\r\n\r\n${b}${a}`],
      [(doc) => doc.sections.push({ kind: 'scene', id: 'c', heading: 'C', blocks: [{ kind: 'vo', text: 'New.' }] }), `# T\r\n\r\n${a}\r\n${b}\r\n${c}`, `# T\r\n\r\n${a}\r\n${b}${c.slice(0, -2)}`],
    ];
    for (const [change, whole, cut] of cases) {
      assert.equal(edited(text, 'x', 'x', change), whole);
      assert.equal(edited(text.slice(0, -2), 'x', 'x', change), cut);
    }
    assert.equal(edited('## A %%scene:a%%\r\n\r\nOne.\r\n\r\nTwo.', 'One.', 'One, edited.'), '## A %%scene:a%%\r\n\r\nOne, edited.\r\n\r\nTwo.');
  });
  test("the line that now ends the file keeps its newline, and a file without a final newline gains none at its last line", () => {
    // git counts a line that loses its newline as changed, and gives it to whoever commits.
    for (const eol of ['\n', '\r\n']) {
      const n = (s: string) => s.replace(/\n/g, eol);
      const text = n('# T\n\n---\n## A %%scene:a%%\n\nWords a.\n## B %%scene:b%%\n\nWords b.\n');
      assert.equal(edited(text, 'x', 'x', (doc) => doc.sections.pop()), n('# T\n\n---\n## A %%scene:a%%\n\nWords a.\n'));
      assert.equal(edited(text, 'x', 'x', (doc) => doc.sections.reverse()), n('# T\n\n---\n## B %%scene:b%%\n\nWords b.\n\n## A %%scene:a%%\n\nWords a.\n'));
      assert.equal(edited(text, 'x', 'x', (doc) => doc.sections.splice(0)), n('# T\n\n---\n'));
      const bare = text.slice(0, -eol.length);
      assert.equal(edited(bare, 'Words b.', 'Words b, edited.'), bare.replace('Words b.', 'Words b, edited.'));
      assert.equal(edited(bare, 'x', 'x', (doc) => scenesOf(doc)[1].blocks.push({ kind: 'vo', text: 'New.' })), bare + n('\n\nNew.'));
      const scene = (doc: ScriptDoc) => doc.sections.push({ kind: 'scene', id: 'c', heading: 'C', blocks: [{ kind: 'vo', text: 'New.' }] });
      assert.equal(edited(bare, 'x', 'x', scene), bare + n('\n## C %%scene:c%%\n\nNew.'));
      // The last line deleted: the one that ends the file now had a newline, and keeps it.
      assert.equal(edited(bare, 'x', 'x', (doc) => doc.sections.pop()), n('# T\n\n---\n## A %%scene:a%%\n\nWords a.\n'));
      // A scene that ends in a line of spaces, last now: the line keeps its spaces and its newline.
      const spaced = n('# T\n\n## A %%scene:a%%\n\nWords a.\n  \n## B %%scene:b%%\n\nWords b.\n');
      assert.equal(edited(spaced, 'x', 'x', (doc) => doc.sections.pop()), n('# T\n\n## A %%scene:a%%\n\nWords a.\n  \n'));
    }
  });
  test('a line keeps the ending of the line it was, not of the next line with its text', () => {
    // Two %% lines, CRLF then LF: the first edited keeps its CRLF, the second its LF.
    const two = '## A %%scene:a%%\n\nOne %%\r\nhidden\n%%\r\n\nTwo.\n\nThree %%\nhidden two\n%%\n';
    assert.equal(edited(two, '%%\nhidden\n%%', '%%\nhidden\n%% closed'), two.replace('%%\r\n\nTwo', '%% closed\r\n\nTwo'));
    // A paragraph deleted before one that opens with the same line.
    const notes = '## A %%scene:a%%\n\n%%\nnote one\n%%\n\n%%\r\nnote two\r\n%%\r\n\nEnd.\n';
    assert.equal(edited(notes, 'x', 'x', (doc) => scenesOf(doc)[0].blocks.shift()), '## A %%scene:a%%\n\n%%\r\nnote two\r\n%%\r\n\nEnd.\n');
    // A paragraph added: the blank lines after it keep theirs.
    const blanks = '## A %%scene:a%%\n\nOne.\n\r\nTwo.\n\nThree.\n';
    assert.equal(edited(blanks, 'x', 'x', (doc) => scenesOf(doc)[0].blocks.unshift({ kind: 'vo', text: 'New.' })), blanks.replace('\n\nOne.', '\n\nNew.\n\nOne.'));
    // Paragraphs swapped: each takes its lines' endings with it, and the blank lines between stay where they were.
    const swap = (doc: ScriptDoc) => scenesOf(doc)[0].blocks.splice(0, 2, ...scenesOf(doc)[0].blocks.slice(0, 2).reverse());
    assert.equal(edited('## A %%scene:a%%\n\nOne.\r\n\r\nTwo.\nTwo b.\r\n\nThree.\n', 'x', 'x', swap), '## A %%scene:a%%\n\nTwo.\nTwo b.\r\n\r\nOne.\r\n\nThree.\n');
  });
  test('an edited line keeps its own ending, though most lines around it have the other', () => {
    const text = '## S1 · A %%scene:a%%\r\n\r\nOne.\r\n\r\nTwo three.\n\r\nFour.\r\n';
    assert.equal(edited(text, 'Two three.', 'Two three!'), text.replace('Two three.', 'Two three!'));
    // A line added to it is new: it takes the scene's.
    assert.equal(edited(text, 'Two three.', 'Two three.\nAnd more.'), text.replace('Two three.\n', 'Two three.\nAnd more.\r\n'));
    // So is the heading, renamed.
    const lf = '## S1 · A %%scene:a%%\n\nOne.\r\n\r\nTwo.\r\n';
    assert.equal(edited(lf, 'x', 'x', (doc) => (scenesOf(doc)[0].heading = 'S1 · Renamed')), lf.replace('· A', '· Renamed'));
  });
  test('blank lines keep their endings when a paragraph next to them goes', () => {
    const text = '## S1 · A %%scene:a%%\n\nOne.\n\n> note\n\r\n\n## S2 · B %%scene:b%%\n\nTwo.\n';
    assert.equal(edited(text, 'x', 'x', (doc) => scenesOf(doc)[0].blocks.splice(1, 1)), '## S1 · A %%scene:a%%\n\nOne.\n\r\n\n## S2 · B %%scene:b%%\n\nTwo.\n');
  });
});

const md = [
  '## S1 · A %%scene:a%%',
  '',
  '> Note a.',
  '',
  'Line a.',
  '',
  '## S2 · B %%scene:b%%',
  '',
  'Line b one.',
  '',
  'Line b two.',
  '',
  '--- reviewed at 3/14/26',
  '',
  '## S3 · C %%scene:c%%',
  '',
  'Line %%cue:x%%c.',
  '',
  '## S4 · D %%scene:d%%',
  '',
  'Line d.',
  '',
].join('\n');

const moveScene = (doc: ScriptDoc, from: string, before: string) => {
  const i = doc.sections.findIndex((x) => x.kind === 'scene' && x.id === from);
  const [m] = doc.sections.splice(i, 1);
  doc.sections.splice(doc.sections.findIndex((x) => x.kind === 'scene' && x.id === before), 0, m);
  return doc;
};
const moveBlock = (doc: ScriptDoc, scene: string, i: number, dir: -1 | 1) => {
  const s = scenesOf(doc).find((x) => x.id === scene)!;
  const [b] = s.blocks.splice(i, 1);
  s.blocks.splice(i + dir, 0, b);
  return doc;
};

describe('VO that reads as Markdown structure', () => {
  const written = (text: string) => {
    const doc = parseScript('## S1 · A %%scene:a%%\n\nx\n');
    scenesOf(doc)[0].blocks[0].text = text;
    return serializeScript(doc);
  };
  const reread = (text: string) => scenesOf(parseScript(written(text)))[0].blocks[0];
  test('a numbered line is escaped at its dot, as Markdown has it', () => {
    assert.equal(written('1. Mix the blue.\n2. Add the red.'), '## S1 · A %%scene:a%%\n\n1\\. Mix the blue.\n2\\. Add the red.\n');
    assert.deepEqual(reread('1. Mix the blue.\n2. Add the red.'), { kind: 'vo', text: '1. Mix the blue.\n2. Add the red.', line: 3, lines: 2 });
  });
  test('the old escape still reads back', () => {
    assert.equal(scenesOf(parseScript('## S1 · A %%scene:a%%\n\n\\1. Mix the blue.\n'))[0].blocks[0].text, '1. Mix the blue.');
  });
  test('every tricky line reads back as typed', () => {
    for (const l of ['1. Mix', '1\\. Mix', '\\1. Mix', '12. Twelve', '1.5 litres a day', '- a dash', '# hash', '> quote', '--- reviewed at 2026-03-14', '--- reviewed at 3/14/26', '<!-- not a comment', '\\- escaped', '## heading', '| pipe', '**Status:** draft'])
      assert.equal(reread(l).text, l, l);
    for (const l of ['1) Mix', '1\\) Mix', '-', '--', '=', '===', '*', '+', '#', '1.', '1)', '\\-', 'Fifty %% off.', '%%%', 'a %\\% b', 'a %\\\\% b'])
      assert.equal(reread(`Above.\n${l}`).text, `Above.\n${l}`, l);
  });
  test('an escaped line with a CR or a line separator inside it reads back as typed: the escape is taken off', () => {
    for (const l of ['# one\rtwo', '1. one\rtwo', '- one two', '\\# one\rtwo']) assert.equal(reread(l).text, l, JSON.stringify(l));
  });
  test("a bracketed number is a list too, escaped at its bracket; a bare marker and a heading's underline are escaped", () => {
    assert.equal(written('1) Mix the blue.'), '## S1 · A %%scene:a%%\n\n1\\) Mix the blue.\n');
    // Under a line, `===` and `-` would make it a heading; alone, `-` and `1.` an empty list item.
    assert.equal(written('Mix.\n===\nAdd.\n-\nGo.\n--\n1.'), '## S1 · A %%scene:a%%\n\nMix.\n\\===\nAdd.\n\\-\nGo.\n\\--\n1\\.\n');
  });
  test('a %% with no pair is escaped: it hides nothing and pairs with no cue after it', () => {
    assert.equal(written('Fifty %% off.'), '## S1 · A %%scene:a%%\n\nFifty %\\% off.\n');
    assert.equal(written('Now %%cue:x%%fifty %% off.'), '## S1 · A %%scene:a%%\n\nNow %%cue:x%%fifty %\\% off.\n');
    const doc = parseScript('## S1 · A %%scene:a%%\n\nx\n\nNext %%cue:y%%one.\n');
    scenesOf(doc)[0].blocks[0].text = 'Stray %% here.';
    const out = serializeScript(doc);
    assert.equal(out, '## S1 · A %%scene:a%%\n\nStray %\\% here.\n\nNext %%cue:y%%one.\n');
    assert.deepEqual(scenesOf(parseScript(out))[0].blocks.map((b) => b.text), ['Stray %% here.', 'Next %%cue:y%%one.']);
  });
  test('a paragraph whose comment holds a blank line (a paste of one copied across two) is written and read back as one', () => {
    const text = 'Lead words %% aside one\n\naside two %% tail words. Then the %%cue:more%%more words.';
    assert.equal(written(text), `## S1 · A %%scene:a%%\n\n${text}\n`);
    assert.deepEqual(reread(text), { kind: 'vo', text, line: 3, lines: 3 });
  });
  test('a %% with no pair in front of a cue is the one escaped: the cue is whole, in the file and to the word clock', () => {
    const text = 'Cut it 50%% now %%cue:a%%then %%cue:c%%hit.';
    assert.equal(escapePct(text), 'Cut it 50%\\% now %%cue:a%%then %%cue:c%%hit.');
    assert.equal(reread(text).text, text);
    assert.deepEqual(cueIdsIn(sceneVO(scenesOf(parseScript(written(text)))[0])), ['a', 'c']);
    // Pairs before it stay pairs; a `%` run into a marker leaves the marker its own `%%`.
    assert.equal(escapePct('A %%aside%% b %% c %%cue:a%%d.'), 'A %%aside%% b %\\% c %%cue:a%%d.');
    assert.equal(escapePct('50%%%%cue:a%%d.'), '50%\\%\\%%cue:a%%d.');
    assert.equal(escapePct('%%x%%cue:a%%d.'), '%\\%x%%cue:a%%d.');
    for (const t of ['A %%aside%% b %% c %%cue:a%%d.', '50%%%%cue:a%%d.', '%%x%%cue:a%%d.', 'a %\\% %%cue:a%%b %% c']) assert.equal(reread(t).text, t, t);
  });
  test('a file an older editor wrote, its escape on the marker after a stray, reads as it meant: the cue whole', () => {
    const md = '## S1 · A %%scene:a%%\n\nCut it 50%% now %%cue:a%\\%then hit.\n';
    const doc = parseScript(md);
    assert.equal(scenesOf(doc)[0].blocks[0].text, 'Cut it 50%% now %%cue:a%%then hit.');
    // Kept as it is until the paragraph changes; then written as this editor writes it.
    assert.equal(serializeScript(doc), md);
    scenesOf(doc)[0].blocks[0].text += ' Go.';
    assert.equal(serializeScript(doc), '## S1 · A %%scene:a%%\n\nCut it 50%\\% now %%cue:a%%then hit. Go.\n');
  });
  test('every mix of %, backslash, cue and scene markers reads back as written, its %% pairing: none left over in the file', () => {
    const bits = ['%', '\\', ' ', 'x', '%%cue:a%%', '%%scene:b%%'];
    const all = (n: number): string[] => (n ? all(n - 1).flatMap((t) => bits.map((b) => t + b)) : ['']);
    for (const t of all(5).map((x) => `w ${x}`)) {
      const f = escapePct(t);
      assert.equal(((f.match(/%%/g) ?? []).length & 1), 0, t);
      assert.equal(reread(t).text, t, JSON.stringify(t));
    }
  });
  test("the word clock reads each paragraph as its file has it: a %% one leaves over doesn't pair with the next one's", () => {
    const sec = scenesOf(parseScript('## S1 · A %%scene:a%%\n\nFifty %\\% off the top.\n\nThen %%cue:hit%%we hit for seven.\n'))[0];
    assert.equal(sceneVO(sec), 'Fifty %\\% off the top.\n\nThen %%cue:hit%%we hit for seven.');
    assert.deepEqual(cueIdsIn(sceneVO(sec)), ['hit']);
  });
  test('a %% typed in Obsidian holds the paragraphs after it up to a plain %% that closes it, never past a cue', () => {
    const blocks = (md: string) => scenesOf(parseScript(md))[0].blocks.map((b) => b.text);
    const sec = scenesOf(parseScript('## S1 · A %%scene:a%%\n\nSay %% twice.\n\nThen %%cue:c%%loud.\n'))[0];
    assert.deepEqual(sec.blocks.map((b) => b.text), ['Say %% twice.', 'Then %%cue:c%%loud.']);
    assert.deepEqual(cueIdsIn(sceneVO(sec)), ['c']);
    assert.deepEqual(blocks('## S1 · A %%scene:a%%\n\nLead %% aside\n\nstill %% tail %%cue:c%%on.\n'), ['Lead %% aside\n\nstill %% tail %%cue:c%%on.']);
    // The cue comes first: Obsidian would end the comment at its first `%%`, so neither `%%` pairs and the cue is whole.
    const cut = scenesOf(parseScript('## S1 · A %%scene:a%%\n\nLead %% aside\n\n%%cue:c%%still %% tail.\n'))[0];
    assert.deepEqual(cut.blocks.map((b) => b.text), ['Lead %% aside', '%%cue:c%%still %% tail.']);
    assert.equal(sceneVO(cut), 'Lead %\\% aside\n\n%%cue:c%%still %\\% tail.');
  });
  test("an edited paragraph's line whose %% the file had unescaped, now left over, is written escaped: the file pairs as the editor does", () => {
    const doc = parseScript('## S1 · A %%scene:a%%\n\nSay %% twice.\nThen loud.\n');
    scenesOf(doc)[0].blocks[0].text = 'Say %% twice.\n%%cue:c%%Then loud.';
    const out = serializeScript(doc);
    assert.equal(out, '## S1 · A %%scene:a%%\n\nSay %\\% twice.\n%%cue:c%%Then loud.\n');
    assert.deepEqual(scenesOf(parseScript(out))[0].blocks.map((b) => b.text), ['Say %% twice.\n%%cue:c%%Then loud.']);
  });
});

describe('HTML comments', () => {
  test('a comment over several lines is one raw block, blank lines and all', () => {
    const doc = parseScript('## S1 · A %%scene:a%%\n\nSpoken.\n<!--\nhidden html comment\n\nmore hidden\n-->\nSpoken again.\n');
    assert.deepEqual(scenesOf(doc)[0].blocks.map((b) => [b.kind, b.text]), [
      ['vo', 'Spoken.'],
      ['raw', '<!--\nhidden html comment\n\nmore hidden\n-->'],
      ['vo', 'Spoken again.'],
    ]);
  });
  test('a one-line comment is raw as before', () => {
    assert.deepEqual(scenesOf(parseScript('## S1 · A\n\n<!-- note -->\nSpoken.\n'))[0].blocks.map((b) => b.kind), ['raw', 'vo']);
  });
  test('a heading inside a closed comment is not a section', () => {
    const doc = parseScript('## S1 · A\n\n<!--\n## S2 · Old\nold words\n-->\nSpoken.\n\n## S3 · C\n\nMore.\n');
    assert.deepEqual(scenesOf(doc).map((s) => s.heading), ['S1 · A', 'S3 · C']);
    assert.deepEqual(scenesOf(doc)[0].blocks.map((b) => b.kind), ['raw', 'vo']);
  });
  test('an unclosed comment hides the rest of its section, not the headings after it', () => {
    const doc = parseScript('## S1 · A\n\n<!--\nhidden\n\n## S2 · B\n\nSpoken.\n');
    assert.deepEqual(scenesOf(doc).map((s) => [s.heading, s.blocks.map((b) => b.kind)]), [
      ['S1 · A', ['raw']],
      ['S2 · B', ['vo']],
    ]);
  });
  test('a changed section keeps the comment whole', () => {
    const doc = parseScript('## S1 · A %%scene:a%%\n\n<!--\nhidden\n\nmore\n-->\nSpoken.\n');
    scenesOf(doc)[0].heading = 'S2 · A';
    assert.equal(serializeScript(doc), '## S2 · A %%scene:a%%\n\n<!--\nhidden\n\nmore\n-->\nSpoken.\n');
    scenesOf(doc)[0].blocks.unshift({ kind: 'vo', text: 'New.' });
    assert.equal(serializeScript(doc), '## S2 · A %%scene:a%%\n\nNew.\n\n<!--\nhidden\n\nmore\n-->\nSpoken.\n');
  });
  test('one left open takes in no blank line at the end of its section: a save adds none, wherever the scene goes', () => {
    const md = '## S1 · A %%scene:a%%\n\n<!--\nhidden\n\n## S2 · B %%scene:b%%\n\nSpoken.\n\n<!--\nopen\n';
    const doc = parseScript(md);
    assert.deepEqual(scenesOf(doc).map((s) => s.blocks.at(-1)?.text), ['<!--\nhidden', '<!--\nopen']);
    scenesOf(doc)[1].blocks[0].text = 'Spoken, edited.';
    assert.equal(serializeScript(doc), md.replace('Spoken.', 'Spoken, edited.'));
    const moved = parseScript(serializeScript(moveScene(parseScript(md), 'b', 'a')));
    assert.deepEqual(scenesOf(moved).map((s) => s.blocks.at(-1)?.text), ['<!--\nopen', '<!--\nhidden']);
  });
});

describe('%% comments and code fences, read as Obsidian reads them: whichever opens first holds the other off', () => {
  const shape = (md: string) => scenesOf(parseScript(md)).map((s) => [s.id, s.blocks.map((b) => [b.kind, b.text])]);
  test('a heading inside a %% comment is not a section, and a save writes no marker into it', () => {
    const md = '## S1 · A %%scene:a%%\n\nLine one.\n\n%%\n## S2 · Old\nold words\n%%\n\nLine two.\n\n## S3 · C %%scene:c%%\n\nMore.\n';
    assert.deepEqual(shape(md), [
      ['a', [['vo', 'Line one.'], ['vo', '%%\n## S2 · Old\nold words\n%%'], ['vo', 'Line two.']]],
      ['c', [['vo', 'More.']]],
    ]);
    assert.equal(roundTrip(md), md);
  });
  test('a fence inside a %% comment is hidden text: it opens no fence to swallow the scenes after it', () => {
    const md = '## S1 · A %%scene:a%%\n\nLine one.\n\n%% old:\n```\n%%\n\n## S2 · B %%scene:b%%\n\nLine two.\n\n%%\n```\n%%\n\n## S3 · C %%scene:c%%\n\nMore.\n';
    assert.deepEqual(shape(md), [
      ['a', [['vo', 'Line one.'], ['vo', '%% old:\n```\n%%']]],
      ['b', [['vo', 'Line two.'], ['vo', '%%\n```\n%%']]],
      ['c', [['vo', 'More.']]],
    ]);
    assert.equal(roundTrip(md), md);
  });
  test('a %% inside a fence is code: it opens no comment to hide the headings after it', () => {
    const md = '## S1 · A %%scene:a%%\n\n```\n50%% off\n## not a heading\n```\n\nLine %%cue:x%%one.\n\n## S2 · B %%scene:b%%\n\nVO %%cue:y%%two.\n';
    assert.deepEqual(shape(md), [
      ['a', [['raw', '```\n50%% off\n## not a heading\n```'], ['vo', 'Line %%cue:x%%one.']]],
      ['b', [['vo', 'VO %%cue:y%%two.']]],
    ]);
  });
  test('only a fence or comment that closes counts, and a stray %% never takes the next scene: in Obsidian its marker would close it', () => {
    const md = '## S1 · A %%scene:a%%\n\nWords 50%% off.\n\n```\n## not a heading\n```\n\n```\n\n## S2 · B %%scene:b%%\n\n> Note.\n';
    assert.deepEqual(
      scenesOf(parseScript(md)).map((s) => s.id),
      ['a', 'b'],
    );
    assert.deepEqual(shape(md)[1], ['b', [['note', 'Note.']]]);
  });
  test('a stray fence is a line of its own: it takes no scene with it, and leaves the VO after it spoken', () => {
    const md = '## S1 · A %%scene:a%%\n\n```\n\nOne %%cue:o%%line.\n\n## S2 · B %%scene:b%%\n\nLine two.\n\n## S3 · C %%scene:c%%\n\n```\ncode\n```\n';
    assert.deepEqual(shape(md), [
      ['a', [['raw', '```'], ['vo', 'One %%cue:o%%line.']]],
      ['b', [['vo', 'Line two.']]],
      ['c', [['raw', '```\ncode\n```']]],
    ]);
    assert.equal(roundTrip(md), md);
  });
  test('so is a stray HTML comment: one closed in a later scene hides no marked heading', () => {
    const md = '## S1 · A %%scene:a%%\n\n<!--\n\n## S2 · B %%scene:b%%\n\nLine two.\n\n<!-- old\n-->\n';
    assert.deepEqual(scenesOf(parseScript(md)).map((s) => s.id), ['a', 'b']);
    assert.equal(roundTrip(md), md);
  });
  test('a reviewed marker that opens a comment keeps what it hides, save after save', () => {
    let text = '## S1 · A %%scene:a%%\n\nLine one.\n\n--- reviewed at 3/14/26 %%\nhidden note\n%%\n\nLine two.\n';
    assert.deepEqual(shape(text)[0][1], [['vo', 'Line one.'], ['reviewed', '--- reviewed at 3/14/26 %%\nhidden note\n%%'], ['vo', 'Line two.']]);
    for (let k = 1; k <= 3; k++) {
      const doc = parseScript(text);
      scenesOf(doc)[0].blocks[0].text += ' x';
      text = serializeScript(doc);
      assert.equal(text, `## S1 · A %%scene:a%%\n\nLine one.${' x'.repeat(k)}\n\n--- reviewed at 3/14/26 %%\nhidden note\n%%\n\nLine two.\n`);
    }
  });
  test('what a comment hides stays in the block it opened in, and a regenerated scene writes it back as it was', () => {
    const md = '## S1 · A %%scene:a%%\n\nWords %%aside\n\n> not a note\n--- reviewed at 3/14/26\n1. not a list\nstill aside%% more words.\n\n> Note %%one\n- hidden\n%% here.\n\nLast line.\n';
    assert.deepEqual(shape(md), [
      ['a', [
        ['vo', 'Words %%aside\n\n> not a note\n--- reviewed at 3/14/26\n1. not a list\nstill aside%% more words.'],
        ['note', 'Note %%one\n- hidden\n%% here.'],
        ['vo', 'Last line.'],
      ]],
    ]);
    const doc = parseScript(md);
    scenesOf(doc)[0].blocks[2].text = 'Last line, edited.';
    assert.equal(serializeScript(doc), md.replace('Last line.', 'Last line, edited.'));
  });
});

describe('bookkeeping sections', () => {
  const kinds = (heading: string) => parseScript(`## ${heading}\n\nWords.\n`).sections[0].kind;
  test('the whole heading is the name, perhaps qualified', () => {
    for (const h of ['Open flags', 'Open flags (for review)', 'Open flags (VO changes — for review)', 'Flags', 'Notes', 'Note', 'Notes: for the editor', 'Sources', 'References', 'Changelog', 'Appendix - figures', 'Review', 'Storyboard', 'TODO', 'todo'])
      assert.equal(kinds(h), 'raw', h);
  });
  test('a heading that only starts with one is a scene', () => {
    for (const h of ['Sources of value', 'Review the plan', 'Notes on tempo', 'Flagship products', 'Storyboarding the turn']) assert.equal(kinds(h), 'scene', h);
  });
  test("a line of bold metadata under a scene's heading is a paragraph like any other", () => {
    const sc = scenesOf(parseScript('## S1 · A %%scene:a%%\n\n**Status:** draft\n\nWords.\n'))[0];
    assert.deepEqual(sc.blocks.map((b) => [b.kind, b.text]), [['vo', '**Status:** draft'], ['vo', 'Words.']]);
  });
  test('a scene marker makes any heading a scene', () => {
    assert.equal(kinds('Review %%scene:review%%'), 'scene');
  });
  test('a scene title with their name is one, S-number or not', () => {
    for (const t of ['Open flags', 'S7 · Open flags', 'notes', 'S2: TODO', 'Notes: for the editor']) assert.ok(bookkeepingTitle(t), t);
    for (const t of ['Sources of value', 'S3 · Review the plan', 'Opening']) assert.ok(!bookkeepingTitle(t), t);
  });
  test('a scene ends in a rule with a blank line above it; right under a paragraph, the rule is the paragraph\'s', () => {
    const rule = (body: string) => endingRule(scenesOf(parseScript(`## S1 · A %%scene:a%%\n\n${body}`))[0]);
    assert.equal(rule('One.\n\n---\n\n## Open flags\n\n- A flag.\n'), 1);
    assert.equal(rule('One.\n\n***\n'), 1);
    assert.equal(rule('---\n'), 0);
    assert.equal(rule('One.\n---\n'), -1);
    assert.equal(rule('One.\n\n--- reviewed at 3/14/26\n'), -1);
    assert.equal(rule('One.\n\n---\n\nTwo.\n'), -1);
  });
});

describe('a note', () => {
  const note = (text: string) => {
    const d = parseScript('## S1 · A %%scene:a%%\n\n> Was.\n\nOne.\n');
    scenesOf(d)[0].blocks[0].text = text;
    return serializeScript(d);
  };
  test('ending on an Enter writes no bare `>` line; a blank line inside it stays', () => {
    assert.equal(note('A note.\n'), '## S1 · A %%scene:a%%\n\n> A note.\n\nOne.\n');
    assert.equal(note('A note.\n\n'), '## S1 · A %%scene:a%%\n\n> A note.\n\nOne.\n');
    assert.equal(note('A note.\n\nMore.'), '## S1 · A %%scene:a%%\n\n> A note.\n>\n> More.\n\nOne.\n');
  });
  test('read with a bare `>` line at its end: no text of its own, and the line keeps its bytes while the note is not edited', () => {
    const md = '## S1 · A %%scene:a%%\n\n> A note.\n>\n\nOne.\n';
    const d = parseScript(md);
    assert.equal(scenesOf(d)[0].blocks[0].text, 'A note.');
    scenesOf(d)[0].blocks[1].text = 'One!';
    assert.equal(serializeScript(d), md.replace('One.', 'One!'));
  });
});

describe('reviewedVO', () => {
  test('every VO line above the last marker, by its words', () => {
    assert.deepEqual(reviewedVO(parseScript(md)), ['Line a.', 'Line b one.', 'Line b two.']);
  });
  test('none without a marker', () => {
    assert.deepEqual(reviewedVO(parseScript('## S1 · A\n\nLine a.\n')), []);
  });
  test('reordering on either side of the marker changes nothing', () => {
    const before = reviewedVO(parseScript(md));
    assert.deepEqual(reviewedVO(moveBlock(parseScript(md), 'b', 0, 1)), before);
    assert.deepEqual(reviewedVO(moveScene(parseScript(md), 'd', 'c')), before);
  });
  test('the scene holding the marker moved above another scene leaves that one unapproved', () => {
    assert.deepEqual(reviewedVO(moveScene(parseScript(md), 'b', 'a')), ['Line b one.', 'Line b two.']);
  });
  test('a scene moved across the marker changes it', () => {
    assert.deepEqual(reviewedVO(moveScene(parseScript(md), 'c', 'b')), ['Line a.', 'Line b one.', 'Line b two.', 'Line c.']);
    assert.deepEqual(reviewedVO(moveScene(parseScript(md), 'a', 'd')), ['Line b one.', 'Line b two.']);
  });
  test('the scene holding the marker, moved past others, changes it', () => {
    assert.deepEqual(reviewedVO(moveScene(parseScript(md), 'b', 'd')), ['Line a.', 'Line b one.', 'Line b two.', 'Line c.']);
  });
  test('the marker moved over a paragraph changes it; a note moved over it does not', () => {
    // Blocks of S2: VO, VO, marker.
    assert.deepEqual(reviewedVO(moveBlock(parseScript(md), 'b', 2, -1)), ['Line a.', 'Line b one.']);
    const notes = parseScript(md.replace('Line b two.', '> A note.'));
    assert.deepEqual(reviewedVO(moveBlock(notes, 'b', 1, 1)), reviewedVO(parseScript(md.replace('Line b two.', '> A note.'))));
  });
});

describe('aboveReview', () => {
  const across = (doc: ScriptDoc) => {
    // S1's paragraph down to the start of S2: the same VO above the marker, in another scene.
    const [a, b] = scenesOf(doc);
    b.blocks.unshift(a.blocks.splice(1, 1)[0]);
    return doc;
  };
  test('a paragraph moved across a heading above the marker changes it, though the lines it approves are the same', () => {
    assert.deepEqual(reviewedVO(across(parseScript(md))), reviewedVO(parseScript(md)));
    assert.notEqual(aboveReview(across(parseScript(md))), aboveReview(parseScript(md)));
  });
  test('below the last marker, or a cue anywhere, changes nothing', () => {
    const before = aboveReview(parseScript(md));
    const doc = parseScript(md);
    const [, b, c, d] = scenesOf(doc);
    d.blocks.unshift(c.blocks.splice(0, 1)[0]);
    b.blocks[0].text = `%%cue:y%%\n${b.blocks[0].text}`;
    assert.equal(aboveReview(doc), before);
  });
  test('empty without a marker', () => {
    assert.equal(aboveReview(parseScript('## S1 · A\n\nLine a.\n')), '');
  });
});

describe('S-numbers', () => {
  const heads = (hs: string[]) => parseScript(hs.map((h, i) => `## ${h} %%scene:s${i}%%\n\nLine ${i}.\n`).join('\n'));
  test('read as renumber reads them: not an S2a, and only a capital S', () => {
    assert.equal(sNumber('S2 · Framing'), 'S2 · ');
    assert.equal(sNumber('S12: Recap'), 'S12: ');
    assert.equal(sNumber('S2a · Alternative'), undefined);
    assert.equal(sNumber('s2 · lower'), undefined);
    assert.equal(sNumber('Introduction'), undefined);
  });
  test('from a scene on: the ones before keep theirs, gap and all, and the count goes on from the last', () => {
    const doc = heads(['Introduction', 'S1 · A', 'S3 · B', 'S4 · C', 'S6 · D']);
    renumber(doc, 3);
    assert.deepEqual(scenesOf(doc).map((x) => x.heading), ['Introduction', 'S1 · A', 'S3 · B', 'S4 · C', 'S5 · D']);
    renumber(doc);
    assert.deepEqual(scenesOf(doc).map((x) => x.heading), ['Introduction', 'S1 · A', 'S2 · B', 'S3 · C', 'S4 · D']);
  });
});

describe('a new scene title', () => {
  test('loses an S-number typed with it: renumber gives it one', () => {
    assert.equal(bareTitle('S1b · The alternative'), 'The alternative');
    assert.equal(bareTitle(' S2: Recap '), 'Recap');
    assert.equal(bareTitle('s3 - The ladder'), 'The ladder');
    assert.equal(bareTitle('S10 · '), '');
    assert.equal(bareTitle('Sales talk'), 'Sales talk');
    assert.equal(bareTitle('S-numbers'), 'S-numbers');
    const doc = parseScript(md);
    doc.sections.splice(1, 0, { kind: 'scene', id: 'alt', heading: `S0 · ${bareTitle('S1b · The alternative')}`, blocks: [] });
    renumber(doc);
    assert.deepEqual(
      scenesOf(doc).map((s) => s.heading),
      ['S1 · A', 'S2 · The alternative', 'S3 · B', 'S4 · C', 'S5 · D'],
    );
  });
});

describe('badMarkers: comments that look like a marker but the parser passes over', () => {
  const md = [
    '# T', // 1
    '', // 2
    '## S1 · Opening %%scene:Odd Name%%', // 3
    '', // 4
    '> **Open.** %%cue:in a note%% not VO.', // 5
    '', // 6
    'Kept %%cue:ok%%words and %%cue:Bad Name%%these.', // 7
    'Second line %%cue:bot.tom%%here.', // 8
    '', // 9
    '%%cue: spaced%%Next paragraph %%todo: retime%% and %%Cue:Upper%%this.', // 10
    '', // 11
    '%%commented out', // 12
    '%%cue:hidden one%% inside it%%', // 13
    '', // 14
    '## S2 · Fine %%scene:fine%%', // 15
    '', // 16
    'All %%cue:good_1%%good %%cue:good-2%%here.', // 17
    '',
  ].join('\n');
  test('each with its line and the marker as it would be read; good markers, notes and other comments pass', () => {
    assert.deepEqual(badMarkers(parseScript(md)), [
      'line 3: %%scene:Odd Name%% is no scene marker (an id is letters, digits, - and _), so the heading reads it as part of its title: write %%scene:Odd-Name%%',
      'line 7: %%cue:Bad Name%% is no cue (an id is letters, digits, - and _), so nothing is timed to it: write %%cue:Bad-Name%%',
      'line 8: %%cue:bot.tom%% is no cue (an id is letters, digits, - and _), so nothing is timed to it: write %%cue:bot-tom%%',
      'line 10: %%cue: spaced%% is no cue (an id is letters, digits, - and _), so nothing is timed to it: write %%cue:spaced%%',
      'line 10: %%Cue:Upper%% is no cue (an id is letters, digits, - and _), so nothing is timed to it: write %%cue:Upper%%',
    ]);
  });
  test('line numbers hold with no preamble and CRLF lines', () => {
    assert.deepEqual(badMarkers(parseScript('## S1 · A %%scene:a%%\r\n\r\nWords %%cue:x y%%here.\r\n')), [
      'line 3: %%cue:x y%% is no cue (an id is letters, digits, - and _), so nothing is timed to it: write %%cue:x-y%%',
    ]);
  });
  test("the starter project's scripts have none", () => {
    for (const f of shipped()) assert.deepEqual(badMarkers(parseScript(readFileSync(f, 'utf8'))), [], f);
  });
});

describe('pairedApart: paragraphs Obsidian pairs otherwise than the editor', () => {
  const S = '## S1 · A %%scene:a%%\n\n';
  test('a `%%` typed in Obsidian that pairs across a marker there, and is left over to the editor', () => {
    assert.deepEqual(pairedApart(`${S}And %%see%%cue:k1%%later%% it hits.\n`), [
      'line 3: Obsidian pairs this paragraph\'s %% otherwise than the editor and the word clock: Obsidian shows "cue:k1" where the clock reads "%%see later%%". Write a %% meant as text %\\%, and end a comment before a marker.',
    ]);
    assert.deepEqual(pairedApart(`${S}Words.\n\nFifty %% off %%cue:x%%the top, 100%% more.\n`), [
      'line 5: Obsidian pairs this paragraph\'s %% otherwise than the editor and the word clock: Obsidian shows "cue:x" where the clock reads "%% off the top, 100%%". Write a %% meant as text %\\%, and end a comment before a marker.',
    ]);
  });
  test('as the editor writes it, escaped, or a comment either side of a marker, both read it alike', () => {
    assert.deepEqual(pairedApart(`${S}Fifty %\\% off %%cue:x%%the top, 100%\\% more.\n`), []);
    assert.deepEqual(pairedApart(`${S}A %%note%% b %%cue:x%%c %%more%% d.\n\n\\## Not a heading %%cue:y%%here.\n`), []);
    assert.deepEqual(pairedApart(`${S}A %%note\nstill%% words %%cue:x%%here.\n`), []);
  });
  test("the starter project's scripts have none", () => {
    for (const f of shipped()) assert.deepEqual(pairedApart(readFileSync(f, 'utf8')), [], f);
  });
});

describe("a video's id and title, from its script's file name", () => {
  test('a first word with a digit in it is the id, the rest the title; else the whole name is the title and its slug the id', () => {
    assert.deepEqual(lessonFromFileName('T1 Opening Moves.md'), { id: 'T1', title: 'Opening Moves' });
    assert.deepEqual(lessonFromFileName('E2-04 The long way.MD'), { id: 'E2-04', title: 'The long way' });
    assert.deepEqual(lessonFromFileName('welcome.md'), { id: 'welcome', title: 'welcome' });
    // An id names files and compositions: a code's dots and underscores become dashes.
    assert.deepEqual(lessonFromFileName('E1.2 Second half.md'), { id: 'E1-2', title: 'Second half' });
    assert.deepEqual(lessonFromFileName('S2_E3 Pilot.md'), { id: 'S2-E3', title: 'Pilot' });
    // A title no id can be made from gets one of its own, the same every time, and two such titles get two.
    const [a, b] = [lessonFromFileName('光の速さ.md'), lessonFromFileName('音の速さ.md')];
    assert.match(a.id, /^video-[a-z0-9]+$/);
    assert.equal(a.id, lessonFromFileName('光の速さ.md').id);
    assert.notEqual(a.id, b.id);
    assert.deepEqual(lessonFromFileName('How Bond Yields Work.md'), { id: 'how-bond-yields-work', title: 'How Bond Yields Work' });
  });
  test('a " - Script" ending, with any dash, is not part of the title', () => {
    // A hyphen, an em dash and an en dash.
    const [em, en] = [String.fromCharCode(0x2014), String.fromCharCode(0x2013)];
    for (const name of ['T1 Opening - Script.md', `T1 Opening ${em} Script.md`, `T1 Opening ${en} script.md`]) assert.deepEqual(lessonFromFileName(name), { id: 'T1', title: 'Opening' }, name);
  });
  test('videos go in order of id, numbers read as numbers', () => {
    assert.deepEqual(['E10', 'E2', 'welcome', 'E1'].sort(lessonOrder), ['E1', 'E2', 'E10', 'welcome']);
  });
});
