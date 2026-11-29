# Fonts

Two faces ship with the package, so a render never fetches a font:

- `Inter-opsz14-wght.ttf`, the default face. `src/lib/fonts.ts` loads it for every render and for the editor.
- `ShantellSans-latin.woff2`, the handwritten face, loaded the first time a text uses the handwritten style.

# Inter

## Source

- File: `ofl/inter/Inter[opsz,wght].ttf` in Google Fonts' repo, the file Google
  serves Inter from.
- URL: https://raw.githubusercontent.com/google/fonts/0b58fb370093f9a9f4ff785d94405710b79de67c/ofl/inter/Inter%5Bopsz,wght%5D.ttf
  (google/fonts at 0b58fb3, the latest commit touching `ofl/inter` on 2026-10-12;
  the font file itself last changed in e1d6480, "Inter: Version 4.001;git-66647c0bb added").
- Upstream: rsms/inter at 66647c0bbbe41a850d79d9c76fb13add3378940f. Version string
  `Version 4.001;git-66647c0bb`.
- Downloaded 2026-10-12. sha256 `29160a80ff49ddcab2c97711247e08b1fab27a484a329ce8b813d820dc559031`,
  git blob `047c92f6e2212473dc436020afed689527076d44` (the blob GitHub lists for that path).

## What was changed

The optical-size axis is pinned at 14, Inter's default (the Text cut). The weight
axis (100 to 900) and everything else are as upstream. Google serves the same
instance when a page asks for `Inter:ital,wght` without `opsz`, so text set
with this file matches text set from Google's copy.

Left unpinned, Chrome's automatic optical sizing draws text over 14px in the
Display cut, which is tighter, so every line of text would set differently.

Made with fontTools 4.66.1. `SOURCE_DATE_EPOCH` is the upstream file's
`head.modified`, so the output is byte-for-byte reproducible:

```bash
SOURCE_DATE_EPOCH=1716573981 python3 -m fontTools.varLib.instancer \
  'Inter[opsz,wght].ttf' opsz=14 -o Inter-opsz14-wght.ttf
# sha256 5dc65936f548f56a3c5d11bdeed2299730e3e6c03fee021140c1768bbd35466d
```

## Coverage

The whole font is loaded, not Google's `latin` subset, so `≠ → ✓ ✗ ≈ ≥ √ ∞`
come from Inter. `▸` (U+25B8) is in no Inter build (this file, and
`InterVariable.ttf` from the rsms/inter v4.1 release): draw it as a shape if you need it. No italic is shipped: no render sets italic.

## License

SIL Open Font License 1.1, `OFL.txt`, from the same google/fonts commit (sha256
`5b9321a4298cfeb6b34354164a1c3afc3db114569984c502b9b35d988fd58c57`). The
license names no Reserved Font Name, so the modified file keeps the name Inter.

# Shantell Sans

`ShantellSans-latin.woff2` is the `latin` subset of Shantell Sans as Google Fonts serves it (family version v13): one
variable file that covers every weight. It is unmodified.

- URL: https://fonts.gstatic.com/s/shantellsans/v13/FeVvS0pCoLIo-lcdY7kjvNoQqWVWB0qWpl29ajppTuUTu_kJKmHesPOL-maYi4xZeHCNQ09eBlmv8ws8PQ.woff2
- Upstream: https://github.com/arrowtype/shantell-sans
- sha256 `f15631aba9746668ad895821c72db5825759fe0bddaa4da1e7ea33d0dc2d5477`

It is registered as three faces (400, 700, 800) with the subset's unicode range, the way Google's own stylesheet
declares it, so text drawn with the bundled file matches text drawn from Google's copy.

## License

SIL Open Font License 1.1, `OFL-ShantellSans.txt`. Copyright 2022 The Shantell Sans Project Authors
(https://github.com/arrowtype/shantell-sans).
