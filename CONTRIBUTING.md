# Contributing

What helps most right now:

- **What stopped you.** If the quick start broke, a step made no sense, or you gave up somewhere, open an issue with
  what you ran and what you saw.
- **A gap in the plugin interface.** If your plugin could not do something without reaching into the core's internals,
  open an issue naming the element you were trying to build.
- **Fixes**, each with a test that fails without it.

A new element type for a subject (a chess board, a code block, a chart) is a plugin, not a core change, however popular.
[docs/scope.md](docs/scope.md) has the rule and the reasoning.

## Set up

You need Node 22.15 or newer, [pnpm](https://pnpm.io), git and ffmpeg.

```bash
git clone https://github.com/amendelsohn/vo-studio && cd vo-studio && pnpm install
```

Make a sample project beside the checkout and open the editor on it:

```bash
node bin/vo-studio.mjs init ../sandbox && node bin/vo-studio.mjs editor --project ../sandbox
```

The sandbox uses the checkout's code. The editor's server reloads its own files on each request, so most changes show
on a page reload.

## Checks

```bash
pnpm typecheck
```

```bash
pnpm test
```

Both should pass before you open a pull request. The aligner's tests need Python but no models:

```bash
python3 -m unittest aligner/test_align.py
```

## Where things are

| Folder | Holds |
|---|---|
| `editor/src/` | The editor page (React) |
| `editor/server/` | The editor's local API: saving, takes, jobs, commits |
| `editor/shared/` | Code both halves use, such as the script parser |
| `src/doc/` | The document model and the renderer |
| `src/plugin/` | The plugin interface |
| `scripts/` | The command-line commands |
| `aligner/` | Forced alignment, in Python |
| `templates/` | What `vo-studio init` copies into a new project |
| `docs/` | The documentation |

## Writing style

The docs and the editor's messages use plain sentences, British spelling, and no em dashes. A doc says what something
does and what you do, not how good it is.
