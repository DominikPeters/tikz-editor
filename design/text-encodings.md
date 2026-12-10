# Text encodings (T1, T2A, LGR, T5) and Russian

Status: implemented 2026-11-30 for Beamer decks (issue #47), updated 2026-12-10
to draw all vendored outlines from SIL OFL 1.1 Computer Modern Unicode (removing
GPL cm-super), add Greek (`LGR`) and Vietnamese (`T5`), and render unbundled
scripts with an inline browser `<text>` fallback instead of dropping them.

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
  extracted from SIL OFL 1.1 Computer Modern Unicode (`cmunrm`, `cmunti`,
  `cmunrm` with `smcp`, `cmunbx`, `cmunbi`, `cmunss`, `cmunsx`, `cmuntt`) via
  `harfbuzzjs` and shared across T1, T2A, LGR and T5 (an `LGR:97` or `T2A:171`
  key where an encoding draws a code point differently). Every other face draws
  its master's glyphs scaled to its own advance widths and x-height and slanted
  by its slant. Paths are relative at 0.001pt.
- **Loading** (`fonts/encoded-fonts.ts`): families and outlines load on
  demand; Beamer loads a theme's families before laying a frame out. A face
  asked for before it loaded is set in its Latin Modern stand-in, and the
  finished load bumps the outline generation, so `withTexGlyphOutlines`
  renders again; loads nobody missed invalidate nothing.
- **Missing characters**: Beamer's text profile sets `fallbackMissingCharacters`
  so characters a font lacks (such as CJK, Arabic, Hebrew, Devanagari, or
  unloaded fonts) are rendered in grouped inline `<text>` fallback runs with
  estimated advance widths and intact caret stops, while still emitting a
  `tex-missing-character` warning. `dropMissingCharacters` remains available for
  TeX-exact dropping; elsewhere (TikZ nodes) shaping throws so the node falls
  back to browser-drawn plain text.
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

# Font packages: times, helvet, newtxtext

Status: implemented 2026-12-01 for pdfLaTeX Beamer decks in OT1 or T1. The
faces are not vendored: they are read from the TeX installation the platform
offers (`tex-files/source.ts`; the desktop app's).

## What TeX does

Probed with pdfLaTeX (`scripts/generate-tex-file-font-data.mjs`, TeX Live 2023):

- times sets `\rmdefault` ptm, `\sfdefault` phv and `\ttdefault` pcr; helvet
  only `\sfdefault` phv; newtxtext ntxtlf, qhv and ntxtt, and also
  `\familydefault` to `\rmdefault` (unconditionally, so in Beamer too). Beamer's
  `\familydefault` is `\sfdefault`, so Beamer text is Helvetica with times as
  with helvet (`phvr7t`, `phvr8t`), and Times-like (`ntx-Regular-tlf-ot1`) with
  newtxtext, frame titles included. `\bfdefault` is b (Beamer's) in every case.
- NFSS's choices are the .fd files' substitutions: phv/pcr have no italic,
  so `\textit` is the oblique (`phvro7t`); bx is b; small caps are the VF's
  `phvrc7t`; newtxtext's `sl` is `ntxth-Italic-tlf-*`, and qhv/bx/sl is
  `ec-qhvb`. One face serves every size (all these .fd files are scalable).
- helvet's `scaled=f` (`scaled` alone: .95) and newtxtext's qhv (0.94) load
  the face at `f * size`, TeX's `<factor><dimen>`: the factor's decimals
  rounded to 2^-16, then xn_over_d (10.95pt at 0.92 is 10.07397pt). The font
  is still the size's: `\baselineskip`, further size changes and Beamer's
  list markers use the size, while em and ex are the scaled font's quad and
  x-height (title page `\vskip1em`, frame title `\vskip0.25em`).
- Courier (pcr) and newtxtext's typewriter have `\hyphenchar` -1; every
  loaded face's `\fontdimen`s are its TFM's.
- None of the packages changes math fonts (cmr/cmmi/cmsy/cmex in article).
  In Beamer, math letters, digits and `\mathbf` follow `\sfdefault` (phv/m/sl,
  phv/m/n; qhv/m/it with newtxtext, even though its text is serif),
  `\mathrm` follows `\rmdefault`, and operators stay cmss.
- OT1 has no accented letters: `é` is `\accent19 e`, placed by make_accent
  (kern (w−a)/2 + (h−x)·slant, the accent raised h−x, net width w), not kerned
  with either neighbour; `\'i` uses ı; `\c` is `\accent24` only for a letter
  of height 1ex, else centred; `\r A` raises the ring by .67(ht(!)−1ex).
- TFM ligatures make the quotes: `e''` kerns e with `'` before `''` becomes
  `”` (newtx kerns them, −0.03em).
- Under LuaLaTeX/XeLaTeX these families have no TU faces (NFSS substitutes
  Latin Modern), and T2A has none either.

## Implementation

- `data/tex-file-faces.generated.ts` (1.3 KB gzipped, eager): per package its
  families, familyDefault, typewriter families; scales; the face of every
  encoding/family/series/shape. `fonts/tex-file-faces.ts` composes the
  packages a preamble loads and picks faces, scaling with TeX's arithmetic.
- `fonts/tex-file-fonts.ts`: fonts by TFM name (`tex:phvr8t`), keyed by
  Unicode through the encoding's slot table, loaded on demand from the
  source (each file read and parsed once per source), Latin Modern stand-in
  while loading or without a source, outlines through the provider hook; a
  new source drops everything and bumps the outline generation. OT1 fonts get
  the `\accent` composites (`tex-files/accents.ts`).
- Beamer: `scanBeamerFontPackages` (fontenc.ts), `applyBeamerFontPackages`
  (resolve.ts: the roles' `textPackages`; newtxtext turns sans roles serif
  with sans math letters; without a source a `beamer-font-unavailable`
  warning at each `\usepackage`), `packageFace` in font.ts (first, before
  T1/T2A EC faces), preload in `loadBeamerThemeEncodedFonts`.
- Layout: a resolved font carries `sizePt` when scaled (`texFontSizePt`);
  runs kern across items only in the same font *and* size (one id serves
  every size of a scalable face); a font read from TeX gets `--`, quotes as
  typed so its TFM program makes them.

Checked with latex + dvitype on whole frames (title pages, lists, blocks,
math, sizes): every glyph's font matches and positions agree within 0.001pt,
OT1 accent and letter counting as one composite glyph.

Not implemented: package options other than helvet's `scaled` (newtxtext's
osf, scaled, helvratio, …), other font packages, the space factor 1000 after
an `\accent` (999 for an uppercase letter here), `\b`, `\d`, `\L`/`\l` and
`\k` in OT1, a diagnostic when the installation lacks a package's files (the
stand-in stays), and TikZ pictures' text.
