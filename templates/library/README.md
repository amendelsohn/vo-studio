# The starter library

What a new project's library starts with: 13 components, 10 layouts and 3 scene templates. `vo-studio init` copies
this folder into the project's `content/library/`, and `vo-studio library add core` adds it to a project that was
started without it. From then on the docs are the project's own: edit them in the editor's Layouts and Components
modes, rename them, delete the ones you do not use.

- A **component** is a small piece with its own box: a note, a stamp, a numbered row. Drop it anywhere.
- A **layout** fills the frame and arranges things in it: a checklist, two columns, a bar chart.
- A **scene template** is a whole scene to start from: instances of the docs above, already timed to cues.

A **slot** is what a use of a doc fills in: a line of text, a number. Every slot here has a default, so a doc shows
something the moment it is placed. A **cue** is a moment the doc's parts land on. A scene maps a doc's cues onto the
words of its narration; one left unmapped lands a few frames after the instance comes on.

Nothing here needs a plugin or a file under `public/`. The text is in the theme's own face and colours (`accent`,
`good`, `bad`, `dim`), so the docs follow a project's theme. The scene templates name no background: a scene made
from one takes the project's.

## Components

| id | name | what it is for | slots | cues |
| --- | --- | --- | --- | --- |
| `cp-note` | Note | A plate with a gold headline and one line under it: a term and what it means, or the point of a beat. | `head`, `body` | none |
| `cp-note-bad` | Note: bad | The note in red: a cost, a warning, a mistake. | `head`, `body` | none |
| `cp-note-good` | Note: good | The note in green: a gain, a tip, the right answer. | `head`, `body` | none |
| `cp-pause` | Pause and think | A pause mark and a question, for the beat where the viewer stops the video and works it out. | `question` | none |
| `cp-rule` | Rule and exception | A rule of thumb in white with its exception under it in gold. | `rule`, `except` | none |
| `cp-stamp` | Stamp | The gold stamp that lands a result: a total, an answer, a verdict in a few words. | `text` | none |
| `cp-verdict-bad` | Verdict: bad | A cross and a one-word verdict on the worse option: BAD, or a short phrase. | `text` | none |
| `cp-verdict-good` | Verdict: good | A check and a one-word verdict on the better option: GOOD, or a short phrase. | `text` | none |
| `cp-step` | Step number | A numbered disc for a step or a ranked item. | `n` | none |
| `cp-row-check` | Row: check | A check and a line of text: one point of a recap, or one thing done. | `text` | none |
| `cp-row-cross` | Row: cross | A cross and a line of text: one thing to avoid. | `text` | none |
| `cp-row-step` | Row: numbered | A numbered disc and a line of text: one step of a sequence, or one item of a ranked list. | `n`, `text` | none |
| `cp-big-number` | Big number | One number that is the point, in a disc, with a label under it: a total, a score, a count. | `value`, `label` | none |

## Layouts

| id | name | what it is for | slots | cues |
| --- | --- | --- | --- | --- |
| `ly-bars` | Bar chart | Four bars on a baseline, each with its number over it and its name under it, on b1 to b4: sales by week, or scores by round. | `value1`, `label1`, `value2`, `label2`, `value3`, `label3`, `value4`, `label4` | `b1`, `b2`, `b3`, `b4` |
| `ly-columns-2` | Two columns | Two columns of short lines under a heading each: pros and cons, before and after, theirs and yours. | `colA`, `colA1`, `colA2`, `colA3`, `colB`, `colB1`, `colB2`, `colB3` | `a`, `a1`, `a2`, `a3`, `b`, `b1`, `b2`, `b3` |
| `ly-grid-2x2` | Two by two | One choice down the side, another across the top, and what each pairing comes to in the four cells, which land on c1 to c4 left to right, top to bottom. | `colA`, `colB`, `rowA`, `rowB`, `cell1`, `cell2`, `cell3`, `cell4` | `c1`, `c2`, `c3`, `c4` |
| `ly-checklist` | Checklist | Five checked rows, one per cue (k1 to k5): a recap, or a list of things done. | `item1`, `item2`, `item3`, `item4`, `item5` | `k1`, `k2`, `k3`, `k4`, `k5` |
| `ly-mistakes` | Mistakes | Four crossed rows, one per cue (x1 to x4): mistakes to avoid, or myths to drop. | `item1`, `item2`, `item3`, `item4` | `x1`, `x2`, `x3`, `x4` |
| `ly-steps` | Numbered steps | Five numbered rows, one per cue (s1 to s5): the steps of a process, or a ranked list. | `item1`, `item2`, `item3`, `item4`, `item5` | `s1`, `s2`, `s3`, `s4`, `s5` |
| `ly-flow` | Flow | Three boxes joined by arrows, each with an optional line under it, on b1 to b3. | `box1`, `sub1`, `box2`, `sub2`, `box3`, `sub3` | `b1`, `b2`, `b3` |
| `ly-rail` | Step rail | Up to six steps on a rail, lit gold one at a time on s1 to s6; a step turns green once it is past. | `step1`, `step2`, `step3`, `step4`, `step5`, `step6`, `detail` | `s1`, `s2`, `s3`, `s4`, `s5`, `s6`, `d` |
| `ly-key-idea` | Key idea | One idea in big type with a line under it on cue s: the video's thesis, or a rule to remember. | `idea`, `support` | `s` |
| `ly-title-card` | Title card | A video's opening frame: the series and the part on top, the video's title under it in gold. | `title`, `subtitle` | none |

## Scene templates

A template has no slots of its own: fill the instances it places.

| id | name | what it is for | slots | cues |
| --- | --- | --- | --- | --- |
| `tp-recap` | Recap and next step | A video's close: three points to remember, each with a check (first, second, third), then one thing to try on next. | none | `first`, `second`, `third`, `next` |
| `tp-steps` | Steps, one by one | A heading and five numbered steps, each landing as it is said: first, second, third, fourth, fifth. | none | `first`, `second`, `third`, `fourth`, `fifth` |
| `tp-title` | Title, then the plan | A video's opening: the title card, then a note on plan with what the viewer will get from it. | none | `plan` |

## In text

The words in a slot take the editor's text markup: `*gold*` marks the words to hold on to, `{good:+3}` and
`{bad:-2}` tone a few words, and `{warn}`, `{check}` or `{cross}` draw an icon in the line.

## Ids

A plugin's pack may place these docs by id (a card game's layout with a `cp-note` beside the card). `vo-studio library
add` leaves a doc the project already has as it is, so such a pack uses the project's copy. If you change a doc's
slots or its size, the docs that place it change with it.
