// What is heard of VO, and the words of a line. Run: node scripts/test.mjs src/doc/vo
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cueIdsIn, hasOpenTag, heardText, isTagged, lineWords, spokenText, voTokens } from './vo';

const TAG = '[NEW VO: not approved]';

describe('the NEW VO tag', () => {
  test('a tag comes out of what is heard', () => {
    assert.equal(spokenText(`${TAG} When you pick a name.`), 'When you pick a name.');
    assert.deepEqual(voTokens(`${TAG} When you pick a name.`).toks, ['When', 'you', 'pick', 'a', 'name.']);
  });

  test("so does a project's own tag: anything that opens with [NEW VO and closes on its line", () => {
    for (const tag of ['[NEW VO]', '[NEW VO, for review]', `[NEW VO ${String.fromCharCode(0x2014)} draft by the agent]`]) {
      assert.equal(spokenText(`${tag} When you pick a name.`), 'When you pick a name.', tag);
      assert.ok(isTagged(`${tag} Words.`), tag);
      assert.ok(!hasOpenTag(`${tag} Words.`), tag);
    }
  });

  test('an unclosed [NEW VO hides nothing on the lines after it', () => {
    const vo = `[NEW VO\nHere is what we covered.\n\nA full list is 4 names [sic].`;
    assert.equal(spokenText(vo), `[NEW VO\nHere is what we covered.\n\nA full list is 4 names [sic].`);
    assert.equal(voTokens(vo).toks.length, 14);
    assert.ok(hasOpenTag('[NEW VO'));
    assert.ok(!hasOpenTag(`${TAG} Words.`));
    assert.ok(!hasOpenTag('%%[NEW VO%%Words.'));
  });

  test('tagged means the tag first in the words of the line', () => {
    assert.ok(isTagged(`${TAG} Words.`));
    assert.ok(isTagged(`  %%cue:a%%${TAG} Words.`));
    assert.ok(!isTagged(`%%${TAG}%% Words.`));
    assert.ok(!isTagged('%%[NEW VO%%Every name you pick.'));
    assert.ok(!isTagged(`Words ${TAG}`));
    assert.ok(!isTagged('[NEW VO Words.'));
  });
});

describe('comments', () => {
  test('a comment over several lines blanks them and keeps the breaks', () => {
    assert.equal(heardText('one %%x\ny\nz%% two\nthree'), 'one \n\n two\nthree');
  });

  test('a cue lands on the word after it, and a comment ends the word before it', () => {
    const { toks, cues } = voTokens('Here is %%cue:r%%what we cov%%x%%ered.');
    assert.deepEqual(toks, ['Here', 'is', 'what', 'we', 'cov', 'ered.']);
    assert.deepEqual(cues, [{ id: 'r', tok: 2 }]);
  });

  test('a cue inside a tag still counts', () => {
    assert.deepEqual(voTokens('[NEW VO %%cue:a%%— x] Words here.'), { toks: ['Words', 'here.'], cues: [{ id: 'a', tok: 0 }] });
  });

  test('cueIdsIn finds the cues voTokens times: whole comments, the %% paired left to right as Obsidian pairs them', () => {
    const cases: [string, string[]][] = [
      ['%%%cue:x%% Word.', []],
      ['%%cue:x%%% Word.', ['x']],
      ['%%%%cue:x%% Word.', []],
      ['A %%cue:a%%b %%note%%c %%cue:d%%e', ['a', 'd']],
      ['%%cue:a %%cue:b%%', []],
      ['[NEW VO %%cue:a%%— x] Words.', ['a']],
    ];
    for (const [text, ids] of cases) {
      assert.deepEqual(cueIdsIn(text), ids, text);
      assert.deepEqual(voTokens(text).cues.map((c) => c.id), ids, text);
    }
  });
});

describe('lineWords', () => {
  test('takes out comments, keeps everything else', () => {
    assert.equal(lineWords('Here is %%cue:r%%what we covered.'), 'Here is what we covered.');
    assert.equal(lineWords('Rising Tide: costs zero, %%a%b%%pays out four.'), 'Rising Tide: costs zero, pays out four.');
    assert.equal(lineWords('Words.\r'), 'Words.\r');
    assert.equal(lineWords('%%cue:start%%%%cue:starting%%'), '');
    assert.equal(lineWords('Unclosed %%comment'), 'Unclosed %%comment');
  });

  test('is what the blame filter writes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vo-studio-vo-'));
    try {
      const lines = ['Here is %%cue:r%%what we covered.', 'Costs zero, %%a%b%%pays out four.\r', '%%[NEW VO%%Author line.', '%%%x%% and %% open', 'Plain line.', ''];
      const file = join(dir, 'x.md');
      writeFileSync(file, lines.join('\n'));
      const filter = fileURLToPath(new URL('../../editor/server/blame-filter.ts', import.meta.url));
      const r = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', filter, file], { encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stderr, '');
      assert.equal(r.stdout, lines.map(lineWords).join('\n'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
