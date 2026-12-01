# Text encodings (T1, T2A) and Russian

Status: implemented 2026-11-30 for Beamer decks (issue #47: a Cyrillic deck
with `\usepackage[T2A]{fontenc}` failed with "no TFM metric").

## What TeX does

Checked with TeX Live 2023 (pdfLaTeX, LuaLaTeX, `\fontname\font`, `dvitype`,
`\showhyphens`):

- `\usepackage[…]{fontenc}` makes its last option the default encoding. A
  babel main language written in Cyrillic (the last option, or `main=`)
  selects T2A, and babel loads T2A itself if fontenc did not.
- pdfLaTeX's families are Computer Modern: T2A text in Beamer is `lass1095`
  (LH, drawn from cm-super's `sfss1095.pfb`), T1 text `ecss1095`. With
  lmodern, T1 text is Latin Modern's own T1 fonts (what the preview's Latin
  Modern faces already are), and T2A, which Latin Modern lacks, falls back
  to T2A's default family: everything, sans and typewriter included, is cmr.
- LuaLaTeX and XeLaTeX look an 8-bit font's glyphs up by Unicode code point:
  T2A Cyrillic is simply missing there. Only pdfLaTeX decks use these fonts.
- A character the font lacks is dropped ("Missing character"), and the
  ligature/kern loop starts afresh after it.
- babel's Cyrillic languages set `\frenchspacing` as sfcodes 1001–1006.
  Every uppercase letter (Cyrillic and accented Latin too, in LuaLaTeX as in
  T1/T2A) has sfcode 999.
- pdfTeX hyphenates Russian with `ruhyphen.tex` (KOI8-R `ruhyphal` and
  `cyryoal`, read through T2A, 2/2 minima); LuaTeX and XeTeX with `hyph-ru`.
- Beamer's frame title ends with `\vskip0.25em` in `\normalsize`: an em is
  the font's quad, 0.99361 of the size for the EC/LH fonts at 10.95pt.

## Implementation

- **Data** (`scripts/generate-tex-encoded-font-data.mjs`): pdfLaTeX is asked
  which face NFSS loads for every encoding/family/series/shape/size, and
  which slot each Unicode character takes (`\showbox` under utf8 inputenc,
  in batches under TeX's 100-error limit). TFMs are re-keyed from slots to
  code points, so the shaper stays Unicode-native, and stored as TFM-style
  tables (fix_words, small value tables, pooled index arrays): all 412 faces
  in six family modules.
- **Outlines**: one 10pt design per shape (rm, ti, cc, bx, bi, ss, sx, tt),
  shared by T1 and T2A (a `T2A:171` key where an encoding draws a glyph
  differently, as T2A's guillemets). Every other face draws its master's
  glyphs scaled to its own advance widths and x-height and slanted by its
  slant (EC/LH slanted shapes are the upright slanted). Bold small caps,
  typewriter small caps and typewriter italic borrow a design. Paths are
  relative at 0.001pt (at most 0.004pt drift per glyph).
- **Loading** (`fonts/encoded-fonts.ts`): families and outlines load on
  demand; Beamer loads a theme's families before laying a frame out. A face
  asked for before it loaded is set in its Latin Modern stand-in, and the
  finished load bumps the outline generation, so `withTexGlyphOutlines`
  renders again; loads nobody missed invalidate nothing.
- **Missing characters**: a font resolved with `dropMissingCharacters` (the
  Beamer profile's) drops them and the paragraph warns; elsewhere shaping
  still throws, so a TikZ node falls back to plain text the browser draws.
- **Hyphenation** (`scripts/generate-hyphenation-patterns.mjs`,
  `knuth-plass/languages/registry.ts`): pattern modules per engine, loaded on
  demand; `--check` compares 3000 words with `\showhyphens` (all agree).

## Size (gzip -9, measured with `scripts/measure-font-bundle.mjs`)

| | gzip |
|---|---|
| Family metrics (6 modules, 412 faces) | 219 KB |
| Outline designs (8) | 516 KB |
| Face index (loaded at startup) | 4 KB |
| Russian patterns (pdfTeX, LuaTeX) | 18 + 24 KB |

The desktop frontend was 12.85 MB gzipped before this work. Font data
modules import nothing (their loaders parse them), so the app's and the
thumbnail worker's builds emit identical chunks and each is written once;
the startup metric table is its own `tex-fonts` chunk in both builds
(`apps/tex-font-chunks.ts`). With that, the frontend is 9.80 MB gzipped,
T1/T2A included. A deck downloads only what it uses: a T2A sans deck about 46 KB of metrics,
33–62 KB per design it shows, and 18 KB of patterns.

## Not implemented

TS1 symbols (`\texteuro` and the like keep the Latin Modern faces), other
encodings (T2B/T2C, LGR, T5, …), patterns for Cyrillic languages other than
Russian, `\accent` composites (é under T2A), ruhyphen's compound-word hyphen
patterns, display-size outline designs, and encodings in TikZ documents
(which have no preamble-driven text fonts yet).
