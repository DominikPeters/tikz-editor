# Development

This document is for contributors to tikz-editor.

## Architecture

The core library uses a layered pipeline:

1. **Parser** (`packages/core/src/parser`) — Parses TikZ into a lossless AST with diagnostics
2. **Semantic Evaluator** (`packages/core/src/semantic`) — Resolves styles, transforms, coordinates, and path semantics into a scene graph
3. **SVG Backend** (`packages/core/src/svg`) — Emits pure SVG from scene elements
4. **Render API** (`packages/core/src/render`) — End-to-end source → SVG orchestration

## Apps

- **Web app** (`apps/web`) — Vite + React
- **Desktop app** (`apps/desktop`) — Tauri v2

## Scripts

Run `npm run` to list common development tasks and CI checks. Keep the root
scripts focused on those workflows. For a one-off experiment, run the tool
directly and record any flags or seeds worth reproducing in the relevant
design note. Use `npm run -w apps/web` to list web-specific tasks.

`npm run lint:ci` checks production code, tests and unused exports. The last
step runs Knip. Its settings in `package.json` identify standalone scripts as
entry points so their imports count even without npm aliases. Knip flags unused
value exports and ignores exports used inside their own file. Run that check
alone with `npm run lint:dead-code`.

```bash
# Type checking
npm run typecheck

# Run all tests, optionally with coverage
npm test
npm test -- --coverage

# Capability matrix tests only
npm run test:capabilities

# PGF corpus regression tests
npm run test:corpus

# Web e2e tests (Playwright)
npm run test:e2e

# Web e2e tests in Firefox or WebKit
npm run -w apps/web test:e2e:firefox
npm run -w apps/web test:e2e:webkit
npm run -w apps/web test:e2e:all-browsers

# Desktop e2e tests
npm run test:desktop:e2e

# Build core package
npm run build

# Build web app
npm run -w apps/web build
```

### Renderer Comparison Scripts

Compare our renderer against TeX reference output:

```bash
# Single snippet
npm run compare:renderers -- --input path/to/snippet.tex

# PGF manual snippets (generates side-by-side gallery)
npm run compare:pgf-docs -- --source-file pgfmanual-en-tikz-paths.tex
```

Outputs go to `artifacts/renderer-compare/`.

For interactive paragraph comparisons, run `npm run build && node scripts/tex-paragraph-lab/server.mjs`.
The [TeX Paragraph Lab](scripts/tex-paragraph-lab/README.md) shows the editor
and LuaLaTeX output side by side.

See the [TeX fuzzing notes](design/tex-text-adversarial-fuzzing.md) and
[Beamer corpus guide](scripts/README-beamer-corpus.md) for targeted comparisons.

## Capability Matrix

Capabilities are tracked in:
- `packages/core/src/capabilities/feature-ids.ts`
- `packages/core/src/capabilities/matrix.ts`
- `packages/core/src/capabilities/registries.ts`

CI enforces capability drift via `test/capabilities.spec.ts`.

## Corpus

`pgf-docs/` and `pgf-src/` are optional, gitignored local reference directories; they are not included in a checkout. `pgf-docs/` contains PGF manual sources used for corpus tests and renderer comparisons, while `pgf-src/` contains PGF implementation sources. The corpus regression test is skipped when `pgf-docs/` is absent.

## Profiling

Performance profiling is organized under `apps/web/profiling/` and exposed through scripts instead of ad hoc Playwright commands.

Run from the repo root:

```bash
npm run -w apps/web profile
npm run -w apps/web profile -- --scenario paper-drag
npm run -w apps/web profile -- --category canvas-edit
```

Run from `apps/web/` if you want the app-local entrypoint instead:

```bash
npm run profile
npm run profile -- --scenario scope-edit
npm run profile -- --category paper
```

Supported scenario ids:

- `actions`
- `basic-drag`
- `paper-selection`
- `paper-drag`
- `paper-color`
- `scope-edit`
- `dense-path-edit`
- `path-tool`

Supported categories:

- `actions`
- `basic-drag`
- `paper`
- `canvas-edit`

Artifacts are written to `apps/web/profiling/traces/`:

- `<scenario-id>-<variant-id>.cpuprofile`
- `<scenario-id>-report.json`

Set `TIKZ_PROFILE_VERBOSE=1` for verbose scenario logging.

Analyze or compare profiles:

```bash
node scripts/analyze-cpuprofile.mjs apps/web/profiling/traces/paper-drag-visible.cpuprofile \
  --dist apps/web/dist
node scripts/analyze-cpuprofile.mjs compare \
  apps/web/profiling/traces/paper-drag-visible.cpuprofile \
  apps/web/profiling/traces/paper-drag-hidden-both-panels.cpuprofile --dist apps/web/dist \
  --app-only
node scripts/analyze-cpuprofile.mjs compare-report \
  apps/web/profiling/traces/paper-drag-report.json \
  apps/web/profiling/traces/scope-edit-report.json
```
