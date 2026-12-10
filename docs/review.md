# Review workflow

This page is for a writer who drafts with an AI assistant, or with a co-writer, and wants one thing guaranteed: the lines you have approved stay exactly as you approved them. The review workflow tracks which voiceover lines are yours, shows it in the editor, and gives assistants an editor of their own that cannot change your lines.

It is off by default. If you write alone, you do not need it.

## Turn it on

Two things are needed.

1. The project is in a git repository. Authorship is read from git history.
2. `vo-studio.config.ts` asks for it:

```ts
export default defineConfig({
  review: { approvals: true },
});
```

With either one missing, nothing is badged and nothing is protected.

## What counts as approved

Approval is per line of voiceover. A line is approved if any of these is true:

- It was last changed in a commit that has no AI co-author trailer.
- It sits above a `--- reviewed at` marker in the script.
- It appears in the project's file of approved lines (`review.approvedLines`), if you keep one.

Everything else is a draft of some kind. The Script step shows the state of each paragraph:

| Badge | Meaning |
|---|---|
| ✓ approved | Approved. |
| ✎ AI draft | Last changed in an AI-assisted commit, or tagged NEW VO. |
| ● uncommitted | Changed since the last commit. Nobody has signed for it yet. |
| ⚠ changed since review | Above a reviewed marker, but changed by an AI-assisted commit made after the marker went in. |
| ◐ mixed | Some lines of the paragraph are approved and some are not. |

Only voiceover is tracked this way. Visual notes, headings and bookkeeping sections are not approved or unapproved.

### How authorship is read

VO Studio asks git who last changed each line (`git blame`) and then looks at that commit's message. A commit counts as AI-assisted when its message has a `Co-Authored-By:` line naming an AI tool: Claude, Anthropic, Codex, OpenAI, GPT, Copilot, Gemini, Cursor or Aider. A human co-author does not count.

This puts one duty on you: make your assistant sign its commits. Most coding assistants add the trailer by themselves. If an assistant commits without one, its lines look like yours.

Two refinements make this hold up in daily use:

- Markers are not words. Before git compares versions, every `%%...%%` comment is stripped. Adding a cue to a line, moving a cue, or the editor writing a scene marker does not change who wrote the line. You can cue an assistant's draft and commit, and it stays a draft. An assistant can cue your line, and it stays yours.
- Moved lines keep their author. Dragging a scene or moving a paragraph is followed. The exception is a short line, under ten letters and digits, which git cannot follow when it moves; it counts as new.

Whitespace does count, as it does for git. A line with one space changed is a changed line.

### Reviewed markers

A reviewed marker is a sign-off inside the script:

```markdown
--- reviewed at 2026-03-14
```

Every voiceover line above the last marker in the file counts as approved, whoever committed it. That is how you approve an assistant's draft without retyping it: read it, then mark it.

In the Script step, **Mark reviewed here…** at the foot of a scene adds a marker after that scene, dated today as `YYYY-MM-DD`. The button is shown only while the review workflow is on, and never in the locked editor. Because a marker covers everything above it in the whole script, the dialog first lists every paragraph that is not approved yet, so you see what you are signing. It also takes the NEW VO tag off every line above the marker (a tagged line is a draft wherever it sits), and those lines count as approved once you commit.

If an AI-assisted commit later changes a line above the marker, that line shows **changed since review**.

### The NEW VO tag

A line that starts with a `[NEW VO ...]` tag is a draft, whatever git says. The locked editor adds the tag to every new spoken line it writes. The tag is not spoken and does not count as a word.

The tag the locked editor writes is `[NEW VO: not approved]`. To change its wording, set `review.tag` in the config:

```ts
review: { approvals: true, tag: '[NEW VO, for review]' },
```

It has to open with `[NEW VO` and close with `]`. Anything else is not read as a tag, and would be spoken and timed as words.

In your own editor the tag shows as a chip at the start of the line. When you have read the line and want to keep it, click the ✕ on the chip. The line is then an ordinary uncommitted line, and becomes approved when you commit it.

### A file of approved lines

`review.approvedLines` names a file, by its path from the project folder, that holds lines you have approved outside any script: a sample of your own writing, say. Lines after the file's first `---` rule are read, one per line. A voiceover line whose words match one of them is approved wherever it appears.

## Your editor and the locked editor

There are two ways to start the editor.

| | Command | Port | For |
|---|---|---|---|
| Your editor | `vo-studio editor` | 5180 | you |
| Locked editor | `vo-studio editor --locked` | 5181 | an AI assistant that drives the editor in a browser |

Setting `VO_STUDIO_LOCKED=1` does the same as `--locked`. The two use different ports so both can run at once. The locked editor shows a **VO locked** pill in the top bar.

Turn the review workflow on before you use the locked editor. The lock reads the same approvals, and without them the editor cannot show which paragraphs are protected.

### What the locked editor will not do

It refuses any save that would:

- change, remove or hide an approved line of voiceover,
- change a line someone else wrote that has not been committed yet (yours, most likely), including notes, headings and the preamble,
- move a protected line out of the voiceover, into a list or a comment for example,
- add, move or remove a reviewed marker, or change anything above the last one,
- overwrite a script that changed on disk since the edit began.

It also cannot commit, cannot mark anything reviewed, and cannot save or apply the voiceover sound settings.

A refused save writes nothing to the script. The edit stays on screen with a banner that names the protected line, and two ways out: **Put the protected lines back**, which restores only those and lets the rest save, and **Drop all my script edits**.

### What it can do

- Write new voiceover. Every new spoken line is tagged NEW VO as it is saved.
- Change lines that are already drafts: AI-committed lines, tagged lines, and its own uncommitted notes.
- Stage scenes, build library docs, and render.
- Place cues anywhere, including inside your approved lines. Cue placement is staging, and the lock protects words: a save that only adds, moves or removes cue markers in a protected line goes through.

In the locked editor, protected paragraphs show a padlock and cannot be typed in.

### Its memory is short

The locked editor remembers which uncommitted lines it wrote itself only until it restarts or something else writes the script. After that, its untagged lines (notes, for instance) count as someone else's and are protected too. Its voiceover lines are not affected: they carry the tag.

## Committing

How a commit is made decides who owns its lines.

- The **Commit…** button in your editor commits as you, with no trailer. It refuses a message that contains a `Co-Authored-By:` line. Before you confirm, it lists every voiceover line that will count as approved once the commit goes in: lines new or changed since the last commit, and drafts a reviewed marker now covers. Lines still tagged NEW VO stay drafts and are not listed.
- A commit you make with git yourself, with no AI trailer, approves the untagged lines it contains in the same way.
- A commit your assistant makes should carry its trailer. Its lines are then drafts until you mark them reviewed or rewrite them.

One habit keeps this clean: assistants commit only the files they changed themselves. If an assistant commits your uncommitted script edits under its trailer, your lines become its drafts.

## Assistants that edit files directly

An assistant with access to the project folder can edit a script without going through any editor. VO Studio does not stop that; the lock is in the locked editor's server, not in the file system. What the review workflow gives you there is visibility: a line an assistant changed shows as uncommitted in your editor, and as an AI draft once it is committed with a trailer.

Rules worth giving an assistant that edits scripts by hand:

- Leave approved lines alone. To suggest a change to one, write the suggestion somewhere else, such as a `## Notes` section.
- Keep `%%scene:...%%` and `%%cue:...%%` markers where they are.
- A cue marker may go in at its word, in an approved line too. Change nothing else on that line, not even its spacing.
- Start every new spoken line with `[NEW VO]`.
- Run `vo-studio sync <video>` afterwards.
- Sign commits with a `Co-Authored-By:` trailer, and commit only your own files.

## A typical loop

1. You write the scenes you care most about and commit them. They are approved.
2. The assistant drafts the rest in the locked editor, or by hand with the rules above. Its lines appear with **NEW VO** chips.
3. You read the drafts in your editor. You rewrite some, remove the tag from the ones you keep, and commit, or you add a reviewed marker under what you accept.
4. The assistant stages the scenes and places cues. Your words do not change.
