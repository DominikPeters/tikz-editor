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
- beamerbasefont.sty declares its own T1/cmr and T1/cmss shapes (its
  `\EC@family`, which t2acmr.fd and t2acmss.fd also take): every size has its
  own face, so `\tiny` (6pt) is `ecss0600` and 5pt `ecss0500`, where
  t1cmss.fd, which the standard classes load, sets 5–8pt in `ecss0800`.
  T1/cmss has no small caps there ("Font shape `T1/cmss/m/sc` undefined"):
  `\textsc` in a sans deck is upright `ecss`, `\bfseries\scshape` `ecsx`.
- Beamer's math alphabets (beamerbasefont.sty, unless the serif theme under
  pdfLaTeX suppresses its replacements) are in `\encodingdefault`: `\mathit`
  is `\mathfamilydefault`/m/it (`ecsi1095`, `ecsi0800`, `ecsi0600` at text,
  script and scriptscript size of 10.95pt; LH's `lasi`; Latin Modern's
  `lmsans10-oblique`, or `lmroman10-italic` with the serif theme under
  LuaLaTeX), `\mathsf` `\sfdefault`/m/n, `\mathtt` `\ttdefault`/m/n, `\mathrm`
  `\rmdefault`/m/n. `\mathbf` is `\mathfamilydefault`/b/n with
  `\bfdefault` b, and math alphabets get no fallback from b to bx: T1 and
  T2A cmss have no b, so `\mathbf` is `ecss`/`lass` (medium); TU/lmr/b/n is
  `lmromandemi10-regular` at every size; TU/lmss/b/n is `lmsans10-bold`.
- In the bold math version (`\boldmath`) beamerbasefont.sty declares every
  alphabet with `\bfdefault`: `\mathrm` is `\rmdefault`/b/n (`ecrb`, LH's
  `larb`, Latin Modern's `lmromandemi10`), `\mathit` `\mathfamilydefault`/b/it,
  which T1/T2A cmss substitutes with m/n (`ecss`: upright and medium),
  `\mathsf` and `\mathtt` b/n (`ecss`, `ectt`; Latin Modern's `lmsans10-bold`
  and `lmmonolt10-bold`), `\mathbf` as in the normal version. The numbers are
  `\mathbf`'s font, and the letters sansmathaccent's `mathkerncmss/bx/sl`
  (`mathkerncmssxi*`, virtual fonts over `ecso` and `cmssbx10`), or
  `lmsans10-boldoblique` under LuaLaTeX. LH has no Type 1 `larb`: pdfLaTeX
  draws it from METAFONT bitmaps.
- Where Beamer replaces no math fonts (the serif theme under pdfLaTeX),
  LaTeX's OT1 alphabets choose their design by size as for text
  (ot1cmr.fd, which beamerbasefont.sty repeats): at 10.95pt script `\mathit`
  is `cmti8`, `\mathrm` `cmr8`, `\mathbf` `cmbx8`, scriptscript `cmr6` and
  `cmbx6`; in the bold version `\mathit` is `cmbxti10`, `\mathrm` `cmbx`,
  `\mathsf` `cmssbx10`. The same holds in every LaTeX document (a TikZ node
  at `\large` sets script `\mathit` in `cmti8`).

## Implementation

- **Data** (`scripts/generate-tex-encoded-font-data.mjs`): pdfLaTeX is asked
  which face NFSS loads for every encoding/family/series/shape/size, and
  which slot each Unicode character takes (`\showbox` under utf8 inputenc,
  in batches under TeX's 100-error limit). TFMs are re-keyed from slots to
  code points, so the shaper stays Unicode-native, and stored as TFM-style
  tables (fix_words, small value tables, pooled index arrays): all 424 faces
  in six family modules. The faces are probed in article and in beamer;
  `ENCODED_TEX_FONT_BEAMER_SHAPES` holds Beamer's tables where they differ
  (T1/cmss), and `encodedTexFontFace(…, "beamer")` reads them.
- **Math alphabets** (`createBeamerTexMathFontProfile`, beamer/theme/font.ts):
  `\mathit`, `\mathsf` and `\mathtt` resolve through the deck's text font
  profile (EC/LH faces, font packages, Latin Modern), at the math style's
  size; `\mathbf` is medium under T1/T2A cmss and `lmromandemi10` for Latin
  Modern serif math. A fontspec family or Fira keeps the standard alphabets.
  The bold version's b-series faces are `beamerMathBSeriesFont`; the
  generator also probes cmr/b/n for `ecrb`/`larb`, which draw the bold
  extended outlines at their own widths. LaTeX's own alphabets pick their
  design by size in `resolveComputerModernAlphabetFont` (math/font-profile.ts;
  the profile's `mathVersion: "bold"` selects the bold version's fonts).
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
| Family metrics (6 modules, 424 faces) | 229 KB |
| Outline designs (8) | 516 KB |
| Face index (loaded at startup) | 4 KB |
| Russian patterns (pdfTeX, LuaTeX) | 18 + 24 KB |

The desktop frontend was 12.85 MB gzipped before this work. Font data
modules import nothing (their loaders parse them), so the app's and the
thumbnail worker's builds emit identical chunks and each is written once;
the startup metric table is its own `tex-fonts` chunk in both builds
(`apps/tex-font-chunks.ts`). With that, the frontend is 9.80 MB gzipped,
T1/T2A included. Beamer's 5–7pt T1 sans faces (12) added 10 KB to the
T1 sans module (37.6 KB) and 0.1 KB to the minified startup index. A deck
downloads only what it uses: a T2A sans deck about 46 KB of metrics,
33–62 KB per design it shows, and 18 KB of patterns.

The math alphabets' designs added to the eager Computer Modern metric table
(285.3 KB gzipped before): cmti8/9/12, cmbx6/8/9/12 and cmtt9/12, 12.6 KB,
and the bold letters' mathkerncmssxi8–17, 9.0 KB (306.9 KB now). Their
outlines load per font: 18–28 KB each for the CM designs, about 39 KB each
for mathkerncmssxi (cm-super's ecso glyphs). `ecrb` and `larb` added 5.9 and
6.5 KB to the lazily loaded T1 and T2A cmr modules and 0.2 KB to the index.

## Not implemented

TS1 symbols (`\texteuro` and the like keep the Latin Modern faces), other
encodings (T2B/T2C, LGR, T5, …), patterns for Cyrillic languages other than
Russian, `\accent` composites (é under T2A), ruhyphen's compound-word hyphen
patterns and display-size outline designs. TikZ documents' encodings: see
"TikZ text" below.

The bold math version's letters and symbols are omlcmm.fd's OML/cmm/b/it and
omscmsy.fd's OMS/cmsy/b/n: gen*cmmib and gen*cmbsy at 5–9pt, cmmib10 and
cmbsy10 from 10pt, at the NFSS size (`resolveComputerModernAlphabetFont`; type1cm
keeps its 5/7/10 ranges). Latin Modern's bold math letters and bold `\mathit`
with the serif theme under LuaLaTeX are TU/lmr/b/it, which substitutes b/sl:
`lmromandemi10-oblique` at every size. cmmib6/8/9, cmbsy6/8/9 and
lmromandemi10-oblique came after the startup table's budget: their metrics are
a module each (`data/lazy-metrics/`, LAZY_TEX_FONT_IDS in
scripts/lib/tex-font-data.mjs, loaded by `fonts/lazy-metric-fonts.ts`), and
the startup table and its entries are byte-identical. The first layout that
asks for one sets it in the nearest startup design (cmmib7, cmbsy5,
lmromandemi10-regular, …), loads its metrics and outlines, and
`withTexGlyphOutlines` renders again. Sizes (gzip -9): 1.9–2.5 KB per CM
font (13.1 KB for the six), 4.7 KB for lmromandemi10-oblique, a 0.3 KB index;
outlines 23–30 KB per CM font and 36.9 KB for lmromandemi10-oblique. In the
startup table they would have added 8.6 and 4.1 KB.

# Font packages: times, helvet, newtxtext, courier, mathptmx, txfonts, inconsolata

Status: implemented 2026-12-01 for pdfLaTeX Beamer decks in OT1 or T1, and
for TikZ pictures in frames and TikZ documents (below). The
faces are not vendored: they are read from the TeX installation the platform
offers (`tex-files/source.ts`; the desktop app's), or on the web from a fixed
set of copies the site serves (see "Web font files" below).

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

- `data/tex-file-faces.generated.ts` (3.6 KB gzipped, 2.2 KB minified and
  gzipped, eager; 2.8 KB and 1.7 KB before TS1 faces, 2.1 KB and 1.3 KB before package options and families
  named by hand, 1.3 KB with the first three packages): per package its
  families, familyDefault, typewriter families, scales, option data (below);
  the factor of a family's .fd file; the face of every
  encoding/family/series/shape, newtxtext's figure families as renaming
  rules on ntxtlf's, and the faces a family named without its package has. `fonts/tex-file-faces.ts` composes the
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
  warning at each `\usepackage`; a face whose TFM or Type 1 file the
  installation lacks keeps its stand-in, and after the render's preload
  `beamer-font-files-missing` names the file at the package that set the
  family), `packageFace` in font.ts (first, before
  T1/T2A EC faces), preload in `loadBeamerThemeEncodedFonts`.
- Layout: a resolved font carries `sizePt` when scaled (`texFontSizePt`);
  runs kern across items only in the same font *and* size (one id serves
  every size of a scalable face); a font read from TeX gets `--`, quotes as
  typed so its TFM program makes them.

Checked with latex + dvitype on whole frames (title pages, lists, blocks,
math, sizes): every glyph's font matches and positions agree within 0.001pt,
OT1 accent and letter counting as one composite glyph.

## More packages (courier, mathptmx, txfonts, inconsolata)

Probed the same way: courier sets `\ttdefault` pcr; mathptmx only
`\rmdefault` ptm (its math fonts are not implemented); txfonts txr, txss
(loaded at 0.95, `t1xss at 9.49997pt`) and txtt (\hyphenchar -1);
inconsolata (and zi4) `\ttdefault` zi4, every shape substituted by n, b and
bx one face. inconsolata's faces end in a number its options add up:
`varl` 1, `varqu` 4 (`t1-zi4r-5` with both); `scaled=f` scales as helvet's,
`scaled` alone is 1. Its .fd sets `\fontdimen` 2, 3, 4 and 7 on loading a
face (`.5em`, `.25em`, `.167em`, `0em` of the face's quad): the generator
records the values that differ from the TFM (`TEX_FILE_FONT_DIMENS`:
stretch .25, shrink .167007, extra space 0) and the font is loaded with
them, so `x. y` in typewriter has no extra space after the period. The
`mono` and `narrow` options are read now (below). In Beamer decks these packages
work as the first three (txfonts makes Beamer's sans text txss).

## Package options and families named by hand

Probed the same way (the generator checks each rule below against pdfLaTeX):

- A family named by hand (`\renewcommand{\rmdefault}{ptm}`, `\renewcommand*\sfdefault{phv}`,
  `\def\ttdefault{pcr}`) is set as a package sets it, in order with the
  packages; with the package's own families (times', for instance) the DVI
  is the same glyph for glyph. Without its package a family's .fd file loads
  it alone: qhv unscaled (0.94 is newtxtext's), zi4 with its TFM's spacing,
  ntxtlf with real slanted faces (`t1xsl`, `ztmbsl-tlf-t1`) and large small
  caps (`-scl-`); txss keeps its .fd's .95. newtxtext sets \rmdefault at the
  end of the preamble, so a hand-set \rmdefault before or after it is
  ntxtlf, and \familydefault to \rmdefault at load and again at the end
  unless it then names \sfdefault or \ttdefault. cm and lm families keep
  Computer Modern (EC under T1) and Latin Modern; a family the preview has no
  faces of is reported (`tex-font-family-unknown`).
- newtxtext: `osf`/`oldstyle`, `lf`/`lining`, `p`/`proportional`, `t`/`tabular`
  choose \rmdefault ntxtlf, ntxlf, ntxtosf or ntxosf (their faces are
  ntxtlf's renamed; the theorem font's sl face follows osf only in T1);
  `scaled=f` loads the Roman and typewriter families at f, except the
  typewriter shapes its .fd substitutes from txtt (bold, italic), which stay
  unscaled; qhv is at `\strip@pt` of helvratio (.94) times f in TeX's
  arithmetic; `tighter` and `looser` set the interword stretch (.125em) or
  space (.3em), `spacing`/`stretch`/`shrink` in em their values; `nohelv` and
  `nott` leave \sfdefault and \ttdefault alone; `largesc` renames `-sc-` faces
  `-scl-`. Options that change nothing pdfLaTeX sets (fontspec's,
  superiors', `type1`, …) are accepted; others (`theoremfont`,
  `trueslanted`, `scosf`, unknown ones) are reported at the \usepackage
  (`tex-font-option-ignored`, `beamer-font-option-ignored`).
- inconsolata: `var0` adds 2 to the faces' number; `narrow` renames
  `zi4r`/`zi4b` faces `zi4nr`/`zi4nb`; `mono` sets stretch and shrink 0 and
  the extra space .5em (.45em narrow); narrow's space is .45em, stretch .225em,
  shrink .15em; `spacing`, `stretch`, `shrink` and `extrasp` (em) override
  these; `nott` makes Inconsolata \rmdefault instead of \ttdefault, and it
  and `hyphenate` keep its faces' \hyphenchar. A face loaded with other
  \fontdimen values or \hyphenchar than another load of the same TFM is a
  font of its own (`tex:t1-zi4r-0@stretch=0,…`).
- inconsolata loads upquote (unless `noupquote`), which changes only
  verbatim material (`\@noligs`: \verb, verbatim, alltt), not \texttt:
  there `'` and `` ` `` stay the text font's (curly unless `varqu`). TikZ node
  text has no verbatim the preview sets; in a Beamer frame without
  `[fragile]` the body is read as an argument, so alltt keeps ligatures and
  upquote does nothing, as the preview sets it. In a fragile frame (also
  `containsverbatim`, `fragile=singleslide`) \@noligs sets each of
  `` `<>,'- `` as `\kern\z@\char` (no ligature or kern with the character
  before it): the preview puts a zero kern there. With upquote, `'` and
  `` ` `` are \textquotesingle and \textasciigrave (TS1, below); OT1 with
  \ttdefault cmtt uses cmtt's own slots 13 and 18 instead, which the
  preview's Latin Modern Mono U+0027 and U+0060 stand for. listings sets the
  same characters without ligatures in every frame (it needs a fragile one);
  its upquote is its `upquote` key, which it sets at \begin{document} when
  upquote is loaded then: inconsolata loaded after listings loads upquote
  too late for it (alltt still gets it). Checked with latex + dvitype and the
  PDF: T1 + inconsolata (`ts1-zi4r` slot 39, `tctt1095` slot 96, the
  substitute below) and T1 + upquote (`tctt1095`), every glyph's font and
  position within 2e-3pt.
- Listings are spaced as listings spaces them: `\par\penalty-50\vspace{6pt}`
  (\medskipamount) above and below, whatever comes before (a list, another
  listing, alltt). The preview used to put them in a flushleft (a trivlist,
  whose \addvspace merges with the space before), 7.2pt and 9pt off after a
  listing or a list; the lines are now a ragged-right paragraph group.

## TS1 symbols (textcomp)

\textquotesingle and \textasciigrave (slots 39 and 96) are TS1 symbols:
LaTeX sets them in the current family's TS1 face (`ts1-zi4r`, `ptmr8c`,
`tcxtt`, Computer Modern's `tc*`), scaled as the family's text faces, or,
for a symbol the family's encoding subset lacks (\textasciigrave in
ptm, phv, pcr, ntxtlf, ntxtt and zi4), in the face of the family it
substitutes: \rmsubstdefault (cmr) when the family is \rmdefault, cmss for
\sfdefault, cmtt for \ttdefault, cmr otherwise, at the size asked for. The
generator probes each family's TS1 face by series and shape (`m`, `b`: the
\bfdefault of article and Beamer), the symbols it lacks, and Computer
Modern's (the tc* face's first four letters by family, series and shape, its
design size by family; T1's cmss and TS1's differ below 8pt): 0.5 KB more
minified and gzipped (1.7 KB to 2.2 KB). The IR marks the two commands'
text (`textCompanion`), its tokens carry it in their font state, and the
TikZ document and Beamer profiles set it in that face, read from the TeX
installation as a slot-keyed font: for package families, and under T1 and
T2A for Computer Modern; in Latin Modern (OT1, lmodern) the face's own U+0027
and U+0060 stay. The face's Latin Modern stand-in sets it while it loads, or
when it cannot be read (the web app serves the packages' TS1 faces but not
cm-super's, 170 KB a design size): silently, since the symbol is the same.

## Typewriter slots and the visible space

An OT1 typewriter face (cmtt's layout: `ot1-zi4r`, `pcrr7t`, coding scheme
`TEX TYPEWRITER TEXT` or the like) has ASCII in slots 33-126, where OT1's
roman table, which keys the faces read from the TeX installation, names
other characters (“ in 92, – in 123, ¡ in 60). Such a face is keyed by
ASCII there (tex-files/resolve.ts), the roman characters staying as later
codes of their slots, as in TeX (OT1's \textendash is slot 123, `{` in a
typewriter face). Slot 32 is the visible space ␣, which `\verb*` and
`verbatim*` set with \asciispace (`\char32` of the current font, under
pdfLaTeX): T1's table names it, the IR marks it (`textCompanion:
"visiblespace"`), and a Latin Modern typewriter face, whose OpenType font
has none, takes it from cmtt at the size (ot1cmtt.fd's cmtt8/9/10/12), as
LaTeX's \verbvisiblespace does under LuaLaTeX and pdfLaTeX's default OT1
cmtt does; the shaper finds ␣ in slot 32 of those slot-keyed faces.

## TikZ text

- In TeX a picture's node text is in the font around it. A picture in a
  frame now sets its node text in the frame's text font profile
  (`beamerTikzTextFonts`: font packages, T1/T2A, fontspec, Fira), passed
  to the node text engine as `textFontProfile`; the picture's initial font
  (`beamerTikzFontCommand`) always names a family, so TikZ's serif is
  \rmfamily there.
- A TikZ document (any class but beamer) is set as pdfLaTeX sets it from
  its preamble: one lexical scan (`scanTexPreamble`, preamble-fonts.ts,
  up to `\begin{document}`, or the text before the picture without one)
  gives the package loads that both decks and documents interpret
  (`texPreambleFontPackages`, `texPreambleLanguageSetup`, the engine, and
  the symbol-font packages). tikz-document-fonts.ts makes them one
  document-fonts object: a text font profile (package faces, else T1's EC
  or T2A's LH faces, else Latin Modern; `\renewcommand{\familydefault}{\sfdefault}`
  makes text in no family sans; babel's Russian spacing and patterns) and
  what bbold and dsfont change in math. The evaluator puts it on the
  semantic context and every node text request (`documentFonts`); the
  engine keys layouts on its `key` and sets text in its profile, math with
  its packages; the incremental session keys on it too. Article's
  \bfdefault is b as Beamer's, and \familydefault is \rmdefault. TikZ's
  serif (no family, or `\normalfont`) is \familydefault's family; an
  explicit `font=\rmfamily` (or `\rm`) is the style's "roman" family and
  \rmdefault's. Only pdfLaTeX uses the package faces (magic
  comment, fontspec, Lua packages as for decks). `renderTikzToSvgAsync`
  loads the main faces first; others load on first use.
- Diagnostics: `tex-font-unavailable` at each \usepackage without a TeX
  installation, `tex-font-files-missing` at the package that set a family
  whose face failed to load (the symbol-font packages use the same codes).

Checked against pdfLaTeX (test/tikz-font-packages.spec.ts): fonts of every
glyph and x within each line with latex + dvitype (PGF places node boxes
with PostScript specials in DVI, so lines are compared from their start),
each line's origin from the picture's first glyph in the PDF (mutool,
1e-3bp). mathptmx + helvet[scaled=.90] + courier, T1 txfonts +
inconsolata[varqu], T1 helvet[scaled=0.92] with \familydefault sans, and a
T1 Beamer frame with times and inconsolata: all fonts match, x within lines
within 0.0003pt, line origins within 0.0013pt. So are T1 ptm/phv named by
hand with \familydefault sans, `font=\rmfamily` and
inconsolata[mono,narrow,var0]; T1
newtxtext[osf,scaled=0.9,helvratio=0.9,looser,largesc]; and OT1 ntxtlf,
txss and pcr named by hand without their packages. Also matched (not in the
spec): times, txfonts, newtxtext, T1 alone and T1 + inconsolata documents
(115 glyphs each). Seen while comparing, not caused by fonts: a ragged
`text width` node in EC faces spaces words up to 0.0034pt differently.
Node lines are spaced by the \baselineskip of their size (the frame's
13.6pt at Beamer's 11pt \normalsize) or of the node font's explicit
`\fontsize{size}{skip}`.

A TikZ document without font packages keeps Latin Modern as LuaLaTeX sets
it (TU, the OpenType faces), whose glyph heights and depths are their
outlines' (A is 7.16pt high at 10pt, round letters reach 0.11pt below the
baseline), where pdfLaTeX's cmr10 has its TFM's (A 6.83pt, no depth). A
node box's height follows its first line's height and its last line's
depth, so a centred node's lines sit up to (Δdepth − Δheight)/2 from
pdfLaTeX's (0.165pt for `Ax\\Ax\\Ax` at 10pt in a `text width` node) and
exactly where LuaLaTeX puts them. A document that names pdfLaTeX is set in
Computer Modern's TFMs instead (below, "pdfLaTeX's OT1 text"). Node lengths in em and ex use the quad
and x-height of the document's own text fonts (EC's quad is .99361 of its
size); with the default fonts em is the size and ex cmr10's x-height.

Not implemented: newtxtext's theorem options, `trueslanted` and `scosf`,
math fonts of mathptmx,
txfonts and newtxmath (they need their math font tables: ztmcm*/txmi/txsy/
txex and newtxmath's, and a math font profile choosing them), other TS1
symbols, a \familydefault naming a family
literally, the space
factor 1000 after an `\accent` (999 for an uppercase letter here), `\b`,
`\d`, `\L`/`\l` and `\k` in OT1, and `\text` after a font change within
the node's text (`\textbf{$\text{x}$}`: the node's own font is used).

`\text`, `\textrm`, `\textbf` and the like in node math are set in the
node's text font (the document's or frame's faces at the node's family,
series and shape), as TeX sets them in the current font: the node text
engine gives the math box provider its text font profile
(`textFontProfile`). A slide picture's or drawing layer's snapshot carries
the text engine that rendered it in the frame's fonts, and a picture's
initial font (`pictureTextEngine`, `pictureInitialFont`), which edits and
the canvas's edit geometry sessions evaluate with (`pictureFontEvaluateOptions`,
packages/app/src/edit-execution.ts).

## Web font files

The web app has no TeX installation, so its build serves unmodified copies of
the files the readers need at `texmf/` under its base (`apps/web/texmf`,
served by `apps/web/tex-font-files-plugin.ts` in dev and copied into `dist/`
at build; not in `packages/app/public`, which the desktop shares).
`scripts/collect-web-tex-fonts.mjs` collects them once with TeX Live from the
TFM names in `scripts/web-tex-fonts.json` (every face of the generated table, TS1 faces included,
plus lists per package): each TFM, its VF, the raw fonts the VF references,
their pdftex.map entries' Type 1 and encoding files, a pdftex.map of just
those entries, `manifest.json`, and the licence texts with a README mapping
files to TeX Live packages and licences. Add names there and run it again.
`apps/web/src/platform/tex-font-files.ts` reads the manifest on the first
read, answers null for unlisted names without a request (every `.vf` the
source asks for with a `.tfm`), and fetches the rest in parallel; a deck
downloads only the faces it lays out. Its label makes the missing-file
diagnostics say "not found in the font files of this web version".

# pdfLaTeX's OT1 text: Computer Modern and lmodern's Type 1 fonts

Status: implemented 2026-12-01 for TikZ documents and Beamer decks whose
`% !TEX program` line names pdfLaTeX.

## Which documents

The engine a preamble asks for (`texPreambleEngine`, preamble-fonts.ts;
`beamerTexEngine` for decks) is its magic comment, else LuaLaTeX for
`\directlua` and Lua packages, XeLaTeX for fontspec and its kin, and
pdfLaTeX otherwise. That default pdfLaTeX is what T1/T2A (EC, LH faces) and
the font packages already followed, and what the Beamer comparison tools
compile with; but OT1 text in a document with no signal stays LuaLaTeX's
Latin Modern OpenType faces, as decided. Only the magic comment naming
pdfLaTeX (`pdflatex`, or any program name without lua or xe) counts as
naming pdfLaTeX: `\usepackage[utf8]{inputenc}` and the like are not read
as a signal, and the rendering of a document without one is unchanged
(test/pdflatex-text-fonts.spec.ts pins it). `texPreambleLanguageSetup`
then reports OT1 (`{ encoding: "OT1", pdfLatex: true }`), with lmodern
`latinModern`, and under T1 with lmodern `{ encoding: "T1", latinModern }`
(no engine named: T1 with lmodern stays the OpenType faces).

## What TeX does

Probed with pdfLaTeX (`\fontname\font`, latex + dvitype, TeX Live 2023):

- ot1cmr.fd, ot1cmss.fd and ot1cmtt.fd declare sizes one by one (5–10,
  10.95, 12, 14.4, 17.28, 20.74, 24.88): NFSS loads the nearest, the lower
  on a tie, at that size (11pt is cmr10 at 10.95pt, 30pt cmr17 at 24.88pt).
  beamerbasefont.sty declares its own OT1 cmr and cmss shapes, 3pt to
  51.59pt (Beamer's 30pt is cmr17 at 29.86pt, \tiny cmss8 at 6pt), and
  cmss's b as cmss/bx/n (cmssbx10); OT1/cmtt keeps ot1cmtt.fd. Text
  \bfseries is bx in both classes; italic sans is cmssi, small caps in
  every family cmcsc10 (cmtt's cmtcsc10), typewriter italic cmitt10 and
  slanted cmsltt10, bold slanted roman cmbxsl10, bold typewriter cmtt.
- lmodern's .fd files are size ranges (`<9.5-11> rm-lmr10`): the range's
  face at the size asked for (11pt is rm-lmr12 at 11pt). T1's faces are
  OT1's with ec- for rm-; article and Beamer agree.
- Their TFMs' heights and depths are not the OpenType outlines' that
  LuaTeX measures (cmr10's A is 6.83pt high, rm-lmr10's 6.89pt, the
  OpenType face's 7.16pt), which places a centred node's or frame's lines.
- `''`, ` `` `, `--`, `!`` are the TFMs' ligatures: a typed `'` in cmtt is
  its own (curly) slot 39, utf8's ¡ is `!`` (cmr's slot 60, cmtt's 14).
- LaTeX's upright text commands (\textbf, \textsc, \texttt, \textrm, …)
  run `\check@icl` after the font switch: `\sw@slant` puts the italic
  correction of the letter before (an upright one too: cmr's f, cmss's y)
  ahead of the space, unless the argument starts with `,` or `.`.
- In Beamer, lmodern with serif math suppresses Beamer's math replacements
  (`\beamer@font@check`); with sans math the operators are \sfdefault's.

## Implementation

- **Faces** (`scripts/generate-tex-pdflatex-text-font-data.mjs`): the faces
  NFSS loads for every family/series/shape at every half point from 3pt to
  52pt and the classes' sizes, in article and beamer, compressed to runs per
  shape plus each family's declared sizes (checked against every probe), in
  `data/pdflatex-text/index.generated.ts`, the only generated data. The
  script checks that kpsewhich finds each of the 148 faces' TFMs (Computer
  Modern's 46 OT1 text faces, Latin Modern's 51 in OT1 and T1) and the Type 1
  font pdftex.map names for it.
- **Fonts** (`fonts/pdflatex-text-fonts.ts`): a face is a font read from the
  TeX installation the platform offers (`tex-file-fonts.ts`, ids `tex:cmr10`,
  `tex:rm-lmr10`, `tex:ec-lmr10`), as font packages' faces are: its TFM,
  keyed by Unicode through the encoding's slot table (typewriter faces by
  ASCII), OT1's accented letters as `\accent` composites (accents.ts), and
  its outlines from the Type 1 font and encoding pdftex.map names (amsfonts'
  cmr10.pfb; lmr10.pfb through lm-rm.enc or lm-ec.enc). The typewriter faces
  do not hyphenate. While a face loads, or when the installation lacks it,
  the Latin Modern OpenType face of its design stands in.
- **Selection** (`texEncodedTextFace`, preamble-fonts.ts): T1/T2A Computer
  Modern families are the EC/LH faces as before; OT1's and Latin Modern's
  are `pdfLatexTextFontFace`, with the size NFSS loads (a face loaded at
  another size is still the font of the size asked for, `sizePt`), when the
  platform has a TeX installation. TikZ document and Beamer profiles use it
  after font packages; \textquotesingle and \textasciigrave keep their TS1
  faces (or the Latin Modern stand-in).
- **Without the fonts**: with no TeX installation a TikZ document's text
  stays Latin Modern's OpenType faces and a deck's roles take no OT1 or
  Latin Modern encoding (its rendering is a deck's that names no engine,
  math included), with a warning at the `% !TEX program` line
  (`tex-font-unavailable`, `beamer-font-unavailable`: "pdfLaTeX's text fonts
  are not available to this preview, which reads them from a TeX
  installation; Latin Modern is used instead."). A face the installation
  lacks (and on the web, whose served files do not include these fonts,
  every face) keeps its stand-in, reported there once loads have failed
  (`tex-font-files-missing`, `beamer-font-files-missing`: "pdfLaTeX's text
  fonts: cmr10.pfb not found in … . Latin Modern is used instead.").
- **Beamer**: OT1 Computer Modern is pdfLaTeX's cmss (sansmathaccent's
  math letters, \mathbf cmssbx10, the bold version's cmb10 \mathrm and
  cmssbx10 \mathit); lmodern's families are lmss (no mathkerncmss) and its
  serif theme keeps LaTeX's math alphabets.

## Math, accents and text symbols

- **lmodern's math** (`math/latin-modern-math.ts`): lmodern.sty's
  \SetSymbolFont and \SetMathAlphabet lines make the operators OT1/lmr
  (bx in the bold version), the letters OML/lmm (lmmi, lmmib), the symbols
  OMS/lmsy (lmsy, lmbsy) and the large symbols OMX/lmex, which omxlmex.fd
  declares `<->sfixed*lmex10`: lmex10 at 10pt at every size (\large's ∑ is
  10pt, not cmex10 at 12pt). Their .fd files declare ranges (lmmi12 from
  11pt, lmsy10 from 9.5pt, lmmib/lmbsy 5, 7, 10), so the design is loaded at
  the size asked for. Without `nomath`, in a document or deck that names
  pdfLaTeX, a wrapper over the math profile replaces the Computer Modern
  fonts that the profile's rules and the layout's LaTeX defaults
  (`replaceDefaultMathFont`: the default alphabets, the bold version,
  \boldsymbol, bm) choose with the Latin Modern font of the same role, read
  from the TeX installation keyed by slot (the OT1 faces as `tex:rm-lmr10@math`,
  apart from their Unicode-keyed text loads); lmsy's and lmex's fontdimens 8–22
  and 8–13 get TeX's math parameter names. Beamer's own replacements (lmss
  letters and operators) are kept; lmsy is skewchar 48 as cmsy. While a font
  loads, or without an installation, the Computer Modern font of its design
  sets the math. bm loaded after lmodern takes lmodern's bold fonts (checked).
- **T1 accents** (`tex-files/accents.ts`): t1enc.def declares slots 0–12
  as accents and composes a letter without a slot of its own with
  `\accent` (ā is `\accent9 a`; ī is `\=\i`, the dotless ı under every
  accent but the dot, cedilla and ogonek); `\k` is the ogonek (slot 12)
  `\ooalign`ed at the letter's right edge and `\c` the cedilla (slot 11)
  centred under it, both boxes without the letter's italic correction. The
  Latin Extended letters (U+00C0–U+024F, U+1E00–U+1EFF) a face lacks are
  composed so, in the EC faces and in pdfLaTeX's T1 Latin Modern faces.
- **Text commands** (`ir.ts`): \i, \j (OT1 slot 17, T1 slot 26), \DH,
  \dh, \TH, \th, \NG, \ng, \DJ, \dj, \textquotedblleft and
  \textquotedblright, \textquoteleft/right, \quotedblbase,
  \quotesinglbase, the guillemets (\guillemotleft, \guilsinglleft and
  their right ones), \textendash, \textemdash, \textexclamdown,
  \textquestiondown, \S, \P, \pounds, \dag, \ddag, \copyright and
  their text-command forms are the characters their encodings set (OT1's
  ligatures, T1's slots); a control word's following spaces are skipped.
- **TS1 under lmodern**: ts1lmr.fd and its kin declare the faces of OT1's
  shape tables with `ts1-` for `rm-` (ts1-lmr10, ts1-lmtt10), so
  \textquotesingle and \textasciigrave are set in them, by slot.
- **Beamer's \and**: \insertauthor's \and is \beamer@andtitle (`\quad`),
  \insertinstitute's \beamer@andinst (`\\[1em]`); a `\\[1em]` or
  `\\[2ex]` is measured in the font of the text it breaks (the institute's
  cmss8 at 8pt), not the frame's.

## Checked against pdfLaTeX

latex + dvitype (positions to 1e-4pt) and, for TikZ line origins, the PDF:
a TikZ document with `Ax\\Ax\\Ax` in a `text width` node (lines 12pt
apart, as pdfLaTeX: the 0.165pt is gone), mixed families, shapes, accents,
quotes and `\Huge` and 30pt nodes, in OT1, lmodern OT1 and lmodern T1; a
Beamer deck's title page, a frame with lists, math, a block, `\textsc` and
every size, a centred frame, the serif theme, and the same deck with
lmodern (sans and serif). Every glyph's font and position agree within
0.0006pt (before: Latin Modern's OpenType faces, 0.02–0.76pt off and
every font different). Also checked: lmodern's math in TikZ nodes (sums with limits, \large, \boldmath, \boldsymbol and bm, amsmath and T1, `nomath`) and in a deck's sans and serif themes; OT1 and T1 accents and text symbol commands; lmodern's TS1 quotes; Beamer's \and in authors and institutes. Bugs found on the way and fixed, affecting EC (T1)
documents and decks too: the kern after a word's last character against
the font's boundary character was dropped at the end of a line (a node
ending in `''` was 0.83pt narrower); `\check@icl`'s italic correction
before upright text commands was missing; an EC face asked for at a size
between the declared ones was loaded at that size, not the declared one
(30pt: ecrm2986 at 29.86pt); EC typewriter text was hyphenated
(\hyphenchar is -1); the title page's 0.25em before the subtitle used the
size, not the title font's quad (cmss12's is .979 of its size, EC's less);
utf8's ¡ and ¿ had no glyph in OT1 faces (they are the ligatures !` and ?`:
roman slots 60 and 62, typewriter slots 14 and 15). The fonts are read
through kpsewhich in test/pdflatex-text-fonts.spec.ts, skipped without TeX.

## Size

The face table is the only bundled data: 5.5 KB, 1.3 KB gzipped (loaded at
startup). The fonts are not bundled: a first version vendored their TFMs and
13 outline modules (about 650 KB gzipped, lazily loaded); the faces are now
read where the font packages' are. The web app's served font files
(`scripts/web-tex-fonts.json`) do not include them: Computer Modern's 46 OT1
text faces would add 1.4 MB (TFM and Type 1 files; 1.3 MB gzipped; the nine
10pt faces of a document's main text alone 290 KB), Latin Modern's Type 1
faces 6.9 MB.

## Not implemented

Other signals of pdfLaTeX than the magic comment; lmodern's math fonts in a
document whose class options change the base size (the preview's TikZ
documents are 10pt); the order of bm and lmodern (bm's bold fonts are taken
to be lmodern's, as when lmodern is loaded first). On the web the faces are
missing, so a deck's math keeps pdfLaTeX's Computer Modern letters while its
text is in the Latin Modern stand-ins.

# Math symbol fonts: bbm, dsfont, bbold, pifont

Status: implemented 2026-12-01 for TikZ documents and Beamer decks, under
every engine (the fonts are U-encoded TFM fonts, keyed by slot).

## What TeX does

Checked with pdfLaTeX (`\showbox`, `\wd`, latex + dvitype) and dvilualatex:

- bbm declares `\mathbbm` (U/bbm), `\mathbbmss` and `\mathbbmtt`, with bold
  versions (bbmbx…) for `\boldmath`. ubbm.fd lists sizes 5–12 (bbm5…bbm12),
  10.95 → bbm10, 14.4 → bbm12, 17.28–24.88 → bbm17; a size it does not list
  is substituted by the nearest one it does (11pt is bbm10 at 10.95pt, 30pt
  is bbm17 at 24.88pt). bbm exists only as METAFONT source.
- dsfont declares `\mathds` as U/dsrom (`<-10>` dsrom8, `<10-12>` dsrom10,
  `<12->` dsrom12); the `sans` option makes it U/dsss.
- bbold declares `\mathbb` as U/bbold; amsfonts declares `\mathbb` only where
  it is undefined, so bbold wins in either order. Its fonts have digits and
  Greek capitals: `\mathbb{\Gamma}` is slot 0.
- pifont's `\ding{n}` is `{\Pifont{pzd}\char n}` (pzdr, Zapf Dingbats);
  `\Pisymbol{psy}{n}` is Symbol (psyr). In math mode the font switch leaves
  \fam alone and TeX reads the `\char` through its mathcode, in the
  braces' subformula: `$\ding{51}$` is a Roman 3, `\ding{43}` a + in an
  ordinary atom (no binary spaces), `\Pisymbol{psy}{97}` a math italic a,
  slot 200 a missing character.
- bbm's bold math version (`\boldmath`) is U/bbm/bx/n (bbmbx5–10, bbmbx12)
  and U/bbmss/bx/n (bbmssbx10 at every size); `\mathbbmtt` has none.
- A math alphabet applies to class-7 characters (letters, digits, Greek
  capitals); symbols keep their math fonts. A character the font lacks is
  dropped ("Missing character").

## Implementation

- **bbm** (`scripts/generate-bbm-font-data.mjs`, run once with TeX; the
  output is committed): each design is typeset at 10pt with plain `tex` and
  traced by `dvisvgm --no-fonts` (METAFONT + potrace), stored with its TFM
  as one module per font under `fonts/data/bbm/` (JSON strings, no imports).
  `\mathbbm` has all eight designs; `\mathbbmss` and `\mathbbmtt` keep every
  size's TFM but draw their 10pt design, scaled to each glyph's width and
  height. The relative paths are lossless (dvisvgm's coordinates are
  multiples of 0.01pt once in TeX points; `--check` reports 0 deviation), so
  points were not reduced. `fonts/bbm-fonts.ts` loads a font on first use;
  cmr10, cmss10 or cmtt10 stands in until then.
- **dsfont, bbold, pifont**: read from the TeX installation through
  `tex-file-fonts.ts` with the `U` encoding (keyed by slot). Without a
  source, or for a file the installation lacks, AMS blackboard capitals,
  Roman characters, and a check mark, cross or bullet stand in, and a
  warning sits at the package's `\usepackage` when the document uses its
  commands (`tex-font-unavailable`/`tex-font-files-missing` in pictures,
  `beamer-font-unavailable`/`beamer-font-files-missing` in decks).
- **Math** (`math/package-fonts.ts`): alphabets `mathbbm`, `mathbbmss`,
  `mathbbmtt`, `mathds`, and `pzd`/`psy` for `\ding`/`\Pisymbol`, resolved
  before the default alphabets; `TexMathFontProfile.mathFontPackages`
  carries bbold and dsfont's `sans`. A character the font lacks makes the
  formula unsupported, as `\mathscr{x}` does. Text-mode `\ding` and
  `\Pisymbol` are parsed as a math node holding the command (an ordinary
  atom at the current size; a formula without delimiters, which the parser
  reads with `piSymbolsAsText`); in math they are the character with that
  code, through the math code table (an active character's code, 32, 39 and
  95, is reported unsupported). The bold version's bbm designs are vendored
  as the regular ones.
- **Preambles**: Beamer roles get `mathFontPackages` from the preamble
  (`scanBeamerMathFontPackages`); a TikZ document's packages are scanned
  from the text before the picture, and the semantic context's text engine
  adds them to its measure requests (`semantic/math-font-packages.ts`).

Box widths and glyph positions agree with pdfLaTeX within 0.0001pt
(`test/math-symbol-font-packages.spec.ts`: sizes 9–30pt, scripts, nodes);
in a frame the symbols' glyphs agree with dvilualatex within 0.001pt.

## Size (gzip -9)

bbm: 18 modules, 147.6 KB in all, loaded per font: 14–17 KB for each
`\mathbbm` design, 11 and 14 KB for the sans and typewriter 10pt designs,
under 1 KB for each of their other sizes' TFMs; the eager index is 0.5 KB.
The bold designs added 8 modules, 109.4 KB (13–14 KB each).

## Not implemented

`\textbb`/`\bbfamily`, `\dingline`, `\dingfill`, `dinglist`, other Pi font
families, options given as class options (`\documentclass[sans]`), and a
warning where a document uses `\mathds` or `\ding` without loading the
package.
