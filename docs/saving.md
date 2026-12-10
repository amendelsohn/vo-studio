# Saving, merging and undo

The editor saves by itself, merges changes other programs make to the same files, and keeps one undo history for the whole video. This page says how each of those behaves, and what the **Commit…** button does.

## Autosave

Everything saves as you work. The status in the top bar reads **Saved**, **Unsaved…** or **Saving…**, or says why a save did not go in. Ctrl+S saves at once.

Three kinds of file are saved separately: the script, the staging file, and each library doc. Each save is checked against the file it started from, so a save never writes over a file that changed underneath it.

- Opening a video writes nothing, unless it has no staging file yet or its script changed outside the editor since the staging was saved.
- A save that fails (the editor's server stopped, a file that cannot be written) is tried again by itself, after two seconds and then less often, up to every thirty seconds.
- Closing or reloading the page saves what is waiting. If something is still unsaved, the browser asks before leaving.
- Switching to another video saves first.
- The script and the staging go in together. If the staging cannot be written, the script is put back as it was.

Some edits change both files in a way that only makes sense together: adding, deleting, moving, merging or splitting a scene. For those, the staging is written with its script or not at all. If one of the two is held up, the other waits with it, and a banner says so.

The editor writes back only what you changed. A scene you did not touch is written byte for byte, and in a scene you did, only the edited lines are rewritten. See [Script format](script-format.md#line-endings-and-untouched-text).

## Changes from elsewhere

You can edit a script in another program while the editor is open, and an AI assistant or a script can change the JSON. The editor looks at the files on disk when its window gets focus, every eight seconds while it is visible, and whenever another tab of the editor saves. It skips a check while you are typing in a field and catches up on the next one.

A change it finds is merged three ways, against the version both sides started from:

- the script, paragraph by paragraph within each scene,
- the staging and library docs, field by field and element by element.

Whatever only one side changed is taken in at once, with no question asked. Your undo history is carried across the merge, so undo never puts back text the other side replaced. Undo steps that no longer fit are dropped, and a message says so.

If a cue disappears from a scene's voiceover in a change from disk, it goes from the scene too, unless something is timed to it. In that case it waits on the scene's shelf.

## Clashes

When both sides changed the same thing, the editor cannot choose for you. A banner under the top bar lists each clash, shows what the file has there, and offers two buttons:

- **Use the file's** replaces your version of that part with the file's. Ctrl+Z undoes it.
- **Keep mine** keeps yours. It is written over the file's when the save goes out.

In a script, a clash is the same paragraph changed on both sides, or different paragraphs added at the same place. Edits to neighbouring paragraphs merge. In staging, a clash is the same field of the same element.

Until every clash in a file is settled, that file is not saved. Everything else keeps saving. A clash settles itself if an undo or a retype makes both sides the same.

Two special cases have their own banner:

- A staging file that is gone (deleted, or put away by `git stash` or a branch switch) is not read as "everything was deleted". Nothing is written until you choose **Put it back** or **Start the staging empty**. If the file comes back by itself, it merges in and the banner goes.
- A library doc deleted on one side and changed on the other waits for you to choose.

Ctrl+S never overwrites a newer file.

## Undo

Ctrl+Z undoes and Ctrl+Shift+Z or Ctrl+Y redoes. Undo covers everything: stage edits, typing in the voiceover, scene merges and splits, library changes and folder moves.

- A run of the same small edit is one step: a string of arrow-key nudges, or typing in one field. In the voiceover, each sentence typed is a step.
- The history is one list for the video and the library, whichever scene or doc is open. An undo that changes something you cannot see says what it did and where ("Undid adding Pill in S3 · Recap").
- Undo works inside inspector fields and dialogs too.
- The history lasts until the page reloads. Reloading or closing the tab starts a new one, and so does saving the project's config, which reloads the page. To go back further, use git (see [Committing from the editor](#committing-from-the-editor)).

Two things are outside undo, because they change files that are not part of the document: putting a take in use, and detaching a take. To go back, use the other take. Deleting a take or a recording cannot be undone at all, and the editor asks first.

## More than one tab

A chip in the top bar says when the same video is open in another tab. Edits in both merge like any other change from disk. One tab per video is simpler.

## Committing from the editor

If the project is in a git repository, **Commit…** in the top bar commits the open video without leaving the editor. In a project that is not in one, the button is not shown. You can ignore it and use git yourself; nothing depends on it.

It saves first, then opens a dialog that lists every file the commit would take:

- the video's script and staging,
- the takes in use for its scenes,
- changed library docs,
- everything new or changed under `public/` apart from other videos' takes: pictures, video clips, sounds, fonts and the files a plugin's asset library downloaded,
- the sound settings, if they changed.

Files under `public/` are shared by every video, so whichever video you commit takes what is new there. Each video's takes go in with that video.

Type a message, or keep the one offered, and click **Commit**. The commit is made on the branch that is checked out, with you as the author.

Some details:

- It commits exactly the files it listed, as they were when it listed them. If one changed in the meantime, nothing is committed and it asks you to look again.
- Files staged for something else are left alone and stay staged.
- The library is shared by every video, so a changed doc that this video does not use starts unticked, and so does every template. Untick a file to leave it out; it stays as it is on disk.
- A picture you dropped on the stage and then removed is left out of the commit but kept on disk.
- A file a plugin's asset library downloaded that no video or library doc uses is left out and deleted, and the dialog says which. Placing it again downloads it again. This applies to a library that opts in; see [Plugins](plugins.md#pruning).
- It refuses, and says why, during a merge, rebase, cherry-pick or revert, when files are in conflict, or on a detached HEAD.
- If the commit fails (a hook says no, for example), the dialog stays open with git's output for you to read.
- A commit message with a `Co-Authored-By:` line is refused. A commit from this button is yours alone, which matters to the [review workflow](review.md).

With the review workflow on, the dialog first lists the voiceover lines that will count as approved once committed. Read them before you click.

The locked editor has no Commit button.
