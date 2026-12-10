# Command line

Everything the `vo-studio` command does, with its flags. Run it from the project folder, as `npx vo-studio <command>` once the project's dependencies are installed.

```sh
npx vo-studio help
```

`npx vo-studio --version` prints the version installed, for a bug report.

## Shared behaviour

Every command works on the project in the current folder. To point it somewhere else, add `--project <dir>` anywhere on the line, or set `VO_STUDIO_PROJECT`.

```sh
npx vo-studio list --project ../other-channel
```

A video is named by its id: the code at the start of its script's file name (`E12`), or the title as a slug (`how-bond-yields-work`). `vo-studio list` prints the ids.

Exit status is 0 on success. It is 1 when something is wrong with the project: a check failed, a video named has no staging yet, or `render` or `export` was given a video that does not exist. It is 2 for a mistake on the command line, including a video that does not exist given to `list`, `check` or `sync`.

## init

```sh
vo-studio init [dir]
```

Starts a project in `dir`, or in the current folder. It copies the starter: a config file, a sample script with its staging, an example plugin, a `.gitignore`, and the docs of the starter library into `content/library/`. Files that already exist are left as they are, so it is safe to run in a folder that has things in it. A `.gitignore` already there is kept, with the starter's rules it lacks added, so takes and renders stay out of commits. The project's `package.json` is named after the folder.

```sh
npx vo-studio@latest init my-channel
```

Then run `npm install` in the new folder. The new `package.json` depends on the release of VO Studio that made it, as `^0.1.0`, so the project takes that release's fixes and moves to a newer one only when you change it. Run from a checkout of VO Studio instead (`node bin/vo-studio.mjs init ../my-channel`), init writes the dependency as `file:` and the path to that checkout, which both npm and pnpm install.

## editor

```sh
vo-studio editor [--port n] [--locked] [--host [address]] [--allow-host name] [--cert file --key file] [--open]
```

Starts the editor on this project and prints its address, http://localhost:5180 by default. It runs until you stop it with Ctrl+C.

| Flag | Meaning |
|---|---|
| `--port n` | Serve on another port. If the port is taken, the editor stops instead of picking another. |
| `--locked` | The locked editor, on port 5181 unless `--port` says otherwise. It will not change approved lines and does not commit. See [Review](review.md). |
| `--host [address]` | Listen on the network: on every address of this machine, localhost too, or only on the one named. See [Self-hosting](self-hosting.md). |
| `--allow-host name` | Another host name for the editor to answer to, such as a DNS name or a proxy's. Give it more than once, or a comma-separated list. |
| `--cert file`, `--key file` | Serve https, with this certificate and its private key (PEM files). A browser on another machine lets the editor use the microphone only over https. The editor also answers to the names the certificate is for. |
| `--open` | Open the editor in a browser tab as it starts. |

Any other flag is refused, with the list of these.

```sh
npx vo-studio editor --port 5200
```

Without `--host`, the editor listens on localhost only. With it, anyone who can reach the machine can use the editor: there are no accounts. Use it on a network you trust; [Self-hosting](self-hosting.md) has the details.

## list

```sh
vo-studio list [video]
```

Prints each video that has staging, with its scenes: scene id, number of cues, length in seconds, timing source (`clock`, `recorded` or `aligned`) and number of elements.

```
welcome Welcome
  the-idea                           4 cues    15.8s  clock  16 elements
  timed-to-words                     4 cues    17.8s  clock  3 elements
  your-turn                          3 cues    13.8s  clock  3 elements
```

A script that has never been opened in the editor or synced has no staging and is not listed.

## check

```sh
vo-studio check [video] [--tracked]
```

Checks, without changing anything, that each video is ready to render. It exits 1 if any of these is true:

- a staging file is out of step with its script (it says scene by scene what differs),
- a JSON file under `content/` does not parse,
- two scripts produce the same video id,
- something a scene needs is missing: a library doc, an image, video or sound file, the take in use, a plugin's element type,
- two scene ids would render under the same name.

It also prints warnings, which do not change the exit status. Among them: staging that waits on a cue the voiceover does not have, an empty slot, a move still playing when its scene ends, a marker that looks like a cue or scene marker and is not one, staging kept for a scene the script no longer has, and a script with no staging yet (written outside the editor), which can't render until it is opened in the editor or synced.

`--tracked` checks only the videos whose staging file is in git, so a scratch video on one machine cannot fail a shared check. In a project that is not in git, it says so and exits 1.

```sh
npx vo-studio check welcome
```

Use it before a render, and as a test in continuous integration.

## sync

```sh
vo-studio sync [video]
```

Brings staging in step with scripts and writes it. Run it after a script was edited outside the editor. It re-times every scene from the script, the take in use and its alignment, adds an empty entry for each new scene, and keeps the staging of scenes the script dropped. A scene heading with no `%%scene:id%%` marker gets one written into the script, as the editor does on its first save, so that retitling the heading later keeps the scene's staging. Only those heading lines change.

With a video named, it also makes the staging file for a script that has none. With no name, it syncs every video that already has staging.

```sh
npx vo-studio sync E12
```

It prints `synced <id>` for each staging file it wrote, and a line for each script it gave markers to.

## render

```sh
vo-studio render <video> [--master] [--scene <id>] [--out file.mp4] [--fresh]
```

Renders a video to an MP4 in `out/`.

| Flag | Meaning |
|---|---|
| none | The preview: the whole video at its own frame size. Writes `out/Ed-<video>-Video.mp4`. |
| `--master` | The publish render, at 4/3 the frame size (2560x1440 for a 1920x1080 video). Writes `out/Ed-<video>-Video-master.mp4`. |
| `--scene <id>` | One scene only. Writes `out/Ed-<video>-<scene>.mp4`. |
| `--out file.mp4` | Write somewhere else. A relative path is from the folder you ran the command in. |
| `--fresh` | Redraw everything, ignoring what earlier renders kept. |

```sh
npx vo-studio render welcome --master
```

A whole-video render is made in chunks: each transition, and each stretch of a scene up to 30 seconds. The chunks are kept in `out/.chunks/`, so the next render redraws only what changed and joins the rest. The encoded sound is kept there too, so a render that changed only what the video shows doesn't encode the sound again. A chunk that fails is tried up to three times in all, each time with fewer browser tabs. Changing a file in `public/` other than a take redraws every chunk. So does a change to any code the render draws with: the config file, a plugin's drawing code, or what they import (packages, JSON, images, fonts). Code no render takes in, such as a plugin's server or editor half or a script of your own, changes nothing, nor does a new version, script or dependency in `package.json`.

Use `--fresh` when you replaced a file in `public/` with another of the same size and timestamp: that is the one change the comparison cannot see.

Before a whole-video render starts, the video is checked as `vo-studio check` checks it. A video out of step with its script, or with errors, is refused with the reason. A `--scene` render skips that check and draws the staging as saved; `--master` and `--fresh` have no effect on it.

Renders need ffmpeg on the PATH to join the chunks. The first render on a machine downloads the headless browser Remotion draws with. Which browser, how many browsers and tabs draw, and drawing on the GPU are set by environment variables: see [Configuration](configuration.md#environment-variables).

Only one render of the same video runs at a time. A render from the command line shares its chunks with the editor's Render button, but is not recorded on the editor's home page as the current render.

## storyboard

```sh
vo-studio storyboard <video> [--settle 24] [--width 960]
```

Writes `out/storyboard/<video>.html`: one page with a still for each cue and each scene's opening, in order, with the words said while it is up and the visual notes for that stretch. The stills are embedded, so the file can be sent to someone by itself.

| Flag | Meaning |
|---|---|
| `--settle n` | How many frames into a scene its opening still is taken. Default 24. |
| `--width n` | Width of each still in pixels, 64 to 3840. Default 960. |

```sh
npx vo-studio storyboard welcome --width 1280
```

Each cue's still is taken where its moves have settled, the same frame the Stage step parks on. Two cues that settle on the same frame share a still. Like a render, it refuses a video that is out of step or has errors, and lists the check's warnings at the top of the page.

Stills are kept in `out/.storyboard/`, so the next run draws only the scenes whose staging changed. A change to a file in `public/` other than a take, or to code the render draws with, draws them all again, as it does a render's chunks. A file replaced with one of the same size and time isn't seen: delete `out/.storyboard/<video>/` to draw every still again.

## export

```sh
vo-studio export <video> [id]
vo-studio export --list
```

Writes data about a video to `out/export/<video>/` and prints the files it wrote. Without an id it writes SRT subtitles.

| Id | Files | What is in them |
|---|---|---|
| `subtitles.srt` | `<video>.srt` | Captions of up to two lines, broken at sentence ends and pauses. |
| `subtitles.vtt` | `<video>.vtt` | The same captions as WebVTT. |
| `transcript` | `<video>.transcript.txt`, `<video>.chapters.txt` | The spoken text by scene, and a chapter list (`0:15 S2 · Timed to words`) to paste into a video description. |
| `timing.json` | `<video>.timing.json` | Every scene's start, every word with the frames it is said over, and every cue's frame. |

```sh
npx vo-studio export welcome subtitles.vtt
```

Times come from the take's alignment where there is one, and from the word clock otherwise, so export subtitles after the final takes are aligned. Scenes left out of the video are left out of the exports. A plugin can add exporters; `--list` shows them all, and names any importers the plugins add to the editor's New video dialog. The editor's Video step has a button for each exporter.

## vo

```sh
vo-studio vo <video>
```

Makes every take of a video again from its original recording, with the sound settings as they are now. Use it after changing the settings in the editor's Effects dialog, if you want every take, not only the stale ones, redone. Alignments are kept. It needs the recordings in `public/vo/<video>/takes/`, which are not committed to git, so it only works on the machine the takes were recorded on.

```sh
npx vo-studio vo welcome
```

## specimens

```sh
vo-studio specimens [--only id,id] [--width 640]
```

Renders every doc in the library with its default slot values and writes `out/specimens/index.html`, a contact sheet grouped by folder, plus one full-size PNG per doc. With `--only`, it renders just those docs and writes `out/specimens/partial.html`, leaving the full sheet alone. `--width` is the width of the stills on the sheet, 64 to 1920.

Stills are kept in `out/.specimens/`, so the next run draws only the docs that changed and those that draw them. A change to a file in `public/`, or to code the render draws with, draws them all again. Delete `out/.specimens/` to draw every doc again.

```sh
npx vo-studio specimens --only cp-note,ly-steps
```

## library add

```sh
vo-studio library add <pack>
```

Copies a pack of layouts, components and templates into the project's library. `core` is the starter pack that ships with VO Studio; a plugin's name adds that plugin's pack. Docs the project already has, by file name, are left as they are.

```sh
npx vo-studio library add core
```

## plugins

```sh
vo-studio plugins
```

Lists the project's plugins and what each one adds: element types, asset libraries, symbols, tones, backgrounds, clips, checks, importers, exporters, commands and library packs.

## aligner

```sh
vo-studio aligner [install]
```

Prints where the aligner and its environment are, and whether it is installed. `install` makes the environment with [uv](https://docs.astral.sh/uv/): about 7.5 GB, kept in `~/.cache/vo-studio/aligner` and shared by every project. Run again, it brings the environment up to date with the aligner's lockfile. See [Aligner](aligner.md#install).

```sh
npx vo-studio aligner install
```

## A plugin's own commands

```sh
vo-studio <plugin> <command> [args]
```

A plugin with a server part can add commands. `vo-studio <plugin>` with no command lists them. See [Plugins](plugins.md#commands).
