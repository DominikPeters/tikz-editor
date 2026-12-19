# Fuzzing posters

Status: implemented 2026-11-27, except the fontspec-font change and the
mutations for `.sty` images, watch paths, font ids and glyph defs (see
"Implementation" at the end).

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
(`scripts/poster-corpus/variants.py`) cuts each poster into a header-only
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
compared with LuaLaTeX (the helpers are now `scripts/poster-corpus/`:
`prepare.py`, `variants.py`, `run.sh`, `one.sh`, `summarize.py`; the corpus
and the results stay in the ignored `artifacts/`).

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

## Implementation, 2026-11-27

**Generator.** `scripts/lib/beamer-fuzz-poster.mjs`, reached through
`generateBeamerFuzzCases({ profile: "poster" })`. A case is a plan (plain
data, saved as `fixture.choices.poster`) and `materializePosterPlan(plan,
options)` writes its source and project files; the metamorphic relations
are materialization options (`inlineTheme`, `modes`, `splitInput`,
`customSize`, `blockTemplates`/`blockKind`). Eleven families come first in
every run, ordered by the corpus findings: rejected headline, local theme,
indirect load, block families, mode noise, `\input` block, headline logo,
body colour box, separator columns, nested colour theme, stock theme. Each
document axis (size, orientation, scale, class size, theme) covers its values
before sampling. Rejected headline forms: `\hskip`, `tikzpicture`,
`\parbox`, `\vbox`, `\@ifundefined`. Block bodies are frame bodies of the
broad profile's overlay-free families, images from `imageProduction`,
display math and lists. Project files are named after the case
(`beamerthemefz<seed>x<index>.sty`, `…c.sty`, `fz<seed>x<index>-block.tex`,
`-pre.tex`), so one folder holds a whole run. `compare-beamer-fuzz.mjs`
writes them beside the cases; `compare-beamer-priorities.mjs` now reads a
case's project files through `comparatorProjectFiles` (factored out of
`compare-beamer-frame.mjs`), so both sides see the same themes. Nightly:
24 cases after the 45 slide cases (`tex-fuzz.yml`, `beamer-differential`).

**Metamorphic relations.** `test/beamer-poster-relations.ts` (shared),
`test/beamer-poster-metamorphic.spec.ts` (11 seeded posters, about 2 s). The
comparison is a scene summary from `buildNativeBeamerPageTrace`: page size,
image count, every text line with role, position and fonts, every traced
rectangle and embedded picture; spans, ids, colours and diagnostics are left
out. All five relations hold on today's tree for seed 20261127, including
inline theme on the indirect-load case.

**Mutations.** `test/beamer-poster-metamorphic-mutation.spec.ts` renders with
a module graph of its own (`vi.doMock`) and checks that a control graph
passes and each sabotage is caught by its relation:
themes read after the main preamble (`resolveBeamerTheme`'s units
reordered: inline theme), `\mode` bodies kept (`applyBeamerModes` as before
the review: mode noise), and the normal-block gate (`interpretBlockTemplate`
only with an interpreted normal pair: block family relabel). No hooks in
`packages/` were needed. The other four review bugs (`.sty` images, watch
paths, font ids, glyph defs) are app-side and not mutated yet; font ids need
a fontspec font among the project files, which the poster fixtures do not
have.

**File changes.** `projectFileChanged` in `test/differential/compute-fuzz.ts`
and `project-file-change` in `store-fuzz.ts` (only when
`generateStoreOps(…, { projectFiles: true })`, so other runs replay
unchanged). Project files live on a fake disk in `graphics-platform.ts`
beside the controlled images; the op rewrites a theme, colour theme,
`\input` file or SVG logo (a benign edit, sometimes any edit, sometimes the
original back), calls the warm instance's `invalidateImageAssetPath`
(App.tsx's handler) and renders. Cold renders are cached per disk state.
The graphics bundle key fingerprints the asset cache generation, which a
cold instance never advances, so both fuzzers normalize `image-assets:`
keys; the bundle's entries are still compared. Fixtures:
`posterFuzzDocument(20261127, 6)` and `(20261127, 3)`. Reach checks require
changes and resolved images. Mutations: a no-op `invalidateProjectFilePath`
is caught by both fuzzers.

### Findings on 2026-11-27

LuaLaTeX, `npm run compare:beamer-fuzz -- --profile poster --cases 12 --seed 20261127`
(1 of 12 passes: separator columns), plus the rejected-headline cases of
seeds 20261128–20261130 (`--generate-only`, then
`compare-beamer-priorities.mjs --manifest … --cases <id>`):

1. **Body `beamercolorbox`** is not drawn (`beamer-render-unsupported-flow-node`),
   so in `[c]`/`[T]` columns the neighbouring columns shift 5–13pt
   (6 of 12 cases). Known, being fixed.
2. **Headline fallbacks:** a `tikzpicture` in the headline moves the
   headline by 37pt and the body by 71pt, and the blocks' fills differ
   (seed 20261128 case 0); a `\parbox` ("text beside a box") drops the
   institute line, body 10–17pt off (20261129 case 4); a `\vbox` in the
   Gemini-style columns headline has no diagnostic at all and puts the body
   23–56pt off (20261130 case 0). `\hskip` and `\@ifundefined` now match.
3. **Interpreted block templates** per family: 8–24pt vertical and 11pt
   horizontal (20261127 case 3, plain/rule pairs for all three families);
   a `rule` normal pair: 23pt (case 4).
4. **Block bodies with display math, a list or an image** are 2.2–2.7pt
   low from their first line, in posters whose headline and other blocks
   match within 0.5pt (cases 1, 2, 6). Not reduced yet.
5. **Logo in a `ht=5cm` bar headline:** body 25pt off (20261130 case 6).
6. **Berlin** draws `\and` literally in the author (`AnnAuthor\andBobBuilder`
   against TeX's `Ann Author, Bob Builder`; case 10).
7. **False diagnostic:** `\setlength` inside a skipped `\mode<article>{…}` in
   the main preamble reports `beamer-length-unsupported` (cases 2, 4, 11);
   the length itself is not applied (the mode-noise relation holds).
8. Cases with `\vfill` between blocks and `[c]` columns differ by 13–21pt
   (cases 0, 9); not yet separated from items 1 and 4.

Compute fuzz (`npx vitest run --maxWorkers=1 test/differential/compute-differential.spec.ts -t "project files"`,
seeds 1500 and 1501 fail, 1502–1507 pass): **a drawing layer still to come
on a poster, rendered after its `\input` file changes, has figure spans 16
characters earlier than a cold render** (1838 against 1854). Two operations:
`{"kind":"layer","doc":1,"root":"frame:0:overlay:0"}`, then
`{"kind":"projectFileChanged","doc":1,"name":"fz20261127x3-block.tex","text":"\\begin{block}{Methods}\nFigure Alpha \\includegraphics[draft,width=19.80pt]{fuzz-images/photo.jpg} shows Omega.\n\\end{block}\n"}`
on `[posterFuzzDocument(20261127, 6), posterFuzzDocument(20261127, 3)]`.
Rewriting the file with its own text does not trigger it.

Store fuzz with project-file changes: clean.

**Corpus helpers** moved to `scripts/poster-corpus/` (paths relative to the
repository; `prepare.py CORPUS [WORK]`, `variants.py [WORK]`,
`run.sh LIST TAG [WORK]`; WORK defaults to `artifacts/poster-compare`).

### Fixes, 2026-11-28

- **Drawing layer after a project file change** (compute fuzz): the layer's
  place is chosen by rendering the frame with and without it, and the frame
  without it came from the deck session of the same source, prepared with
  the old `\input` text. `compute.ts` now reuses the session only when its
  resolver key (images and project files) is the graphics context's, and
  layer preparations read the project files. Regression:
  `compute-regressions.spec.ts`, "places a drawing layer still to come…".
- **Masked inline flow** (compute fuzz, seed 1511): inline blocks and
  columns, ambient text and block colours read the shared syntax index of
  the frame's text, which after a broken `\end{columns}` is an incremental
  parse depending on earlier renders and ignores the text-edit mask; the
  exact reparse after a pause then kept those pages. `render.ts` passes the
  preparation's own (masked) index to `prepareInlineFlow`,
  `createBeamerAmbientText` and `createBeamerAmbientBlockTheme`. Regression:
  "lays out inline blocks and columns from the preparation's own parse…".
  Harness: the controlled-image check is skipped once a project file has
  been edited (an edit may name a missing image). Seeds 1500–1515 pass.
- **Finding 4** reduced to a default block with coloured title and body:
  the editor put the body `.75ex(title font) − .75ex(text font)` too low
  (1.61pt on a poster, 0.35pt on a slide), with display math, lists and
  images only as carriers. `blocks.ts`: the title–body gap is the title
  box's opening (surrounding font) plus closing (title font) separation.
  Regression: `test/beamer-colored-block-gap.spec.ts` (LuaLaTeX baselines).
- **Finding 8** after the column `\vfill` change and the fix above: cases
  0 and 9 are now within 1.8pt and 0.35pt (from 13–21pt).

LuaLaTeX rerun (`--cases 12 --seed 20261127`): **2 of 12 pass** (was 1):
separator columns and the Berlin stock theme. Remaining: interpreted block
templates (case 3, 7.6pt; case 4, 18.2pt), sub-point block shifts after an
alertblock holding a TikZ picture (0.24pt, cases 1 and 6), 1–2.6pt in
cases 0, 5, 11, and rectangle extents up to 10pt in cases 0 and 2.

## Corpus after the fixes, 2026-11-28

The 36 prepared posters, rerun on `abfc4138`
(`artifacts/poster-compare/out/prepared-after/`): matched text lines 1,614 →
1,720, unmatched LuaLaTeX lines 2,554 → 2,448.

- Largest gains: UVT (53 → 104 lines), sc-2018 (23 → 36), quantum-modular-forms
  (175 → 182, 15 → 8 unmatched), ICML ranking and loflex (worst dy 2,346 and
  1,395pt → 48 and 97pt), oe-kist, atigb and surf-face (worst dy 54–155pt →
  1–2pt).
- Worst dy grew on atlas-susy, HRIA, manchester, Oxford, palette, spacelab,
  swna and Dreuw. Where more lines are now matched this can be content that
  used to be missing; swna and manchester gained no lines, so theirs need a
  look.
- Still open, by reach: content inside `beamercolorbox` > `minipage` >
  `\parbox` (blocks inside a minipage, box registers `\sbox`/`\usebox`/`\ht0`,
  `\shortstack`): atlas, coda, oe-kist, ibadai, surf-face, marinspin, each with
  150–240 LuaLaTeX lines the editor does not draw. SJTU's beamerposter load
  through a theme macro that picks a file at run time.

After merging pgfplots (PR #44, `482d889c`): no poster regresses; Gemini's
worst dy, from its pgfplots figure, drops from 183 to 30pt and brazil goes
from 15 to 30 matched lines (1,720 → 1,735 overall).

## Posters with plots, 2026-11-29

- Corpus: three posters draw pgfplots axes in their body (Gemini, brazil,
  atigb). Gemini's plot block now matches LuaLaTeX completely, after three
  fixes it exposed: pgfmath closing a `(` still open at the end of an
  expression (atigb's `abs(-(x + 0)*… + 2*3*1`), the font's own `liga`
  ligatures (Lato's ti/tt; the runtime-font oracle now probes every letter
  pair), and caption templates set in local theme files (`[numbered]`,
  `[period]`). atigb's plots parse but sit in the minipage column pattern.
- A hand-written A1 poster with two axes, a caption and an unclosed `abs(`
  matches LuaLaTeX on every text line (52, max 0.007pt) and rectangle; in
  the web app it opens, the drawing selects, and Edit Drawing shows the axis
  at its column width.
- The poster fuzz profile (generator version 2) has plot block bodies and a
  `poster-plots` family: axes sized to `\linewidth` or fixed, expressions
  (including an unclosed `abs(`), coordinates and bars, labels, grid, legend,
  captioned figures. Metamorphic relations and the compute fuzzer's poster
  test pass on the new cases. LuaLaTeX run (seed 20261129, 12 cases): the plot
  case matches on every text line and rectangle; its one failure is the
  block-colour sample landing on the bar chart (harness, not renderer).

Found, not yet fixed:
- **type1cm optical sizes.** beamerposter loads `type1cm`, whose Computer
  Modern size tables round down (`<8-9> cmsy8`); the editor picks the nearest
  design size (`< 8.5 → cmsy8`). At poster scale, sizes between design sizes
  are common: script math at 8.53pt is `cmss8` in TeX, `cmss9` here.
  Touches `math/font-profile.ts`, direct calls in `math/layout.ts`, and the
  sans math in `beamer/theme/font.ts`; the profile needs a type1cm variant
  chosen when beamerposter (or type1cm) is loaded.
- Fuzz offsets outside plots: rejected-headline fallback heights (12.6pt),
  body colour boxes (30pt), nested colour themes (18.6pt rectangles),
  separator columns (2.75pt), and 0.3–0.65pt vertical offsets in four cases.
- The paint check samples a block body at its centre; when a plot fills the
  block it measures the plot. The sample should avoid painted content.

## Poster mode and renderer fixes, 2026-11-29

`399803fc`: poster editing mode (single-frame posters drop the slide strip
and slide chrome; editable size, orientation, scale; column and gutter drags
write `\colwidth`/`\sepwidth`; zoom to column, fit page) and the open
renderer findings (length registers in TikZ coordinates and pgfmath, the
trailing trivlist skip in blocks, block colour combinations, template
`\parskip` around lists, image paint height, NFSS nearest sizes for stock
Computer Modern math; type1cm tables in `9b9daeea`). Both poster fuzz sets
pass 12/12 (seed 20261129, run12b). Corpus: 1,735 → 1,850 matched lines,
2,433 → 2,318 unmatched LuaLaTeX lines, no poster losing lines.

Open in poster mode: block moving and logos (design items not yet built);
widening a shared column register runs the row off the page as in TeX, which
may want a row-preserving option; column-edge and gutter handles are 4px
apart at fit-page zoom; Zoom to Column does nothing with a drawing inside a
block selected.

## Replaying seed 89

The differential job uses Beamer 3.72, the version used for the checked-in
traces. Ubuntu 24.04's Beamer 3.71 packs the Berlin miniframes headline
differently. To reproduce the job locally, point `TEXINPUTS` at the same
checkout as the workflow. The trailing colon keeps the usual TeX search path.

```sh
export TEXINPUTS="$PWD/artifacts/beamer-reference/base//:"
kpsewhich beamer.cls
kpsewhich beamerouterthememiniframes.sty
npm run compare:beamer-fuzz -- --profile poster --cases 24 --seed 89 --out-dir artifacts/beamer-fuzz/poster-89
npm run compare:beamer-fuzz -- --cases 45 --seed 89 --out-dir artifacts/beamer-fuzz/slides-89
```

The reduced cases in `test/beamer-fuzz-flow.spec.ts` check the positions
of material following lists, captions and plots, plus the poster marker
font and template pictures. Keep the colour checks in the live comparison.
In poster 17 the text and rules matched even when an inline picture was
painted two spaces too far left.

## Seed 90 and interaction cases

Use the seed 89 commands above with seed 90 and fresh output directories.
The 45 broad documents produced 70 frames with 166 overlay states. Five
of the 24 posters initially failed. Three lost paragraph spacing inside
alignment environments, one put a full-width box after a headline on the
same line, and one had only 14 solid pixels in the reference circle. For
small marks the comparator now renders both sides at a higher resolution.
The minimum of 20 pixels and the colour and geometry tolerances are unchanged.

For more interaction coverage, generate the same two profiles for seeds
91 through 160 and select individual cases. Each pair below gives the seed
and the zero-based case index in that profile. Use 24 cases for posters
and 45 for broad slides so the generator uses the same family mix.

- Each selected poster combines a local theme, nested columns, a plot and
  a caption. The four headline font failures came from seeds 98, 108,
  110 and 127.
- Each selected slide has a grammar depth of at least four, multiple column
  environments and at least one list or block. Compare every overlay of frame 1.
  The failures involved the parent counter in a sibling column (99),
  the baseline of a bottom-aligned column (106), list spacing after nested
  rounded blocks (152) and paragraph spacing after a final block (159).

```text
poster
91/2 92/1 98/23 103/19 110/6 137/22 146/9 123/5 106/3 108/22 138/0 157/2
158/3 107/17 120/23 143/17 114/3 134/22 143/14 127/0 142/1 136/15 96/13 97/22
broad
99/37 106/41 94/35 152/34 95/41 159/39 104/38 155/43 110/35 93/40
114/34 149/38 144/41 96/34
```

With the fixes in place, all 132 frames across 107 documents passed the
structural and raster checks on all 274 overlay states.

To replay one of these, generate its profile with `--generate-only` and
select the fixture by its full ID from the resulting manifest.

```sh
npm run compare:beamer-fuzz -- --profile poster --cases 24 --seed 127 --generate-only --out-dir artifacts/poster-127
node scripts/compare-beamer-priorities.mjs --manifest artifacts/poster-127/cases/cases.json --cases poster-v2-seed-127-0000-poster-rejected-headline --out-dir artifacts/poster-127/comparison
```
