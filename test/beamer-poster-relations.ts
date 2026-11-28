// Metamorphic relations over generated posters (design/beamerposter-fuzzing.md):
// each pair of documents must render the same scene. Shared by the relation
// spec and its mutation spec, which renders with sabotaged modules.
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";
import { generatePosterPlans, materializePosterPlan, type PosterMaterializeOptions, type PosterPlan } from "../scripts/lib/beamer-fuzz-poster.mjs";
import { createTexFuzzGraphicsResolver } from "../packages/tex-fuzz/src/graphics.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/fonts/computer-modern.js";
import { createBeamerProjectFiles } from "../packages/core/src/beamer/project-files.js";
import type { prepareBeamerDocument as PrepareBeamerDocument } from "../packages/core/src/beamer/index.js";

export type PrepareBeamer = typeof PrepareBeamerDocument;
export type PosterDocument = { source: string; files: Record<string, string> };

export type PosterRelation = {
  name: string;
  /** The two documents that must render alike, or null when the plan has nothing to vary. */
  pair(plan: PosterPlan): [PosterDocument, PosterDocument] | null;
};

const doc = (plan: PosterPlan, options: PosterMaterializeOptions = {}): PosterDocument => {
  const { source, files } = materializePosterPlan(plan, options);
  return { source, files };
};

export const POSTER_RELATIONS: readonly PosterRelation[] = [
  {
    // A local theme file's text pasted at its \usetheme renders like the file.
    name: "inline theme",
    pair: plan => plan.local ? [doc(plan), doc(plan, { inlineTheme: true })] : null,
  },
  {
    // \mode<article>{…} with conflicting declarations, and \mode<presentation>
    // around a theme's declarations, change nothing.
    name: "mode noise",
    pair: plan => [doc(plan, { modes: false }),
      doc({ ...plan, mainModeNoise: true, local: plan.local && { ...plan.local, modes: true } })],
  },
  {
    // A block moved into an \input file renders the same; only its read-only marking differs.
    name: "split input",
    pair: plan => [doc(plan, { splitInput: false }), doc({ ...plan, inputBlock: plan.inputBlock ?? plan.index % 2 })],
  },
  {
    // size=a0 and size=custom with A0's width and height give the same page.
    name: "named and custom size",
    pair: plan => {
      const a0 = { ...plan, size: "a0", custom: null };
      return [doc(a0), doc(a0, { customSize: true })];
    },
  },
  {
    // An alertblock (exampleblock) drawn by the normal block's template text
    // set for its own family renders like a block, apart from colour.
    name: "block family relabel",
    pair: plan => {
      if (!plan.local) return null;
      const style = plan.local.blockTemplates.block ?? "rule";
      const [kind, family] = plan.index % 2 === 0 ? ["alertblock", "alerted"] as const : ["exampleblock", "example"] as const;
      return [doc(plan, { blockTemplates: { block: style }, blockKind: "block" }),
        doc(plan, { blockTemplates: { [family]: style }, blockKind: kind })];
    },
  },
];

const r = (value: number) => Math.round(value * 100) / 100;

/**
 * What a relation compares: page size, text lines with their position and
 * fonts, rectangles (backgrounds, rules, images), embedded pictures. Source
 * spans, element ids, colours and diagnostics are left out: the relations
 * move text between files and change colours by design.
 */
export async function posterSceneSummary(prepare: PrepareBeamer, document: PosterDocument, key: string): Promise<string> {
  const projectFiles = createBeamerProjectFiles(new Map(Object.entries(document.files)), key);
  const render = await prepare(document.source, { projectFiles }).renderFrame({ frameIndex: 0, graphicsResolver: createTexFuzzGraphicsResolver(document.source) });
  const trace = buildNativeBeamerPageTrace(render, computerModernTexMetricProvider);
  const rect = (bounds: { x: number; y: number; width: number; height: number }) => [r(bounds.x), r(bounds.y), r(bounds.width), r(bounds.height)].join(",");
  const lines = trace.lines.map(line => `${line.role} ${r(line.x)},${r(line.baselineY)} [${[...new Set(line.glyphs.map(glyph => `${glyph.fontName}@${r(glyph.fontSize)}`))].join(" ")}] ${line.text}`);
  const rectangles = trace.rectangles.map(item => `${item.role} ${rect(item)}`).sort();
  const pictures = trace.untracedRegions.map(region => `picture ${rect(region.bounds)}`).sort();
  const images = (render.svg.svg.match(/<image\b/gu) ?? []).length;
  return [`page ${rect(trace.page)} images ${images} steps ${render.layout.stepCount}`, ...lines, ...rectangles, ...pictures].join("\n");
}

export type RelationViolation = { relation: string; plan: PosterPlan; left: PosterDocument; right: PosterDocument; difference: string };

/** First differing line of two summaries, with its neighbours, for the report. */
function firstDifference(left: string, right: string): string {
  const a = left.split("\n"), b = right.split("\n");
  const index = a.findIndex((line, i) => line !== b[i]);
  const at = index < 0 ? a.length : index;
  return `line ${at}: ${a[at] ?? "(none)"}  ≠  ${b[at] ?? "(none)"} (${a.length} vs ${b.length} lines)`;
}

/**
 * Check every relation on `cases` seeded plans; returns the violations.
 * `relations` limits the check (the mutation spec runs only the one meant to catch a sabotage).
 */
export async function checkPosterRelations(prepare: PrepareBeamer, { seed, cases, relations = POSTER_RELATIONS }:
  { seed: number; cases: number; relations?: readonly PosterRelation[] }): Promise<{ violations: RelationViolation[]; checked: Record<string, number> }> {
  const violations: RelationViolation[] = [];
  const checked: Record<string, number> = {};
  const summaries = new Map<string, Promise<string>>();
  const summary = (document: PosterDocument) => {
    const key = JSON.stringify(document);
    if (!summaries.has(key)) summaries.set(key, posterSceneSummary(prepare, document, String(summaries.size)));
    return summaries.get(key)!;
  };
  for (const plan of generatePosterPlans({ seed, cases })) {
    for (const relation of relations) {
      const pair = relation.pair(plan);
      if (!pair) continue;
      checked[relation.name] = (checked[relation.name] ?? 0) + 1;
      const [left, right] = await Promise.all(pair.map(summary));
      if (left !== right) violations.push({ relation: relation.name, plan, left: pair[0], right: pair[1], difference: firstDifference(left, right) });
    }
  }
  return { violations, checked };
}
