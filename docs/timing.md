# Timing

Everything on screen in VO Studio is timed to cues, and cues are timed to words. This page explains where a cue's frame comes from, how elements change over a scene, and how the playhead in the Stage step decides what an edit means.

## Where cue frames come from

A cue lands on the frame its word starts on. Which frame that is depends on what the scene has, and the best source available wins.

| The scene has | Source | How words are placed |
|---|---|---|
| no take | word clock | Evenly, at the video's words per minute. At 150 words per minute and 30 frames a second, a word every 12 frames. |
| a take, not aligned | take length | Evenly across the length of the recording. |
| a take and a usable alignment | aligned | Each word where the aligner found it in the recording. |

The source shows in the Stage transport ("word clock", "take length", "aligned"), in the Timing panel of the Voiceover step, and as `timing.source` in the staging file.

The words per minute are set for the whole video in the Video step's right panel, and can be set for one scene in Stage's **Scene** tab. A new video takes the config's `wpm`, or 150.

A scene's length is the length of its voiceover, plus its tail: 30 frames of hold after the last word unless you change it. A take that runs longer than its last matched word keeps the scene open until the recording ends.

### Lead, tail and transitions

**Lead / tail** (Stage's Scene tab, or the Voiceover step's Timing panel) are the frames before the first word and the frames of hold after the last.

A transition overlaps the end of one scene and the start of the next. So that no words are spoken under it, a scene's first word waits out the transition into it: the lead that is used is the scene's own or the transition's length, whichever is longer. This is why the cue on the first word of the sample's third scene lands on frame 24, not frame 0. Set the seam into that scene to a cut and it lands on 0.

A transition is never longer than the outgoing scene's tail, so the last words of a scene stay clear of it as well.

### Offsets

A cue can lead or lag its word on purpose. Park on the cue in Stage and set **Offset** in the Cue tab: a negative number of frames is a lead, a positive number a lag. The offset is kept when the scene is timed again from a new take.

### When an alignment is not used

An alignment is set aside, and the scene falls back to the take's length, when the take and the script disagree too much:

- the aligner matched under 80% of the script's words, or
- the take has five or more words in a row that the script does not (a paragraph moved to another scene after recording, for example).

The Voiceover step's Timing panel says which. An "um" or a short ad-lib does not trip this. Aligning the same take again will not help; record the scene again, or put the script back as it was read.

### When the script changes after a take

A take records the words its scene had when it was made. If you change the words afterwards, the scene keeps playing the old take, timed as before, and is marked as needing a new one: **script changed** in the Voiceover scene list, a warning on the scene in Script, a timing warning in Stage, and an amber segment on the home page.

Only a change to what is heard counts. Moving a cue, changing punctuation or capitals, or writing "three" for "3" does not.

### Two cues on one word

Two cues can sit on the same word. They land on the same frame and play in the order they appear in the script. Give one of them an offset to separate them.

## How an element changes over a scene

An element has:

- a base state: how it looks before any cue,
- an optional entrance and exit, each pinned to a cue,
- moves, each pinned to a cue: "at `@mark`, slide left and dim",
- pulses: a pop, shake or nod at a cue that leaves it where it was.

Position, size, rotation, scale and opacity ease from wherever the last move left them. So do numeric fields of the element's own. A counter's value ticks up or down one unit every three frames. Anything else, such as a text's words, switches at the cue.

Default lengths, all in frames and all adjustable in the element editor: an entrance or exit takes 18, a move 24, a pulse 18, a camera push 30. Each can also start a number of frames after its cue (**delay**), which is how you stagger several things on one cue.

A move's **ease** is spring (the default), smooth, linear or snap. Its **arc** bends a change of position into a curve: 0 is a straight line, 1 bows by half the distance, a negative number bows the other way.

## The playhead and what an edit means

In Stage, the place the playhead is parked decides what your next edit does.

| Playhead | The transport button reads | An edit |
|---|---|---|
| at the start, before any cue | **at Start** | changes the base state |
| parked on a cue, or anywhere after one | **Editing @cue** | records a move at that cue: the one parked on, or the last one the playhead has passed |
| anywhere, in base mode | **Base mode** | changes the base state |

Park on a cue by clicking its chip in the script beside the stage, clicking it on the timeline, pressing `,` or `.`, or using the arrows in the Cue tab. Parked on a cue, the playhead stops where that cue's changes have finished; `,` back past the first cue does the same for the start, so a title that fades in is in view. A cue on the scene's first word is at frame 0 too, so park on it to record a move there; at frame 0 with nothing parked, edits go to the base.

Some details of this are worth knowing:

- Parked on a cue, the playhead sits where everything that starts on that cue has finished: entrances, moves, camera pushes, and the beats of a layout that follow its entrance. If nothing moves there, it sits on the cue's own frame. This is the same frame the storyboard takes its still on.
- Something you add while parked enters on that cue. Added at the start, it is there from the first frame.
- If the element you edit comes on at the parked cue or later, the edit changes how it starts instead of making a move. The element editor says "edits its entrance" when that is the case.
- A value set back to what it was before the move drops out of the move.
- To take something off screen and bring it back later, set its opacity to 0 on one cue and back to 1 on another. An element that has left on an exit stays off.

### Base mode

Press B, or click the transport button, to edit the base state from anywhere in the scene. The stage then draws the base: no moves and no camera, and entrances and exits are instant, so something that enters late is there to click. The frame gets an amber border. Parking on a cue turns base mode off.

### Ghosts

Press G to draw faintly whatever is not on screen at the playhead: things that enter later or have already left. Ghosts show only in the editor. Without them, a dashed outline marks what comes on at the next cue.

## Library docs keep their own time

A layout or component has cues of its own, called internal cues. When you place one in a scene, each internal cue is either mapped to one of the scene's cues or left unmapped. Unmapped cues play in order, 12 frames apart, starting when the instance enters. See [Library](library.md#internal-cues).

Opened on its own in the Layouts or Components view, a doc plays its cues a second apart, so you can see each beat. It has its own playhead: editing a doc never records a move at the cue the Stage was parked on. When you go back to the scene, Stage is where you left it.

## The timeline

The timeline under the stage has one time axis for the scene. From the top: the take's waveform, the words where they are said, the cues, the camera's shots, and a lane per element. A bar shows when an element is on screen, a diamond where it moves, a dot where it pulses.

- Click or drag on it to move the playhead.
- Click a word to jump to it. Alt-click a word to put a cue on it.
- Click a cue to park on it. Drag a cue to move it to another word. Double-click it to rename it.
- Click a bar or a lane's name to select the element.
- Ctrl+wheel, or the zoom control, zooms the axis. **Fit** shows the whole scene.

## After a script changes outside the editor

Cue frames are stored in the staging file. If the script changes while the editor is closed, they are out of date until the editor opens the video or you run `vo-studio sync <video>`. Whole-video renders and the storyboard refuse a video in that state and name the scenes that differ. `vo-studio check` lists what is out of step without changing anything.
