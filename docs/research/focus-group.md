# Focus group: eight creators on a script-first video editor

November 2026. Eight simulated YouTube creators (AI agents, each held to a persona) read the
manual of the editor as it stood inside the card-game channel it was built for, plus a short
brief on the plan to open-source it with a plugin system. Each answered the same eight
questions. They are not real users. Treat this as a structured brainstorm that found the
obvious objections early, and replace it with real interviews when there are real users.

## The panel

| Persona | Channel | Technical comfort |
|---|---|---|
| Marta | Chess improvement, 60k, two 10-20 min videos a week. OBS capture of Lichess boards, cut in Resolve. | Follows a terminal tutorial once. No code. |
| Dev | Programming concept explainers, 25k. Motion Canvas, Audacity, Final Cut. | Senior engineer, writes TypeScript and React. Would write plugins. |
| Dr. Okafor | Physics and maths exam prep, 110k. Writes on an iPad while narrating live. | A little Python. Gave up on Manim after a weekend. |
| Priya | Personal finance and economics, 240k. Google Docs script, freelance After Effects editor for charts. | Spreadsheets. Runs a command if told exactly what to type. |
| Tomás | History and geography documentaries, 400k, 25-45 min monthly. Premiere, After Effects, GEOlayers. | Deep in creative apps. Has never opened a terminal on purpose. |
| Yuki | Japanese for English speakers, 85k. Keynote slides, plus vertical Shorts cut from each lesson. | Apps yes, terminals no. |
| Jonas | Magic: The Gathering strategy, 35k. Arena capture and Photoshop card slides. | Hobbyist Python. Could adapt a plugin, not design one. |
| Bea | Science and tech video essays, 180k, two-person team. Notion script, Frame.io review, AE and Premiere. | Not a developer. Partner knows After Effects and some JavaScript. |

## What all eight agreed on

1. **Cues on words are the reason to switch.** Every persona named "re-record a line and
   the animation re-times itself" as the thing they do not have today. Nobody asked for a
   timestamp timeline instead.
2. **The card game has to leave the core entirely.** Cards, hands, play line, block math,
   pitch, life totals, damage floats, the card search syntax and the game symbols in text
   read as someone else's channel to all eight, the Magic player included.
3. **The approval workflow is opt-in.** Approved VO, NEW VO chips, Mark reviewed and the
   locked editor confused the six creators who write alone. The two who draft with an LLM
   (Bea) or review in a team wanted it, explained in plain words. Off by default, one
   switch to turn on.
4. **No curriculum.** A homepage of units and lessons is one channel's structure. They
   want a plain list of videos. Three objected to the word "lesson" itself.
5. **The outro is a template, not a legal notice.** Nobody else has those notices.
6. **Obsidian is a nice-to-have.** Markdown comments as markers are fine. Links that open
   Obsidian should appear only when someone asks for them.
7. **The manual is a reference, not an introduction.** Every report asked for a
   ten-minute quick start on a generic sample project before any of the reference. The
   long "continue from last scene" paragraph was quoted by five of them as the place they
   stopped reading.

## What they want in the core

Counted by how many of the eight asked for it unprompted.

| Capability | Asked by | Notes |
|---|---|---|
| Video clip element (screen recordings, b-roll, gameplay) with trim | 6 (Dev, Priya, Tomás, Jonas, Bea, Marta) | The most common "is this even here?" |
| Subtitles from the alignment (SRT/VTT, optionally burned in) | 5 (Tomás, Yuki, Okafor, Bea, Priya) | "Nearly free, so why not?" |
| Hand-off to an editor: ProRes, transparent overlays, stems | 4 (Bea, Tomás, Marta, Dev) | A flattened MP4 alone is a dealbreaker for Bea. |
| Brand kit: colours, fonts, logo, set once | 4 (Priya, Bea, Yuki, Tomás) | "A settings file" is acceptable to all four. |
| Music bed with ducking, sound effects on cues | 3 (Bea, Tomás, Priya) | |
| A sample project and a short quick start | 8 | |
| One long narration file, split and aligned across scenes | 2 (Tomás, Jonas) | Per-scene upload is a chore at 40 scenes. |
| Charts from data (line, bar) with cue-timed reveals | 3 (Priya, Jonas, Bea) | Priya's entire reason to switch. |
| Other aspect ratios (9:16, 1:1) | 2 (Yuki, Okafor) | |
| More than one language: a second script and takes on the same staging | 2 (Okafor, Yuki) | Also needs alignment that copes with unspaced scripts. |
| A documented, diffable staging format and a headless CLI | 1 (Dev) | He would leave without it. It exists already; it was not documented. |
| Image pan and zoom, with credit and licence fields | 1 (Tomás) | |
| A lighter aligner than a multi-GB install | 4 | Or at least an honest fallback: the word clock works without it. |
| A packaged desktop app | 3 (Tomás, Yuki, Bea) | Out of reach for a first release. The honest answer is "not yet". |

## Plugins they asked for

Grouped by what the plugin system has to support, which is the useful reading of this list.

| Extension point | Examples from the panel |
|---|---|
| Element types | Chess board that plays PGN moves; code block with line focus and diffs; terminal; node-and-edge diagrams; typeset equations (KaTeX) revealed term by term; function plots; finance charts (candlesticks, yield curves, waterfalls); animated maps; timelines; kanji stroke order; flashcards; an MTG zone board; flame graphs |
| Searchable asset libraries | Scryfall cards; Wikimedia Commons, Library of Congress and Europeana with licence and attribution filled in; stock footage and sound effects; chess piece sets |
| Inline symbols in text | Mana symbols; chess annotation glyphs; currency and percent formats; ruby text over kanji |
| Themes and packs | Brand packs (lower thirds, quote cards, citation chips); a parchment-and-serif history look; Japanese typefaces; exam-board mark-scheme boxes |
| Importers (something in, scenes out) | PGN or a Lichess study to one scene per critical moment; a pasted decklist to a deck-tech skeleton; Notion and Google Docs scripts; a price series to CSV |
| Exporters (the finished video's data out) | Subtitles; an Anki deck with audio cut from the takes; an After Effects script; a source list for the description |
| Pre-render checks | A stat on screen with no citation; a clip with no credit; a number on screen that disagrees with the script |
| Server helpers and review bridges | Downloads on first use; Frame.io upload with comments synced back as notes |

Who would write one: Dev immediately, Jonas by adapting an existing plugin for a card game, Bea's
partner with documentation. The other five need plugins to exist. So the plugin API gets
judged by engineers, and the plugin catalogue by everyone else.

## Per persona, in brief

**Marta (chess).** Would try it. Needs a board that takes a FEN and plays PGN moves at
cues, because placing arrows by pixel on 64 squares across a 40-move game is "miserable".
Wants a move typed in the VO to become both the cue and the board move. Worried the
aligner trips on "Nbd7" and "Najdorf". Bounces if chess is only possible by writing code.
*Verdict: fixes my biggest pain, but only once a chess-board plugin with PGN import exists.*

**Dev (programming).** Would try it for the cue model. Roughly 60% of his videos are code
and terminal sessions, and nothing in the manual covers them. Wants the cue syntax
documented as a grammar and the staging to be a readable file he can diff and render in
CI. Asked whether Remotion's licence constrains commercial use. Would rather declare "at
@split, move node A" in code than park and drag.
*Verdict: worth adopting, but not until code, terminal and screen-recording elements exist.*

**Dr. Okafor (maths and physics).** Would try one video. Without typeset equations that
reveal piece by piece the tool is "useless to me". Needs plots with a moving point, a
pinned-question worked-solution layout, and a French dub that reuses the same staging
with a second script and takes. Bounces if any ordinary video needs JavaScript.
*Verdict: right idea, wrong vocabulary for me today.*

**Priya (finance).** Would try it, because every VO revision today costs her a 3-5 day
re-time by a freelancer. Needs charts from CSV, big-number callouts, source citations,
a brand kit, and b-roll. Tables split by `|` are "a bad substitute for a spreadsheet".
Wants to keep writing in Google Docs.
*Verdict: could cut a 3-5 day wait to hours, but only with CSV charts, a brand kit and video.*

**Tomás (history).** Would try one segment. Records the whole script in one or two long
sessions, so a take per scene is the blocker: he wants one file split and aligned across
scenes. Needs maps, image pan and zoom with credits, subtitles, music with ducking, and
an export he can finish in Premiere. A command line is a dealbreaker.
*Verdict: exactly what I want, but I'd wait for a packaged app and one-long-recording alignment.*

**Yuki (language learning).** Would try it if it installs like an app. Needs 9:16 from
the same script, furigana, word-by-word highlighting driven by the alignment, bilingual
subtitles, two speakers in one scene, and Japanese alignment and fonts. Notes that "a cue
on a word" assumes spaces between words.
*Verdict: I'd wait for vertical output, Japanese alignment, furigana and an installer.*

**Jonas (Magic).** The closest to the original use. Wants as-is: art that downloads on
first use, the pick-a-card-into-a-slot flow, layouts with card slots, "named in this
scene". Wants generalised: card size and aspect, zones (battlefield, graveyard, exile,
stack), the data source, and the inline symbol set, which is "perfect" as a syntax and
hardcoded as a list. Too specific to share: pitch, block math, the play line's chain.
*Verdict: I'd adopt it for combo explainers and deck techs if video clips and an MTG plugin exist.*

**Bea (video essays).** Would try a chapter. About 60% of her videos are clips, screen
recordings and b-roll under music. The approved-line lock "solves my voice worry better
than anything I've seen", and she is the one persona who wants it on. Needs layered
export for Premiere, review comments her partner can leave without git, and a promise
that nothing goes to a cloud service unasked.
*Verdict: a real win, but only once it handles clips, music and SFX and hands off a layered render.*

## What changed because of this

Done in the first release:

- The card game is a separate, private plugin in its own repository. The core ships no game vocabulary.
- The plugin API covers every row of the extension-point table above: elements, asset
  libraries, inline symbols, themes, library packs, coded clips, importers, exporters,
  checks and server routes.
- Approvals and the locked editor are off unless the project turns them on.
- The homepage is a list of videos, grouped by folder. Nothing is called a lesson or a unit
  on screen.
- The outro is whatever clip the project names, and none by default.
- Obsidian links appear only when the project names a vault.
- Subtitles (SRT and VTT) come out of the alignment.
- A video clip element and an audio element (music, sound effects on cues).
- Frame size is per video, so 9:16 and 1:1 render.
- A theme (colours, fonts, background) is project configuration.
- A sample project and a quick start come before the reference manual.
- The staging format and the script grammar are documented, and every step runs headless.

Deferred, with the reason:

- **A packaged desktop app.** Three of eight need it. It is a distribution project of its
  own (bundling Node, ffmpeg, a browser and a Python aligner).
- **One long take split across scenes.** The aligner already handles long audio; the
  editor's take model is per scene. Worth doing next.
- **Layered export (ProRes, alpha, stems).** Remotion can render ProRes with alpha; the
  render pipeline's chunk cache assumes one codec today.
- **A second language on the same staging.** Needs cue ids shared across scripts and takes
  keyed by language.
- **Charts from CSV, equations, code blocks, a chess board, maps.** These are plugins.
  The core repository carries one small example plugin to show the shape; the rest are
  the catalogue the project needs other people to want to write.
