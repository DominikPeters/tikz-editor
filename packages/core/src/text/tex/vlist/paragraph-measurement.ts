import { parseLength } from "../../../semantic/coords/parse-length.js";
import type { ParagraphLayoutReport } from "../../knuth-plass/paragraph/report.js";
import { roundTexPt } from "../fonts/units.js";
import {
  texLength,
  texVListLocalY,
  texVListLocalX,
  texVListX,
  texVListY,
  type TexLength,
} from "../coordinates.js";
import { texVListAdjustedGlueSize, type TexVListGlueSet, type TexVListItemMeasurer } from "./layout.js";
import { texVListPathKey } from "./paths.js";
import type {
  TexBoxMetrics,
  TexGlueItem,
  TexHorizontalLayout,
  TexLineBox,
  TexParagraphItem,
  TexVListDocument,
  TexVListParagraphBoxMeasurement,
  TexVListParagraphHorizontalLayout,
  TexVListParagraphLineAssignment,
} from "./types.js";
import { texVListParagraphEntries } from "./traversal.js";

const latexNormalLineSkipPt = texLength(1);

export interface TexVListParagraphHorizontalLayouts {
  readonly report: ParagraphLayoutReport<"layout">;
  readonly paragraphLayouts: readonly TexVListParagraphHorizontalLayout[];
}

export function createTexVListParagraphHorizontalLayoutsFromLineBoxes(params: {
  readonly report: ParagraphLayoutReport<"layout">;
  readonly lineBoxes: readonly TexLineBox[];
  readonly paragraphLineAssignments: readonly TexVListParagraphLineAssignment[];
  readonly lineHeight: TexLength;
  readonly baselineSkips?: ReadonlyMap<number, TexLength>;
}): TexVListParagraphHorizontalLayouts {
  const lineBoxByIndex = new Map(params.lineBoxes.map((line) => [line.lineIndex, line]));
  return {
    report: params.report,
    paragraphLayouts: params.paragraphLineAssignments.map((assignment) => {
      // The glue above the first line takes the baselineskip of the
      // paragraph a `\\` (\@centercr) ends after it, when one does.
      const firstLineBox = assignment.lineIndices.map(lineIndex => lineBoxByIndex.get(lineIndex))
        .find(line => line?.paragraphEndBaselineSkip !== undefined);
      const baselineSkip = firstLineBox?.paragraphEndBaselineSkip ?? params.baselineSkips?.get(assignment.blockIndex);
      const firstLine = params.report.lines.find(line => line.lineIndex === assignment.lineIndices[0]);
      return {
      ...(baselineSkip !== undefined ? { baselineSkip } : {}),
      ...(firstLine ? { firstLineXStart: texVListX(Number(firstLine.xStart)) } : {}),
      blockIndex: assignment.blockIndex,
      vlistPath: assignment.vlistPath,
      lineIndices: assignment.lineIndices,
      horizontal: texHorizontalLayoutForParagraphAssignment(
        assignment,
        lineBoxByIndex,
        params.baselineSkips?.get(assignment.blockIndex) ?? params.lineHeight
      ),
    }; }),
  };
}

export function validateTexVListParagraphMeasurements(
  document: TexVListDocument,
  measurements: readonly TexVListParagraphBoxMeasurement[]
): void {
  const paragraphs = texVListParagraphIdentityMap(document);
  const paragraphsByBlockIndex = texVListParagraphBlockIndexMap(document);
  const measuredKeys = new Set<string>();
  const measuredBlockIndices = new Set<number>();
  for (const measurement of measurements) {
    const key = texVListPathKey(measurement.vlistPath);
    if (measuredKeys.has(key)) {
      throw new Error(
        `TeX vlist paragraph measurements contain duplicate path ${key}.`
      );
    }
    const pathParagraph = paragraphs.get(key);
    const paragraph = pathParagraph?.blockIndex === measurement.blockIndex
      ? pathParagraph
      : paragraphsByBlockIndex.get(measurement.blockIndex);
    if (!paragraph && pathParagraph) {
      throw new Error(
        `TeX vlist paragraph measurement path ${key} block identity mismatch: item ${pathParagraph.blockIndex}, measurement ${measurement.blockIndex}.`
      );
    }
    if (!paragraph) {
      throw new Error(
        `TeX vlist paragraph measurement references missing paragraph path ${key}.`
      );
    }
    if (paragraph.blockIndex !== measurement.blockIndex) {
      throw new Error(
        `TeX vlist paragraph measurement path ${key} block identity mismatch: item ${paragraph.blockIndex}, measurement ${measurement.blockIndex}.`
      );
    }
    measuredKeys.add(key);
    measuredBlockIndices.add(measurement.blockIndex);
  }

  for (const [key, paragraph] of paragraphs.entries()) {
    if (!measuredKeys.has(key) && !measuredBlockIndices.has(paragraph.blockIndex)) {
      throw new Error(
        `TeX vlist paragraph measurements are missing paragraph path ${key}.`
      );
    }
  }
}

export function texVListParagraphMeasurementFromHorizontalLayout(
  paragraph: TexVListParagraphHorizontalLayout,
  verticalAdjustments: readonly TexGlueItem[] = [],
  /** The enclosing list's glue setting, which also sets the adjustments. */
  glueSet: TexVListGlueSet | null = null
): TexVListParagraphBoxMeasurement {
  const lines = paragraph.horizontal.lines ?? [];
  const lineIndices = lines.map((line) => line.lineIndex);
  if (!sameLineIndices(paragraph.lineIndices, lineIndices)) {
    throw new Error(`Measured horizontal paragraph block ${paragraph.blockIndex} line ownership changed.`);
  }
  const adjustmentSizeAfterLine = paragraphVerticalAdjustmentSizes(
    lines,
    verticalAdjustments,
    glueSet
  );
  const totalAdjustmentSize = texLength(Array.from(
    adjustmentSizeAfterLine.values()
  ).reduce((total, size) => total + Number(size), 0));
  const standardBottom = texLength(roundTexPt(
    paragraph.horizontal.metrics.height + paragraph.horizontal.metrics.depth
      + totalAdjustmentSize
  ));
  const lastLine = lines.at(-1);
  const ruleLeadingBottom = lastLine
    ? texLength(roundTexPt(
        lastLine.y +
        lastLine.metrics.height +
        lastLine.metrics.depth +
        totalAdjustmentSize
      ))
    : texLength(0);
  let precedingAdjustmentSize = texLength(0);
  return {
    ...(paragraph.baselineSkip !== undefined ? { baselineSkip: paragraph.baselineSkip } : {}),
    ...(paragraph.firstLineXStart !== undefined ? { firstLineXStart: paragraph.firstLineXStart } : {}),
    blockIndex: paragraph.blockIndex,
    vlistPath: paragraph.vlistPath,
    lineIndices,
    lineOffsets: lines.map((line) => {
      const offset = {
        lineIndex: line.lineIndex,
        y: texVListLocalY(roundTexPt(line.y + precedingAdjustmentSize)),
        metrics: line.metrics,
      };
      precedingAdjustmentSize = texLength(
        precedingAdjustmentSize +
        (adjustmentSizeAfterLine.get(line.lineIndex) ?? texLength(0))
      );
      return offset;
    }),
    ...(lastLine?.preDisplaySize !== undefined ? { lastLinePreDisplaySize: lastLine.preDisplaySize } : {}),
    ...(lastLine ? { lastLineMetrics: lastLine.metrics } : {}),
    standardMetrics: paragraphBoxMetrics(
      paragraph.horizontal.metrics.width,
      paragraph.horizontal.metrics.height,
      standardBottom
    ),
    ruleLeadingMetrics: paragraphBoxMetrics(
      paragraph.horizontal.metrics.width,
      paragraph.horizontal.metrics.height,
      ruleLeadingBottom
    ),
    standardAdvance: standardBottom,
    ruleLeadingAdvance: ruleLeadingBottom,
  };
}

/**
 * Locate LaTeX horizontal-mode `\vspace` adjustments after line breaking.
 *
 * The command itself has no horizontal glyph/run. A line whose source span
 * surrounds the command owns it; otherwise the nearest preceding line does,
 * matching the position of TeX's `\vadjust` whatsit in the paragraph list.
 */
function paragraphVerticalAdjustmentSizes(
  lines: readonly TexLineBox[],
  adjustments: readonly TexGlueItem[],
  glueSet: TexVListGlueSet | null
): ReadonlyMap<number, TexLength> {
  const sizes = new Map<number, TexLength>();
  for (const adjustment of adjustments) {
    const sourceOffset = adjustment.sourceSpan?.start;
    if (sourceOffset === undefined || lines.length === 0) {
      continue;
    }
    // A wrapped paragraph's aggregate source span can be retained on more
    // than one line. The adjustment whatsit follows the final line whose
    // material reaches its source offset, so prefer the last such line.
    const containing = [...lines].reverse().find((line) =>
      line.sourceSpan !== undefined &&
      line.sourceSpan.start <= sourceOffset &&
      sourceOffset <= line.sourceSpan.end
    );
    const preceding = [...lines].reverse().find((line) =>
      line.sourceSpan !== undefined &&
      line.sourceSpan.end <= sourceOffset
    );
    const owner = containing ?? preceding ?? lines[0];
    if (!owner) {
      continue;
    }
    sizes.set(
      owner.lineIndex,
      texLength(
        (sizes.get(owner.lineIndex) ?? texLength(0)) +
        texVListAdjustedGlueSize(adjustment, glueSet)
      )
    );
  }
  return sizes;
}

export function texVListParagraphMeasurementMap(
  measurements: readonly TexVListParagraphBoxMeasurement[]
): ReadonlyMap<string, TexVListParagraphBoxMeasurement> {
  const byPath = new Map<string, TexVListParagraphBoxMeasurement>();
  for (const measurement of measurements) {
    const key = texVListPathKey(measurement.vlistPath);
    if (byPath.has(key)) {
      throw new Error(
        `TeX vlist layout received duplicate paragraph measurement for path ${key}.`
      );
    }
    byPath.set(key, measurement);
    const lineIndices = new Set(measurement.lineIndices);
    for (const lineIndex of measurement.lineIndices) {
      if (!measurement.lineOffsets.some((line) => line.lineIndex === lineIndex)) {
        throw new Error(
          `TeX vlist paragraph measurement for block ${measurement.blockIndex} is missing line offset ${lineIndex}.`
        );
      }
    }
    const seenLineOffsets = new Set<number>();
    for (const line of measurement.lineOffsets) {
      if (!lineIndices.has(line.lineIndex)) {
        throw new Error(
          `TeX vlist paragraph measurement for block ${measurement.blockIndex} has stray line offset ${line.lineIndex}.`
        );
      }
      if (seenLineOffsets.has(line.lineIndex)) {
        throw new Error(
          `TeX vlist paragraph measurement for block ${measurement.blockIndex} has duplicate line offset ${line.lineIndex}.`
        );
      }
      seenLineOffsets.add(line.lineIndex);
    }
  }
  return byPath;
}

export function createMeasuredParagraphVListMeasurer(
  paragraphMeasurements: ReadonlyMap<string, TexVListParagraphBoxMeasurement>
): TexVListItemMeasurer {
  const paragraphMeasurementsByBlockIndex = texVListParagraphMeasurementBlockIndexMap(
    paragraphMeasurements
  );
  return (item, cursor, index, items, path) => {
    if (
      item.kind === "hbox" &&
      item.verticalPlacement?.kind === "paragraph-first-line-baseline"
    ) {
      const blockIndex = item.verticalPlacement.blockIndex;
      let nextIndex = index + 1;
      while (nextIndex < items.length) {
        const candidate = items[nextIndex];
        if (candidate?.kind !== "hbox" || candidate.verticalPlacement?.kind !== "paragraph-first-line-baseline" || candidate.verticalPlacement.blockIndex !== blockIndex) break;
        nextIndex++;
      }
      const nextItem = items[nextIndex];
      if (nextItem?.kind !== "paragraph" || nextItem.blockIndex !== blockIndex) {
        throw new Error(
          `TeX paragraph-baseline hbox for block ${blockIndex} is not immediately before its paragraph.`
        );
      }
      const measurement = paragraphMeasurementsByBlockIndex.get(blockIndex);
      const firstLine = measurement?.lineOffsets[0];
      if (!measurement || !firstLine) {
        throw new Error(
          `TeX paragraph-baseline hbox for block ${blockIndex} is missing its first-line measurement.`
        );
      }
      const paragraphBaseline = roundTexPt(
        firstLine.y + (firstLine.metrics?.height ?? measurement.standardMetrics.height)
      );
      return {
        ...(item.x !== undefined ? { x: item.verticalPlacement.paragraphOriginX !== undefined && measurement.firstLineXStart !== undefined
          ? texVListLocalX(roundTexPt(item.x + measurement.firstLineXStart - item.verticalPlacement.paragraphOriginX)) : item.x } : {}),
        y: texVListY(roundTexPt(cursor + paragraphBaseline - item.box.metrics.height)),
        metrics: item.box.metrics,
        advance: item.advance ?? texLength(0),
        cursorAdvance: texLength(0),
      };
    }
    if (item.kind !== "paragraph") {
      return null;
    }
    const key = texVListPathKey(path);
    const pathMeasurement = paragraphMeasurements.get(key);
    const measurement = pathMeasurement?.blockIndex === item.paragraph.blockIndex
      ? pathMeasurement
      : paragraphMeasurementsByBlockIndex.get(item.paragraph.blockIndex);
    if (!measurement) {
      throw new Error(
        `TeX vlist layout is missing paragraph measurement for path ${key}.`
      );
    }
    if (measurement.blockIndex !== item.paragraph.blockIndex) {
      throw new Error(
        `TeX vlist paragraph measurement path ${key} block identity mismatch: item ${item.paragraph.blockIndex}, measurement ${measurement.blockIndex}.`
      );
    }
    if (measurement.lineIndices.length === 0) {
      return null;
    }
    const lastDepth = measurement.lastLineMetrics?.depth ?? measurement.lineOffsets.at(-1)?.metrics?.depth;
    return {
      y: cursor,
      advance: measurement.ruleLeadingAdvance,
      metrics: measurement.ruleLeadingMetrics,
      ...(lastDepth !== undefined ? { lastDepth } : {}),
    };
  };
}

function texVListParagraphMeasurementBlockIndexMap(
  paragraphMeasurements: ReadonlyMap<string, TexVListParagraphBoxMeasurement>
): ReadonlyMap<number, TexVListParagraphBoxMeasurement> {
  const byBlockIndex = new Map<number, TexVListParagraphBoxMeasurement>();
  for (const measurement of paragraphMeasurements.values()) {
    if (!byBlockIndex.has(measurement.blockIndex)) {
      byBlockIndex.set(measurement.blockIndex, measurement);
    }
  }
  return byBlockIndex;
}

function texHorizontalLayoutForParagraphAssignment(
  assignment: TexVListParagraphLineAssignment,
  lineBoxByIndex: ReadonlyMap<number, TexLineBox>,
  lineHeight: TexLength
): TexHorizontalLayout {
  const lines: TexLineBox[] = [];
  let previousLine: TexLineBox | undefined;
  // A `\\` that ends a paragraph (\@centercr) gives the lines up to it that
  // paragraph's baselineskip; the lines after the last one take the block's.
  const lineSkips = new Map<number, TexLength>();
  let segmentSkip = lineHeight;
  for (const lineIndex of [...assignment.lineIndices].reverse()) {
    segmentSkip = lineBoxByIndex.get(lineIndex)?.paragraphEndBaselineSkip ?? segmentSkip;
    lineSkips.set(lineIndex, segmentSkip);
  }
  for (const lineIndex of assignment.lineIndices) {
    const line = lineBoxByIndex.get(lineIndex);
    if (!line) {
      throw new Error(`TeX horizontal paragraph block ${assignment.blockIndex} references missing line ${lineIndex}.`);
    }
    const y = previousLine
      ? texVListLocalY(roundTexPt(
          previousLine.y +
          previousLine.metrics.height +
          previousLine.metrics.depth +
          texParagraphInterlineGlueSize(
            previousLine.metrics.depth,
            line.metrics.height,
            lineSkips.get(lineIndex) ?? lineHeight
          ) +
          texLineLeadingPt(previousLine.lineLeading)
        ))
      : texVListLocalY(0);
    const placedLine = {
      ...line,
      y,
    };
    lines.push(placedLine);
    previousLine = placedLine;
  }
  return {
    metrics: texHorizontalParagraphMetricsFromLineBoxes(lines),
    lines,
    renderItems: [],
  };
}

function texHorizontalParagraphMetricsFromLineBoxes(
  lines: readonly TexLineBox[]
): TexHorizontalLayout["metrics"] {
  const firstLine = lines[0];
  const baselineY = firstLine?.metrics.height ?? texLength(0);
  const lastLine = lines.at(-1);
  const bottom = lastLine
    ? texLength(roundTexPt(lastLine.y + lastLine.metrics.height + lastLine.metrics.depth))
    : texLength(0);
  return paragraphBoxMetrics(
    texLength(Math.max(0, ...lines.map((line) => line.targetWidth))),
    baselineY,
    bottom
  );
}

function texParagraphInterlineGlueSize(
  previousDepth: TexLength,
  nextHeight: TexLength,
  lineHeight: TexLength
): TexLength {
  const baselineGlue = texLength(roundTexPt(lineHeight - previousDepth - nextHeight));
  return baselineGlue < 0 ? latexNormalLineSkipPt : baselineGlue;
}

function paragraphBoxMetrics(
  width: TexLength,
  baselineY: TexLength,
  bottom: TexLength
): TexBoxMetrics {
  return {
    width,
    height: texLength(roundTexPt(Math.max(0, baselineY))),
    depth: texLength(roundTexPt(Math.max(0, bottom - baselineY))),
  };
}

function sameLineIndices(
  left: readonly number[],
  right: readonly number[]
): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function texVListParagraphIdentityMap(
  document: TexVListDocument
): ReadonlyMap<string, TexParagraphItem> {
  const paragraphs = new Map<string, TexParagraphItem>();
  for (const entry of texVListParagraphEntries(document.items)) {
    paragraphs.set(texVListPathKey(entry.path), entry.item);
  }
  return paragraphs;
}

function texVListParagraphBlockIndexMap(
  document: TexVListDocument
): ReadonlyMap<number, TexParagraphItem> {
  const paragraphs = new Map<number, TexParagraphItem>();
  for (const entry of texVListParagraphEntries(document.items)) {
    paragraphs.set(entry.item.blockIndex, entry.item);
  }
  return paragraphs;
}

function texLineLeadingPt(lineLeading: string | undefined): TexLength {
  if (!lineLeading) {
    return texLength(0);
  }
  return texLength(parseLength(lineLeading, "pt") ?? 0);
}
