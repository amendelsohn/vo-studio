# Manual

The editor reference, organised by what you are trying to do. If you have not used VO Studio yet, do the [quick start](quick-start.md) first; this page assumes you have seen the four steps once.

## Contents

- [Finding your way around](#finding-your-way-around)
- [The script step](#the-script-step)
- [Cues](#cues)
- [The stage](#the-stage)
- [Layers](#layers)
- [The palette and the library](#the-palette-and-the-library)
- [The element editor](#the-element-editor)
- [Continuing from the previous scene](#continuing-from-the-previous-scene)
- [Media: images, video clips and sounds](#media-images-video-clips-and-sounds)
- [Voiceover and takes](#voiceover-and-takes)
- [Timing](#timing)
- [The video step](#the-video-step)
- [Rendering](#rendering)
- [The storyboard](#the-storyboard)
- [Exports](#exports)
- [Checks](#checks)
- [Staging for a scene that is gone](#staging-for-a-scene-that-is-gone)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Saving and undo](#saving-and-undo)

## Finding your way around

### The home page

Open the editor with no video in the address and you are on the home page. Click the project's name at the top left to come back to it from anywhere.

Each video has a row with a bar per step, and a segment per scene in each bar. Click a segment to open that scene at that step.

| Colour | Meaning |
|---|---|
| green | Done. |
| light green | In the Voiced bar: a take that is not aligned, or whose alignment is not used. |
| amber | Out of step. A take whose scene's words changed since, a render that is older than the scene, or staging that waits on a cue the voiceover does not have. |
| grey | Not yet. |

Point at a segment for the reason and what to do about it. The count after a bar is the scenes done; **+N** is how many more are light green or amber.

The Rendered bar follows the master render, the one you publish. **master** and **preview** at the end of a row open those renders when they exist.

### The top bar

From left to right: the project's name (home), the video picker, the scene picker, the four steps, the two library views, **Go to**, **+** (New video), undo and redo, the panel toggle, the save status, **Commit…** and **?** for the shortcut list. **Commit…** is there only when the project is in a git repository.

The dot beside each step says how far the open video is at that step; point at it for the count.

### New video

**+** opens the New video dialog. It makes the video's script in the scripts folder, with a first scene, and opens it in Script.

| Field | What to put in it |
|---|---|
| **Start from** | Shown only when a plugin adds importers. "An empty script", or a script the plugin makes from text you paste or a file you pick. |
| **Title** | The video's title. It names the file. |
| **Id** | Optional. A short code for a numbered series, such as `E12` or `2024-03`: letters, digits and dashes only, with at least one digit. Left empty, the id is made from the title. |
| **Folder** | Optional. A folder under the scripts folder, for a series. |

### Go to

Press Ctrl+P, or click **Go to**. Type a few letters of a scene, a video, a step, a layout or a component, and press Enter. A scene or video opens in the step you are in.

### Addresses

The address holds the video, the step and the scene: `#welcome/stage/the-idea`. The steps are `script`, `stage`, `voice` and `video`; the library views are `layouts` and `components`, followed by a doc's id. You can bookmark an address or paste it to a collaborator who has the same project. Back and Forward step through where you have been.

### Panels

Drag the inner edge of a side panel to resize it; double-click the edge to reset it. Each step remembers its own widths. Press `\` to hide both side panels and give the stage or the script the whole window.

## The script step

Script is where you write scenes and voiceover and place cues. The scene list is on the left, the open scene in the middle. On the right are a preview of the scene's last frame, its cues, and **Read-aloud**: the voiceover as it is spoken, with no cues.

The file under the scene list is the script itself. Everything you do here is written to that Markdown file. See [Script format](script-format.md).

### Writing

- Click in a paragraph and type. Enter starts a new paragraph. Shift+Enter starts a new line inside the same one.
- Backspace at the start of a paragraph joins it to the one before. Delete at the end joins it to the one after.
- The arrow keys move from the edge of one paragraph or note into the next.
- Esc leaves the paragraph, so single-key shortcuts such as 1 to 4 and ? work again.
- Triple-click selects a whole paragraph, cues included, to cut and paste it. Words cannot be dragged; cut and paste them.

Point at a block for its tools. **↑** and **↓** move it, and from a scene's first or last block into the neighbouring scene. **✕** deletes it. **+ VO** and **+ note** under it add a voiceover paragraph or a visual note.

A visual note is the line with the coloured edge. It records what should be on screen. It is shown beside the stage and on the storyboard, and never rendered.

### Scenes

- **+ Scene** asks for a title and adds a scene after the open one, with an empty note and paragraph.
- The scene number (`S1`, `S2`) is added and kept in order for you. The button to the left of the title takes the number off, for an introduction say, or puts it back.
- Edit the title in the heading field. A few titles are reserved for bookkeeping sections (Notes, Sources and the like) and are refused.
- Drag scenes in the list to reorder them.
- **Split scene here**, on any voiceover paragraph but the first, makes a new scene from that paragraph on. What comes on at the cues that move goes with them.
- **Delete scene…**, in the scene's ⋯ menu, deletes the scene and its voiceover. For any scene but the first it also offers **Merge into previous**, which moves its paragraphs to the end of the scene before and its staging with them.

Deleting a scene from the script does not delete its staging. See [Staging for a scene that is gone](#staging-for-a-scene-that-is-gone).

### Warnings on a scene

A scene whose take was recorded for other words shows a re-record warning in the list. It still plays the old take. See [Timing](timing.md#when-the-script-changes-after-a-take).

## Cues

A cue is a named point in the voiceover. It lands on the word after it, and everything on screen is timed to cues. In the editor a cue shows as a purple mark on its word in Script, and as a chip (`@name`) beside the stage.

### Adding

- In Script, put the caret in a word and press Ctrl+K, or click **+ cue** in the paragraph's tools.
- In Stage, Alt-click a word in the script beside the stage or on the timeline. The playhead parks on the new cue.

A new cue is named after its word. A number is spelled out. On a small word such as "a" or "the", the name comes from the next fuller word in the sentence.

Type the words first and cue them after. A cue stays on its word as you edit around it.

### Moving, renaming, removing

- Drag a cue onto another word to move it.
- Double-click a cue to rename it. Everything timed to it follows.
- In Script, Backspace just after a cue's mark removes it. Beside the stage, a chip has an **×**.
- Renaming a cue to the name of another cue on the same word merges the two.

**Cues on / off** in Script and Voiceover hides the marks so the text reads clean. The cues stay in the script.

### The shelf

A cue that staging uses but the voiceover does not have waits on a shelf above the voiceover. Nothing timed to it plays until you place it. This happens when you remove a cue something was timed to, paste elements from another scene, or drop a template.

- Drag a shelf cue onto a word to place it.
- Drag it onto another cue's chip to merge it into that cue.
- **×** deletes a shelf cue that nothing waits on. **Delete N unused** clears all of those at once.

Each shelf cue says what waits on it. `vo-studio check` and the render check warn about staging that waits on an unplaced cue.

### Offsets

To make a cue lead or lag its word by a few frames, park on it in Stage and set **Offset** in the Cue tab. See [Timing](timing.md#offsets).

## The stage

Stage is where you lay out a scene on the frame and time its changes to cues. What you see is drawn by the renderer itself.

The left rail is the **scene editor**, with three tabs:

- **Cue**: the cue the playhead is on, what happens there, and the selected element in brief.
- **Library**: the palette of things to place.
- **Scene**: background, lead and tail, words per minute, the camera, and Layers.

Select an element and the rail still shows the scene editor. Double-click the element, or click **Open in element editor**, for its full settings. Esc, or the scene's name at the top of the rail, goes back.

The scene's script runs down the right. The transport sits under the stage, and the timeline under that.

### Playing

Space plays and pauses. Home goes to the start. `,` and `.` step to the previous and next cue. Click a word in the script, or anywhere on the timeline, to jump there. The view zoom (**Fit**, 150% and so on; keys `=`, `-`, `0`) changes only how large the stage is drawn.

### Placing

Open the **Library** tab and drag a tile onto the stage, or click it to drop it in the middle of the view.

What is added depends on where the playhead is. At the start of the scene, the new element is there from the first frame. Parked on a cue, it comes on at that cue. See [Timing](timing.md#the-playhead-and-what-an-edit-means).

You can also drop a picture file from your computer straight onto the stage. See [Media](#media-images-video-clips-and-sounds).

### Selecting

- Click an element to select it. Shift-click adds or removes one. Ctrl+A selects everything that is not locked.
- Double-click an instance to select a part inside it. Alt-click selects the part under the pointer directly.
- Esc deselects.
- Something not on screen at the playhead cannot be clicked. Press G for ghosts, or B for base mode, or select it in Layers or on the timeline.

### Moving and sizing

- Drag to move. Arrow keys nudge by 1 pixel, with Shift by 10.
- Drag a corner handle to resize. Shift keeps the proportions. Drag the rotate handle to turn it; Shift snaps to 15°.
- A drag snaps to nearby edges and centres. Hold Alt to move freely.
- The element editor has the same values as numbers: x, y, w, h, rotate, scale, opacity.
- **fill frame** grows the selection to 90% of what the stage shows, clear of whatever else is on screen. Shift-click it to centre it over everything instead.

A pill sizes itself to its words, so it has no width and height: only scale sizes it. A line or arrow has a handle at each end.

A tag on a selected element warns when part of it is past the edge of the frame and will not be seen.

### Several at once

With more than one element selected, a dashed box goes round them. Drag inside it to move them together, or a corner to scale them together. The rail then offers:

- line up left, centre, right, top, middle, bottom, and space evenly across or down,
- **group x**, **group y** and **scale by %**,
- **Fill frame**,
- **Enter together** and **Leave together**: give them all an entrance or exit at the parked cue, staggered left to right by the number of frames in **Stagger (f)**,
- **Frame them**: a camera shot on the group,
- **Make component**, **Make layout**, **Duplicate**, **Delete**.

A locked element in the selection stays put, and the others line up to it.

### Stacking, locking, hiding

- `]` brings the selection forward one place, `[` sends it back. With Shift they go to the very front or back.
- **Lock** keeps an element as it is on the stage: clicks pass through it and Ctrl+A leaves it out. You can still edit it from the element editor.
- **Hide** leaves it out of the render.

### Copying

- Ctrl+C and Ctrl+V copy and paste, between scenes too. A pasted element keeps its cues; any the new scene's voiceover does not have go on the shelf.
- Ctrl+D duplicates in place, offset a little. Parked on a cue, the copy comes on at that cue.
- Delete or Backspace deletes the selection.

### Changes at cues: moves

To make something change at a point in the narration, park on the cue and change it. Drag it, resize it, set its opacity, edit its text. The change is recorded as a move at that cue, and the element animates there from how it was.

The Cue tab lists what happens at the parked cue. The element editor lists an element's moves under **Moves**, each with its cue, ease, length in frames, delay and, for a change of position, arc.

- **↩ next cue** on a move puts back what it changed at the following cue. Use it for a highlight that should last one beat.
- **✕** deletes the move.
- Change the cue in the move's menu to re-time it.

To edit how an element looks before any cue, go to the start (Home) or switch to base mode (B).

### Entrances and exits

In the element editor, under **Timing**:

- **Enters** sets how the element comes on. "on screen from the start" means no entrance.
- **Enters on** sets the cue. Picking a cue first gives it a fade there.
- **Leaves** and **Leaves on** do the same for its exit. "stays to the end" means no exit.
- **frames** and **delay** set how long it takes and how many frames after the cue it starts.
- **Leave as its last move ends** sets the exit to begin the frame its last move lands.

The presets are fade, pop, rise, drop, slide-left, slide-right, grow, flip and "instant (no animation)".

### Pulses

A pulse draws the eye to something without moving it. Park on a cue, open the element editor, and click **+ Pulse**. It starts as a pop; change it to shake or nod in the list. The timeline marks a pulse with a dot.

### The camera

The camera can push in on part of the frame and pull back out.

- Select an element and click the camera button in its editor (**Frame it**). A shot is added at the parked cue, or at the start, that frames the element with some margin.
- With several selected, **Frame them** frames the group.
- In the **Scene** tab, **+ full-stage shot** brings the camera back to the whole frame at the parked cue.

Shots are listed under **Camera** in the Scene tab, each with its cue, centre, zoom (1 is the whole frame) and the frames the move takes. One shot per cue: framing something again at a cue that has a shot changes that shot.

### Backgrounds

The **Scene** tab's **Background** menu sets the scene's backdrop: `color` (the theme's gradient, or a flat colour you pick) or `none` (black). Plugins can add more. A new scene starts with the project's own default, the config's [`background`](configuration.md#background).

### Scene settings

Also in the Scene tab: **Lead / tail** (frames before the first word and of hold after the last) and **Words/min** (this scene's word-clock pace; leave it empty to use the video's).

### The script beside the stage

- Click a word to jump the playhead there.
- Alt-click a word to put a cue on it and park there.
- Click a cue chip to park on it. Drag it to another word to re-time it. Double-click to rename. **×** takes it out of the voiceover.

### The timeline

One time axis for the scene: waveform, words, cues, camera, and a lane per element. See [Timing](timing.md#the-timeline) for what each mark means and what you can drag. Drag the bar above it to give it more or less room.

## Layers

Layers, at the foot of the **Scene** tab, lists every element in the scene, front first.

- Click a row to select. Shift-click selects a run of rows; Ctrl-click (Cmd on a Mac) adds or removes one.
- Double-click a row to open the element editor.
- Each row has a lock and a hide toggle.
- The filter finds elements by name, by type, by a cue (`@name`) or by a word they put on screen, in the video's other scenes as well.

An element with no name of its own is listed by what it shows. Give it a name in the element editor.

## The palette and the library

The **Library** tab of the scene editor is the palette.

**Elements** has the built-in types: Text, Pill / stamp, Table and Counter under Writing; Shape and Icon under Drawing; Image, Video clip and Sound under Media. Elements from plugins appear in groups of their own above these. A plugin can also add a tab of its own, such as a browser for a catalogue of pictures; such tabs come before Elements. See [Plugins](plugins.md).

**Components**, **Layouts** and **Templates** list the project's library. A component or layout you place stays linked to its master: change the master and every scene that uses it follows. A template is copied in.

To reuse something you have built:

1. Select the elements.
2. Open the **⋯** menu at the top of the scene editor.
3. Choose **Make component**, **Make layout**, or **Save as template** for the whole scene.

The two library views in the top bar, **Layouts** (5) and **Components** (6), open a doc on its own canvas for editing.

Slots, internal cues, overrides, folders and the starter pack are covered in [Library](library.md).

## The element editor

Double-click an element, or select it and click **Open in element editor**. The top line says what kind of element it is and where your edits will go: the start, base mode, a move at the parked cue, or its entrance.

Every element has a name, position, size, rotation, scale and opacity, the Timing section described above, and a row of actions at the foot: frame it, duplicate, to the front, to the back, lock, hide and delete.

**Content** holds what is particular to the type:

| Type | Settings |
|---|---|
| Text | The words; shrink to fit the box; font (main or chalk); size and weight; tone; alignment; caps; plate; tracking. |
| Pill / stamp | The words; a small label; an icon; tone; stamp or chip shape; size; faded. |
| Counter | Value and label. A new value set at a cue ticks to it. |
| Table | A header row and the rows, one per line with cells split by `\|`; column widths and alignment; text size. Each row has a cue to land on and a **mark** that outlines it as the chosen row. |
| Shape | Rectangle, ellipse, line or arrow; stroke and fill tones; corner radius; dashed; a label; for a line or arrow, bend and a head at both ends. |
| Icon | Which icon; tone; whether it sits on a disc. |
| Image, Video clip, Sound | See [Media](#media-images-video-clips-and-sounds). |
| An instance | Its slots and cue map. See [Library](library.md). |

Text, pill and table cells take a small markup for colour, icons and words that appear on a cue. See [Design system](design-system.md#text-markup).

In a number field, Enter commits what you typed, and Shift with the up or down arrow steps by ten. Esc in a field leaves it and keeps what you typed.

A text box grows as its words wrap onto more lines. Tick **shrink to fit the box** to keep the box and shrink the text instead.

## Continuing from the previous scene

When the same thing is on screen at the end of one scene and the start of the next, you want it in exactly the same place across the cut. **continue from last scene**, in the element editor beside the position fields, does that: it makes the selected element start as its match ended in the scene that plays before this one.

Ctrl+Z undoes it. A message says what was changed.

The rules it follows:

1. It looks at the scene the video plays before this one. Scenes left out of the video are skipped. If this is the first scene, or a coded clip plays before it, there is nothing to continue from.
2. The match is an element of the same type that is on screen on that scene's last frame and shows the same content: a copy you pasted from that scene, or one you built to show the same. Where it sits and how it is timed do not matter. If several match, the nearest one wins.
3. If nothing on screen at the end of that scene shows the same, it refuses, and tells you to copy the element over or make this one show the same.
4. The element takes the match's place, size, rotation and opacity as they were on screen at the cut. Both scenes' cameras are allowed for, so it lines up even if the previous scene ended pushed in.
5. It takes the match's look at the end, with every move that scene made applied: changed text, a new value, a dimmed opacity.
6. Its entrance is removed. It is on screen from the first frame.
7. Moves and pulses timed to cues that only the previous scene has are removed. They already played there.
8. Content that came in on such a cue shows from the start: words held back by a reveal mark, table rows with a cue. The same goes for content on a cue both scenes have, if it had come in by the end there and would land later here.
9. For an instance: the cue map this scene gave it is kept, and its internal clock carries on from where it was, so a beat still to come plays as long after the cut as it had left. A slot that shows the same as before keeps how this scene fills it.
10. It is restacked to sit over and under the same things it did in the previous scene.

It works on one element at a time. With several selected the button is not shown.

One thing it cannot fix for you: the transition. The default seam is a dip, which goes through black and hides the match. Set the seam into this scene to **cut** in the Video step. The message reminds you when the seam is not a cut.

## Media: images, video clips and sounds

Media files live in the project's `public/` folder, and an element names its file by a path from there.

### Images

Drop a PNG, JPEG, WebP or SVG file from your computer onto the stage. It is saved to `public/images/` and placed as an image. Dropped on an existing image, it replaces that image's picture. A file can be up to 25 MB.

You can also add an **Image** from the palette and type its path in the **public/ path** field, for example `images/logo.png`. **Fit** is `contain` (all of the picture, inside the box) or `cover` (fill the box, cropping).

### Video clips

Put the file in `public/` yourself, for example `public/video/demo.mp4`. Add a **Video clip** from the palette and type `video/demo.mp4` in **public/ path**. Files cannot be dropped on the stage for this type.

A clip starts playing when its element enters, so give it an entrance on the cue where it should begin.

| Setting | Meaning |
|---|---|
| Fit | `cover` (the default) or `contain`. |
| From / speed | Seconds into the file to start from, and playback speed (1 is as recorded). |
| Volume | 0 to 1. The default is 0: a clip under narration is silent unless you raise it. |
| Loop | Start again when the file ends, for as long as the element is on. |
| Corner | Corner radius in pixels. |

### Sounds

A **Sound** is a music bed or a sound effect. Put the file in `public/` (for example `public/audio/bed.mp3`), add a Sound from the palette, and type its path.

It plays from the cue the element enters on until the element leaves. In the editor it shows as a chip so you can select and time it; nothing is drawn in a render.

| Setting | Meaning |
|---|---|
| Volume | 0 to 1. Default 1. |
| From | Seconds into the file to start from. |
| Loop | Start again when the file ends. |
| Fade | Frames to fade in over, and out over when it has an exit. |
| Duck | The volume is multiplied by this while the narration plays. 0.25 drops a music bed under the voice. 1 means no ducking. |

The render check reports a video clip or sound with no file, and any media file that is missing.

## Voiceover and takes

Voiceover is where you record or upload a take for each scene. The scene list is on the left, the prompter in the middle, and the scene's timing on the right.

### Recording

- **Record take**, or R, starts recording. R again, or **Stop**, ends it. The take saves by itself.
- Space plays the take in use. ↑ and ↓ change scene. A session at the microphone is R, read, R, ↓, R, and so on.
- Leaving the tab during a take stops it and keeps it.

The browser asks for microphone access the first time. The strip under the toolbar picks the microphone and shows its level.

- Aim for peaks between -18 and -3 dB, the bright green part of the meter.
- **CLIP** lights when the input clips and stays lit until you click it. A clipped word cannot be repaired afterwards: turn the gain down and read it again.
- The readout beside the meter is the loudest peak since you last clicked it. Click it, read a line at full voice, and set your gain before a session.
- Keep the system's input volume at 100% so the meter reads what the recording will hold.
- The microphone stays open while the tab is, so R starts at once. **Mic off** closes it between takes.

A recording stays in the browser until the server has it. If the upload fails, or the page reloads first, it waits under the prompter with **Retry** and **Download**.

Recording and uploading need ffmpeg on the machine that runs the editor.

### Uploading

**Upload…** takes an audio file recorded elsewhere, in any format ffmpeg reads: WAV, MP3, M4A and so on. It becomes a take like any other.

### Takes

Every take is kept and listed under the prompter, with its length and its recorded peak level. A chip marks one that clipped, ran hot or came in low.

- A scene's first take goes into use by itself, unless it is silent or too short to hold the scene's words. Its row says so when that happens.
- Click a take to listen to it. **Use** times the scene to it.
- **×** on a take deletes it, after asking. The take in use has no ×; put another in use first.
- **Detach take**, in the right panel, sends the scene back to the word clock. The take stays in the list.

The player over the waveform plays the take in use, steps back five seconds, and plays at 1×, 1.25×, 1.5× or 2×. Click the waveform to jump. As it plays, the prompter lights the word being said.

Ctrl+Z does not undo **Use** or **Detach take**. To go back, use the other take.

### Aligning

**Align** runs the forced aligner on the take in use, so each cue lands on its word as spoken. **Auto-align** does it whenever a take goes into use. Both need the aligner installed; without it the button is greyed out and the scene is timed by the take's length. See [Aligner](aligner.md).

### Sound settings

Every take is processed as it is saved: cleaned up, evened out and levelled to one loudness, -14 LUFS unless you change it. The original recording is kept beside the take.

**Effects…** opens the settings. Each stage of processing can be switched on or off and adjusted, and **Preset** offers a few starting points. **Listen** plays the selected take through the settings on screen, next to the plain recording at the same loudness, so you compare the sound and not the volume.

- **Save** makes these the settings new takes go through.
- **Apply to** the video remakes its existing takes that were made with other settings.
- **Save as…** keeps the settings as a preset of your own.

The settings are stored in `content/vo-chain.json` and shared by every video in the project. `vo-studio vo <video>` remakes every take of a video from the command line.

### When the script changes

If you change a scene's words after recording it, the scene list shows **script changed** and the scene keeps playing the old take until you record it again. See [Timing](timing.md#when-the-script-changes-after-a-take).

## Timing

How cue frames are worked out, what an edit means at each playhead position, and how transitions affect a scene's first word are all in [Timing](timing.md).

## The video step

Video shows the whole video and holds everything about how the scenes join up.

The player is at the top. Space plays and pauses, Home goes to the start. The strip underneath has a clip per scene, in script order. Click a clip to jump to it. The clip the playhead is in is marked.

### Leaving a scene out

Untick **in** on a clip to leave that scene out of the video. It stays in the script and keeps its staging. Use this for a test render, or to park a scene you are not sure about.

To change the order of scenes, reorder them in Script. The video always follows the script.

### Transitions

Each seam between two clips has a chip that names its transition and length, such as **dip 24** or **cut**. Click it to change:

- **Kind**: cut, dip (through black), fade (a cross-fade), slide, wipe or flip.
- **Frames**: its length.
- **Direction**, for slide, wipe and flip.

**Reset to default** puts a hand-set seam back. A hand-set seam's chip is ringed. A chip with **!** plays shorter than it says, or as a cut; its tooltip says why. A transition is never longer than the outgoing scene's tail or either clip.

The panel on the right sets the default seam for the whole video (**Default** and **Length (f)**), and **Ends fade (f)**: the fade from black at the start and to black at the end.

A transition holds back the first word of the scene it leads into, so nothing is spoken under it. See [Timing](timing.md#lead-tail-and-transitions).

### Words per minute

**Words/min** in the right panel is the word-clock pace for every scene of this video that has no take.

### Inserts and the outro

A plugin can register coded clips: an animated intro, an end card. If the project has any, the toolbar under the player shows **Insert [clip] before [scene]**, which places one in the running order. An inserted clip has its own seam and a button to remove it.

One registered clip can be the video's outro: the clip it ends on. It has a clip of its own at the end of the strip, with a tick to switch it on or off for this video. The config's `outro` sets which clip new videos get. The core registers no clips, so a project without such a plugin sees none of this.

## Rendering

The right panel of the Video step has three render buttons.

| Button | What it makes |
|---|---|
| **Render video · preview** | The whole video at its frame size, for checking. `out/Ed-<video>-Video.mp4` |
| **Render video · master** | The publish render, at 4/3 the frame size. `out/Ed-<video>-Video-master.mp4` |
| **Render <scene> ·** | The scene that is open, on its own, at the frame size. `out/Ed-<video>-<scene>.mp4` |

Each label ends with the size its render comes out at. For a 1920x1080 video the first two read **Render video · preview 1920×1080** and **Render video · master 2560×1440**.

A running render shows in **Jobs** with a progress bar and a **Cancel** button. When it is done, the file's name is a link that opens it. Cancelling, or a failure, leaves the previous render as it was.

Before any render, the video is checked (see [Checks](#checks)). Errors stop it. Warnings are listed under the job.

The master asks one more question. Before it starts, it lists anything a published video should not go out with: a scene left out, a scene with nothing staged or no take, a take recorded for other words, a take not aligned, the outro switched off. You can render anyway.

A whole-video render is made in chunks and joined, and the chunks are kept. Rendering again redraws only the scenes that changed and the transitions on either side of them. The same renders are available from the command line, with more options: see [`vo-studio render`](cli.md#render).

Renders need ffmpeg, and the first one downloads the headless browser that draws the frames.

## The storyboard

**Export storyboard** in the Video step, or `vo-studio storyboard <video>`, writes `out/storyboard/<video>.html`. It is one self-contained page with a still for every cue and every scene's opening, the words said while that still is up, and the visual notes for that stretch. Click a still to see it full size.

Use it to review a video without watching it, and to send to someone who does not have the project. It runs the same check as a render, and prints the check's warnings at the top of the page.

## Exports

The **Export** section of the Video step's right panel has a button per exporter: **Subtitles (SRT)**, **Subtitles (WebVTT)**, **Transcript and chapters** and **Word and cue timings (JSON)**, then any a plugin adds. A click writes the files and lists them under the buttons as links to download. Exports are made from the video as saved, timed by the takes in use, or by the word clock where a scene has none.

The same exporters run from the command line:

```sh
npx vo-studio export welcome                 # SRT subtitles
npx vo-studio export welcome subtitles.vtt   # WebVTT
npx vo-studio export welcome transcript      # transcript and chapter list
npx vo-studio export welcome timing.json     # every word and cue with its frames
```

Files go to `out/export/<video>/`. Details are in [`vo-studio export`](cli.md#export).

## Checks

The same check runs before every render and storyboard, and on demand as `vo-studio check`.

It stops a render for:

- staging out of step with the script (open the video in the editor, or run `vo-studio sync`),
- a library doc, media file or take that is missing,
- an element type that no plugin in the project draws,
- scene ids that would render under the same name.

It warns about:

- staging that waits on a cue the voiceover does not have,
- a slot left empty, or filled for a doc that no longer has it,
- a move still playing when its scene ends,
- a video clip or sound with no file,
- a take's word timings that are missing.

`vo-studio check` also reports JSON that does not parse, two scripts with the same id, and markers that look like cues but are not. See [`vo-studio check`](cli.md#check).

## Staging for a scene that is gone

If a scene's heading disappears from the script (deleted in another editor, or its marker changed), its staging is not thrown away. It is kept in the staging file, out of the running order, and listed at the foot of the scene list in Script as "Staging kept for scenes no longer in the script".

For each one you can:

- **Move its staging into** another scene, offered when most of its cues are now in that scene's voiceover,
- **Discard** it.

If the heading only lost its `%%scene:id%%` marker, put the marker back in the script and the scene is whole again.

## Keyboard shortcuts

Press **?** in the editor for the full list, with the open step's keys first. On a Mac, Cmd works wherever Ctrl is shown.

### Everywhere

| Key | Does |
|---|---|
| 1 to 4 | Script, Stage, Voiceover, Video |
| 5, 6 | Library: Layouts, Components |
| Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y | Undo, redo (in the voiceover text and inspector fields too) |
| Ctrl+S | Save now |
| Ctrl+P | Go to a scene, video, step, layout or component |
| `\` | Hide or show the side panels |
| Esc in a dialog | Close only that dialog |
| ? | The shortcut list |

### Script

| Key | Does |
|---|---|
| Ctrl+K | New cue at the caret |
| Enter, Shift+Enter | New paragraph, new line in this one |
| Backspace at the start, Delete at the end | Join with the paragraph before, after |
| Arrows at a paragraph's edge | On to the paragraph before or after |
| Esc | Leave the paragraph or note |

### Stage, Layouts and Components

| Key | Does |
|---|---|
| Space | Play or pause |
| Home | Playhead to the start |
| `,` `.` | Park on the previous or next cue |
| B | Base mode on or off |
| G | Ghosts: draw faintly what is not on screen at the playhead |
| Alt-click a word | New cue on that word |
| Delete, Backspace | Delete the selection |
| Ctrl+D, Ctrl+C, Ctrl+V | Duplicate, copy, paste |
| Ctrl+A | Select everything not locked |
| Shift-click | Add or remove an element from the selection |
| Arrows, with Shift | Nudge 1 pixel, 10 pixels |
| Alt-drag | Move without snapping |
| Shift-drag a handle | Keep proportions |
| Shift while rotating | Snap to 15° |
| `[` `]`, with Shift | Send back, bring forward; to the very back, the very front |
| `=` or `+`, `-`, `0` | Zoom the stage view in, out, to fit |
| Double-click | Select inside an instance |
| Alt-click | Select the part of an instance under the pointer |
| Esc | Deselect; stop a pick |

### Stage panels

| Key | Does |
|---|---|
| Shift-click in Layers | Select a run of rows |
| Ctrl-click in Layers | Add or remove a row |
| Enter in a number field | Commit what is typed |
| Shift+↑, Shift+↓ in a number field | Step by ten |
| Esc in a field or menu | Leave it, keeping what is typed |

### Voiceover

| Key | Does |
|---|---|
| R | Record a take, or stop |
| Space | Play the take |
| ↑ ↓ | Previous, next scene |

### Video

| Key | Does |
|---|---|
| Space | Play or pause |
| Home | Playhead to the start |

### Layouts and Components list

| Key | Does |
|---|---|
| Arrows, Home, End | Move through the list; → opens a folder, ← closes it or goes up |
| Enter | Open or close a folder |
| F2 | Rename |
| Delete | Delete a folder |

## Saving and undo

Everything autosaves, and Ctrl+Z undoes any edit. The editor merges changes made to the same files by other programs, and asks only where both sides changed the same thing. In a project that is in a git repository, **Commit…** commits the open video. All of this is in [Saving](saving.md).
