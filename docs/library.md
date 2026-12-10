# Library

The library holds the pieces you build once and reuse: components, layouts and templates. It belongs to the project, so every video in it draws from the same set. This page covers what each kind is, how slots and internal cues work, and how to keep the library tidy.

## The three kinds

| Kind | What it is | When you place it |
|---|---|---|
| Component | A small part in its own frame: a stamp, a labelled number, a caption. | It stays linked. Change the component and every scene that uses it follows. |
| Layout | A full-frame arrangement: two columns, a row of steps, a title card. | Linked, like a component. |
| Template | A whole staged scene saved as a starting point. | It is copied in. Changing the template later changes nothing already made from it. |

A placed component or layout is called an instance. The doc it came from is its master.

## The starter pack

`vo-studio init` copies a starter pack into `content/library/`: 13 components, 10 layouts and 3 templates. They are ordinary files in your project, yours to change, rename or delete.

| Folder | Components | Layouts |
|---|---|---|
| Callouts | Note, Note: good, Note: bad, Rule and exception, Pause and think, Stamp, Verdict: good, Verdict: bad | |
| Lists | Row: check, Row: cross, Row: numbered | Checklist, Mistakes, Numbered steps |
| Numbers | Big number | |
| Labels | Step number | |
| Charts | | Bar chart |
| Compare | | Two columns, Two by two |
| Sequences | | Flow, Step rail |
| Text | | Key idea, Title card |

The three templates are **Title, then the plan**, **Steps, one by one** and **Recap and next step**. Each is a whole scene built from the docs above and already timed to cues.

What to know about the pack:

- File names and ids start with `cp-` for a component, `ly-` for a layout and `tp-` for a template: `cp-note`, `ly-checklist`, `tp-recap`.
- Every slot has a default, so a doc shows something the moment you place it.
- Nothing in it needs a plugin or a file under `public/`. The docs draw in the theme's typeface and tones, so they follow your project's theme.
- A layout whose parts land one by one has an internal cue per part: the Checklist has `k1` to `k5`, the Bar chart `b1` to `b4`. See [Internal cues](#internal-cues).
- A template names no background. A scene made from one takes the project's.

Only the docs are copied. The pack's own README, with every doc's slots and cues in one table, stays in the package at `node_modules/vo-studio/templates/library/README.md`. `vo-studio specimens` renders every doc in your library to `out/specimens/index.html`, with its slots and cues listed, so you can look over the whole set on one page.

To add the pack to a project that does not have it, or to pull in docs added since, run `vo-studio library add core`. Docs the project already has are left as they are. A plugin can ship a pack of its own: `vo-studio library add <plugin name>`. A plugin's pack may place the core's docs by id, so keep the ids if you use such a pack.

## Placing library docs

In Stage, open the **Library** tab of the scene editor. It has a tab for elements and one each for Components, Layouts and Templates. Drag a tile onto the stage, or click it.

- A component lands where you drop it, or in the middle on a click.
- A layout fills the frame. Placed at the start of a scene it goes under everything, as a backdrop. Placed while parked on a cue it comes on at that cue, on top.
- A template copies its elements into the scene. Its cues go on the scene's shelf, above the voiceover, for you to drag onto words. A cue the scene already has by the same name is used as it is, and a message tells you which word it lands on.

The Components and Layouts tabs browse the library's folders. Typing in the filter searches every folder at once, by name, description, tag, folder or id.

## Making library docs

There are two ways to make a component or layout.

From a scene: select the elements in Stage, open the **⋯** menu at the top of the scene editor, and choose **Make component** or **Make layout**. The selection becomes a library doc and an instance takes its place, so the scene looks the same. The cues the selection was timed to become the doc's internal cues, mapped back onto the same cues of the scene. Ctrl+Z puts the elements back and removes the doc. A locked element in the selection stays in the scene.

Nothing becomes a slot by itself, apart from what a component inside the selection was already filling and what a plugin's element declares. Open the master and name the slots you want.

From scratch: press 5 (Layouts) or 6 (Components), click **+ New**, and build it on its own canvas with the same tools as a scene.

**Save as template**, in the same ⋯ menu, saves the whole scene as a template: its elements, background, camera and cue names.

A component is drawn in its own frame, and each instance scales that frame to its box. **Fit frame to contents** in the component's settings trims the frame to what is drawn, with a small margin. It is switched off once the component is placed somewhere, because a new frame would shift every instance; you can still type a new frame size by hand. Make component measures its selection the same way.

## Slots

A slot is a part of a library doc that each instance fills with its own content. A note component might have a `head` slot and a `body` slot; every place you use the note supplies its own words.

### Making a slot

Open the doc (Layouts or Components view, or **Edit master** on an instance). Select an element and type a name in the **Slot** field under Content. That element's main content is now a parameter of the doc.

| Element | What the slot fills |
|---|---|
| Text | its words |
| Pill / stamp | its words |
| Counter | its value (a number) |
| Image | its file path |
| Video clip | its file path |

A plugin's element can declare a slot of its own (see [Plugins](plugins.md#slots-and-library-docs)). Shapes, icons, tables and sounds take none.

A slot name is letters, digits, `-` and `_`. What the element holds in the master is what an instance shows until you fill the slot.

Two elements can share a slot name; both then show what fills it. A component placed inside a layout can pass one of its slots up to the layout (its field reads **from slot**), so the layout's instance fills it.

### Filling a slot

Select the instance in a scene and open the element editor. Each slot is listed under **Slots** with a field.

- Leave the field empty and the instance shows the master's default. The placeholder says what that is.
- Type in it and this instance shows your words. Clear what you typed and it goes back to the default.
- The **×** at the end of a text slot's field leaves the words out on purpose for this instance. A pill whose words are left out is not drawn at all. **Reset to default** brings them back.

You can also double-click into the instance and edit the slotted element directly; that sets the slot, the same as typing in the field.

A slot holds one value for the whole scene. An edit to a slot while parked on a cue still changes it from the start, and the editor tells you so. To change a part of a layout at a cue, **Detach** the instance first.

### Renaming and deleting slots

Renaming a slot in the master carries everything that names it: every instance's fill, in every video in the project. Ctrl+Z puts them back. A rename onto a name the doc already uses is refused.

Clearing a slot's name deletes the slot. The editor asks first and lists every scene and doc that fills it; their fills go with it.

**Sync slots** in the doc's settings brings the list of slots in step with the names on its elements.

`vo-studio check` warns about a slot that reaches nothing (no element shows it) and about an instance that still fills a slot its doc no longer has. The instance's editor lists such a leftover fill with a **remove** button.

## Instances

- **Edit master** opens the library doc. Changes there show in every scene that uses it.
- Double-click into an instance to change one of its parts for this scene only. That change is an override: it survives later changes to the master. A field set back to what the master has is no longer overridden. **Reset override** drops all of this instance's changes to the selected part.
- **Detach** turns the instance into plain elements, drawn as they were. They no longer follow the library.
- Alt-click selects the part of an instance under the pointer directly.

The master's view shows how many places use it. Click the count for the list, and a row to go there.

Deleting a doc that scenes still use leaves a red "missing" box in each until you remove it there or undo the delete. `vo-studio check` and every render report it as an error.

## Internal cues

A layout often has beats of its own: the rows of a checklist landing one after another, the bars of a chart growing in turn. These are the doc's internal cues. Inside the doc, elements enter, move and leave on them exactly as a scene's elements do on voiceover cues.

Open the doc and look under **Internal cues** in its settings. **+ cue** adds one, ✎ renames it, ↑ reorders, ✕ removes it. In the doc's own preview the cues play a second apart.

When you place the doc in a scene, each instance maps the doc's cues onto the scene's. The instance's editor lists them under **Its cues → this scene**, each with a menu:

| Choice | The beat plays |
|---|---|
| auto, after the entrance | in order, 12 frames apart, starting when the instance comes on |
| with the entrance | as the instance comes on |
| a cue of the scene | on that cue |

To map them quickly, click **pick** beside the first cue and then click a word in the script for each cue in turn. A word that has no cue yet gets one. Esc stops.

Some rules:

- On placing, an internal cue is mapped to a scene cue of the same name, if there is one and it does not come before the instance does.
- A cue mapped to a scene cue that lands before the instance enters cannot play there. It plays with the entrance, and the menu marks it "too early".
- Renaming an internal cue renames it in every instance's map, in every video.
- An internal cue can only be removed when nothing is timed to it, in any video. Otherwise the editor names what is and leaves it.
- A copy made with Ctrl+D while parked on a later cue keeps its original's clock, so it comes on showing what the original shows at that moment. **Start at its entrance** in its editor makes it play from the beginning.

### Reveal marks in a slot

Text you fill a slot with can hold a reveal mark, `{@name}`, which holds back the words after it until a cue. Inside an instance the name is looked up in the doc's internal cues first, then in the scene's cues. So `Total {@sum}= 12` in a slot shows "= 12" from the scene's `@sum`.

## Charts from numbers

One layout trick is built into the core. In a library doc, a rectangle can take its height from the number in a text slot: its `heightOf` field (set in the JSON; there is no control for it) names the slot. Among the bars side by side, the largest number stands as tall as the tallest box and the rest are in proportion, each on its own bottom edge, with the number's text riding on top of its bar. The starter pack's Bar chart layout is built this way: fill in four numbers and the bars follow.

## Folders

The list in the Layouts and Components views is a folder tree.

- **+ Folder** and **+ New** go in the folder you last clicked.
- Drag docs and folders to move them. Drop on the heading for the top level.
- F2 renames. Renaming a folder with a `/` moves it: "Lists" renamed to "Text/Lists" goes inside Text.
- Delete removes a folder and moves what was in it up a level. Nothing is deleted but the folder.
- Arrow keys walk the tree: Right opens a folder, Left closes it or goes up, Enter opens or closes.

A doc's folder is a field in its JSON. The files themselves stay flat in `content/library/components/` and `layouts/`. Renders ignore folders.

## Finding your way back

**Edit master** leaves a breadcrumb above the canvas: the scene you came from, or the layout the instance sits in. Click it to go back. The browser's Back and Forward buttons work across these moves too.
