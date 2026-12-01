import type { KnuthPlassLayoutMode } from "../../knuth-plass/index.js";
import { roundTexPt, texFontSizePt } from "../fonts/units.js";
import type { ParagraphLayoutReport } from "../../knuth-plass/paragraph/report.js";
import type {
  GreedyLine,
  ParagraphRun,
} from "../../knuth-plass/paragraph/types.js";
import type {
  ResolvedTexFont,
  ShapedTexTextRun,
  TexMetricProvider,
} from "../fonts/types.js";
import type { TexParagraphAlignment } from "../ir.js";
import type { TexLayoutLabel } from "../layout-inline-items.js";
import { buildTexParagraphReport } from "../paragraph-report.js";
import {
  combineTexBrokenLayoutParagraphs,
  type TexBrokenLayoutParagraph,
} from "./combined-paragraph-breaks.js";
import type {
  TexLayoutReport,
  TexVListParagraphBoxMeasurement,
  TexVListParagraphHorizontalLayout,
  TexVListParagraphLineAssignment,
  TexVListDocument,
  TexVListLayout,
  TexVListLayoutOptions,
} from "./types.js";
import { collectTexGraphicsPlacements } from "./graphics-placements.js";
import {
  computeTexVListNaturalTotalHeight,
  layoutTexVListItems,
  metricsForRootBox,
  offsetPositionedTexVListItems,
  texVListBaselineY,
  texVListGlueSetForTargetHeight,
  texVListRootVerticalOffset,
  texVListUnboxedParagraphPaths,
  type TexVListGlueSet,
} from "./layout.js";
import {
  texLength,
  texVListX,
  texVListY,
  type TexLength,
} from "../coordinates.js";
import {
  createMeasuredParagraphVListMeasurer,
  createTexVListParagraphHorizontalLayoutsFromLineBoxes,
  texVListParagraphMeasurementFromHorizontalLayout,
  texVListParagraphMeasurementMap,
  validateTexVListParagraphMeasurements,
} from "./paragraph-measurement.js";
import {
  resolveDisplayMathVerticalGlueInVList,
} from "./spacing.js";
import { texVListBoxLayoutReport } from "./box-report.js";
import {
  assertAllReportLinesPlaced,
  texVListLinePlacements,
  texVListParagraphPlacements,
} from "./placements.js";
import { texVListPathKey } from "./paths.js";
import { texVListParagraphEntries } from "./traversal.js";
import {
  attachedTexBoxLineX,
  collectAttachedTexBoxes,
  findAttachedTexVBox,
  placeAttachedTexBoxes,
  shiftTexReportLines,
  texLineBoxesWithAttachedBoxes,
  texVListWithoutUnplacedAttachedBoxes,
  type TexAttachedBoxPlacement,
} from "./attached-boxes.js";

export interface TexVListMeasuredParagraphLayoutOptions extends TexVListLayoutOptions {
  readonly lineHeight: TexLength;
  readonly firstLineIndex?: number;
  readonly firstLineAscent?: TexLength;
  readonly paragraphMeasurements: readonly TexVListParagraphBoxMeasurement[];
  /** Boxes set at the end of a paragraph's last line, by quote source offset. */
  readonly attachedBoxes?: ReadonlyMap<number, TexAttachedBoxPlacement>;
  /**
   * Measures the paragraphs again once the list's glue is set, so that their
   * horizontal-mode `\vspace` glue (TeX's `\vadjust`) stretches and shrinks
   * with the list. Only paragraphs whose path is listed take the setting.
   */
  readonly remeasureParagraphs?: (
    glueSet: TexVListGlueSet,
    unboxedPaths: ReadonlySet<string>
  ) => readonly TexVListParagraphBoxMeasurement[];
  readonly reports?: readonly (TexLayoutReport | ParagraphLayoutReport<"layout">)[];
  readonly errors?: readonly string[];
}

export interface TexVListHorizontalParagraphLayoutOptions extends TexVListLayoutOptions {
  readonly lineHeight: TexLength;
  readonly firstLineIndex?: number;
  readonly firstLineAscent?: TexLength;
  readonly paragraphLayouts: readonly TexVListParagraphHorizontalLayout[];
  readonly attachedBoxes?: ReadonlyMap<number, TexAttachedBoxPlacement>;
  readonly reports?: readonly (TexLayoutReport | ParagraphLayoutReport<"layout">)[];
  readonly errors?: readonly string[];
}

export interface TexVListParagraphReportAssemblyResult {
  readonly report: ParagraphLayoutReport<"layout">;
  readonly layout: TexVListLayout<"layout">;
}

export interface TexVListCombinedParagraphReportInput {
  readonly runs: readonly ParagraphRun[];
  readonly lines: readonly GreedyLine[];
  readonly shapedRuns: ReadonlyMap<number, ShapedTexTextRun>;
  readonly runWidths: ReadonlyMap<number, TexLength>;
  readonly lineLabels: ReadonlyMap<number, {
    readonly label: TexLayoutLabel;
    readonly lineRunIndex: number;
  }>;
  readonly paragraphLineSpans: readonly {
    readonly blockIndex: number;
    readonly vlistPath: readonly number[];
    readonly lineIndices: readonly number[];
  }[];
  readonly errors: readonly string[];
  readonly linebreakingMode: "feasible" | "overfull";
}

export interface TexVListCombinedParagraphReportAssemblyOptions extends TexVListLayoutOptions {
  readonly paragraphId: string;
  readonly alignment: TexParagraphAlignment;
  readonly layoutMode: KnuthPlassLayoutMode;
  readonly font: ResolvedTexFont;
  readonly metricProvider: TexMetricProvider;
  readonly combined: TexVListCombinedParagraphReportInput;
  readonly baselineSkip?: TexLength;
}

export interface TexVListBrokenParagraphReportAssemblyOptions extends TexVListLayoutOptions {
  readonly paragraphId: string;
  readonly alignment: TexParagraphAlignment;
  readonly layoutMode: KnuthPlassLayoutMode;
  readonly font: ResolvedTexFont;
  readonly metricProvider: TexMetricProvider;
  readonly entries: readonly TexBrokenLayoutParagraph[];
  readonly initialErrors?: readonly string[];
  readonly baselineSkip?: TexLength;
}

export interface TexVListBrokenParagraphReportLaidOutResult extends TexVListParagraphReportAssemblyResult {
  readonly status: "laid-out";
  readonly combined: TexVListCombinedParagraphReportInput;
}

export interface TexVListBrokenParagraphReportEmptyResult {
  readonly status: "empty";
  readonly combined: TexVListCombinedParagraphReportInput;
}

export type TexVListBrokenParagraphReportAssemblyResult =
  | TexVListBrokenParagraphReportLaidOutResult
  | TexVListBrokenParagraphReportEmptyResult;

const LATEX_NORMAL_BASELINESKIP_EM = 1.2;
const LATEX_NORMAL_STRUT_HEIGHT_EM = 0.85;

export function layoutTexVListFromBrokenParagraphs(
  document: TexVListDocument,
  options: TexVListBrokenParagraphReportAssemblyOptions
): TexVListBrokenParagraphReportAssemblyResult {
  const combined = combineTexBrokenLayoutParagraphs({
    entries: options.entries,
    ...(options.initialErrors !== undefined ? { initialErrors: options.initialErrors } : {}),
  });
  if ((combined.runs.length === 0 || combined.lines.length === 0) &&
      (document.items.length === 0 || texVListParagraphEntries(document.items).length > 0)) {
    return {
      status: "empty",
      combined,
    };
  }
  return {
    status: "laid-out",
    ...layoutTexVListFromCombinedParagraphReport(document, {
      width: options.width,
      ...(options.height !== undefined ? { height: options.height } : {}),
      ...(options.verticalAlign !== undefined ? { verticalAlign: options.verticalAlign } : {}),
      paragraphId: options.paragraphId,
      alignment: options.alignment,
      layoutMode: options.layoutMode,
      font: options.font,
      metricProvider: options.metricProvider,
      combined,
      ...(options.baselineSkip !== undefined ? { baselineSkip: options.baselineSkip } : {}),
      ...(options.initialPreviousDepth !== undefined ? { initialPreviousDepth: options.initialPreviousDepth } : {}),
      ...(options.displayMathProfile !== undefined ? { displayMathProfile: options.displayMathProfile } : {}),
    }),
    combined,
  };
}

export function layoutTexVListFromCombinedParagraphReport(
  document: TexVListDocument,
  options: TexVListCombinedParagraphReportAssemblyOptions
): TexVListParagraphReportAssemblyResult {
  const paragraphLineAssignments = texVListParagraphLineAssignmentsFromSpans(
    options.combined.paragraphLineSpans
  );
  const preDisplayFonts = new Map(texVListParagraphEntries(document.items).map(({ item }) => [item.blockIndex, item.paragraph.preDisplayFontSizePt]));
  const preDisplayFontSizes = new Map(options.combined.paragraphLineSpans.flatMap(span => {
    const size = preDisplayFonts.get(span.blockIndex), line = span.lineIndices.at(-1);
    return size !== undefined && line !== undefined ? [[line, size] as const] : [];
  }));
  const builtReport = buildTexParagraphReport({
    preDisplayFontSizes,
    paragraphId: options.paragraphId,
    width: options.width,
    alignment: options.alignment,
    runs: options.combined.runs,
    lines: options.combined.lines,
    shapedRuns: options.combined.shapedRuns,
    runWidths: options.combined.runWidths,
    lineLabels: options.combined.lineLabels,
    linebreakingMode: options.combined.linebreakingMode,
    layoutMode: options.layoutMode,
    font: options.font,
    metricProvider: options.metricProvider,
    errors: options.combined.errors,
  });
  const lineHeight =
    options.baselineSkip ?? texLatexNormalParagraphLineHeight(options.font);
  const baselineSkips = new Map(texVListParagraphEntries(document.items).flatMap(({ item }) =>
    item.paragraph.baselineSkip != null ? [[item.blockIndex, item.paragraph.baselineSkip] as const] : []));
  let horizontalLayout = createTexVListParagraphHorizontalLayoutsFromLineBoxes({
    report: builtReport.report,
    lineBoxes: builtReport.lineBoxes,
    paragraphLineAssignments,
    lineHeight,
    baselineSkips,
  });
  const attachedBoxes = texAttachedBoxPlacements(document, horizontalLayout, builtReport.report, paragraphLineAssignments, {
    lineHeight, width: options.width,
    ...(options.initialPreviousDepth !== undefined ? { initialPreviousDepth: options.initialPreviousDepth } : {}),
    ...(options.displayMathProfile !== undefined ? { displayMathProfile: options.displayMathProfile } : {}),
  });
  if (attachedBoxes.size > 0) {
    horizontalLayout = createTexVListParagraphHorizontalLayoutsFromLineBoxes({
      report: texReportWithAttachedBoxes(builtReport.report, attachedBoxes),
      lineBoxes: texLineBoxesWithAttachedBoxes(builtReport.lineBoxes, attachedBoxes),
      paragraphLineAssignments,
      lineHeight,
      baselineSkips,
    });
  }
  const firstLineIndex = horizontalLayout.report.lines[0]?.lineIndex;
  const layout = layoutTexVListFromHorizontalParagraphs(texVListWithoutUnplacedAttachedBoxes(document, attachedBoxes), {
    ...(attachedBoxes.size > 0 ? { attachedBoxes } : {}),
    width: options.width,
    ...(options.height !== undefined ? { height: options.height } : {}),
    ...(options.verticalAlign !== undefined ? { verticalAlign: options.verticalAlign } : {}),
    paragraphAlignment: options.alignment,
    lineHeight,
    ...(options.initialPreviousDepth !== undefined ? { initialPreviousDepth: options.initialPreviousDepth } : {}),
    ...(options.displayMathProfile !== undefined ? { displayMathProfile: options.displayMathProfile } : {}),
    ...(firstLineIndex !== undefined ? { firstLineIndex } : {}),
    firstLineAscent: texLatexNormalFirstLineAscent(
      horizontalLayout.report,
      options.font
    ),
    paragraphLayouts: horizontalLayout.paragraphLayouts,
    reports: [horizontalLayout.report],
    errors: horizontalLayout.report.errors,
  });
  assertAllReportLinesPlaced(horizontalLayout.report.lines, layout.linePlacements);
  return {
    report: horizontalLayout.report,
    layout,
  };
}

/**
 * Where each attached box goes (attached-boxes.ts): the last line of the
 * paragraph before it, after the empty box its line breaking placed, and how
 * high the box is, laid out from the paragraphs' first measurements.
 */
function texAttachedBoxPlacements(
  document: TexVListDocument,
  horizontalLayout: ReturnType<typeof createTexVListParagraphHorizontalLayoutsFromLineBoxes>,
  report: ParagraphLayoutReport<"layout">,
  assignments: readonly TexVListParagraphLineAssignment[],
  options: {
    readonly lineHeight: TexLength;
    readonly width: TexLength;
    readonly initialPreviousDepth?: TexLength;
    readonly displayMathProfile?: TexVListMeasuredParagraphLayoutOptions["displayMathProfile"];
  }
): ReadonlyMap<number, TexAttachedBoxPlacement> {
  const attached = collectAttachedTexBoxes(document.items);
  const placements = new Map<number, TexAttachedBoxPlacement>();
  if (attached.length === 0 || !Number.isFinite(options.width)) return placements;
  const measurements = texVListParagraphMeasurementMap(horizontalLayout.paragraphLayouts.map(paragraph =>
    texVListParagraphMeasurementFromHorizontalLayout(paragraph)));
  const resolved = resolveDisplayMathVerticalGlueInVList(document, measurements, {
    lineHeight: options.lineHeight,
    ...(options.initialPreviousDepth !== undefined ? { initialPreviousDepth: options.initialPreviousDepth } : {}),
    ...(options.displayMathProfile !== undefined ? { displayMathProfile: options.displayMathProfile } : {}),
  });
  const measurer = createMeasuredParagraphVListMeasurer(measurements);
  for (const box of attached) {
    const vbox = findAttachedTexVBox(resolved.items, box.sourceStart);
    const lineIndex = assignments.find(assignment => assignment.blockIndex === box.hostBlockIndex)?.lineIndices.at(-1);
    const line = report.lines.find(candidate => candidate.lineIndex === lineIndex);
    if (!vbox || lineIndex === undefined || !line) continue;
    const metrics = layoutTexVListItems([vbox], measurer, null, texVListY(0)).positioned[0]?.metrics;
    if (!metrics) continue;
    const boxX = attachedTexBoxLineX(line, box.sourceStart, options.width);
    // Text straight after the box: its first line (an empty box of the box's
    // width, then that text) goes onto the box's line, from the box's left edge.
    const continuationLineIndex = assignments.find(assignment => assignment.blockIndex === box.continuationBlockIndex)?.lineIndices[0];
    const continuationLine = report.lines.find(candidate => candidate.lineIndex === continuationLineIndex);
    const continuation = box.continuationBlockIndex !== undefined && continuationLineIndex !== undefined && continuationLine
      ? { blockIndex: box.continuationBlockIndex, lineIndex: continuationLineIndex,
        dx: texLength(roundTexPt(boxX - attachedTexBoxLineX(continuationLine, box.sourceStart, options.width))) }
      : undefined;
    placements.set(box.sourceStart, {
      hostBlockIndex: box.hostBlockIndex,
      lineIndex,
      ...(continuation ? { continuation } : {}),
      dx: texLength(roundTexPt(boxX - box.originX)),
      totalHeight: texLength(metrics.height + metrics.depth),
      lineIndices: assignments.filter(assignment => box.blockIndices.includes(assignment.blockIndex)).flatMap(assignment => assignment.lineIndices),
    });
  }
  return placements;
}

/**
 * The line holding an attached box rises to the box's height, as its line
 * box does; the box's own lines move with it.
 */
function texReportWithAttachedBoxes(
  report: ParagraphLayoutReport<"layout">,
  placements: ReadonlyMap<number, TexAttachedBoxPlacement>
): ParagraphLayoutReport<"layout"> {
  const heights = new Map<number, number>();
  const shifts = new Map<number, number>();
  for (const placement of placements.values()) {
    heights.set(placement.lineIndex, Math.max(heights.get(placement.lineIndex) ?? 0, placement.totalHeight));
    for (const lineIndex of placement.lineIndices) shifts.set(lineIndex, (shifts.get(lineIndex) ?? 0) + placement.dx);
    if (placement.continuation) shifts.set(placement.continuation.lineIndex, (shifts.get(placement.continuation.lineIndex) ?? 0) + placement.continuation.dx);
  }
  return {
    ...report,
    lines: shiftTexReportLines(report.lines, shifts).map(line => {
      const height = heights.get(line.lineIndex);
      return height === undefined || height <= line.ascent ? line : { ...line, ascent: texLength(height) };
    }),
  };
}

function texVListParagraphLineAssignmentsFromSpans(
  spans: TexVListCombinedParagraphReportInput["paragraphLineSpans"]
): readonly TexVListParagraphLineAssignment[] {
  return spans.map((span) => ({
    blockIndex: span.blockIndex,
    vlistPath: [...span.vlistPath],
    lineIndices: [...span.lineIndices],
  }));
}

function texLatexNormalParagraphLineHeight(font: ResolvedTexFont): TexLength {
  return texLength(texFontSizePt(font) * LATEX_NORMAL_BASELINESKIP_EM);
}

function texLatexNormalFirstLineAscent(
  report: ParagraphLayoutReport<"layout">,
  font: ResolvedTexFont
): TexLength {
  return texLength(Math.max(
    texFontSizePt(font) * LATEX_NORMAL_STRUT_HEIGHT_EM,
    ...report.lines.map((line) => Number(line.ascent) || 0)
  ));
}

export function layoutTexVListFromHorizontalParagraphs(
  document: TexVListDocument,
  options: TexVListHorizontalParagraphLayoutOptions
): TexVListLayout<"layout"> {
  const paragraphsByPath = new Map(
    texVListParagraphEntries(document.items).map((entry) => [
      texVListPathKey(entry.path),
      entry.item.paragraph,
    ])
  );
  const measure = (glueSet: TexVListGlueSet | null, unboxedPaths?: ReadonlySet<string>) =>
    options.paragraphLayouts.map((paragraph) => {
      const key = texVListPathKey(paragraph.vlistPath);
      const input = paragraphsByPath.get(key);
      const measurement = texVListParagraphMeasurementFromHorizontalLayout(
        paragraph,
        input?.verticalAdjustments,
        unboxedPaths?.has(key) ? glueSet : null
      );
      const trivlist = input?.scopePath?.filter(role => role.kind === "trivlist").at(-1);
      const alignment = input?.alignment ?? (trivlist?.kind === "trivlist" ? trivlist.alignment : undefined);
      // LaTeX alignment declarations stretch infinite glue before the line,
      // even for a single glyph or an empty label box. TeX records maxdimen
      // pre_display_size, selecting the normal above-display skip.
      const hasLeadingInfiniteGlue = (trivlist !== undefined || input?.alignmentProfile === "latex-declaration") &&
        (alignment === "center" || alignment === "ragged-left");
      return hasLeadingInfiniteGlue
        ? { ...measurement, lastLinePreDisplaySize: texLength(Number.POSITIVE_INFINITY) } : measurement;
    });
  return layoutTexVListFromMeasuredParagraphs(document, {
    ...options,
    paragraphMeasurements: measure(null),
    remeasureParagraphs: measure,
  });
}

export function layoutTexVListFromMeasuredParagraphs(
  document: TexVListDocument,
  options: TexVListMeasuredParagraphLayoutOptions
): TexVListLayout<"layout"> {
  validateTexVListParagraphMeasurements(document, options.paragraphMeasurements);
  let paragraphMeasurements = texVListParagraphMeasurementMap(options.paragraphMeasurements);
  const resolvedDocument = resolveDisplayMathVerticalGlueInVList(
    document,
    paragraphMeasurements,
    {
      lineHeight: options.lineHeight,
      ...(options.initialPreviousDepth !== undefined ? { initialPreviousDepth: options.initialPreviousDepth } : {}),
      ...(options.displayMathProfile !== undefined ? { displayMathProfile: options.displayMathProfile } : {}),
    }
  );
  let measurer = createMeasuredParagraphVListMeasurer(paragraphMeasurements);
  const naturalTotalHeight = computeTexVListNaturalTotalHeight(
    resolvedDocument.items,
    measurer
  );
  const glueSet = texVListGlueSetForTargetHeight(
    resolvedDocument.items,
    naturalTotalHeight,
    options.height,
    { paragraphAdjustments: options.remeasureParagraphs !== undefined }
  );
  if (glueSet && options.remeasureParagraphs) {
    const unboxedPaths = new Set(texVListUnboxedParagraphPaths(document.items).map(texVListPathKey));
    const adjusted = options.remeasureParagraphs(glueSet, unboxedPaths);
    validateTexVListParagraphMeasurements(document, adjusted);
    paragraphMeasurements = texVListParagraphMeasurementMap(adjusted);
    measurer = createMeasuredParagraphVListMeasurer(paragraphMeasurements);
  }
  const laidOut = layoutTexVListItems(
    resolvedDocument.items,
    measurer,
    glueSet,
    texVListY(0),
    [],
    texVListX(0),
    {
      inlineScopeWidth: options.width,
      ...(options.paragraphAlignment
        ? { paragraphAlignment: options.paragraphAlignment }
        : {}),
    }
  );

  const placedItems = options.attachedBoxes
    ? placeAttachedTexBoxes(laidOut.positioned, options.attachedBoxes,
      new Map([...paragraphMeasurements.values()].map(measurement => [measurement.blockIndex, measurement])))
    : laidOut.positioned;
  const naturalLaidOutHeight = texLength(laidOut.cursor);
  const totalHeight = Number.isFinite(options.height) && options.height !== undefined
    ? texLength(Math.max(options.height, naturalLaidOutHeight))
    : naturalLaidOutHeight;
  const rootOffset = texVListRootVerticalOffset(
    naturalLaidOutHeight,
    totalHeight,
    options.verticalAlign
  );
  const shiftedItems = offsetPositionedTexVListItems(placedItems, rootOffset);
  const linePlacements = texVListLinePlacements(
    shiftedItems,
    paragraphMeasurements,
    options.lineHeight
  );
  const paragraphReports = (options.reports ?? []).filter(
    (report): report is ParagraphLayoutReport<"layout"> =>
      "paragraphId" in report
  );
  const firstLineTop = options.firstLineIndex !== undefined
    ? linePlacements.find((placement) => placement.lineIndex === options.firstLineIndex)?.y ?? null
    : null;
  const shiftedBaselineY = texVListBaselineY(
    firstLineTop,
    options.firstLineAscent ?? texLength(0)
  );
  const metrics = metricsForRootBox(options.width, totalHeight, shiftedBaselineY);
  const baseline = shiftedBaselineY === null ? { kind: "none" } as const : { kind: "explicit", y: shiftedBaselineY } as const;
  return {
    metrics,
    baseline,
    items: shiftedItems,
    boxReport: texVListBoxLayoutReport(shiftedItems, metrics, baseline),
    paragraphPlacements: texVListParagraphPlacements(
      shiftedItems,
      paragraphMeasurements
    ),
    linePlacements,
    graphicsPlacements: collectTexGraphicsPlacements(
      paragraphReports,
      linePlacements
    ),
    reports: options.reports ?? [],
    errors: [...options.errors ?? []],
  };
}
