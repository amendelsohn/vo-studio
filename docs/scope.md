# What belongs in the core

VO Studio started as one channel's private editor, with that channel's subject built in. Splitting it meant deciding,
feature by feature, what a stranger's project needs and what was one channel's habit. This page records the rule that
was used and where each feature went, so the next decision of the same kind is made the same way.

## The rule

A feature is in the core when a narrated explainer about any subject would use it. A feature is a plugin when it is a
subject's vocabulary. A feature is off by default when it is a way of working that some people want and most do not.

Three questions settle most cases:

1. **Would a maths channel, a history channel and a coding channel all use it?** If yes, core. A video clip, a table
   whose rows land one at a time, subtitles.
2. **Does it need words that belong to a subject?** If yes, plugin. A card, a chess board, a candlestick chart.
3. **Is it a workflow rather than a capability?** If yes, a setting, off unless asked for. Approved lines and the
   locked editor, links that open another app.

When a feature is generic but only one plugin uses it so far, the generic half goes in the core as a hook and the
specific half stays in the plugin. Picking a picture into one of several places in an element is generic; that the
places are cards in a hand is not.

## Where things went

| Feature in the original tool | Now | Why |
|---|---|---|
| Script with scene and cue markers | Core | The idea the tool exists for |
| Stage, layers, steps at cues, camera, timeline | Core | |
| Takes, alignment, the word clock | Core | |
| Scene stitching, transitions, chunked renders | Core | |
| Storyboard | Core | Every script gets reviewed before it is recorded |
| Library of components, layouts, templates with slots | Core | The mechanism is generic. The original's own layouts went with the plugin |
| "Continue from the previous scene" | Core, with a hook | The rules are generic. What counts as "the same thing still standing" is the element's to say |
| Text, pill, counter, shape, image, icon, table | Core | |
| Video clip and sound elements | Core, new | Asked for by six of the eight personas in the [simulated focus group](research/focus-group.md) |
| Subtitle, transcript and timing exports | Core, new | The alignment already knew everything they need |
| Frame size per video | Core, generalised | The original assumed 1920 by 1080 |
| Theme colours and fonts | Core, as configuration | The original's were constants |
| Cards, hands, decks, boards, play lines | Plugin | A subject's vocabulary |
| Stat badges, pips, ledgers, block math, life totals | Plugin | |
| The card search, its query language, art downloads | Plugin, on a generic asset-library interface | Any subject may have a catalogue of pictures to pull from |
| Game symbols inside text | Plugin, on a generic symbol registry | The `{name}` syntax is core |
| The chalkboard background | Plugin, on a generic background registry | A look, not a capability |
| The end card with the publisher's notices | Plugin, on a generic clip registry | Other channels have other outros, or none |
| Checks about cards and stats | Plugin, on a generic check interface | |
| Approved lines, reviewed markers, the locked editor | Core, off by default | A workflow. Two of the eight simulated personas wanted it, and for one it was the reason to adopt the tool |
| Commit from the editor | Core, shown only in a git repository | |
| Links that open the script in Obsidian | Core, only when a vault is configured | |
| A home page of units and lessons | Removed | One channel's structure. The home page lists videos by folder |
| The word "lesson" on screen | Removed | The code and the staging files still say `lesson`. See [Project files](files.md) |
| A rule against em dashes in on-screen text | Plugin, as an example of a house rule | |
| Hand-coded scenes and their timing files | Left behind | One-off Remotion code, not editor documents |

## What this means for a contribution

A new element type for a subject is a plugin, even a popular one. The core's elements are the ones with no subject.
What the core wants instead is whatever your plugin could not do without reaching into the core's internals: a hook
that was missing, an export that was not public. The original channel's card game, now a separate and private plugin,
found about twenty of those while it was being split out, and each one made the interface more honest.

A new workflow is a setting, and needs a reason to be on for everyone before it is on by default.
