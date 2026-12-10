# Script format

A video's script is one Markdown file. It is the file of record: the editor reads it, lets you edit it, and writes back only the lines you changed. You can also write and edit it in any text editor. This page describes the format the parser reads, so a script written by hand, by another tool or by an AI assistant comes out the way you expect.

The parser is `editor/shared/script-md.ts`. The words-and-cues reader is `src/doc/vo.ts`.

## A complete example

```markdown
# How compound interest works

Anything up here is the preamble. The editor keeps it and never reads it.

## S1 · The idea %%scene:the-idea%%

> A jar of coins. A second, taller jar fades in beside it.

%%cue:jar%%Put a hundred pounds in a jar that pays ten percent a year.
After one year you have %%cue:first%%a hundred and ten.

The second year pays ten percent of %%cue:second%%the hundred and ten.

## S2 · The curve %%scene:the-curve%%

> A line chart that bends upwards.

%%cue:curve%%Do that for thirty years and the line stops looking like a line.

## Notes

- check the thirty-year figure
```

This file has two scenes. The first has one visual note, two voiceover paragraphs and three cues. The `## Notes` section at the end is not a scene.

## Which files are scripts

By default every `.md` file under the project's `scripts/` folder is a script, in subfolders too. Three kinds of file are passed over:

- a file called `README.md`,
- a file whose name starts with `_` or `.`,
- anything in a folder whose name starts with `_` or `.`, or in `node_modules`.

The `scripts` and `scriptPattern` settings change the folder and the file-name test. See [Configuration](configuration.md).

## The video's id and title

The id and the title come from the file name.

| File name | Id | Title |
|---|---|---|
| `How bond yields work.md` | `how-bond-yields-work` | How bond yields work |
| `E12 Bond yields.md` | `E12` | Bond yields |
| `2024-03 Recap.md` | `2024-03` | Recap |

If the name opens with a token that has a digit in it, that token is the id and the rest is the title. Otherwise the whole name is the title and the id is the title as a slug: lower case, with every run of other characters turned into a hyphen. A trailing ` - Script` is left out of both.

For a file named after its title alone, a `# ` heading at the top of the file (before the first `##`) replaces the title, so you can spell it with capitals the file name does not have.

An id is letters, digits and hyphens, nothing else. The New video dialog takes only those in its **Id** field, and the editor refuses to open a video whose file name gives an id with another character in it, such as the dot in `E1.2 Recap.md`. The id names the staging file (`content/videos/<id>.json`), the takes folder (`public/vo/<id>/`) and the rendered files, so renaming a script to a different id leaves all of those behind under the old one. Renaming only the title part of a coded file name (`E12 Bond yields.md` to `E12 Yields.md`) is safe. Two scripts that produce the same id are an error that `vo-studio check` reports.

## The preamble

Everything before the first `##` heading is the preamble. It is kept byte for byte and nothing in it is spoken or drawn. Use it for a title, a summary, or notes to yourself.

## Scenes

A line that starts with `## ` (two hashes and a space) begins a scene. The scene runs to the next `## ` line or the end of the file.

```markdown
## S1 · The idea %%scene:the-idea%%
```

The heading has three parts:

- An optional number, `S1`, `S2` and so on, followed by a middle dot, colon, full stop, hyphen or dash. The editor adds and renumbers these for you. A heading with no number stays unnumbered.
- The title.
- The scene marker, `%%scene:<id>%%`. The id is letters, digits, `-` and `_`.

The marker is what ties a scene to its staging and its takes. With the marker in place you can retitle the heading or move the whole section, and nothing is lost. You do not have to write it yourself. A heading without one gets an id made from its title (lower case, hyphens, at most 40 characters, the `S1 ·` prefix left out), and the editor writes the marker into the heading the first time it saves the script or its staging. Opening a script the editor has no staging for yet does that, and so does `vo-studio sync`.

Some rules follow from that:

- Do not change the id inside a marker. To the editor that is a new scene with nothing staged, and the old scene's staging is kept aside as an orphan (see [Manual](manual.md#staging-for-a-scene-that-is-gone)).
- Do not delete a marker and retitle the heading in the same edit, for the same reason.
- If you paste a scene twice, marker and all, the second copy is given a fresh id.
- Two ids that differ only by `_` and `-` (`a_b`, `a-b`), or an id of `Video` or `Video-master`, clash when rendering. `vo-studio check` names the marker to change.

The `%%...%%` syntax is an Obsidian comment, so both markers are hidden in Obsidian's reading view. In other Markdown viewers they show as text.

### Headings that are not scenes

A `##` section is left alone, and is not a scene, when it has no scene marker and its heading is one of these words, alone or followed by a bracket, colon or dash:

`Open flags`, `Flags`, `Note`, `Notes`, `Changelog`, `References`, `Sources`, `Todo`, `Appendix`, `Review`, `Storyboard`

So `## Notes` and `## Sources (to check)` are yours to use for bookkeeping, and `## Sources of value` is a scene. Case does not matter. The editor will not let you give a scene one of these titles.

## Inside a scene

The lines under a scene heading are read as blocks. A blank line ends a block. So does a change from one kind of line to another.

| A line that starts with | Is | Spoken? |
|---|---|---|
| `>` | a visual note | no |
| `--- reviewed at` | a reviewed marker (see below) | no |
| `# ` to `###### `, `- `, `* `, `+ `, `1. `, `1) `, a pipe, `<!--`, three backticks, a rule of `---` or `***` | raw Markdown, kept as written | no |
| anything else | voiceover | yes |

### Visual notes

A line starting with `>` is a note about what should be on screen. Notes are for you and your reviewers. They show in the editor beside the stage and on the storyboard, with bold, italic and inline code drawn. They are never rendered into the video.

### Voiceover

Every other line of text is voiceover. Consecutive lines form one paragraph, and a line break inside a paragraph is kept. The editor's prompter, the word clock and the aligner all read the same words.

Not counted as spoken:

- any `%%...%%` comment, cue markers included,
- the `[NEW VO ...]` tag (see below).

Everything else is, including Markdown emphasis marks, so write voiceover as plain sentences.

If a voiceover line would read as something else, the editor saves it with a backslash in front and reads it back without. A line that begins with a hyphen and a space is saved as `\- like this`. A numbered line gets the backslash before its dot: `1\. First`. You only meet this if you start a spoken line with Markdown punctuation.

### Raw lines

Headings below `##`, lists, tables, HTML comments and fenced code blocks inside a scene are kept exactly as written and are not spoken. A fenced block or an HTML comment that spans several lines is one block.

## Cues

A cue is a marker in the voiceover:

```markdown
After one year you have %%cue:first%%a hundred and ten.
```

- The form is `%%cue:<id>%%` with no spaces. The id is letters, digits, `-` and `_`.
- A cue lands on the word that follows it. A cue after the last word lands at the end of the voiceover.
- Put the marker right before its word, with no space between, as the editor does. A marker on a line of its own lands on the first word of the next line.
- A cue id is used once per scene. If the same id appears twice, the first one counts and the second times nothing.
- Different scenes can use the same id. Each scene has its own cues.

When you add a cue in the editor with Ctrl+K, it is named after the word it lands on. A number is spelled out (`4` gives `four`). On a small word such as "a", "the" or "so", the name comes from the next fuller word in the sentence. If there is nothing to name it after, it is numbered `c1`, `c2` and so on. You can rename a cue to anything that fits the id rule.

Something that looks like a cue but is not one, such as `%%cue: jar%%` or `%%cue:first.year%%`, is an ordinary comment: hidden, and timing nothing. `vo-studio check` and `vo-studio sync` warn about each, with its line number.

### Renaming and removing cues

Staging refers to cues by id. If you rename a cue in the editor, everything timed to it follows. If you rename one by hand in the file, the editor sees the old cue removed and a new one added: whatever was timed to the old id stops playing and waits on the scene's shelf until you drag the old cue back onto a word or merge it into the new one. The same happens when you delete a cue that something is timed to. A cue nothing is timed to disappears without trace.

### A stray `%%`

Because `%%` opens a comment, a literal `%%` in the voiceover is written `%\%`. The editor does this for you when it saves. If you write a multi-line `%%` comment by hand, close it before the next cue or scene marker: the parser never lets a comment run across one.

## Review markers and the NEW VO tag

These two belong to the optional [review workflow](review.md). The parser recognises them in every project, but they only mean something when `review.approvals` is on.

A reviewed marker is a line of its own:

```markdown
--- reviewed at 2026-03-14
```

It starts with three hyphens and the words `reviewed at` (or `above reviewed at`). Whatever follows is yours; the editor writes the date as `YYYY-MM-DD`. With review on, every voiceover line above the last such marker in the file counts as approved.

The NEW VO tag marks a line as an unapproved draft:

```markdown
[NEW VO] The second year pays ten percent of the hundred and ten.
```

A tag is a square bracket that opens with `NEW VO` and closes on the same line, placed first on the line. It may hold more words after `NEW VO`; the locked editor's tag, `[NEW VO: not approved]` unless the config's `review.tag` says otherwise, does. The tag is not spoken.

## Line endings and untouched text

The editor writes a section it did not change back byte for byte. In a section it did change, only the edited lines are rewritten. Each line keeps the ending it had, LF or CRLF. This matters if you track the script in git: a save does not produce a diff on lines nobody edited.

## Editing a script outside the editor

Staging holds the frame each cue lands on, worked out from the script. Change the script somewhere else and those frames are out of date until they are worked out again.

- If the editor is open on that video, it notices the change within a few seconds and merges it in. See [Saving](saving.md).
- If it is not, run `vo-studio sync <video>` afterwards, or open the video in the editor once.

A render of the whole video, the storyboard and `vo-studio check` refuse a video whose staging is out of step with its script, and say scene by scene what differs.

`vo-studio sync` also makes the staging file for a script that has none yet, so a script written entirely by hand becomes a video with:

```sh
npx vo-studio sync E12
```

When you edit by hand, keep the scene and cue markers attached to their headings and words. Moving a paragraph with its cues inside it is fine. Moving a paragraph to another scene moves its cues too, but the things timed to them stay with the old scene and wait on its shelf.
