import { roundTexPt } from "../fonts/units.js";
import { texLineX, texVListX, texVListY, texLength, type TexLength, type TexLineX } from "../coordinates.js";
import type { LineReport } from "../../knuth-plass/paragraph/report.js";
import type {
  PositionedTexVListItem,
  TexLineBox,
  TexVBoxItem,
  TexVListDocument,
  TexVListItem,
  TexVListParagraphBoxMeasurement,
} from "./types.js";

/**
 * Boxes set in the last line of the paragraph before them, as TeX sets a
 * box that text runs straight into (Beamer's `One\begin{quote}`): the
 * paragraph's line breaking takes an empty box of the box's width
 * (TexParagraphItem.trailingBox), the line takes the box's height, and the
 * box is drawn at the end of that line with its bottom on the baseline.
 */
export interface TexAttachedBoxPlacement {
  readonly hostBlockIndex: number;
  readonly lineIndex: number;
  /** How far right of where it stands in the list the box goes: to the placeholder's left edge. */
  readonly dx: TexLength;
  readonly totalHeight: TexLength;
  /** The lines of the box's own paragraphs, which move with it. */
  readonly lineIndices: readonly number[];
  /** The first line of the text straight after the box, moved onto the box's line. */
  readonly continuation?: { readonly blockIndex: number; readonly lineIndex: number; readonly dx: TexLength };
}

export interface TexAttachedBox {
  readonly sourceStart: number;
  readonly hostBlockIndex: number;
  /** Where the box stands in the list: its scope's left edge, as the paragraph before it. */
  readonly originX: number;
  readonly blockIndices: readonly number[];
  /** The paragraph that goes on in the box's line (TexParagraphItem.leadingBox). */
  readonly continuationBlockIndex?: number;
}

export function isAttachedTexVBox(item: TexVListItem): boolean {
  return item.kind === "vbox" && item.material !== undefined && item.role?.kind === "quote" && item.role.attached === true;
}

function containsLeadingBox(items: readonly TexVListItem[]): boolean {
  return items.some(item => item.kind === "paragraph" ? item.leadingBox !== undefined : item.kind === "vbox" && containsLeadingBox(item.items));
}

function containsAttachedTexVBox(items: readonly TexVListItem[]): boolean {
  return items.some(item => item.kind === "vbox" && (isAttachedTexVBox(item) || containsAttachedTexVBox(item.items)));
}

export function collectAttachedTexBoxes(items: readonly TexVListItem[], originX = 0): TexAttachedBox[] {
  const found: TexAttachedBox[] = [];
  items.forEach((item, index) => {
    if (item.kind !== "vbox") return;
    const previous = items[index - 1];
    if (isAttachedTexVBox(item) && item.role?.kind === "quote" && item.role.sourceStart !== undefined &&
      previous?.kind === "paragraph" && previous.trailingBox?.sourceStart === item.role.sourceStart) {
      const next = items[index + 1];
      found.push({ sourceStart: item.role.sourceStart, hostBlockIndex: previous.blockIndex, originX, blockIndices: paragraphBlockIndices(item.items),
        ...(next?.kind === "paragraph" && next.leadingBox?.sourceStart === item.role.sourceStart ? { continuationBlockIndex: next.blockIndex } : {}) });
    }
    // layout.ts: a vbox's items start its left margin in (a quote box is not otherwise offset).
    found.push(...collectAttachedTexBoxes(item.items, originX + Number(item.layout?.leftMarginWidth ?? 0)));
  });
  return found;
}

function paragraphBlockIndices(items: readonly TexVListItem[]): number[] {
  return items.flatMap(item => item.kind === "paragraph" ? [item.blockIndex] : item.kind === "vbox" ? paragraphBlockIndices(item.items) : []);
}

/**
 * The report's lines in a moved box move with it. Their segments are in the
 * root's coordinates, and a line with a list label is drawn at them as they are.
 */
export function shiftTexReportLines(lines: readonly LineReport<"layout">[], shifts: ReadonlyMap<number, number>): LineReport<"layout">[] {
  return lines.map(line => {
    const dx = shifts.get(line.lineIndex);
    if (dx === undefined || dx === 0) return line;
    const at = (x: TexLineX) => texLineX(roundTexPt(x + dx));
    return {
      ...line,
      xStart: at(line.xStart),
      xEnd: at(line.xEnd),
      segments: line.segments.map(segment => ({
        ...segment,
        x: at(segment.x),
        ...(segment.caretStops ? { caretStops: segment.caretStops.map(at) } : {}),
        ...(segment.mathConstructRanges ? { mathConstructRanges: segment.mathConstructRanges.map(range => ({ ...range, xStart: at(range.xStart), xEnd: at(range.xEnd) })) } : {}),
        ...(segment.mathCaretEntries ? { mathCaretEntries: segment.mathCaretEntries.map(entry => ({ ...entry, x: at(entry.x),
          hitBounds: { ...entry.hitBounds, xStart: at(entry.hitBounds.xStart), xEnd: at(entry.hitBounds.xEnd) } })) } : {}),
        ...(segment.mathBreakpoints ? { mathBreakpoints: segment.mathBreakpoints.map(breakpoint => ({ ...breakpoint, x: at(breakpoint.x) })) } : {}),
        ...(segment.graphics ? { graphics: segment.graphics.map(graphic => ({ ...graphic, x: at(graphic.x) })) } : {}),
      })),
    };
  });
}

export function findAttachedTexVBox(items: readonly TexVListItem[], sourceStart: number): TexVBoxItem | undefined {
  for (const item of items) {
    if (item.kind !== "vbox") continue;
    if (isAttachedTexVBox(item) && item.role?.kind === "quote" && item.role.sourceStart === sourceStart) return item;
    const nested = findAttachedTexVBox(item.items, sourceStart);
    if (nested) return nested;
  }
  return undefined;
}

/** The left edge of the empty box the paragraph's line breaking set (paragraph-items.ts). */
export function attachedTexBoxLineX(line: LineReport<"layout">, sourceStart: number, width: TexLength): TexLength {
  const placeholder = line.segments.find(segment => segment.kind === "math" && segment.sourceStartRaw === sourceStart && segment.text === "");
  if (placeholder) return texLength(Number(placeholder.x));
  const end = Math.max(0, ...line.segments.map(segment => Number(segment.x) + Number(segment.width)));
  return texLength(roundTexPt(end - width));
}

/** The line holding the box is as high as the box (its depth is 0). */
export function texLineBoxesWithAttachedBoxes(
  lineBoxes: readonly TexLineBox[],
  placements: ReadonlyMap<number, TexAttachedBoxPlacement>
): readonly TexLineBox[] {
  const heights = new Map<number, number>();
  for (const placement of placements.values()) {
    heights.set(placement.lineIndex, Math.max(heights.get(placement.lineIndex) ?? 0, placement.totalHeight));
  }
  return lineBoxes.map(line => {
    const height = heights.get(line.lineIndex);
    return height === undefined || height <= line.metrics.height ? line
      : { ...line, metrics: { ...line.metrics, height: texLength(height) } };
  });
}

/** Drops `attached` from boxes no paragraph line holds: they start a line of their own. */
export function texVListWithoutUnplacedAttachedBoxes(
  document: TexVListDocument,
  placements: ReadonlyMap<number, TexAttachedBoxPlacement>
): TexVListDocument {
  if (!containsAttachedTexVBox(document.items) && !containsLeadingBox(document.items)) return document;
  const strip = (items: readonly TexVListItem[]): TexVListItem[] => items.map(item => {
    if (item.kind === "paragraph" && item.leadingBox && !placements.get(item.leadingBox.sourceStart)?.continuation) {
      const { leadingBox: _leadingBox, ...paragraph } = item;
      return paragraph;
    }
    if (item.kind !== "vbox") return item;
    const nested = strip(item.items);
    if (isAttachedTexVBox(item) && item.role?.kind === "quote" && (item.role.sourceStart === undefined || !placements.has(item.role.sourceStart))) {
      const { attached: _attached, ...role } = item.role;
      return { ...item, role, items: nested };
    }
    return { ...item, items: nested };
  });
  return { ...document, items: strip(document.items) };
}

/**
 * Moves each attached box (laid out where it stands in the list, taking no
 * room there) to the end of its line: its left edge at the placeholder's,
 * its bottom on the line's baseline.
 */
export function placeAttachedTexBoxes(
  items: readonly PositionedTexVListItem[],
  placements: ReadonlyMap<number, TexAttachedBoxPlacement>,
  measurements: ReadonlyMap<number, TexVListParagraphBoxMeasurement>
): readonly PositionedTexVListItem[] {
  if (placements.size === 0) return items;
  const hosts = new Map<number, PositionedTexVListItem>();
  const visit = (list: readonly PositionedTexVListItem[]): PositionedTexVListItem[] => list.map(positioned => {
    const item = positioned.item;
    if (item.kind === "paragraph") hosts.set(item.paragraph.blockIndex, positioned);
    if (item.kind !== "vbox") return positioned;
    const role = item.role;
    const placement = isAttachedTexVBox(item) && role?.kind === "quote" && role.sourceStart !== undefined ? placements.get(role.sourceStart) : undefined;
    const host = placement ? hosts.get(placement.hostBlockIndex) : undefined;
    const line = placement ? measurements.get(placement.hostBlockIndex)?.lineOffsets.find(offset => offset.lineIndex === placement.lineIndex) : undefined;
    const withChildren = positioned.children ? { ...positioned, children: visit(positioned.children) } : positioned;
    if (!placement || !host || !line?.metrics) return withChildren;
    const baseline = host.y + line.y + line.metrics.height;
    const dx = Number(placement.dx);
    const dy = roundTexPt(baseline - placement.totalHeight - positioned.y);
    return translatePositionedTexVListItem(withChildren, dx, dy);
  });
  return visit(items);
}

function translatePositionedTexVListItem(item: PositionedTexVListItem, dx: number, dy: number): PositionedTexVListItem {
  return {
    ...item,
    x: texVListX(roundTexPt(item.x + dx)),
    y: texVListY(roundTexPt(item.y + dy)),
    ...(item.children ? { children: item.children.map(child => translatePositionedTexVListItem(child, dx, dy)) } : {}),
  };
}
