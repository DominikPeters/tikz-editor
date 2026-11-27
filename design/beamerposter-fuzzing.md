# Fuzzing posters

Status: design, 2026-11-27. Nothing implemented yet.

The Beamer fuzzers cover slides only. Every generated document is an 8–20pt
`beamer` deck at 4:3 or 16:9 with the default, Madrid or Boadilla theme, and
nothing generates `beamerposter`, local theme files, `\input` files or
runtime fonts. These are where the review on 2026-11-26 found its seven bugs:
theme load order, mode selectors, block families, logos in theme files,
watching files found while preparing, font identity and glyph definitions.
This document extends the existing generators and oracles to posters rather
than building a new fuzzer.

## What exists

- `scripts/compare-beamer-fuzz.mjs`: generates cases
  (`scripts/lib/beamer-fuzz-cases.mjs`: `smoke`, `broad`, `intricate`,
  `images`, `controls`) and compares each frame with LuaLaTeX through the
  structural contract in `scripts/lib/beamer-priority-contracts.mjs`. It runs
  nightly with 45 cases (`.github/workflows/tex-fuzz.yml`).
- `npm run fuzz:beamer-edits` (`design/beamer-edit-fuzzing.md`): edit
  sequences on generated sources, with warm compute compared to cold.
- `test/differential/compute-fuzz.ts` and `store-fuzz.ts`: the app's request
  stream and store with warm-versus-cold and model oracles.
- `scripts/reduce-beamer-fidelity.mjs`: a balanced-source reducer for a
  LuaLaTeX mismatch, keeping a witness text.

All of them take their sources from the case generators, so a poster profile
in the generator reaches the edit and compute fuzzers too.

## What posters add

- **Document:** `beamerposter` `size` (a0–a4, custom `width`/`height`),
  `orientation`, `scale`, and the class font size. The page is 10–30 times a
  slide's, so line breaking, `\vfill` packing and overfull frames work at a
  different scale.
- **Layout:** two to five columns, separator columns produced by macros,
  `[t]`/`[c]`/`[b]`/`[T]` alignment, nested columns, and `\vfill` between
  blocks.
- **Blocks:** all three families with their own templates, tcolorbox
  blocks, and figures with captions inside blocks.
- **Project files:** local theme files that load other themes, with
  headline, footline and block templates from the interpreter's vocabulary,
  colours and fonts, `\mode` selectors, and definitions before and after the
  load site; `\input` files in the preamble and the body; logos named in
  themes; fontspec fonts with `Path=`.

## Generator: a `poster` profile

A new family set in `scripts/lib/beamer-fuzz-poster.mjs`, wired into
`generateBeamerFuzzCases({ profile: "poster" })`. Every case is one frame.

- **Document axes:** size (a0, a1, a3, custom), orientation, scale
  (1, 1.2, 1.4), class size (10–17pt), and theme (default, Berlin, Madrid, or
  a generated local theme). Every run covers each axis value before
  sampling combinations, like the broad profile's families.
- **Generated local theme:** a `beamertheme<seed>.sty` beside the case, built
  from the template vocabulary (`\insertshorttitle`, colour boxes,
  `\hfill`, `beamercolorbox`, `\vskip`), with an optional nested
  `beamercolortheme<seed>.sty`. It may wrap declarations in
  `\mode<presentation>{…}` and add `\mode<article>{…}` material that must
  not take effect.
- **Body grammar:** columns, each a sequence of blocks. A block body is
  drawn from the broad profile's content (paragraphs, lists, display math,
  figures from `stageFuzzGraphicsAssets`, `center`, `minipage`, `\hfill`),
  so the poster profile reuses tested pieces instead of a second grammar.
- **Files:** with some probability, a block moves into an `\input` file, or
  a logo goes into the theme's headline.

Cases stay small (a few lines per block) so a LuaLaTeX run takes seconds,
not the 10–80 s of a corpus poster.

## Oracles

1. **LuaLaTeX** through the existing structural contract. This finds
   wrong geometry: packing, column widths, scaled fonts, template heights.
2. **Metamorphic relations** that need no TeX, so they can run in `npm test`
   on every case. Each pair of sources must render the same scene (same text
   lines and rectangles, the same structural summary as the comparator
   computes):
   - *Inline theme:* a local theme file's text pasted at its `\usetheme`
     (inside `\makeatletter…\makeatother`) renders like the file. This would
     have caught the load-order bug.
   - *Mode noise:* adding `\mode<article>{…}` with conflicting declarations,
     or wrapping a theme's declarations in `\mode<presentation>{…}`,
     changes nothing. This would have caught the mode-selector bug.
   - *Split input:* moving a block into an `\input` file renders the same;
     only the read-only marking differs.
   - *Named and custom size:* `size=a0` and `width=84.1,height=118.9` give
     the same page.
   - *Block family relabel:* giving `block alerted` the normal block's
     template renders an alertblock like a block, apart from colour. This
     would have caught the block-family bug.
3. **Warm versus cold on file changes:** a new compute-fuzz op,
   `projectFileChanged`, rewrites a theme, `\input` file, image or font
   through the fake file API and fires the change event. The result must
   equal a cold render of the new files. This is the class the watcher and
   font-identity bugs belong to. Store fuzz gets the same event, so the
   invariant "settled render equals cold" covers file changes.

## Proving that it detects bugs

Each oracle gets a mutation spec, as the other fuzzers have. The mutations
are the seven review bugs, reintroduced one at a time: themes read after the
main preamble, mode bodies kept, the normal-block gate, `.sty` skipped for
images, watch paths computed only on source change, basename font ids, and
glyph defs diffed against the previous model only. A profile that misses one
of them needs more reach, not a weaker check.

## Corpus-seeded cases

The corpus posters are too slow and too unsupported to compare whole (see
below). The simplified variants script
(`artifacts/poster-compare/variants.py`) cuts each poster into a header-only
frame, single columns and single blocks, which localizes mismatches. Two
uses:

- A **regression slice:** variants that match today become fixtures
  (licence permitting, with neutral text, as the editing corpus does), so a
  later change that breaks them fails a test.
- **Seeds for reduction:** a mismatching variant goes to
  `reduce-beamer-fidelity.mjs` with its first wrong line as witness.

## Cost and schedule

- Metamorphic relations: in `npm test`, a few dozen cases, no TeX.
- Poster profile against LuaLaTeX: nightly, 24 cases, next to the 45 broad
  cases.
- `projectFileChanged`: in the compute and store fuzzers' normal runs.

## Corpus findings, 2026-11-27

All 36 locally compiled corpus posters, plus 276 simplified variants, were
compared with LuaLaTeX (`artifacts/poster-compare/`: `prepare.py`,
`variants.py`, `run.sh`, results in `out/`).

**Setup.** 14 posters did not reach a comparison as collected. Prepared
copies change only the build: theme files from subfolders are copied next to
the entry point (the projects' Makefiles and `.latexmkrc` do this with
TEXINPUTS), latin1 sources become UTF-8 without `inputenc`, and EPS figures
are converted to PDF. That brings 33 of 36 to a comparison. The remaining
three: Dortmund has no frame (Beamer prints body material outside frames as a
page; one author), SJTU's deck context fails, and the two ISMB posters
overflow to a second page in LuaLaTeX.

**Result.** Of 12,189 body text lines LuaLaTeX draws across all variants, the
editor matches 216 exactly and 269 within 1pt. The header-only variant of
one poster (sparse-recovery) matches, and Berlin is within 1.25pt. Gemini's
own template matches 29 of 74 body lines exactly; the rest are mostly lines
the editor draws differently (unmatched on both sides), not shifted ones.
Removing pgfplots axes and the bibliography (the `lite` variants) changes
almost nothing, so those known gaps are not what holds posters back.

**What causes it,** in order of reach (counted by distinct projects, so that one
author's habits do not weigh more than they should):

1. **The headline region.** In every poster the editor places the body
   50–360pt higher than LuaLaTeX, with a near-constant shift per poster
   (sc-2018: exactly −358pt on every line, dx 0). The cause is the headline:
   - When a headline template falls back (sc-2018: `\hskip` in
     `\institute`; UVT: `tikzpicture`), the diagnostic says the title,
     author and institute are drawn in the theme's fonts, but nothing is
     drawn. The poster opens without its title.
   - `\addtobeamertemplate{headline}{}{…logo…}` after `\begin{document}`
     (quantum-modular-forms; a common Gemini idiom) also loses the headline.
   - Marinspin loses its headline with no diagnostic at all.
   Fixing the fallback alone would move most posters' bodies to within the
   remaining errors.
2. **beamerposter loaded indirectly**, through a theme, a shared `\input`
   preamble or a local package: 9 of 77 corpus entries, six projects (SJTU,
   UVT, HRIA, ICML 2026 ×3, spacelab, rate-experiments). `poster.ts` reads
   only the main preamble, so these render at slide size (spacelab: 676 of
   11,130 glyphs).
3. **`beamercolorbox` in body content**: 13 projects. The template
   interpreter supports it, `content.ts` does not.
4. **Template vocabulary**: `tcolorbox`, `\vbox` and `\parbox` in headline
   and block templates (me-in-bio, TADA, oe-kist), `\@ifundefined` and
   theme-private macros (UVT).
5. **Literal-source fallback** (extra monospace glyphs in the editor's
   output): acl-2022 3,558, the relay poster 2,144, marinspin 1,438, NIPS
   1,160. Each needs its own look.
6. **Smaller items:** `\usebeamercolor` inside template bodies warns as a
   "grouped color declaration" in nearly every local theme (false
   positive); `\setbeamerfont{block body}{series=\rmfamily}` is ignored
   (confposter, three projects); author superscripts in Gemini's headline
   are 3pt off with the wrong font; projects that bundle an old
   `beamerposter.sty` get paper sizes about 4pt different from TeX Live's
   1.13, which the editor implements.

**Harness limits.** pdfLaTeX posters that load Type 1 font packages
(`times`, `helvet`) cannot be judged with a LuaLaTeX reference: LuaLaTeX
falls back to Latin Modern, so neither side shows what the author saw
(Oxford). Each comparison runs LuaLaTeX four times (two deck-context passes,
two traced passes); for one-frame documents the deck-context passes could be
skipped, halving the run time.

**For the fuzzer** this says the poster profile should weight headline
templates heavily, including ones the interpreter rejects (the fallback is
where the worst bug is), generate indirect `beamerposter` loads, and use
`beamercolorbox` in bodies. The metamorphic relation *inline theme* also
covers indirect loads if the theme file loads `beamerposter`.
