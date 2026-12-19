# Beamer renderer corpus checks

The downloaded source snapshots live in the ignored `artifacts/beamer-sources/`
directory. `deck-index.json` identifies candidate entry points, repository commits
and licenses. The runner resolves paths relative to that index, so the corpus can
be moved to another machine. It does not download additional sources.

The broader interaction campaign is documented in
[`design/beamer-fidelity-campaign.md`](../design/beamer-fidelity-campaign.md).
Run the discovery cases separately from the established regression controls.

```sh
node scripts/compare-beamer-priorities.mjs \
  --manifest test/fixtures/beamer/fidelity-campaign/cases.json \
  --out-dir artifacts/beamer-fidelity-campaign/wave1
```

Twelve original whole-deck fixtures now live in
[`test/fixtures/beamer/breadth-decks/`](../test/fixtures/beamer/breadth-decks/README.md).
They use twelve different themes and teaching/briefing approaches across finance,
logic, ML, algorithms, physics, mathematics, chemistry, systems and ecology.
The [breadth deck instructions](../test/fixtures/beamer/breadth-decks/README.md#build-and-inspect)
cover the TeX reference gallery and the native census of all authored frames
and overlays. Package diagnostics and automatic-frame discovery
boundaries are retained in the linked baseline, not accepted as fidelity goldens.

Run a native renderer census across every indexed deck:

```sh
node scripts/compare-beamer-corpus.mjs
```

The default samples three evenly spaced source frames per deck, including the
first and last, and renders the final overlay step. Increase coverage with
`--frames all --steps all`. Sample sizes and discovered frame counts are recorded;
generated frames that the scanner does not discover are outside that count.

Run a manageable visual comparison across all repositories:

```sh
node scripts/compare-beamer-corpus.mjs --mode compare \
  --max-decks-per-repository 1 --frames 3 --expand-inputs
```

For a focused check or a larger batch:

```sh
node scripts/compare-beamer-corpus.mjs --mode compare --repository leeper --frames 5
node scripts/compare-beamer-corpus.mjs --mode compare --frames all --steps first,last --resume
node scripts/compare-beamer-corpus.mjs --input test/fixtures/beamer/hello_world_beamer.tex \
  --mode compare --strict --max-rmse 0.05
```

Outputs are ignored under `artifacts/beamer-corpus-renderer/native/` or
`artifacts/beamer-corpus-renderer/compare/` by default:

- `index.html`: filterable gallery linking SVGs, side-by-side images and detailed
  comparison reports. Filter by repository, file, status or diagnostic code.
- `summary.md`: coverage denominators, repository counts and common diagnostics.
- `report.json`: every deck/page result, comparison measurements,
  tool versions, sample configuration, diagnostics and resolved/missing assets.
- `decks/`: per-deck checkpoints, worker logs, native SVGs, materialized source,
  and per-page TeX logs/PDFs, traces, overlays and difference images.

## Shortlisting for manual review

Select compact examples that exercise different standard feature families across
repositories, rather than only evenly spaced frames:

```sh
node scripts/shortlist-beamer-corpus.mjs --count 48 --max-per-repository 10
node scripts/shortlist-beamer-corpus.mjs --count 48 --max-per-repository 10 \
  --render-selected --out artifacts/beamer-corpus-renderer/shortlist-rendered
node scripts/shortlist-beamer-corpus.mjs --count 64 --max-per-repository 10 \
  --exclude-reviewed artifacts/beamer-corpus-renderer/manual-review/cases.json \
  --exclude-reviewed artifacts/beamer-corpus-renderer/manual-review-round2/selected.json \
  --out artifacts/beamer-corpus-renderer/manual-review-round3/shortlist
```

This uses the same conservative input expansion and the core syntax inventory.
Comments and commands printed inside opaque code environments do not count as
feature use. It groups constructs into 22 families with Beamer/package provenance,
deduplicates identical frame source per repository, and caps selection per deck
and repository (`--max-per-deck 4`, `--max-per-repository 8` by default). Selection
prefers previously unseen repository/family combinations and compact sources.
Repeatable `--exclude-reviewed` inputs are JSON arrays with `repository`, `path`
and one-based `frame` identities. Exclusions affect candidate selection, while
usage frequencies continue to describe the complete discovered corpus. Frame
sizing classification reads parsed option keys; a title containing “shrink”
does not count as use of the `shrink` option.

`shortlist.json` records every discovered source form, family frequencies,
discovery/input diagnostics, selected cases.
`selected.json` is the candidate list. Frequencies include only complete discovered
frames: command-form and macro-generated frames can be missed. Counts establish
breadth within these eight collections, not population-wide package popularity or
renderer support. Standard Beamer features can be worth implementing even when
one author accounts for their observed use.

`--render-selected` renders the first and last native state and writes SVGs plus
`render-review-signals.json`. Signals include text-engine literal fallback reasons
and source spans, unsupported flow items, asset resolution failures, suspected
missing graphics and body fallbacks omitted from top-level diagnostics. Explicit
SVG literal markers also catch display-math fallbacks that never enter paragraph
literal reports or top-level diagnostics. These
are triage flags, not passes/failures: a hidden overlay can correctly paint no
image, while a block can silently lose its entire body without any such flag.
Keep some clean controls in manual samples. This command does not compile TeX or
rasterize the SVGs; use the comparison tools and valid reference build context
for those steps.

The broader manual review is saved under ignored
`artifacts/beamer-corpus-renderer/manual-review-round2/index.html`, with source
excerpts, native SVG rasters, TeX PDF rasters, per-case caveats and observations.
The regression cases live in `test/fixtures/beamer/corpus-priorities/` and
`test/fixtures/beamer/corpus-followups/`.

Round 3 adds 33 previously unreviewed source frames from seven collections:
`artifacts/beamer-corpus-renderer/manual-review-round3/index.html` retains source,
37 native rasters and 38 reference rasters. Two private-input reference failures
and two native exception attempts remain explicit. The durable findings and
reference adaptations are in `design/beamer-corpus-round3.md`.

Run the original minimal follow-up cases with the existing exact comparison gates:

```sh
# Append --cases tables-tab-indentation,text-bm-vector to select cases.
node scripts/compare-beamer-priorities.mjs \
  --manifest test/fixtures/beamer/corpus-followups/cases.json \
  --out-dir artifacts/beamer-followup-conformance
```

Fixtures live in `test/fixtures/beamer/corpus-followups/`; the rendered gallery is
`artifacts/beamer-followup-conformance/index.html`. The initial run has 34 cases
and 38 snapshots: 11 cases pass and 23 expose mismatches, with no invalid oracles
or comparison exceptions. Four intended controls reveal three additional geometry
or math-font gaps. Failures exit nonzero and remain targets to fix; they are not
accepted baselines. These numbers describe this selected fixture suite, not a
corpus pass rate.

Optional fixture `paintProbes` sample known empty points in SVG page coordinates
against TeX PDF paint. They catch an incorrect canvas even when every measured
glyph and rule matches. Required probes cannot pass a structural-only run without
raster measurements. Flat-fill RGB tolerance stays at 2; the existing exact glyph
and rule tolerances are unchanged. Raster previews remain necessary for paint
behavior outside these structural and sampled-fill contracts.

## Interpreting results

### Strict reproductions of the manual priority cases

The small, original fixtures in `test/fixtures/beamer/corpus-priorities/` remove
author macros, external assets and project build requirements from the strongest
corpus findings. `cases.json` connects each case to the reviewed evidence and
candidate TODO. The included PNG is an original test asset.

```sh
node scripts/compare-beamer-priorities.mjs
node scripts/compare-beamer-priorities.mjs --kind recognition
node scripts/compare-beamer-priorities.mjs --cases block-aligned-matrix,figure-image-caption
node scripts/compare-beamer-priorities.mjs --refresh-gallery
```

There are 20 fidelity frames and six separate unsupported-code recognition
frames. The fidelity runner calls the existing `compare-beamer-frame.mjs` comparator
for every expected overlay state or continuation page. It retains the existing
strict gates: all text/rule matches accounted for, identical glyph codes and
fonts, rectangle edges within 0.01 TeX pt, glyph X within 0.02 pt and glyph Y
within 0.01 pt. Missing images fail an additional image-presence check. Oracle
text witnesses and expected page counts reject empty or incorrectly isolated
references. A count mismatch fails with retained SVG/PDF/trace evidence and
withholds the glyph comparison; continuation pages cannot be paired arbitrarily
with overlay states.

`alltt` and `lstlisting` have a recognition contract: one visible, bounded source
placeholder and diagnostic spanning the complete environment, supported sibling
text retained, and commands printed inside code ignored by overlay discovery.
These cases cover top-level flow, columns and example blocks. They do not require
implementing code typesetting or matching the TeX rendering of those environments.

The command always exits nonzero on a contract failure or invalid oracle, writes
`report.json` and an `index.html` gallery under ignored
`artifacts/beamer-priority-conformance/`, and supports `--out-dir` to preserve a
run. Native and TeX raster previews are generated by default, with labelled
side-by-side images for paired states. Count mismatches show the native output
and all TeX pages separately. Recognition cases show the native rendering only.
`--structural-only` skips rasterization but still embeds native SVGs in the gallery;
exact trace gates apply in both modes. `--refresh-gallery` generates previews
from an existing report and its SVG/PDF artifacts without recompiling TeX or
changing comparison results. Current renderer failures are red
reproductions, not accepted output snapshots or tolerance exceptions. Ordinary
unit tests validate the contracts and passing recognition cases; the explicit
conformance command remains red until the corresponding fixes land.

To investigate one frame directly with the existing comparator:

```sh
node scripts/compare-beamer-frame.mjs --input test/fixtures/beamer/corpus-priorities/flow.tex \
  --frame 4 --structural-only --assert-structural
```

The frame probe uses two LaTeX passes to resolve labels defined within the
selected frame, restoring the original deck's navigation seed before each pass.
This does not supply labels or bibliography state from omitted frames.

The initial run passes four of 20 fidelity frames, with 12 content/position
mismatches and four page-count mismatches; all reference page counts and content
witnesses validate. Four of six code recognition cases pass, while both example
block cases lose the environment and surrounding text. These are results for
the controlled fixtures, not a corpus pass rate.

The Lua trace measures TeX node layout before PDF paint transforms. The image
controls use the PNG's natural TeX size to isolate figure/caption behavior.
Rotation/scaling cases currently catch missing or literal content; their eventual
ink transforms also need the retained PDF/SVG raster checks. A trace pass alone
does not establish transformed paint fidelity.

Native `rendered` means the renderer returned an SVG. It is not a fidelity pass.
Pages without diagnostics can still contain missing or misplaced content.
Scanner diagnostics and renderer diagnostics are recorded separately. Diagnostic
counts include repeated occurrences, while page counts deduplicate each code
within a sampled page.

`compared` means the selected page was rendered by both engines. Its strict
structural contract is the same one used by `compare-beamer-frame.mjs`: matched text
and rule geometry, glyph codes, fonts and tight position tolerances. This trace
comparison does not cover every paint primitive. Normalized raster RMSE compares
the SVG raster with the actual TeX PDF raster, from 0 (identical) to 1. Large white
backgrounds can make RMSE look good despite missing text; inspect the gallery and
structural differences together. `--vector-oracle` also retains same-rasterizer SVG
comparisons as an additional aid when dvisvgm PDF conversion is available.

Oracle errors, renderer exceptions, worker failures, timeouts, no discovered frames
and mismatched overlay page counts are reported explicitly. They are excluded from
the successful-comparison denominator. They do not disappear into a fidelity score.
`--strict` fails on these outcomes or any strict structural mismatch; optional
`--max-rmse` adds a raster threshold. Non-strict runs finish the batch and preserve
all results even when individual decks fail.

## Source and tool limitations

Native mode uses the entry-point source as the app does. `--expand-inputs` is a
separate adaptation: it recursively inlines top-level literal `\input` filenames
relative to the entry-point directory, leaving comments, verbatim content and
macro bodies alone. The report lists expanded, dynamic, missing and cyclic inputs.
It does not interpret TeX conditionals, `\includeonly`, macro-generated filenames,
`\include`, package definitions or author-specific build wrappers. Both engines
receive the same assembled source when expansion is enabled. This improves access
to included frames but does not claim that the app supports multi-file projects.

The TeX oracle compiles the original preamble and selected source frame, with
navigation and theorem counter seeds from the existing frame probe. It resolves
relative dependencies from the entry-point directory and searches the repository
snapshot for local packages. Output stays in the artifact directory; shell escape
is disabled. Whole-deck state, external bibliography processing, generated assets,
engine-specific packages, conditional class selection and project Makefiles can
prevent faithful isolated compilation. Such cases require dedicated fixtures or
a future full-project oracle.

The native graphics adapter resolves literal local PNG/JPEG/SVG/PDF files and
literal `\graphicspath` directories, returning missing/unsupported facts through
the core graphics contract. PDF pages are rasterized for embedding. It is a corpus
adapter rather than the app's asset loader; macro filenames and dynamic paths are
unsupported and recorded. PNG/SVG dimensions need no extra tool; JPEG dimensions use
ImageMagick and PDF assets use `pdfinfo`/`pdftoppm`.

Full comparison needs `lualatex`, `kpsewhich`, `pdfinfo`, `rsvg-convert`, `magick`
and `pdftocairo`. `--structural-only` needs just the first three. Optional
`--vector-oracle` also needs dvisvgm with working PDF conversion. MuPDF text
extraction is optional; Lua shipout tracing supplies the structural oracle.
The runner builds core output when stale, records tool versions, and starts an
isolated worker per deck, with two workers by default. `--timeout-seconds` limits
the whole deck (including TeX and raster tools); on macOS/Linux its entire process
group is stopped and partial page checkpoints survive.

`--resume` reuses complete results only when run parameters, Node/tool versions,
harness and renderer code fingerprints, and the snapshot's file sizes/mtimes match.
It retries deck-level timeouts and crashes. Complete decks containing page errors
are cached too: omit `--resume` to retry them after fixing external dependencies.
Use a different `--out-dir` to retain an earlier baseline or compare raw and
assembled-source runs side by side.

Corpus workers preload glyph outlines before their first prepared render, so
cached native paragraphs paint their glyphs. Isolated probes accept complete
document-level `\maketitle` frames. Contents probes seed both `.nav` and `.toc`
from a recorder-backed full-deck compilation and restore those seeds on each
pass. The corpus fingerprint includes the full-deck context helper. See the
[breadth-deck LuaLaTeX audit](../design/beamer-breadth-decks-lualatex.md) for
exhaustive paired results, known trace limitations and the next gap reductions.

## Seeded Beamer interaction fuzzing

```sh
npm run compare:beamer-fuzz -- --profile broad --seed 20261105 --cases 128
```

This is a document-level differential fuzzer, separate from the text/math
fuzzers. The default `broad` profile (generator version 4) starts with all 33
small control families, then composes recursive cases. The control axes include eight
font sizes, two aspect ratios, three themes, four column alignments, column
widths, prose lengths, rectangle/triangle/circle/ellipse geometry, scales and
rotations. Families cover alignment environments, pictures in lists and blocks,
multiple pictures, math with prose, scoped declarations, overlapping paint,
relative and union overlays, nested visibility wrappers and independent overlay
programs. Animated cases include a page after the last closed range, so incorrect
persistent paint cannot hide behind an early endpoint. Expected color visibility
comes from the generated program independently of the renderer's overlay decoder.
Dates use literal TeX registers; only date families vary those registers.

Beyond those 33 controls, `broad` now generates recursive whole-deck cases.
Use `--profile controls` to replay the former version-2 grammar, or
`--profile intricate --cases 6` to generate only recursive cases. Intricate
cases compose columns, blocks, nested lists, scoped typography, tables, math,
TikZ graphs/scopes/loops/clipping and overlay programs, with explicit depth,
node and list-nesting budgets. Each deck contains two to four authored frames.
The manifest tests every authored frame and every expected overlay state.

Macros are part of the generated language: sampled formatting bodies, one- to
three-layer expansion chains, two-argument calls, macro-valued optional defaults,
`\let` aliases, local changes/restoration, and redefinitions between frames.
Declarations are used in visible content. Later frames check both current meaning
and the original meaning retained by aliases. The JSON recipe records the tree,
production interactions, macro plan and frame witnesses independently of native
rendering. Small strictly failing reductions are in
[`fuzz-findings-v4`](../test/fixtures/beamer/fuzz-findings-v4/README.md).

```sh
npm run compare:beamer-fuzz -- --profile intricate --seed 20261106 --cases 24 \
  --out-dir artifacts/beamer-fuzz/recursive-study
npm run fuzz:beamer-edits -- --profile intricate --seed 20261106 --cases 24 \
  --steps 48 --out-dir artifacts/beamer-edit-fuzz/recursive-study
```

Independent comparison currently reports unresolved renderer mismatches in these
richer cases. Warm/cold agreement alone does not establish correct TeX behavior.

Use `--profile smoke --cases 38` for the original, narrower 23-family grammar.
Broad cases deliberately explore combinations beyond established passing coverage;
new renderer limitations remain failures rather than being excluded by generation.
### Choosing a campaign

| Mode | Checks | Retained output |
| --- | --- | --- |
| `compact` (default) | LuaLaTeX, every overlay, geometry, fonts, glyphs, assets, diagnostics and required paint | Summary and failing inputs |
| `native` | Page counts, diagnostics, finite layout, SVG, image counts and direct versus sequential overlay rendering | Summary and failing inputs |
| `full` | Detailed per-frame TeX comparison, including the complete visual gallery | Every input, trace, raster and report |

Native runs skip TeX and may still need Poppler and ImageMagick for embedded
graphics. A native pass gives no independent evidence of TeX fidelity. Use
`--generate-only` for the original sources, manifest and `coverage.json`
without rendering. Full output and generation operate on one seed at a time.

```sh
npm run compare:beamer-fuzz -- --seed 90 --cases 45 --jobs 2 --out-dir artifacts/beamer-fuzz/nightly
npm run compare:beamer-fuzz -- --mode native --seed 90 --seeds 100 --cases 45 --jobs 2 --out-dir artifacts/beamer-fuzz/native
npm run compare:beamer-fuzz -- --profile smoke --seed 90 --cases 38 --batch-size 8 --out-dir artifacts/beamer-fuzz/batched
npm run compare:beamer-fuzz -- --mode full --profile poster --seed 90 --cases 4 --out-dir artifacts/beamer-fuzz/gallery
```

Compact and native runs stream `--cases` documents per seed. `--seeds` counts
consecutive seeds starting with `--seed`. Repeating smaller nightly seeds
keeps the mix of controls and recursive cases stable. Workers default to one
and support `--jobs 2`. Each has a separate scratch directory. The campaign
writes progress to `report.json` in the output directory every ten seconds
and on failures. Check `status` for completion and `failed` for the number
of failing documents. Failures cause a nonzero exit.

Compact comparisons use LuaLaTeX shipout traces and TeX page counters to
align every frame. For generated decks with a known frame total and no
cross-references or navigation dependencies, one pass suffices. Berlin,
remembered pictures and documents with references keep both passes.

Compact mode groups up to eight compatible generated documents by default.
Use `--batch-size 1` for separate compilations or set a limit up to 32.
Control and image frames share identical preambles. Intricate decks can
share a class and theme while keeping each deck's title, macros and frame
numbers local. Dates, posters and two-pass cases stay separate. Each native
document renders independently. A failed batch is checked again one document
at a time. The summary records these retries.

### Accelerating paint comparisons

Compact mode rasterizes pages with colour masks, image probes or block fill
samples. Masks check the complete paint footprint on every required overlay.
Gallery images and global RMSE are available in full mode.

CI builds a small Cairo helper that uses librsvg and Poppler to produce the
two RGB buffers in memory. To use it locally on Ubuntu, install `pkg-config`,
`librsvg2-dev` and `libpoppler-glib-dev` alongside the usual comparison tools,
then run the following from the repository root.

```sh
mkdir -p artifacts
cc -O3 -Wall -Wextra scripts/lib/beamer-raster.c -o artifacts/beamer-raster $(pkg-config --cflags --libs librsvg-2.0 poppler-glib)
export TIKZ_BEAMER_RASTER="$PWD/artifacts/beamer-raster"
npm run compare:beamer-fuzz -- --seed 90 --cases 45 --jobs 2 --out-dir artifacts/beamer-fuzz/nightly
```

With the variable unset, compact mode uses the original PNG pipeline.
It also uses that pipeline when Poppler's DPI rounding adds a row or column
and the 2× raster needs a non-integral resize. Both paths use the same
paint probes, mask checks and thresholds. Full mode always writes the PNGs.

### Investigating a failure

The runner prints the full replay command. Under `report.json`'s
`failureDirectory`, `failures.jsonl` lists the failing documents and reasons.
Each document directory contains its `cases.json`, TeX source and any local
themes, inputs and graphics fixtures. Replay that manifest with the detailed
runner to generate a gallery and inspect the traces. Keep the saved input
when comparing across generator revisions.

Fifteen representative failures from the broad v2 campaign are preserved as
regressions in `test/fixtures/beamer/fuzz-findings-v2/`, with independent
LuaLaTeX snapshots in the ordinary tests.
Run the live text and paint comparison to check overlapping remembered
pictures and large projected list labels.

```sh
node scripts/compare-beamer-priorities.mjs \
  --manifest test/fixtures/beamer/fuzz-findings-v2/cases.json \
  --out-dir artifacts/beamer-fuzz/regressions
```

To inspect a particular case from a saved full corpus, select its ID.

```sh
node scripts/compare-beamer-priorities.mjs --manifest artifacts/beamer-fuzz/cases/cases.json --cases v2-seed-20261105-0005-draw-overlay --out-dir artifacts/beamer-fuzz/replay
```

The nightly/manual TeX fuzz workflow runs Beamer differential checks as a
separate strict job with a changing seed and uploads the summary and any
failing inputs. See the [wave 5 fixtures](../test/fixtures/beamer/fidelity-campaign-wave5/)
for replay instructions. Their independent TeX snapshots also participate in
ordinary tests. The generator uses a bounded document grammar; it does not claim coverage of
arbitrary TeX macro programs. Each case renders native pages and compiles its
LuaLaTeX reference once, then compares every page against that reference. Cached
page selection verifies the source SHA and page trace; all gates still run.

The raster paint gate permits differences only where both images have a color
boundary within one pixel (including glyph edges). It requires zero mismatches
outside those shared boundary bands, and retains raw pixel differences in the
report. This accounts for Poppler/librsvg raster rounding and font hinting while
rejecting missing shapes, new interior holes and larger displacements. Glyph and
rule geometry checks retain their original point tolerances.

The Beamer PDF comparison raster uses Poppler’s Cairo backend (`pdftocairo`),
matching the Cairo rasterizer used by `rsvg-convert` for native SVG. Splash
(`pdftoppm`) quantizes antialias coverage differently at narrow triangle tips.
This backend choice retains the independent TeX PDF and all point, visibility,
paint-interior and one-pixel shared-boundary gates unchanged.

## Editing-sequence differential fuzzing

```sh
npm run fuzz:beamer-edits -- --seed 20261121 --cases 128 --steps 48 \
  --out-dir artifacts/beamer-edit-fuzz/seed-20261121
```

This campaign wraps the broad generator's documents in three-frame decks and
adds explicit text and drawing probes. Seeded recipes change class font size,
aspect ratio, themes, scoped alignment, dates, macro text, picture dimensions,
rotation, path overlays, colors, frame titles and source offsets (including
astral characters). An ordinary-picture probe includes a rotated ellipse following an
editable rectangle to exercise picture-bounds dependencies; mutations also
open that picture in its own editing view. Recipes also navigate
frames/overlay steps, prewarm neighbors, edit drawing layers, undo/redo, mask
text, cancel work and race old/new renders.

The existing compute differential harness compares every shown or claimed warm
snapshot with a render in a fresh module instance. Scene geometry, SVG, source
maps, layout, diagnostics and cache output are checked by the same established
comparison contract. This detects cache/editing inconsistencies; the independent
LuaLaTeX campaign above checks fidelity to TeX. Use both. Reach counters record
actual incremental parse/evaluation strategies, patch application, cache claims,
prewarming, races, drawing layers and suffix reuse. Long campaigns fail their
coverage gate if required paths were never exercised.

The CLI supervises a separate process for each case with one Vitest worker.
Run sequentially or with at most two heavy workers overall. `--cases` counts
fresh generated documents; `--steps` counts attempted semantic mutations, with
navigation and other operations added around them. Bounded corpus replays and
`--mutations` add further sequences. Ordinary tests run a small smoke campaign
and deliberate corruption checks.

Each child collects actual V8 source coverage. New branch/function/statement
features retain an input in the persistent corpus; mutations use its distilled
active set. Coverage observations are isolated by implementation/toolchain and
harness fingerprints. Existing reach counters remain independent gates.
The [operational guide](../design/beamer-edit-fuzzing.md) describes coverage
scope, corpus persistence, CI scheduling, replay and all resource limits.

Defaults are 180 seconds per case and 1536 MiB of V8 old-space per Node isolate
(the heap setting does not cap total RSS or native tool memory). Timeouts, OOM,
excessive output and harness errors remain distinct findings. The parent kills
the child process group on POSIX and can continue with the next saved input.

Every case saves `case-NNNN/input.tex` and `input.json` before starting its
worker. The worker additionally saves concrete operations, comparison counts under `case-NNNN/worker/` when it
starts. `report.json` is updated atomically after each case; interrupted runs
retain the current case's input. Existing reports are never overwritten. Mismatches
retain the original recipe, concrete operations and failing source before reduction begins.
`--max-failures` bounds how many failures are collected (default 5), and a stopped
campaign is explicitly incomplete.

A differential mismatch automatically undergoes bounded operation and balanced
source reduction (`--reduce-budget 48`) in a separate supervised process with
a 300-second default deadline (`--reduction-timeout-ms`). Its artifacts are in
`case-NNNN/reduction/`. Recipes rematerialize offsets against
each candidate source rather than applying stale ranges. Reductions must preserve
the render/check category and exact first differing output path; exceptions are classified separately and
cannot replace a mismatch. Source reductions additionally require a diagnostic-free
cold render without literal fallback paint. Every accepted reduction is saved, and the final candidate is replayed
again. The report records accepted reductions and budget exhaustion; it does not
claim a globally minimal counterexample.

Replay and, if it still fails, reduce a saved original or reduced recipe:

```sh
npm run fuzz:beamer-edits -- \
  --replay artifacts/beamer-edit-fuzz/seed-20261121/case-0000/reduction/case-0000.reduced.json \
  --out-dir artifacts/beamer-edit-fuzz/replay-0000 --reduce-budget 128
```

The same balanced-source reducer can use an independent LuaLaTeX structural
predicate for a saved fidelity mismatch:

```sh
node scripts/reduce-beamer-fidelity.mjs --input path/to/failing.tex \
  --anchor 'unique source text in the frame' --witness 'visible text' \
  --out-dir artifacts/beamer-fidelity-reduction/example --budget 32
```

The anchor must identify exactly one frame and stays with that frame if earlier
frames are removed. The witness defaults to the anchor; use a separate witness
when the anchor is a command such as `\titlepage`. Each trial independently
compiles TeX, verifies its source SHA, page correspondence and visible witness,
and rejects native diagnostics. It preserves the original structural failure
field (for example glyph y placement). Invalid TeX trials are recorded and
rejected. `original.tex`, `reduced.tex`, `reduction.json`, and every trial's source,
TeX evidence and comparison are retained. Budget exhaustion is explicit.

The independent reducer also has a 600-second outer deadline (`--timeout-ms`)
and configurable `--heap-mb`; `worker.log` and `process.json` retain its output
and exit classification. Individual Beamer oracle subprocess calls default to
120 seconds (`TIKZ_ORACLE_TOOL_TIMEOUT_MS`). Expired oracle trials are rejected.
