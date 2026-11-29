/**
 * Runs the editor's axis evaluator over the untracked arXiv axis corpus
 * (artifacts/pgfplots-corpus/axes/<paper>/<n>-axis.tex; never committed)
 * and reports how many axes render without unsupported-key/plot
 * diagnostics, and the unsupported keys/features ranked by distinct paper.
 *
 *   node --import tsx scripts/pgfplots-oracle/corpus-run.mts [corpus-root-or-axes-dir] [out.json] [--out file.json] [--files dir]
 *
 * `--files dir`: extracted e-prints, `dir/<paper>/…`; table files the
 * snippets name are read from there (relative to the snippet's source file),
 * as the app reads them from the document's folder. Without it every file
 * table reports `pgfplots-table-file-unavailable`.
 * `corpus-root` is the directory holding `axes/` (default
 * artifacts/pgfplots-corpus of this checkout; a worktree passes the main
 * checkout's absolute path). Output: `<corpus-root>/editor-run.json` (or
 * `--out`) and a summary on stdout.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { getAxisEvaluations } from "../../packages/core/src/pgfplots/evaluate-axis.js";
import { renderTikzToSvgAsync } from "../../packages/core/src/render/index.js";
import { createTexNodeTextEngine } from "../../packages/core/src/text/tex-node-text-engine.js";
import { corpusFiles, countAxes, unsupportedFeature as feature, walkTex as walk } from "./corpus-common.js";

const root = resolve(import.meta.dirname, "..", "..");
const args = process.argv.slice(2);
const outIndex = args.indexOf("--out");
const outFile = outIndex >= 0 ? args[outIndex + 1] : undefined;
const filesIndex = args.indexOf("--files");
const filesDir = filesIndex >= 0 && args[filesIndex + 1] ? resolve(args[filesIndex + 1] ?? "") : undefined;
const positional = args.filter((arg, index) => !arg.startsWith("--") && (outIndex < 0 || index !== outIndex + 1) && (filesIndex < 0 || index !== filesIndex + 1));
// The first argument is the corpus root (holding axes/) or the axes directory itself; a second one is the output file.
const given = resolve(positional[0] ?? join(root, "artifacts", "pgfplots-corpus"));
const corpusRoot = existsSync(join(given, "axes")) ? given : dirname(given);
const corpus = existsSync(join(given, "axes")) ? join(given, "axes") : given;
const outArgument = outFile ?? positional[1];

const textEngine = await createTexNodeTextEngine();
const files = walk(corpus).sort();
let logSnippets = 0; let logEvaluated = 0; let logClean = 0;
let groupSnippets = 0; let groupEvaluated = 0; let groupClean = 0;
let axes = 0; let clean = 0; let threw = 0; let parsed = 0; let noAxis = 0;
const parseErrorFiles: string[] = [];
const byFeature = new Map<string, Set<string>>();
const occurrences = new Map<string, number>();
const failures: Array<{ file: string; error: string }> = [];
for (const file of files) {
  const paper = file.slice(corpus.length + 1).split("/")[0] ?? file;
  const source = readFileSync(file, "utf8");
  try {
    const result = await renderTikzToSvgAsync(source, { textEngine, parse: { includeContextDefinitions: true }, ...(filesDir ? { graphicsResolver: corpusFiles(filesDir, paper, source) } : {}) });
    parsed += 1;
    const evaluations = getAxisEvaluations(result.semantic.scene);
    const axisCount = countAxes(source);
    axes += axisCount;
    const isGroup = /\\begin\{groupplot\}/u.test(source);
    if (isGroup) { groupSnippets += 1; if (evaluations.length > 0) groupEvaluated += 1; }
    if (evaluations.length === 0) noAxis += 1;
    const isLog = /\\begin\{(?:semilogxaxis|semilogyaxis|loglogaxis)\}|\b[xy]mode\s*=\s*log\b/u.test(source);
    if (isLog) logSnippets += 1;
    // Older evaluators record no mode: an evaluation without one is not a log axis.
    const evaluatedLog = evaluations.some((e) => (e.model.x as { mode?: string }).mode === "log" || (e.model.y as { mode?: string }).mode === "log");
    if (isLog && evaluatedLog) logEvaluated += 1;
    const features = new Set<string>();
    for (const d of result.semantic.diagnostics) {
      const f = feature(d.code, d.message);
      if (f) features.add(f);
    }
    if (result.parse.diagnostics.some((d) => d.severity === "error")) {
      features.add("parse: error");
      parseErrorFiles.push(file.slice(corpus.length + 1));
    }
    for (const f of features) {
      if (!byFeature.has(f)) byFeature.set(f, new Set());
      byFeature.get(f)?.add(paper);
      occurrences.set(f, (occurrences.get(f) ?? 0) + 1);
    }
    if (features.size === 0 && evaluations.length === axisCount) { clean += axisCount; if (isLog && evaluatedLog) logClean += 1; if (isGroup) groupClean += 1; }
  } catch (error) {
    threw += 1;
    failures.push({ file, error: error instanceof Error ? `${error.message}\n${error.stack ?? ""}`.slice(0, 600) : String(error) });
  }
}
const papers = new Set(files.map((f) => f.slice(corpus.length + 1).split("/")[0]));
const ranked = [...byFeature].map(([name, set]) => ({ name, papers: set.size, snippets: occurrences.get(name) ?? 0 })).sort((a, b) => b.papers - a.papers || b.snippets - a.snippets);
const parseErrorPapers = new Set(parseErrorFiles.map((f) => f.split("/")[0]));
const outPath = outArgument ? resolve(outArgument) : join(corpusRoot, "editor-run.json");
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify({ files: files.length, papers: papers.size, axes, clean, threw, parsed, noAxis, parseErrorFiles, logSnippets, logEvaluated, logClean, groupSnippets, groupEvaluated, groupClean, ranked, failures }, null, 2));
console.log(`snippets ${files.length} (papers ${papers.size}), axes ${axes}, rendered without unsupported diagnostics: ${clean}, threw: ${threw}, snippets with no axis evaluated: ${noAxis}`);
console.log(`snippets with parse errors: ${parseErrorFiles.length} (papers ${parseErrorPapers.size})`);
console.log(`log-axis snippets ${logSnippets}: evaluated as log ${logEvaluated}, of which without unsupported diagnostics ${logClean}`);
console.log(`group plot snippets ${groupSnippets}: evaluated ${groupEvaluated}, of which every cell without unsupported diagnostics ${groupClean}`);
for (const row of ranked.slice(0, 40)) console.log(`${String(row.papers).padStart(4)} papers ${String(row.snippets).padStart(4)} snippets  ${row.name}`);
for (const f of failures.slice(0, 5)) console.log("THREW", f.file, f.error);
