import { requireDefined } from "../../../utils/invariants.js";
import { requireArrayValue } from "../../../utils/collections.js";
import {
  getOrBuildTextSegmentCaretStops,
  type LineSegmentReport,
  type ParagraphLayoutReport,
} from '../paragraph/report.js';
import { px, type CoordinateBrand, type Px } from "../../../coords/scalars.js";
import {
  parseSourceSpans,
  type SourceSpan,
  type MathSourceSpan,
  type TextSourceSpan,
} from './sourceParser.js';
import { clientBounds, clientPoint as makeClientPoint } from '../../../coords/points.js';
import type { ClientBounds, ClientPoint } from '../../../coords/points.js';
import { getTexVListLayout } from '../../tex/vlist/registry.js';
import { flattenPositionedTexVListItems } from '../../tex/vlist/traversal.js';
import type {
  PositionedTexVListItem,
  TexBoxMetrics,
  TexHBoxItem,
  TexVBoxRole,
  TexVListBoxReportItem,
  TexVListLayout,
} from '../../tex/vlist/types.js';
import type { TexMathBox } from '../../tex/layout-inline-items.js';
import { scanSimpleTexLineBreak } from '../../tex/ir.js';
import {
  projectTexHBoxXToLine,
  projectTexHBoxYToLine,
  projectTexVListXToLine,
  texHBoxX,
  texHBoxY,
  texLength,
  texLineX,
  texLineY,
  texVListX,
  texVListY,
  type TexHBoxX,
  type TexHBoxY,
  type TexLength,
  type TexLineX,
  type TexLineY,
  type TexVListX,
  type TexVListY,
} from '../../tex/coordinates.js';
import { getParagraphLayoutReport } from '../report-registry.js';
import { clamp } from '../../../utils/math.js';
import {
  sourceOffsetForSpace,
  type SourceCoordinateSpace,
  type SourceOffset,
} from '../../source-coordinates.js';

type CaretSourceCoordinateSpace = Extract<
  SourceCoordinateSpace,
  'layout' | 'document'
>;

// The core package builds without the DOM lib; keep the editor hit-testing
// helpers structurally typed so they remain importable in Node-only builds.
type ClientRectLike = {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
};
type ScreenMatrixLike = {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
};
type SvgOwnerLike = {
  viewBox?: { baseVal?: { width?: number } };
};
type Element = {
  tagName?: string;
  getBoundingClientRect?(): ClientRectLike;
  getScreenCTM?(): ScreenMatrixLike | null;
  viewBox?: SvgOwnerLike['viewBox'];
  ownerSVGElement?: SvgOwnerLike | null;
  querySelector?(selector: string): Element | null;
  querySelectorAll?(selector: string): ArrayLike<Element>;
};
type LineDirectionUnit = Readonly<{ x: number; y: number }>;
type MathBaselineCoord = CoordinateBrand<'KnuthPlassMathBaselineCoord'>;
type LineReportPoint = Readonly<{ x: TexLineX; y: TexLineY }>;
type MathBaselinePoint = Readonly<{ x: TexLineX; y: MathBaselineCoord }>;
type MathCaretBounds = Readonly<{
  xStart: TexLineX;
  xEnd: TexLineX;
  yStart: MathBaselineCoord;
  yEnd: MathBaselineCoord;
}>;

function lineDirectionUnit(x: number, y: number): LineDirectionUnit {
  return { x, y };
}

function lineReportCoord(value: number): TexLineX {
  return texLineX(value);
}

function lineReportY(value: number): TexLineY {
  return texLineY(value);
}

function mathBaselineCoord(value: number): MathBaselineCoord {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- Named constructor establishes the math-baseline coordinate frame.
  return value as MathBaselineCoord;
}

export interface CaretBaseParams<
  Space extends CaretSourceCoordinateSpace = CaretSourceCoordinateSpace
> {
  paragraphId: string;
  sourceText: string;
  /** Offset represented by `sourceText[0]` in the declared coordinate space. */
  sourceTextStartOffset?: SourceOffset<Space>;
  /** Defaults to `layout` for backwards-compatible direct layout callers. */
  sourceCoordinateSpace?: Space;
  containerElement: Element;
}

export interface CaretFromPointParams<
  Space extends CaretSourceCoordinateSpace = CaretSourceCoordinateSpace
> extends CaretBaseParams<Space> {
  clientPoint: ClientPoint;
}

export interface PointFromOffsetParams<
  Space extends CaretSourceCoordinateSpace = CaretSourceCoordinateSpace
> extends CaretBaseParams<Space> {
  offset: number;
  /**
   * Which rendered item the caret hugs when several meet at the offset
   * (math only): the end of an item inside `within` (`x^\star‸)` inside
   * the superscript), or the start of one (`x^\star‸)` before the
   * parenthesis). With `whole`, the caret is after `within` as one item
   * (`$x^\star$‸`): at its rightmost caret entry, sized like its start.
   * Without an edge, the default projection decides.
   */
  edge?: { side: 'before' | 'after'; within: { from: number; to: number }; whole?: boolean };
}

export interface SelectionRectsParams<
  Space extends CaretSourceCoordinateSpace = CaretSourceCoordinateSpace
> extends CaretBaseParams<Space> {
  startOffset: number;
  endOffset: number;
}

export type CaretMappingErrorCode =
  | 'invalid-params'
  | 'paragraph-not-found'
  | 'source-parse-error'
  | 'alignment-error'
  | 'geometry-error';

export interface CaretMappingError {
  code: CaretMappingErrorCode;
  paragraphId: string;
  message: string;
}

interface ResultBase {
  ok: boolean;
  paragraphId: string;
  error: CaretMappingError | null;
}

export interface CaretHitResult<
  Space extends CaretSourceCoordinateSpace = CaretSourceCoordinateSpace
> extends ResultBase {
  offset: SourceOffset<Space> | null;
  lineIndex: number | null;
  kind: 'text' | 'space' | 'math' | null;
}

export interface CaretPointResult<
  Space extends CaretSourceCoordinateSpace = CaretSourceCoordinateSpace
> extends ResultBase {
  offset: SourceOffset<Space> | null;
  lineIndex: number | null;
  lineLocalX: number | null;
  clientPoint: ClientPoint | null;
  rotationDeg: number | null;
  kind: 'text' | 'space' | 'math' | null;
  /** In math: the caret's top and bottom at the chosen item's size (a script's caret is short). */
  caretTop?: ClientPoint;
  caretBottom?: ClientPoint;
}

export interface LineRangeFromPointResult<
  Space extends CaretSourceCoordinateSpace = CaretSourceCoordinateSpace
> extends ResultBase {
  lineIndex: number | null;
  lineStartOffset: SourceOffset<Space> | null;
  lineEndOffset: SourceOffset<Space> | null;
}

export interface VListBoxGeometry {
  role: 'quote' | 'list' | 'list-item' | null;
  vlistPath: readonly number[];
  localLeft: number | null;
  localRight: number | null;
  localTop: number | null;
  localBottom: number | null;
  depth: number | null;
  listKind: string | null;
  listLabelDepth: number | null;
  listLeftMarginEm: number | null;
  listItemIndex: number | null;
  sourceStart: number | null;
  sourceEnd: number | null;
  clientLeft: number;
  clientRight: number;
  clientTop: number;
  clientBottom: number;
}

export interface VListBoxGeometryParams {
  containerElement: Element;
  layoutContext?: unknown;
  paragraphId?: string | null;
}

export type VListGeometrySnapshotSource = 'registered' | 'empty';

export interface VListGeometryTreeNode {
  itemKind: TexVListBoxReportItem['itemKind'] | null;
  vlistPath: readonly number[];
  localLeft: number | null;
  localRight: number | null;
  localTop: number | null;
  localBottom: number | null;
  sourceStart: number | null;
  sourceEnd: number | null;
  clientLeft: number;
  clientRight: number;
  clientTop: number;
  clientBottom: number;
  blockIndex: number | null;
  box: VListBoxGeometry | null;
  item: VListItemGeometry | null;
  paragraph: VListParagraphGeometry | null;
  children: readonly VListGeometryTreeNode[];
}

export interface VListGeometrySnapshot {
  source: VListGeometrySnapshotSource;
  tree: readonly VListGeometryTreeNode[];
  boxes: readonly VListBoxGeometry[];
  items: readonly VListItemGeometry[];
  labels: readonly VListLabelGeometry[];
  paragraphs: readonly VListParagraphGeometry[];
  placeholders: readonly PlaceholderGeometry[];
}

export type VListGeometrySnapshotParams = VListBoxGeometryParams;

export interface VListBoxHitParams extends VListBoxGeometryParams {
  clientPoint: ClientPoint;
}

export interface VListItemGeometry {
  kind: 'glue' | 'hbox' | 'rule' | 'penalty' | 'placeholder' | 'display-math' | null;
  vlistPath: readonly number[];
  localLeft: number | null;
  localRight: number | null;
  localTop: number | null;
  localBottom: number | null;
  sourceStart: number | null;
  sourceEnd: number | null;
  placeholderReason: string | null;
  hboxRole: 'list-label' | 'display-align-row' | null;
  listLabelKind: string | null;
  listLabelPlacement: string | null;
  listKind: string | null;
  listDepth: number | null;
  listLabelDepth: number | null;
  listItemIndex: number | null;
  listLabelBlockIndex: number | null;
  displayAlignDelimiter: string | null;
  displayAlignRowIndex: number | null;
  clientLeft: number;
  clientRight: number;
  clientTop: number;
  clientBottom: number;
}

export interface VListItemGeometryParams {
  containerElement: Element;
  layoutContext?: unknown;
  paragraphId?: string | null;
}

export interface VListItemHitParams extends VListItemGeometryParams {
  clientPoint: ClientPoint;
}

export interface VListLabelGeometry extends VListItemGeometry {
  kind: 'hbox';
  hboxRole: 'list-label';
  listLabelKind: string;
  listLabelPlacement: string;
  listKind: string;
  listDepth: number;
  listLabelDepth: number;
  listItemIndex: number;
  listLabelBlockIndex: number;
}

export type VListLabelGeometryParams = VListItemGeometryParams;

export interface VListLabelHitParams extends VListLabelGeometryParams {
  clientPoint: ClientPoint;
}

export interface VListLabelHitResult {
  label: VListLabelGeometry;
  paragraph: VListParagraphGeometry | null;
}

export type VListSourceHit = {
  readonly offset: number;
  readonly selectionRange?: {
    readonly start: number;
    readonly end: number;
  };
};

export interface VListSourceHitParams {
  readonly labelHit?: VListLabelHitResult | null;
  readonly itemHit?: VListItemGeometry | null;
  readonly paragraphHit?: VListParagraphGeometry | null;
}

export interface VListSourceHitFromSnapshotParams {
  readonly snapshot?: VListGeometrySnapshot | null;
  readonly clientPoint: ClientPoint;
}

export interface VListTreeHitParams {
  snapshot?: VListGeometrySnapshot | null;
  clientPoint: ClientPoint;
}

export interface VListTreeHitResult {
  path: readonly VListGeometryTreeNode[];
  node: VListGeometryTreeNode;
  box: VListBoxGeometry | null;
  item: VListItemGeometry | null;
  label: VListLabelGeometry | null;
  paragraph: VListParagraphGeometry | null;
  labelParagraph: VListParagraphGeometry | null;
}

export interface VListParagraphGeometry {
  blockIndex: number;
  vlistPath: readonly number[];
  localLeft: number;
  localRight: number;
  localTop: number;
  localBottom: number;
  lineIndices: readonly number[];
  sourceHitPolicy: 'caret' | 'source-range';
  sourceStart: number;
  sourceEnd: number;
  clientLeft: number;
  clientRight: number;
  clientTop: number;
  clientBottom: number;
}

export interface VListParagraphGeometryParams {
  containerElement: Element;
  layoutContext?: unknown;
  paragraphId?: string | null;
}

export interface PlaceholderGeometry {
  reason: string | null;
  vlistPath: readonly number[];
  localLeft: number | null;
  localRight: number | null;
  localTop: number | null;
  localBottom: number | null;
  sourceStart: number | null;
  sourceEnd: number | null;
  clientLeft: number;
  clientRight: number;
  clientTop: number;
  clientBottom: number;
}

export interface PlaceholderGeometryParams {
  containerElement: Element;
  layoutContext?: unknown;
  paragraphId?: string | null;
}

export interface SelectionRect {
  lineIndex: number;
  startOffset: number;
  endOffset: number;
  bounds: ClientBounds;
  center: ClientPoint;
  rotationDeg: number;
}

export interface SelectionRectsResult<
  Space extends CaretSourceCoordinateSpace = CaretSourceCoordinateSpace
> extends ResultBase {
  startOffset: SourceOffset<Space>;
  endOffset: SourceOffset<Space>;
  rects: SelectionRect[];
}

interface Stop {
  offset: number;
  x: TexLineX;
  y?: MathBaselineCoord;
  kind: 'text' | 'space' | 'math';
  lineStart: boolean;
  lineEnd: boolean;
}

interface LineGeometry {
  lineIndex: number;
  clientLeft: Px;
  clientRight: Px;
  clientTop: Px;
  clientBottom: Px;
  clientCenterY: Px;
  reportToSvgScaleX: number;
  screenMatrix: { a: number; b: number; c: number; d: number; e: number; f: number };
  inverseScreenMatrix: { a: number; b: number; c: number; d: number; e: number; f: number };
  /** Exact line height perpendicular to its baseline, when layout supplied it. */
  clientNormalHeight?: Px;
}

interface LineHitMap extends LineGeometry {
  reportLine: ParagraphLayoutReport['lines'][number];
  stopsByX: Stop[];
  stopsByOffset: Stop[];
  stopsByOffsetExact: Map<number, Stop[]>;
  mathConstructRanges: MathConstructRange[];
  mathCaretEntries: MathCaretEntry[];
  minOffset: number;
  maxOffset: number;
  breakInfo: ParagraphLayoutReport['lines'][number]['break'];
  visibleHyphenBreakOffset: number | null;
}

interface ParagraphHitMap {
  report: ParagraphLayoutReport;
  sourceText: string;
  lines: LineHitMap[];
}

interface RunRawRange {
  rawStart: number;
  rawEnd: number;
  sourceKind: 'text' | 'math';
}

interface AlignedSegment {
  lineIndex: number;
  line: ParagraphLayoutReport['lines'][number];
  segment: LineSegmentReport;
  rawStart: number;
  rawEnd: number;
  sourceKind: 'text' | 'math';
  mathSpan?: MathSourceSpan;
  mathConstructRanges?: MathConstructRange[];
  mathCaretEntries?: MathCaretEntry[];
}

interface MathConstructRange {
  sourceStartRaw: number;
  sourceEndRaw: number;
  xStart: TexLineX;
  xEnd: TexLineX;
}

interface MathCaretEntry {
  sourceOffsetRaw: number;
  sourceStartRaw?: number;
  sourceEndRaw?: number;
  x: TexLineX;
  y: MathBaselineCoord;
  height: MathBaselineCoord;
  depth: MathBaselineCoord;
  kind: NonNullable<LineSegmentReport['mathCaretEntries']>[number]['kind'];
  priority?: number;
  /** Font-level caret extent (glyphs); y/height/depth are ink-based. */
  caretTop?: MathBaselineCoord;
  caretBottom?: MathBaselineCoord;
  hitBounds: MathCaretBounds;
}

interface CachedParagraphEntry {
  sourceText: string;
  sourceTextStartOffset: number;
  report: ParagraphLayoutReport;
  containerElement: Element;
  containerGeometry: ContainerGeometrySnapshot | null;
  mapPromise: Promise<ParagraphHitMap>;
}

interface ContainerGeometrySnapshot {
  rectLeft: number;
  rectTop: number;
  rectWidth: number;
  rectHeight: number;
  matrixA: number;
  matrixB: number;
  matrixC: number;
  matrixD: number;
  matrixE: number;
  matrixF: number;
}

interface NormalizedClientRect {
  clientLeft: Px;
  clientRight: Px;
  clientTop: Px;
  clientBottom: Px;
}

const EPSILON = 1e-6;
let paragraphCacheByOutput = new WeakMap<object, Map<string, CachedParagraphEntry>>();

function readContainerGeometrySnapshot(containerElement: Element | null | undefined): ContainerGeometrySnapshot | null {
  if (!containerElement || typeof containerElement !== 'object') {
    return null;
  }
  const rect = containerElement.getBoundingClientRect?.();
  const matrix = containerElement.getScreenCTM?.();
  if (!rect || !matrix) {
    return null;
  }

  const rectLeft = Number(rect.left);
  const rectTop = Number(rect.top);
  const rectWidth = Number(rect.width);
  const rectHeight = Number(rect.height);
  const matrixA = Number(matrix.a);
  const matrixB = Number(matrix.b);
  const matrixC = Number(matrix.c);
  const matrixD = Number(matrix.d);
  const matrixE = Number(matrix.e);
  const matrixF = Number(matrix.f);

  if (
    !Number.isFinite(rectLeft) ||
    !Number.isFinite(rectTop) ||
    !Number.isFinite(rectWidth) ||
    !Number.isFinite(rectHeight) ||
    !Number.isFinite(matrixA) ||
    !Number.isFinite(matrixB) ||
    !Number.isFinite(matrixC) ||
    !Number.isFinite(matrixD) ||
    !Number.isFinite(matrixE) ||
    !Number.isFinite(matrixF)
  ) {
    return null;
  }

  return {
    rectLeft,
    rectTop,
    rectWidth,
    rectHeight,
    matrixA,
    matrixB,
    matrixC,
    matrixD,
    matrixE,
    matrixF,
  };
}

function sameContainerGeometry(
  left: ContainerGeometrySnapshot | null,
  right: ContainerGeometrySnapshot | null
): boolean {
  if (!left || !right) {
    return left === right;
  }
  return (
    Math.abs(left.rectLeft - right.rectLeft) <= EPSILON &&
    Math.abs(left.rectTop - right.rectTop) <= EPSILON &&
    Math.abs(left.rectWidth - right.rectWidth) <= EPSILON &&
    Math.abs(left.rectHeight - right.rectHeight) <= EPSILON &&
    Math.abs(left.matrixA - right.matrixA) <= EPSILON &&
    Math.abs(left.matrixB - right.matrixB) <= EPSILON &&
    Math.abs(left.matrixC - right.matrixC) <= EPSILON &&
    Math.abs(left.matrixD - right.matrixD) <= EPSILON &&
    Math.abs(left.matrixE - right.matrixE) <= EPSILON &&
    Math.abs(left.matrixF - right.matrixF) <= EPSILON
  );
}

type CaretMappingErrorFactory<T extends ResultBase> = (
  code: CaretMappingErrorCode,
  message: string
) => T;

function createCaretMappingErrorFactory<T extends object>(
  paragraphId: string,
  base: T
): CaretMappingErrorFactory<T & ResultBase> {
  return (code, message) => ({
    ...base,
    ok: false,
    paragraphId,
    error: {
      code,
      paragraphId,
      message,
    },
  });
}

function findReportByParagraphId(
  layoutContext: unknown,
  paragraphId: string
): { report: ParagraphLayoutReport | null } {
  return { report: getParagraphLayoutReport(layoutContext, paragraphId) };
}

function collectLineGeometryElements(
  containerElement: Element | null | undefined,
  expectedCount: number
): Element[] | null {
  if (!containerElement || typeof containerElement !== 'object') {
    return null;
  }

  const lineBoxes =
    typeof (containerElement).querySelectorAll === 'function'
      ? Array.from((containerElement).querySelectorAll('[data-tex-linebox="true"]'))
      : [];
  if (lineBoxes.length === expectedCount) {
    return lineBoxes;
  }

  if (lineBoxes.length === 0 && expectedCount === 1) {
    const paragraphRoot =
      typeof (containerElement).querySelector === 'function'
        ? ((containerElement).querySelector('[data-paragraph-id]') ??
          (containerElement).querySelector('[data-overflow="linebreak"]'))
        : null;
    if (paragraphRoot) {
      return [paragraphRoot];
    }
  }

  return null;
}

export function getKnuthPlassVListBoxGeometry(
  params: VListBoxGeometryParams | null | undefined
): VListBoxGeometry[] {
  return [...getKnuthPlassVListGeometrySnapshot(params).boxes];
}

export function getKnuthPlassVListBoxFromPoint(
  params: VListBoxHitParams | null | undefined
): VListBoxGeometry | null {
  const point = params?.clientPoint;
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    return null;
  }
  return getKnuthPlassVListTreeHitFromSnapshot({
    snapshot: getKnuthPlassVListGeometrySnapshot(params),
    clientPoint: point,
  })?.box ?? null;
}

export function getKnuthPlassVListItemGeometry(
  params: VListItemGeometryParams | null | undefined
): VListItemGeometry[] {
  return [...getKnuthPlassVListGeometrySnapshot(params).items];
}

export function getKnuthPlassVListGeometrySnapshot(
  params: VListGeometrySnapshotParams | null | undefined
): VListGeometrySnapshot {
  const containerElement = params?.containerElement;
  if (!containerElement || typeof containerElement !== 'object') {
    return emptyVListGeometrySnapshot();
  }

  const layout = getTexVListLayout(params.layoutContext, params.paragraphId);
  const matrix = containerElement.getScreenCTM?.();
  if (layout && matrix) {
    const boxes = registeredVListBoxGeometry(layout, matrix);
    const items = registeredVListItemGeometry(layout, matrix);
    const paragraphs = registeredVListParagraphGeometry(layout, matrix);
    return vlistGeometrySnapshot({
      source: 'registered',
      boxes,
      items,
      paragraphs,
      tree: registeredVListGeometryTree(layout, matrix, boxes, items, paragraphs),
    });
  }

  return emptyVListGeometrySnapshot();
}

function vlistGeometrySnapshot(params: {
  source: VListGeometrySnapshotSource;
  boxes: readonly VListBoxGeometry[];
  items: readonly VListItemGeometry[];
  paragraphs: readonly VListParagraphGeometry[];
  tree: readonly VListGeometryTreeNode[];
}): VListGeometrySnapshot {
  const labels = params.items.filter(isVListLabelGeometry);
  return {
    source: params.source,
    tree: params.tree,
    boxes: params.boxes,
    items: params.items,
    labels,
    paragraphs: params.paragraphs,
    placeholders: placeholdersFromVListItems(params.items),
  };
}

function emptyVListGeometrySnapshot(): VListGeometrySnapshot {
  return {
    source: 'empty',
    tree: [],
    boxes: [],
    items: [],
    labels: [],
    paragraphs: [],
    placeholders: [],
  };
}

export function getKnuthPlassVListItemFromPoint(
  params: VListItemHitParams | null | undefined
): VListItemGeometry | null {
  const point = params?.clientPoint;
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    return null;
  }
  return getKnuthPlassVListTreeHitFromSnapshot({
    snapshot: getKnuthPlassVListGeometrySnapshot(params),
    clientPoint: point,
  })?.item ?? null;
}

export function getKnuthPlassVListLabelGeometry(
  params: VListLabelGeometryParams | null | undefined
): VListLabelGeometry[] {
  return [...getKnuthPlassVListGeometrySnapshot(params).labels];
}

export function getKnuthPlassVListLabelFromPoint(
  params: VListLabelHitParams | null | undefined
): VListLabelHitResult | null {
  const point = params?.clientPoint;
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    return null;
  }
  const snapshot = getKnuthPlassVListGeometrySnapshot(params);
  const hit = getKnuthPlassVListTreeHitFromSnapshot({
    snapshot,
    clientPoint: point,
  });
  const label = hit?.label ?? null;
  if (!label) {
    return null;
  }
  return {
    label,
    paragraph: hit?.labelParagraph ?? null,
  };
}

export function getKnuthPlassVListSourceHit(
  params: VListSourceHitParams | null | undefined
): VListSourceHit | null {
  const labelStart = params?.labelHit
    ? sourceBackedStart(params.labelHit.label.sourceStart, params.labelHit.label.sourceEnd)
    : null;
  if (labelStart != null) {
    return { offset: labelStart };
  }

  if (params?.labelHit?.paragraph) {
    return { offset: params.labelHit.paragraph.sourceStart };
  }

  if (params?.paragraphHit?.sourceHitPolicy === 'source-range') {
    return {
      offset: params.paragraphHit.sourceStart,
      selectionRange: {
        start: params.paragraphHit.sourceStart,
        end: params.paragraphHit.sourceEnd,
      },
    };
  }

  const item = params?.itemHit;
  if (!item || (item.kind === 'hbox' && item.hboxRole !== 'display-align-row')) {
    return null;
  }
  const itemStart = sourceBackedStart(item.sourceStart, item.sourceEnd);
  if (itemStart == null || item.sourceEnd == null) {
    return null;
  }
  return {
    offset: itemStart,
    selectionRange: {
      start: itemStart,
      end: item.sourceEnd,
    },
  };
}

export function getKnuthPlassVListSourceHitFromSnapshot(
  params: VListSourceHitFromSnapshotParams | null | undefined
): VListSourceHit | null {
  const snapshot = params?.snapshot;
  const point = params?.clientPoint;
  if (!snapshot || !point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    return null;
  }
  const hit = getKnuthPlassVListTreeHitFromSnapshot({
    snapshot,
    clientPoint: point,
  });
  if (!hit) {
    return null;
  }
  return getKnuthPlassVListSourceHit({
    labelHit: hit.label
      ? {
          label: hit.label,
          paragraph: hit.labelParagraph,
        }
      : null,
    itemHit: hit.item,
    paragraphHit: hit.paragraph,
  });
}

export function getKnuthPlassVListTreeHitFromSnapshot(
  params: VListTreeHitParams | null | undefined
): VListTreeHitResult | null {
  const snapshot = params?.snapshot;
  const point = params?.clientPoint;
  if (!snapshot || !point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    return null;
  }
  const path = deepestVListGeometryTreePathFromPoint(snapshot.tree, point);
  const node = path.at(-1);
  if (!node) {
    return null;
  }
  const label = nearestVListLabelGeometryForPath(path);
  return {
    path,
    node,
    box: nearestVListBoxGeometryForPath(path),
    item: nearestVListItemGeometryForPath(path),
    label,
    paragraph: nearestVListParagraphGeometryForPath(path),
    labelParagraph: label
      ? (
          nearestVListParagraphGeometryForPath(path, label.listLabelBlockIndex) ??
          snapshot.paragraphs.find((paragraph) => paragraph.blockIndex === label.listLabelBlockIndex) ??
          null
        )
      : null,
  };
}

export function getKnuthPlassVListParagraphGeometry(
  params: VListParagraphGeometryParams | null | undefined
): VListParagraphGeometry[] {
  return [...getKnuthPlassVListGeometrySnapshot(params).paragraphs];
}

export function getKnuthPlassPlaceholderGeometry(
  params: PlaceholderGeometryParams | null | undefined
): PlaceholderGeometry[] {
  return [...getKnuthPlassVListGeometrySnapshot(params).placeholders];
}

function placeholdersFromVListItems(items: readonly VListItemGeometry[]): PlaceholderGeometry[] {
  return items
    .filter((item) => item.kind === 'placeholder')
    .map((item) => ({
      reason: item.placeholderReason,
      vlistPath: item.vlistPath,
      localLeft: item.localLeft,
      localRight: item.localRight,
      localTop: item.localTop,
      localBottom: item.localBottom,
      sourceStart: item.sourceStart,
      sourceEnd: item.sourceEnd,
      clientLeft: item.clientLeft,
      clientRight: item.clientRight,
      clientTop: item.clientTop,
      clientBottom: item.clientBottom,
    }));
}

function texVListBoxRoleGeometryFromReportRole(
  role: TexVBoxRole | undefined
): Pick<VListBoxGeometry, 'depth' | 'listKind' | 'listLabelDepth' | 'listLeftMarginEm' | 'listItemIndex'> {
  return {
    depth: role?.depth ?? null,
    listKind: role?.kind === 'list' || role?.kind === 'list-item' ? role.listKind : null,
    listLabelDepth: role?.kind === 'list' || role?.kind === 'list-item' ? role.labelDepth : null,
    listLeftMarginEm: role?.kind === 'list' ? role.totalLeftMarginEm : null,
    listItemIndex: role?.kind === 'list-item' ? role.itemIndex : null,
  };
}

function registeredVListBoxGeometry(
  layout: TexVListLayout,
  matrix: ScreenMatrixLike
): VListBoxGeometry[] {
  const boxes: VListBoxGeometry[] = [];
  for (const item of layout.boxReport.items) {
    if (item.itemKind !== 'vbox') {
      continue;
    }
    const bounds = clientRectForVListBoxReportItem(item, matrix);
    if (!bounds) {
      continue;
    }
    const role = item.role;
    boxes.push({
      role: vlistRoleKind(role),
      vlistPath: item.path,
      ...texVListLocalBoundsForBoxReportItem(item),
      ...texVListBoxRoleGeometryFromReportRole(role),
      sourceStart: item.sourceSpan?.start ?? null,
      sourceEnd: item.sourceSpan?.end ?? null,
      ...bounds,
    });
  }
  return boxes;
}

function registeredVListItemGeometry(
  layout: TexVListLayout,
  matrix: ScreenMatrixLike
): VListItemGeometry[] {
  const items: VListItemGeometry[] = [];
  for (const item of layout.boxReport.items) {
    if (
      item.itemKind !== 'glue' &&
      item.itemKind !== 'hbox' &&
      item.itemKind !== 'rule' &&
      item.itemKind !== 'penalty' &&
      item.itemKind !== 'placeholder' &&
      item.itemKind !== 'display-math'
    ) {
      continue;
    }
    if (
      item.itemKind === 'glue' &&
      item.glue?.origin?.kind !== 'explicit-command'
    ) {
      continue;
    }
    const localBounds = texVListLocalBoundsForItemGeometry(item, layout);
    const bounds = clientRectForLocalBounds(localBounds, matrix);
    if (!bounds) {
      continue;
    }
    items.push({
      kind: item.itemKind,
      vlistPath: item.path,
      ...localBounds,
      sourceStart: item.sourceSpan?.start ?? null,
      sourceEnd: item.sourceSpan?.end ?? null,
      placeholderReason: item.itemKind === 'placeholder' ? item.placeholderReason ?? null : null,
      ...texVListHboxRoleGeometryFromReportItem(item),
      ...bounds,
    });
  }
  return items;
}

function registeredVListParagraphGeometry(
  layout: TexVListLayout,
  matrix: ScreenMatrixLike
): VListParagraphGeometry[] {
  const paragraphs: VListParagraphGeometry[] = [];
  for (const placement of layout.paragraphPlacements) {
    const localLeft = texVListX(placement.x);
    const localTop = texVListY(placement.y);
    if (!Number.isFinite(localLeft) || !Number.isFinite(localTop)) {
      continue;
    }
    const bounds = clientRectForTexVListBox(
      localLeft,
      localTop,
      placement.metrics.width,
      placement.metrics.height + placement.metrics.depth,
      matrix
    );
    if (!bounds) {
      continue;
    }
    paragraphs.push({
      blockIndex: placement.blockIndex,
      vlistPath: placement.vlistPath,
      localLeft,
      localRight: localLeft + placement.metrics.width,
      localTop,
      localBottom: localTop + placement.metrics.height + placement.metrics.depth,
      lineIndices: placement.lineIndices,
      sourceHitPolicy: placement.sourceHitPolicy,
      sourceStart: placement.sourceSpan.start,
      sourceEnd: placement.sourceSpan.end,
      ...bounds,
    });
  }
  return paragraphs;
}

function registeredVListGeometryTree(
  layout: TexVListLayout,
  matrix: ScreenMatrixLike,
  boxes: readonly VListBoxGeometry[],
  items: readonly VListItemGeometry[],
  paragraphs: readonly VListParagraphGeometry[]
): VListGeometryTreeNode[] {
  const boxesByPath = geometryByPath(boxes);
  const itemsByPath = geometryByPath(items);
  const paragraphsByPath = geometryByPath(paragraphs);
  return layout.boxReport.tree.flatMap((item) =>
    registeredVListGeometryTreeNode(item, matrix, boxesByPath, itemsByPath, paragraphsByPath)
  );
}

function registeredVListGeometryTreeNode(
  item: TexVListBoxReportItem,
  matrix: ScreenMatrixLike,
  boxesByPath: ReadonlyMap<string, VListBoxGeometry>,
  itemsByPath: ReadonlyMap<string, VListItemGeometry>,
  paragraphsByPath: ReadonlyMap<string, VListParagraphGeometry>
): readonly VListGeometryTreeNode[] {
  const itemGeometry = itemsByPath.get(vlistPathKey(item.path)) ?? null;
  const bounds = itemGeometry
    ? clientBoundsFromGeometry(itemGeometry)
    : clientRectForVListBoxReportItem(item, matrix);
  if (!bounds) {
    return [];
  }
  const box = boxesByPath.get(vlistPathKey(item.path)) ?? null;
  const paragraph = paragraphsByPath.get(vlistPathKey(item.path)) ?? null;
  return [{
    itemKind: item.itemKind,
    vlistPath: item.path,
    ...texVListLocalBoundsForBoxReportItem(item),
    sourceStart: item.sourceSpan?.start ?? null,
    sourceEnd: item.sourceSpan?.end ?? null,
    ...bounds,
    blockIndex: item.blockIndex ?? null,
    box,
    item: itemGeometry,
    paragraph,
    children: (item.children ?? []).flatMap((child) =>
      registeredVListGeometryTreeNode(child, matrix, boxesByPath, itemsByPath, paragraphsByPath)
    ),
  }];
}

function clientBoundsFromGeometry(
  geometry: Pick<VListItemGeometry, 'clientLeft' | 'clientRight' | 'clientTop' | 'clientBottom'>
): NormalizedClientRect {
  return {
    clientLeft: px(geometry.clientLeft),
    clientRight: px(geometry.clientRight),
    clientTop: px(geometry.clientTop),
    clientBottom: px(geometry.clientBottom),
  };
}

function geometryByPath<T extends { readonly vlistPath: readonly number[] }>(
  geometry: readonly T[]
): ReadonlyMap<string, T> {
  return new Map(geometry.map((item) => [vlistPathKey(item.vlistPath), item]));
}

function vlistPathKey(path: readonly number[]): string {
  return path.join('.');
}

function deepestVListGeometryTreePathFromPoint(
  nodes: readonly VListGeometryTreeNode[],
  point: ClientPoint
): readonly VListGeometryTreeNode[] {
  const candidates: readonly VListGeometryTreeNode[][] = nodes.flatMap((node) => {
    const childPath = deepestVListGeometryTreePathFromPoint(node.children, point);
    if (childPath.length > 0) {
      return [[node, ...childPath]];
    }
    return pointInsideClientBounds(node, point) ? [[node]] : [];
  });
  return [...candidates].sort(compareVListGeometryTreePathHitPriority)[0] ?? [];
}

function compareVListGeometryTreePathHitPriority(
  left: readonly VListGeometryTreeNode[],
  right: readonly VListGeometryTreeNode[]
): number {
  if (left.length !== right.length) {
    return right.length - left.length;
  }
  const leftLeaf = left.at(-1);
  const rightLeaf = right.at(-1);
  if (!leftLeaf || !rightLeaf) {
    return right.length - left.length;
  }
  return clientBoundsArea(leftLeaf) - clientBoundsArea(rightLeaf);
}

function nearestVListBoxGeometryForPath(
  path: readonly VListGeometryTreeNode[]
): VListBoxGeometry | null {
  for (let index = path.length - 1; index >= 0; index -= 1) {
    const box = path[index]?.box;
    if (box) {
      return box;
    }
  }
  return null;
}

function nearestVListItemGeometryForPath(
  path: readonly VListGeometryTreeNode[]
): VListItemGeometry | null {
  for (let index = path.length - 1; index >= 0; index -= 1) {
    const item = path[index]?.item;
    if (item) {
      return item;
    }
  }
  return null;
}

function nearestVListLabelGeometryForPath(
  path: readonly VListGeometryTreeNode[]
): VListLabelGeometry | null {
  for (let index = path.length - 1; index >= 0; index -= 1) {
    const item = path[index]?.item;
    if (item && isVListLabelGeometry(item)) {
      return item;
    }
  }
  return null;
}

function nearestVListParagraphGeometryForPath(
  path: readonly VListGeometryTreeNode[],
  blockIndex?: number
): VListParagraphGeometry | null {
  for (let index = path.length - 1; index >= 0; index -= 1) {
    const paragraph = path[index]?.paragraph;
    if (paragraph && (blockIndex === undefined || paragraph.blockIndex === blockIndex)) {
      return paragraph;
    }
  }
  return null;
}

function isVListLabelGeometry(item: VListItemGeometry): item is VListLabelGeometry {
  return (
    item.kind === 'hbox' &&
    item.hboxRole === 'list-label' &&
    item.listLabelKind !== null &&
    item.listLabelPlacement !== null &&
    item.listKind !== null &&
    item.listDepth !== null &&
    item.listLabelDepth !== null &&
    item.listItemIndex !== null &&
    item.listLabelBlockIndex !== null
  );
}

function sourceBackedStart(sourceStart: number | null, sourceEnd: number | null): number | null {
  return sourceStart != null && sourceEnd != null && sourceEnd > sourceStart
    ? sourceStart
    : null;
}

function pointInsideClientBounds(
  item: Pick<VListItemGeometry, 'clientLeft' | 'clientRight' | 'clientTop' | 'clientBottom'>,
  point: ClientPoint
): boolean {
  return (
    point.x >= item.clientLeft - EPSILON &&
    point.x <= item.clientRight + EPSILON &&
    point.y >= item.clientTop - EPSILON &&
    point.y <= item.clientBottom + EPSILON
  );
}

function clientBoundsArea(
  item: Pick<VListItemGeometry, 'clientLeft' | 'clientRight' | 'clientTop' | 'clientBottom'>
): number {
  return Math.max(0, item.clientRight - item.clientLeft) * Math.max(0, item.clientBottom - item.clientTop);
}

function texVListHboxRoleGeometryFromReportItem(item: TexVListBoxReportItem): Pick<
  VListItemGeometry,
  | 'hboxRole'
  | 'listLabelKind'
  | 'listLabelPlacement'
  | 'listKind'
  | 'listDepth'
  | 'listLabelDepth'
  | 'listItemIndex'
  | 'listLabelBlockIndex'
  | 'displayAlignDelimiter'
  | 'displayAlignRowIndex'
> {
  const role = item.hboxRole;
  if (role?.kind === 'list-label') {
    return {
      hboxRole: 'list-label',
      listLabelKind: role.labelKind,
      listLabelPlacement: role.placement,
      listKind: role.listKind,
      listDepth: role.depth,
      listLabelDepth: role.labelDepth,
      listItemIndex: role.itemIndex,
      listLabelBlockIndex: role.blockIndex,
      displayAlignDelimiter: null,
      displayAlignRowIndex: null,
    };
  }
  if (role?.kind === 'display-align-row') {
    return {
      ...emptyVListHboxRoleGeometry(),
      hboxRole: 'display-align-row',
      displayAlignDelimiter: role.delimiter,
      displayAlignRowIndex: role.rowIndex,
    };
  }
  return emptyVListHboxRoleGeometry();
}

function emptyVListHboxRoleGeometry(): Pick<
  VListItemGeometry,
  | 'hboxRole'
  | 'listLabelKind'
  | 'listLabelPlacement'
  | 'listKind'
  | 'listDepth'
  | 'listLabelDepth'
  | 'listItemIndex'
  | 'listLabelBlockIndex'
  | 'displayAlignDelimiter'
  | 'displayAlignRowIndex'
> {
  return {
    hboxRole: null,
    listLabelKind: null,
    listLabelPlacement: null,
    listKind: null,
    listDepth: null,
    listLabelDepth: null,
    listItemIndex: null,
    listLabelBlockIndex: null,
    displayAlignDelimiter: null,
    displayAlignRowIndex: null,
  };
}

function vlistRoleKind(role: TexVBoxRole | undefined): VListBoxGeometry['role'] {
  if (role?.kind === 'quote' || role?.kind === 'list' || role?.kind === 'list-item') {
    return role.kind;
  }
  return null;
}

function clientRectForVListBoxReportItem(
  item: TexVListBoxReportItem,
  matrix: ScreenMatrixLike
): NormalizedClientRect | null {
  if (
    !Number.isFinite(item.x) ||
    !Number.isFinite(item.y) ||
    !Number.isFinite(item.width) ||
    !Number.isFinite(item.totalHeight)
  ) {
    return null;
  }
  return clientRectForTexVListBox(
    texVListX(item.x),
    texVListY(item.y),
    item.width,
    item.totalHeight,
    matrix
  );
}

function clientRectForTexVListBox(
  x: TexVListX,
  y: TexVListY,
  width: number,
  height: number,
  matrix: ScreenMatrixLike
): NormalizedClientRect | null {
  return clientRectForLocalBox(x, y, width, height, matrix);
}

function clientRectForLocalBox(
  x: number,
  y: number,
  width: number,
  height: number,
  matrix: ScreenMatrixLike
): NormalizedClientRect | null {
  const points = [
    transformLocalPoint(matrix, x, y),
    transformLocalPoint(matrix, x + width, y),
    transformLocalPoint(matrix, x, y + height),
    transformLocalPoint(matrix, x + width, y + height),
  ];
  if (points.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y))) {
    return null;
  }
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  return {
    clientLeft: px(Math.min(...xs)),
    clientRight: px(Math.max(...xs)),
    clientTop: px(Math.min(...ys)),
    clientBottom: px(Math.max(...ys)),
  };
}

function clientRectForLocalBounds(
  bounds: TexVListRootBounds,
  matrix: ScreenMatrixLike
): NormalizedClientRect | null {
  return clientRectForLocalBox(
    bounds.localLeft,
    bounds.localTop,
    bounds.localRight - bounds.localLeft,
    bounds.localBottom - bounds.localTop,
    matrix
  );
}

function transformLocalPoint(
  matrix: ScreenMatrixLike,
  x: number,
  y: number
): { readonly x: number; readonly y: number } {
  return {
    x: matrix.a * x + matrix.c * y + matrix.e,
    y: matrix.b * x + matrix.d * y + matrix.f,
  };
}

type TexVListRootBounds = Readonly<{
  localLeft: TexVListX;
  localRight: TexVListX;
  localTop: TexVListY;
  localBottom: TexVListY;
}>;

function texVListLocalBoundsForBoxReportItem(
  item: TexVListBoxReportItem
): TexVListRootBounds {
  return {
    localLeft: texVListX(item.x),
    localRight: texVListX(item.x + item.width),
    localTop: texVListY(item.y),
    localBottom: texVListY(item.y + item.totalHeight),
  };
}

function texVListLocalBoundsForItemGeometry(
  item: TexVListBoxReportItem,
  layout: TexVListLayout
): TexVListRootBounds {
  const bounds = texVListLocalBoundsForBoxReportItem(item);
  if (item.itemKind !== 'glue' || item.totalHeight <= EPSILON) {
    return bounds;
  }
  const hitWidth = Math.max(item.width, layout.metrics.width);
  return {
    ...bounds,
    localRight: texVListX(bounds.localLeft + hitWidth),
  };
}

function readLineGeometry(
  containerElement: Element,
  report: ParagraphLayoutReport,
  layoutContext?: unknown
): LineGeometry[] {
  const sortedLines = [...report.lines].sort((a, b) => a.lineIndex - b.lineIndex);
  const registered = registeredLineGeometry(containerElement, report, layoutContext, sortedLines);
  if (registered) {
    return registered;
  }
  const geometryElements = collectLineGeometryElements(containerElement, sortedLines.length);
  if (!geometryElements) {
    throw new Error(
      `Expected ${sortedLines.length} rendered line geometry elements for paragraph '${report.paragraphId}'.`
    );
  }

  return sortedLines.map((line, index) => {
    const element = geometryElements.at(index);
    if (!element) {
      throw new Error(`Unable to read rendered element for line ${line.lineIndex}.`);
    }
    const rect = element.getBoundingClientRect?.();
    if (!rect) {
      throw new Error(`Unable to read client rect for line ${line.lineIndex}.`);
    }
    const screenMatrix = element.getScreenCTM?.();
    if (
      !screenMatrix ||
      !Number.isFinite(Number(screenMatrix.a)) ||
      !Number.isFinite(Number(screenMatrix.b)) ||
      !Number.isFinite(Number(screenMatrix.c)) ||
      !Number.isFinite(Number(screenMatrix.d)) ||
      !Number.isFinite(Number(screenMatrix.e)) ||
      !Number.isFinite(Number(screenMatrix.f))
    ) {
      throw new Error(`Unable to read screen transform for line ${line.lineIndex}.`);
    }
    const determinant = Number(screenMatrix.a) * Number(screenMatrix.d) - Number(screenMatrix.b) * Number(screenMatrix.c);
    if (!Number.isFinite(determinant) || Math.abs(determinant) <= EPSILON) {
      throw new Error(`Non-invertible screen transform for line ${line.lineIndex}.`);
    }
    const ownerSvg = element.ownerSVGElement;
    const viewBoxWidth = Number(ownerSvg?.viewBox?.baseVal?.width);
    if (!Number.isFinite(viewBoxWidth) || viewBoxWidth <= EPSILON) {
      throw new Error(`Missing viewBox width for line ${line.lineIndex}.`);
    }
    const reportWidth = Number(report.width);
    if (!Number.isFinite(reportWidth) || reportWidth <= EPSILON) {
      throw new Error(`Invalid report width for line ${line.lineIndex}.`);
    }
    const inverseScreenMatrix = {
      a: Number(screenMatrix.d) / determinant,
      b: -Number(screenMatrix.b) / determinant,
      c: -Number(screenMatrix.c) / determinant,
      d: Number(screenMatrix.a) / determinant,
      e: (Number(screenMatrix.c) * Number(screenMatrix.f) - Number(screenMatrix.d) * Number(screenMatrix.e)) / determinant,
      f: (Number(screenMatrix.b) * Number(screenMatrix.e) - Number(screenMatrix.a) * Number(screenMatrix.f)) / determinant,
    };

    const left = Number(rect.left);
    const right = Number(rect.right);
    const top = Number(rect.top);
    const bottom = Number(rect.bottom);
    if (
      !Number.isFinite(left) ||
      !Number.isFinite(right) ||
      !Number.isFinite(top) ||
      !Number.isFinite(bottom) ||
      right - left <= EPSILON ||
      bottom - top <= EPSILON
    ) {
      throw new Error(`Invalid client rect for line ${line.lineIndex}.`);
    }

    const lineStart = Number(line.xStart);
    const lineEnd = Number(line.xEnd);
    if (!Number.isFinite(lineStart) || !Number.isFinite(lineEnd) || lineEnd < lineStart - EPSILON) {
      throw new Error(`Line ${line.lineIndex} is missing valid xStart/xEnd metadata.`);
    }

    return {
      lineIndex: line.lineIndex,
      clientLeft: px(Math.min(left, right)),
      clientRight: px(Math.max(left, right)),
      clientTop: px(Math.min(top, bottom)),
      clientBottom: px(Math.max(top, bottom)),
      clientCenterY: px((Math.min(top, bottom) + Math.max(top, bottom)) / 2),
      reportToSvgScaleX: viewBoxWidth / reportWidth,
      screenMatrix: {
        a: Number(screenMatrix.a),
        b: Number(screenMatrix.b),
        c: Number(screenMatrix.c),
        d: Number(screenMatrix.d),
        e: Number(screenMatrix.e),
        f: Number(screenMatrix.f),
      },
      inverseScreenMatrix,
    };
  });
}

function registeredLineGeometry(
  containerElement: Element,
  report: ParagraphLayoutReport,
  layoutContext: unknown,
  sortedLines: readonly ParagraphLayoutReport['lines'][number][]
): LineGeometry[] | null {
  const layout = getTexVListLayout(layoutContext, report.paragraphId);
  const rootMatrix = containerElement.getScreenCTM?.();
  const reportToSvgScaleX = reportToContainerSvgScaleX(
    containerElement,
    Number(report.width)
  );
  if (!layout || !rootMatrix || reportToSvgScaleX == null) {
    return null;
  }
  const linePlacementByIndex = new Map(
    layout.linePlacements.map((placement) => [placement.lineIndex, placement])
  );
  if (sortedLines.some((line) => !linePlacementByIndex.has(line.lineIndex))) {
    return null;
  }
  const reportWidth = Number(report.width);
  if (!Number.isFinite(reportWidth) || reportWidth <= EPSILON) {
    throw new Error(`Invalid report width for paragraph '${report.paragraphId}'.`);
  }
  const baseMatrix = normalizedScreenMatrix(rootMatrix, `paragraph '${report.paragraphId}'`);
  return sortedLines.map((line) => {
    const placement = linePlacementByIndex.get(line.lineIndex);
    if (!placement) {
      throw new Error(`Missing registered line placement for line ${line.lineIndex}.`);
    }
    const lineStart = Number(line.xStart);
    const lineEnd = Number(line.xEnd);
    if (!Number.isFinite(lineStart) || !Number.isFinite(lineEnd) || lineEnd < lineStart - EPSILON) {
      throw new Error(`Line ${line.lineIndex} is missing valid xStart/xEnd metadata.`);
    }
    const lineHeight = Number(placement.height);
    const lineTop = Number(placement.y);
    // A line can be empty of height: one holding only an empty box (`\mbox{}`,
    // an overlay picture) is set at 0pt height and depth.
    if (
      !Number.isFinite(lineTop) ||
      !Number.isFinite(lineHeight) ||
      lineHeight < 0
    ) {
      throw new Error(`Invalid registered line placement for line ${line.lineIndex}.`);
    }
    const lineMatrix = translatedScreenMatrix(baseMatrix, lineStart, lineTop);
    const inverseScreenMatrix = inverseScreenMatrixForLine(lineMatrix, line.lineIndex);
    const bounds = clientRectForLocalBox(
      -lineStart,
      0,
      report.width,
      lineHeight,
      lineMatrix
    );
    if (!bounds) {
      throw new Error(`Invalid registered client rect for line ${line.lineIndex}.`);
    }
    return {
      lineIndex: line.lineIndex,
      clientLeft: bounds.clientLeft,
      clientRight: bounds.clientRight,
      clientTop: bounds.clientTop,
      clientBottom: bounds.clientBottom,
      clientCenterY: px((bounds.clientTop + bounds.clientBottom) / 2),
      reportToSvgScaleX,
      screenMatrix: lineMatrix,
      inverseScreenMatrix,
      clientNormalHeight: transformedLineNormalHeight(lineMatrix, lineHeight * reportToSvgScaleX),
    };
  });
}

function reportToContainerSvgScaleX(
  containerElement: Element,
  reportWidth: number
): number | null {
  if (!Number.isFinite(reportWidth) || reportWidth <= EPSILON) {
    return null;
  }
  const tagName = String(containerElement.tagName ?? "").toLowerCase();
  if (tagName === "g") {
    // A paragraph <g> is authored directly in its owner's SVG coordinate
    // space. Its screen CTM already includes every outer translation and
    // scale, so applying the owner's viewBox ratio a second time drifts both
    // hit-testing and caret projection.
    return 1;
  }
  const viewBoxWidth = Number(
    containerElement.viewBox?.baseVal?.width ??
      containerElement.ownerSVGElement?.viewBox?.baseVal?.width
  );
  return Number.isFinite(viewBoxWidth) && viewBoxWidth > EPSILON
    ? viewBoxWidth / reportWidth
    : null;
}

function normalizedScreenMatrix(
  matrix: ScreenMatrixLike,
  context: string
): ScreenMatrixLike {
  if (
    !Number.isFinite(Number(matrix.a)) ||
    !Number.isFinite(Number(matrix.b)) ||
    !Number.isFinite(Number(matrix.c)) ||
    !Number.isFinite(Number(matrix.d)) ||
    !Number.isFinite(Number(matrix.e)) ||
    !Number.isFinite(Number(matrix.f))
  ) {
    throw new Error(`Unable to read screen transform for ${context}.`);
  }
  return {
    a: Number(matrix.a),
    b: Number(matrix.b),
    c: Number(matrix.c),
    d: Number(matrix.d),
    e: Number(matrix.e),
    f: Number(matrix.f),
  };
}

function translatedScreenMatrix(
  matrix: ScreenMatrixLike,
  x: number,
  y: number
): ScreenMatrixLike {
  return {
    a: matrix.a,
    b: matrix.b,
    c: matrix.c,
    d: matrix.d,
    e: matrix.a * x + matrix.c * y + matrix.e,
    f: matrix.b * x + matrix.d * y + matrix.f,
  };
}

function inverseScreenMatrixForLine(
  screenMatrix: ScreenMatrixLike,
  lineIndex: number
): ScreenMatrixLike {
  const determinant = screenMatrix.a * screenMatrix.d - screenMatrix.b * screenMatrix.c;
  if (!Number.isFinite(determinant) || Math.abs(determinant) <= EPSILON) {
    throw new Error(`Non-invertible screen transform for line ${lineIndex}.`);
  }
  return {
    a: screenMatrix.d / determinant,
    b: -screenMatrix.b / determinant,
    c: -screenMatrix.c / determinant,
    d: screenMatrix.a / determinant,
    e: (screenMatrix.c * screenMatrix.f - screenMatrix.d * screenMatrix.e) / determinant,
    f: (screenMatrix.b * screenMatrix.e - screenMatrix.a * screenMatrix.f) / determinant,
  };
}

function lineLocalClientPoint(
  line: LineGeometry,
  reportLine: ParagraphLayoutReport['lines'][number],
  x: TexLineX,
  y: TexLineY = lineReportY(0)
): ClientPoint {
  const lineStart = Number(reportLine.xStart);
  const localReportX = x - lineStart;
  const svgX = localReportX * line.reportToSvgScaleX;
  const svgY = y * line.reportToSvgScaleX;
  return makeClientPoint(
    px(line.screenMatrix.a * svgX + line.screenMatrix.c * svgY + line.screenMatrix.e),
    px(line.screenMatrix.b * svgX + line.screenMatrix.d * svgY + line.screenMatrix.f)
  );
}

function lineTangentUnit(line: LineGeometry): LineDirectionUnit {
  const tangentLength = Math.hypot(line.screenMatrix.a, line.screenMatrix.b);
  return lineDirectionUnit(
    line.screenMatrix.a / tangentLength,
    line.screenMatrix.b / tangentLength,
  );
}

function lineNormalUnit(line: LineGeometry): LineDirectionUnit {
  const tangent = lineTangentUnit(line);
  return lineDirectionUnit(-tangent.y, tangent.x);
}

function lineBaselineOriginPoint(
  line: LineGeometry,
  reportLine: ParagraphLayoutReport['lines'][number]
): ClientPoint {
  const lineStart = Number(reportLine.xStart);
  return lineLocalClientPoint(line, reportLine, lineReportCoord(lineStart));
}

function lineBaselineY(reportLine: ParagraphLayoutReport['lines'][number]): TexLineY {
  const ascent = Number(reportLine.ascent);
  return lineReportY(Number.isFinite(ascent) ? ascent : 0);
}

function mathBaselineYToLineY(
  reportLine: ParagraphLayoutReport['lines'][number],
  y: MathBaselineCoord
): TexLineY {
  return lineReportY(lineBaselineY(reportLine) + y);
}

function linePointToMathBaselinePoint(
  reportLine: ParagraphLayoutReport['lines'][number],
  point: LineReportPoint
): MathBaselinePoint {
  return {
    x: point.x,
    y: mathBaselineCoord(point.y - lineBaselineY(reportLine)),
  };
}

function lineBoxNormalOffset(
  line: LineGeometry,
  reportLine: ParagraphLayoutReport['lines'][number]
): Px {
  const origin = lineBaselineOriginPoint(line, reportLine);
  const normal = lineNormalUnit(line);
  const lineBoxCenterX = (line.clientLeft + line.clientRight) / 2;
  const lineBoxCenterY = line.clientCenterY;
  return px(
    (lineBoxCenterX - origin.x) * normal.x +
    (lineBoxCenterY - origin.y) * normal.y
  );
}

function lineClientHeight(
  line: LineGeometry,
  reportLine: ParagraphLayoutReport['lines'][number]
): Px {
  if (line.clientNormalHeight !== undefined) return line.clientNormalHeight;
  const fallback = Math.max(1, line.clientBottom - line.clientTop);
  const reportLineWidth = Number(reportLine.xEnd) - Number(reportLine.xStart);
  if (!Number.isFinite(reportLineWidth) || reportLineWidth <= EPSILON) {
    return px(fallback);
  }
  const lineWidthScreen = reportLineWidth * line.reportToSvgScaleX * Math.hypot(line.screenMatrix.a, line.screenMatrix.b);
  const bboxHeight = Math.max(0, line.clientBottom - line.clientTop);
  const bboxWidth = Math.max(0, line.clientRight - line.clientLeft);
  const theta = Math.atan2(line.screenMatrix.b, line.screenMatrix.a);
  const cos = Math.abs(Math.cos(theta));
  const sin = Math.abs(Math.sin(theta));
  let inferredHeight = Number.NaN;
  if (cos > EPSILON) {
    inferredHeight = (bboxHeight - lineWidthScreen * sin) / cos;
  } else if (sin > EPSILON) {
    inferredHeight = (bboxWidth - lineWidthScreen * cos) / sin;
  }
  if (!Number.isFinite(inferredHeight) || inferredHeight <= EPSILON) {
    return px(fallback);
  }
  return px(Math.max(1, Math.min(fallback, inferredHeight)));
}

function transformedLineNormalHeight(matrix: ScreenMatrixLike, height: number): Px {
  const determinant = matrix.a * matrix.d - matrix.b * matrix.c;
  return px(Math.max(1, height * Math.abs(determinant) / Math.hypot(matrix.a, matrix.b)));
}

function clientToLineLocalPoint(
  line: LineGeometry,
  reportLine: ParagraphLayoutReport['lines'][number],
  clientPoint: ClientPoint
): LineReportPoint {
  const lineStart = Number(reportLine.xStart);
  const localX =
    line.inverseScreenMatrix.a * clientPoint.x +
    line.inverseScreenMatrix.c * clientPoint.y +
    line.inverseScreenMatrix.e;
  const localY =
    line.inverseScreenMatrix.b * clientPoint.x +
    line.inverseScreenMatrix.d * clientPoint.y +
    line.inverseScreenMatrix.f;
  return {
    x: lineReportCoord(localX / line.reportToSvgScaleX + lineStart),
    y: lineReportY(localY / line.reportToSvgScaleX),
  };
}

function annotateSegmentSource(
  segment: LineSegmentReport,
  rawStart: number,
  rawEnd: number,
  sourceKind: 'text' | 'math',
  sourceCoordinateSpace: SourceCoordinateSpace
): void {
  segment.sourceStartRaw = sourceOffsetForSpace(rawStart, sourceCoordinateSpace);
  segment.sourceEndRaw = sourceOffsetForSpace(rawEnd, sourceCoordinateSpace);
  segment.sourceKind = sourceKind;
}

type ExplicitSegmentSourceRange =
  | { readonly kind: 'absent' }
  | { readonly kind: 'invalid'; readonly error: string }
  | {
      readonly kind: 'valid';
      readonly rawStart: number;
      readonly rawEnd: number;
      readonly sourceKind: 'text' | 'math';
    };

function explicitSegmentSourceRange(
  segment: LineSegmentReport,
  sourceText: string,
  sourceTextStartOffset: number
): ExplicitSegmentSourceRange {
  const hasStart = segment.sourceStartRaw !== undefined;
  const hasEnd = segment.sourceEndRaw !== undefined;
  if (!hasStart && !hasEnd) {
    return { kind: 'absent' };
  }
  const rawStart = Number(segment.sourceStartRaw);
  const rawEnd = Number(segment.sourceEndRaw);
  if (
    !Number.isFinite(rawStart) ||
    !Number.isFinite(rawEnd) ||
    rawStart < sourceTextStartOffset ||
    rawEnd < rawStart ||
    rawEnd > sourceTextStartOffset + sourceText.length
  ) {
    return {
      kind: 'invalid',
      error:
        `Explicit segment source range ${String(segment.sourceStartRaw)}:${String(segment.sourceEndRaw)} ` +
        `is invalid for source view ${sourceTextStartOffset}:` +
        `${sourceTextStartOffset + sourceText.length}.`,
    };
  }
  return {
    kind: 'valid',
    rawStart,
    rawEnd,
    sourceKind: segment.sourceKind === 'math' ? 'math' : 'text',
  };
}

function normalizeMathConstructRanges(
  ranges: LineSegmentReport['mathConstructRanges']
): MathConstructRange[] | undefined {
  if (!Array.isArray(ranges)) {
    return undefined;
  }
  const normalized = ranges.flatMap((range) => {
    const sourceStartRaw = Number(range.sourceStartRaw);
    const sourceEndRaw = Number(range.sourceEndRaw);
    const xStart = Number(range.xStart);
    const xEnd = Number(range.xEnd);
    return Number.isFinite(sourceStartRaw) &&
      Number.isFinite(sourceEndRaw) &&
      Number.isFinite(xStart) &&
      Number.isFinite(xEnd) &&
      sourceEndRaw > sourceStartRaw &&
      xEnd > xStart
      ? [{
        sourceStartRaw,
        sourceEndRaw,
        xStart: lineReportCoord(xStart),
        xEnd: lineReportCoord(xEnd),
      }]
      : [];
  });
  return normalized.length > 0 ? normalized : undefined;
}

function normalizeMathCaretEntries(
  entries: LineSegmentReport['mathCaretEntries']
): MathCaretEntry[] | undefined {
  if (!Array.isArray(entries)) {
    return undefined;
  }
  const normalized = entries.flatMap((entry) => {
    const sourceOffsetRaw = Number(entry.sourceOffsetRaw);
    const x = Number(entry.x);
    const y = Number(entry.y);
    const height = Number(entry.height);
    const depth = Number(entry.depth);
    const xStart = Number(entry.hitBounds.xStart);
    const xEnd = Number(entry.hitBounds.xEnd);
    const yStart = Number(entry.hitBounds.yStart);
    const yEnd = Number(entry.hitBounds.yEnd);
    if (
      !Number.isFinite(sourceOffsetRaw) ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(height) ||
      !Number.isFinite(depth) ||
      !Number.isFinite(xStart) ||
      !Number.isFinite(xEnd) ||
      !Number.isFinite(yStart) ||
      !Number.isFinite(yEnd)
    ) {
      return [];
    }
    return [{
      sourceOffsetRaw,
      ...(Number.isFinite(Number(entry.sourceStartRaw)) ? { sourceStartRaw: Number(entry.sourceStartRaw) } : {}),
      ...(Number.isFinite(Number(entry.sourceEndRaw)) ? { sourceEndRaw: Number(entry.sourceEndRaw) } : {}),
      x: lineReportCoord(x),
      y: mathBaselineCoord(y),
      height: mathBaselineCoord(height),
      depth: mathBaselineCoord(depth),
      kind: entry.kind,
      ...(Number.isFinite(Number(entry.priority)) ? { priority: Number(entry.priority) } : {}),
      ...(Number.isFinite(Number(entry.caretTop)) && Number.isFinite(Number(entry.caretBottom))
        ? { caretTop: mathBaselineCoord(Number(entry.caretTop)), caretBottom: mathBaselineCoord(Number(entry.caretBottom)) }
        : {}),
      hitBounds: {
        xStart: lineReportCoord(Math.min(xStart, xEnd)),
        xEnd: lineReportCoord(Math.max(xStart, xEnd)),
        yStart: mathBaselineCoord(Math.min(yStart, yEnd)),
        yEnd: mathBaselineCoord(Math.max(yStart, yEnd)),
      },
    }];
  });
  return normalized.length > 0 ? normalized : undefined;
}

function buildRunRawRanges(
  report: ParagraphLayoutReport,
  spans: SourceSpan[],
  sourceText: string
): { runRawByIndex: Map<number, RunRawRange>; error: string | null } {
  const runRawByIndex = new Map<number, RunRawRange>();
  const runs = Array.isArray(report.runs) ? report.runs : [];
  if (!runs.length) {
    return {
      runRawByIndex,
      error: 'Paragraph report is missing run metadata required for caret alignment.',
    };
  }

  let spanIndex = 0;
  let spanOffset = 0;
  let activeMathSpan: MathSourceSpan | null = null;

  const currentSpan = (): SourceSpan | null => spans[spanIndex] ?? null;
  const nextTextStart = (): number | null => {
    let probeIndex = spanIndex;
    let probeOffset = spanOffset;
    for (;;) {
      const span = spans.at(probeIndex) ?? null;
      if (!span) return null;
      if (span.kind === 'math') {
        probeIndex += 1;
        probeOffset = span.rawEnd;
        continue;
      }
      const start = Math.max(probeOffset, span.rawStart);
      if (start >= span.rawEnd) {
        probeIndex += 1;
        probeOffset = span.rawEnd;
        continue;
      }
      return start;
    }
  };

  const advanceToNextText = (): TextSourceSpan | null => {
    for (;;) {
      const span = currentSpan();
      if (!span) return null;
      if (span.kind === 'math') {
        spanIndex += 1;
        spanOffset = span.rawEnd;
        continue;
      }
      const start = Math.max(spanOffset, span.rawStart);
      if (start >= span.rawEnd) {
        spanIndex += 1;
        spanOffset = span.rawEnd;
        continue;
      }
      spanOffset = start;
      return span;
    }
  };

  const consumeTextLike = (count: number): { rawStart: number; rawEnd: number } | null => {
    const need = Math.max(0, Math.floor(count));
    const first = advanceToNextText();
    if (first?.kind !== 'text') return null;
    const rawStart = Math.max(0, spanOffset);
    let remaining = need;
    while (remaining > 0) {
      const span = currentSpan();
      if (span?.kind !== 'text') return null;
      const start = Math.max(spanOffset, span.rawStart);
      const available = span.rawEnd - start;
      if (available <= 0) {
        spanIndex += 1;
        spanOffset = span.rawEnd;
        continue;
      }
      const take = Math.min(available, remaining);
      spanOffset = start + take;
      remaining -= take;
      if (spanOffset >= span.rawEnd) {
        spanIndex += 1;
      }
    }
    return { rawStart, rawEnd: spanOffset };
  };

  const consumeTeXLinebreakCommand = (start: number): number | null => {
    return scanSimpleTexLineBreak(sourceText, start)?.end ?? null;
  };

  const consumeSpaceLike = (): { rawStart: number; rawEnd: number } | null => {
    const span = advanceToNextText();
    if (!span) return null;
    const start = Math.max(spanOffset, span.rawStart);
    if (start >= span.rawEnd) {
      return null;
    }

    const first = sourceText.charAt(start);
    let cursor = start;
    if (/\s/.test(first)) {
      while (cursor < sourceText.length && /\s/.test(sourceText.charAt(cursor))) {
        cursor += 1;
      }
    } else {
      const commandEnd = consumeTeXLinebreakCommand(start);
      if (!commandEnd) {
        return null;
      }
      cursor = commandEnd;
    }

    spanOffset = cursor;
    for (;;) {
      const current = currentSpan();
      if (current?.kind !== 'text') break;
      if (spanOffset < current.rawEnd) break;
      spanIndex += 1;
      spanOffset = current.rawEnd;
    }
    return { rawStart: start, rawEnd: cursor };
  };

  const consumeNextMath = (): MathSourceSpan | null => {
    for (;;) {
      const span = currentSpan();
      if (!span) return null;
      if (span.kind === 'math') {
        spanIndex += 1;
        spanOffset = span.rawEnd;
        activeMathSpan = span;
        return span;
      }
      const start = Math.max(spanOffset, span.rawStart);
      if (start < span.rawEnd) {
        const remaining = span.text.slice(start - span.rawStart);
        if (remaining.trim().length > 0) return null;
      }
      spanIndex += 1;
      spanOffset = span.rawEnd;
    }
  };

  const shouldExitActiveMath = (
    run: { kind: 'text' | 'space' | 'math' | 'penalty'; text?: string },
    nextRun: { kind: 'text' | 'space' | 'math' | 'penalty'; text?: string } | null
  ): boolean => {
    if (!activeMathSpan || run.kind === 'math' || run.kind === 'penalty') {
      return false;
    }
    if (nextRun?.kind === 'math') {
      return false;
    }
    const start = nextTextStart();
    if (start === null || !Number.isFinite(start)) {
      return false;
    }
    if (run.kind === 'space') {
      return /\s/.test(sourceText.charAt(start)) || consumeTeXLinebreakCommand(start) != null;
    }
    const text = String(run.text ?? '');
    return text.length > 0 && sourceText.startsWith(text, start);
  };

  for (let runIndex = 0; runIndex < runs.length; runIndex++) {
    const run = requireArrayValue(runs, runIndex);
    const nextRun = runs[runIndex + 1] ?? null;

    if (shouldExitActiveMath(run, nextRun)) {
      activeMathSpan = null;
    }

    const currentMathSpan = activeMathSpan as MathSourceSpan | null;
    if (currentMathSpan) {
      runRawByIndex.set(run.runIndex, {
        rawStart: currentMathSpan.rawStart,
        rawEnd: currentMathSpan.rawEnd,
        sourceKind: 'math',
      });
      continue;
    }

    if (run.kind === 'math') {
      const span = consumeNextMath();
      if (!span) {
        return {
          runRawByIndex: new Map(),
          error: `Failed to align math run ${run.runIndex} to source spans.`,
        };
      }
      runRawByIndex.set(run.runIndex, {
        rawStart: span.rawStart,
        rawEnd: span.rawEnd,
        sourceKind: 'math',
      });
      continue;
    }

    const consumed =
      run.kind === 'space'
        ? consumeSpaceLike()
        : consumeTextLike(Math.max(0, String(run.text ?? '').length));
    if (!consumed) {
      return {
        runRawByIndex: new Map(),
        error: `Failed to align ${run.kind} run ${run.runIndex} to source spans.`,
      };
    }
    runRawByIndex.set(run.runIndex, {
      rawStart: consumed.rawStart,
      rawEnd: consumed.rawEnd,
      sourceKind: 'text',
    });
  }

  return { runRawByIndex, error: null };
}

function alignSegmentsToSource(
  report: ParagraphLayoutReport,
  sourceText: string,
  sourceTextStartOffset: number
): { aligned: AlignedSegment[]; error: string | null } {
  const parsed = parseSourceSpans(sourceText);
  if (parsed.error) {
    return {
      aligned: [],
      error: `${parsed.error.message} (index=${sourceTextStartOffset + parsed.error.index})`,
    };
  }

  if (report.sourceMappingMode === 'reconstructed' && sourceTextStartOffset !== 0) {
    return {
      aligned: [],
      error: 'Reconstructed source mappings require a zero-origin layout source view.',
    };
  }

  const sourceSpans = parsed.spans.map((span): SourceSpan => ({
    ...span,
    rawStart: span.rawStart + sourceTextStartOffset,
    rawEnd: span.rawEnd + sourceTextStartOffset,
    ...(span.kind === 'math' ? {
      contentStart: span.contentStart + sourceTextStartOffset,
      contentEnd: span.contentEnd + sourceTextStartOffset,
    } : {}),
  }));

  const mathSpanByRange = new Map<string, MathSourceSpan>();
  for (const span of sourceSpans) {
    if (span.kind === 'math') {
      mathSpanByRange.set(`${span.rawStart}:${span.rawEnd}`, span);
    }
  }

  let fallbackRunRaw: ReturnType<typeof buildRunRawRanges> | null = null;
  const getFallbackRunRaw = () => {
    fallbackRunRaw ??= buildRunRawRanges(report, sourceSpans, sourceText);
    return fallbackRunRaw;
  };

  const aligned: AlignedSegment[] = [];
  const sortedLines = [...report.lines].sort((a, b) => a.lineIndex - b.lineIndex);

  for (let lineCursor = 0; lineCursor < sortedLines.length; lineCursor++) {
    const line = requireArrayValue(sortedLines, lineCursor);
    for (let segmentIndex = 0; segmentIndex < line.segments.length; segmentIndex++) {
      const segment = requireArrayValue(line.segments, segmentIndex);
      // Glue generated for a command (`\and` set as `\quad`) has no caret
      // stops of its own, and its range may name the command's definition.
      if (segment.kind === 'space' && segment.sourceRangePolicy === 'generated') {
        continue;
      }
      const explicitRange = explicitSegmentSourceRange(segment, sourceText, sourceTextStartOffset);
      if (explicitRange.kind === 'invalid') {
        // A macro's glue (`\samelineand` defined as `\qquad`) can span its definition.
        if (segment.kind === 'space' && segment.sourceRangePolicy !== 'caret') {
          continue;
        }
        return { aligned: [], error: explicitRange.error };
      }
      if (explicitRange.kind === 'valid') {
        if (
          explicitRange.sourceKind === 'math' &&
          isTransparentMathFragmentSeparator(segment)
        ) {
          continue;
        }

        const mathSpan = explicitRange.sourceKind === 'math'
          ? mathSpanByRange.get(`${explicitRange.rawStart}:${explicitRange.rawEnd}`)
          : undefined;
        if (explicitRange.sourceKind === 'math' && !mathSpan) {
          const grouped = alignExplicitMathSegmentGroup(
            line,
            segmentIndex,
            sourceText,
            mathSpanByRange,
            report.sourceCoordinateSpace,
            sourceTextStartOffset
          );
          if (grouped.error) {
            const containingMathSpan = findContainingMathSpan(
              mathSpanByRange,
              explicitRange.rawStart,
              explicitRange.rawEnd
            );
            if (containingMathSpan) {
              annotateSegmentSource(
                segment,
                explicitRange.rawStart,
                explicitRange.rawEnd,
                'math',
                report.sourceCoordinateSpace
              );
              const mathConstructRanges = normalizeMathConstructRanges(segment.mathConstructRanges);
              const mathCaretEntries = normalizeMathCaretEntries(segment.mathCaretEntries);
              aligned.push({
                lineIndex: line.lineIndex,
                line,
                segment,
                rawStart: explicitRange.rawStart,
                rawEnd: explicitRange.rawEnd,
                sourceKind: 'math',
                mathSpan: containingMathSpan,
                ...(mathConstructRanges !== undefined ? { mathConstructRanges } : {}),
                ...(mathCaretEntries !== undefined ? { mathCaretEntries } : {}),
              });
              continue;
            }
            return { aligned: [], error: grouped.error };
          }
          if (grouped.entry) {
            aligned.push(grouped.entry);
            segmentIndex = grouped.endSegmentIndex ?? segmentIndex;
            continue;
          }
          return {
            aligned: [],
            error: `Failed to align math segment ${explicitRange.rawStart}:${explicitRange.rawEnd} to parsed source span.`,
          };
        }
        annotateSegmentSource(
          segment,
          explicitRange.rawStart,
          explicitRange.rawEnd,
          explicitRange.sourceKind,
          report.sourceCoordinateSpace
        );
        const mathConstructRanges = explicitRange.sourceKind === 'math'
          ? normalizeMathConstructRanges(segment.mathConstructRanges) : undefined;
        const mathCaretEntries = explicitRange.sourceKind === 'math'
          ? normalizeMathCaretEntries(segment.mathCaretEntries) : undefined;
        aligned.push({
          lineIndex: line.lineIndex,
          line,
          segment,
          rawStart: explicitRange.rawStart,
          rawEnd: explicitRange.rawEnd,
          sourceKind: explicitRange.sourceKind,
          ...(mathSpan !== undefined ? { mathSpan: mathSpan } : {}),
          ...(mathConstructRanges !== undefined ? { mathConstructRanges } : {}),
          ...(mathCaretEntries !== undefined ? { mathCaretEntries } : {}),
        });
        continue;
      }
      if (segment.role === 'list-label') {
        continue;
      }

      if (report.sourceMappingMode === 'explicit') {
        return {
          aligned: [],
          error:
            `Explicit paragraph '${report.paragraphId}' has no source range for ` +
            `line ${line.lineIndex}, segment ${segmentIndex}.`,
        };
      }

      const runRaw = getFallbackRunRaw();
      if (runRaw.error) {
        return {
          aligned: [],
          error: runRaw.error,
        };
      }
      const runRange = runRaw.runRawByIndex.get(segment.runIndex);
      if (!runRange) {
        return {
          aligned: [],
          error: `Missing run alignment for runIndex=${segment.runIndex}.`,
        };
      }

      if (segment.kind === 'math') {
        const mathGroupStartIndex = segmentIndex;
        const groupStartX = segment.x;
        let groupEndX = texLineX(segment.x + Math.max(0, segment.width));
        let groupRawStart = runRange.rawStart;
        let groupRawEnd = runRange.rawEnd;

        while (
          segmentIndex + 1 < line.segments.length &&
          line.segments[segmentIndex + 1]?.kind === 'math'
        ) {
          const next = requireArrayValue(line.segments, segmentIndex + 1);
          groupEndX = texLineX(Math.max(groupEndX, next.x + Math.max(0, next.width)));
          const nextRange = runRaw.runRawByIndex.get(next.runIndex);
          if (!nextRange) {
            return {
              aligned: [],
              error: `Missing run alignment for runIndex=${next.runIndex}.`,
            };
          }
          groupRawStart = Math.min(groupRawStart, nextRange.rawStart);
          groupRawEnd = Math.max(groupRawEnd, nextRange.rawEnd);
          segmentIndex += 1;
        }

        for (let i = mathGroupStartIndex; i <= segmentIndex; i++) {
          annotateSegmentSource(
            requireArrayValue(line.segments, i),
            groupRawStart,
            groupRawEnd,
            'math',
            report.sourceCoordinateSpace
          );
        }

        const mathSpan = mathSpanByRange.get(`${groupRawStart}:${groupRawEnd}`);
        if (!mathSpan) {
          return {
            aligned: [],
            error: `Failed to align math segment ${groupRawStart}:${groupRawEnd} to parsed source span.`,
          };
        }

        const groupCaretStops = mathGroupStartIndex === segmentIndex &&
          Array.isArray(segment.caretStops)
          ? segment.caretStops
          : [groupStartX, texLineX(Math.max(groupStartX, groupEndX))];
        const groupConstructRanges = mathGroupStartIndex === segmentIndex
          ? normalizeMathConstructRanges(segment.mathConstructRanges)
          : undefined;
        const groupCaretEntries = mathGroupStartIndex === segmentIndex
          ? normalizeMathCaretEntries(segment.mathCaretEntries)
          : undefined;

        aligned.push({
          lineIndex: line.lineIndex,
          line,
          segment: {
            runIndex: line.segments[mathGroupStartIndex]?.runIndex ?? segment.runIndex,
            kind: 'math',
            x: groupStartX,
            width: texLength(Math.max(0, groupEndX - groupStartX)),
            caretStops: groupCaretStops,
          },
          rawStart: groupRawStart,
          rawEnd: groupRawEnd,
          sourceKind: 'math',
          mathSpan,
          ...(groupConstructRanges !== undefined ? { mathConstructRanges: groupConstructRanges } : {}),
          ...(groupCaretEntries !== undefined ? { mathCaretEntries: groupCaretEntries } : {}),
        });
        continue;
      }

      if (segment.kind === 'space') {
        annotateSegmentSource(
          segment,
          runRange.rawStart,
          runRange.rawEnd,
          'text',
          report.sourceCoordinateSpace
        );
        aligned.push({
          lineIndex: line.lineIndex,
          line,
          segment,
          rawStart: runRange.rawStart,
          rawEnd: runRange.rawEnd,
          sourceKind: 'text',
        });
        continue;
      }

      const hasStart = Number.isFinite(Number(segment.startOffset));
      const hasEnd = Number.isFinite(Number(segment.endOffset));
      if (!hasStart || !hasEnd) {
        // Synthetic visual-only text segments (e.g., the '-' rendered for a
        // visible-hyphen line break) carry prebuilt caretStops but no source
        // offsets. They have no source mapping; visibleHyphenBreakOffsetByLine
        // handles caret behavior at the break.
        if (Array.isArray(segment.caretStops)) {
          continue;
        }
        return {
          aligned: [],
          error: `Text segment for runIndex=${segment.runIndex} is missing strict startOffset/endOffset metadata.`,
        };
      }
      const startOffset = Math.max(0, Number(segment.startOffset));
      const endOffset = Math.max(startOffset, Number(segment.endOffset));
      const rawStart = runRange.rawStart + startOffset;
      const rawEnd = runRange.rawStart + endOffset;
      if (rawEnd > runRange.rawEnd + EPSILON) {
        return {
          aligned: [],
          error: `Text segment raw range exceeds run-aligned range for runIndex=${segment.runIndex}.`,
        };
      }
      annotateSegmentSource(
        segment,
        rawStart,
        rawEnd,
        'text',
        report.sourceCoordinateSpace
      );
      aligned.push({
        lineIndex: line.lineIndex,
        line,
        segment,
        rawStart,
        rawEnd,
        sourceKind: 'text',
      });
    }
  }

  return { aligned, error: null };
}

function findContainingMathSpan(
  mathSpanByRange: ReadonlyMap<string, MathSourceSpan>,
  rawStart: number,
  rawEnd: number
): MathSourceSpan | undefined {
  for (const span of mathSpanByRange.values()) {
    if (span.rawStart <= rawStart && rawEnd <= span.rawEnd) {
      return span;
    }
  }
  return undefined;
}

function alignExplicitMathSegmentGroup(
  line: ParagraphLayoutReport['lines'][number],
  startSegmentIndex: number,
  sourceText: string,
  mathSpanByRange: ReadonlyMap<string, MathSourceSpan>,
  sourceCoordinateSpace: SourceCoordinateSpace,
  sourceTextStartOffset: number
): {
  readonly entry?: AlignedSegment;
  readonly endSegmentIndex?: number;
  readonly error?: string;
} {
  const first = requireArrayValue(line.segments, startSegmentIndex);
  if (first.kind !== 'math') {
    return {};
  }
  const firstRange = explicitSegmentSourceRange(first, sourceText, sourceTextStartOffset);
  if (firstRange.kind !== 'valid' || firstRange.sourceKind !== 'math') {
    return {};
  }

  const segments: LineSegmentReport[] = [first];
  let groupRawStart = firstRange.rawStart;
  let groupRawEnd = firstRange.rawEnd;
  let groupStartX = first.x;
  let groupEndX = texLineX(first.x + Math.max(0, first.width));
  let endSegmentIndex = startSegmentIndex;
  let mathSpan = mathSpanByRange.get(`${groupRawStart}:${groupRawEnd}`);

  while (!mathSpan && endSegmentIndex + 1 < line.segments.length) {
    let nextSegmentIndex = endSegmentIndex + 1;
    while (
      nextSegmentIndex < line.segments.length &&
      isTransparentMathFragmentSeparator(line.segments[nextSegmentIndex])
    ) {
      nextSegmentIndex += 1;
    }
    const next = line.segments.at(nextSegmentIndex);
    if (next?.kind !== 'math') {
      break;
    }
    const nextRange = explicitSegmentSourceRange(next, sourceText, sourceTextStartOffset);
    if (nextRange.kind === 'invalid') {
      return { error: nextRange.error };
    }
    if (nextRange.kind !== 'valid' || nextRange.sourceKind !== 'math') {
      break;
    }
    segments.push(next);
    groupRawStart = Math.min(groupRawStart, nextRange.rawStart);
    groupRawEnd = Math.max(groupRawEnd, nextRange.rawEnd);
    groupStartX = texLineX(Math.min(groupStartX, next.x));
    groupEndX = texLineX(Math.max(groupEndX, next.x + Math.max(0, next.width)));
    endSegmentIndex = nextSegmentIndex;
    mathSpan = mathSpanByRange.get(`${groupRawStart}:${groupRawEnd}`);
  }

  const caretStops = combineExplicitMathGroupCaretStops(
    segments,
    groupRawStart,
    groupRawEnd,
    groupStartX,
    groupEndX
  );
  const mathConstructRanges = combineExplicitMathConstructRanges(segments);
  const mathCaretEntries = combineExplicitMathCaretEntries(segments);
  const sourceRangePolicy = segments.find(
    (segment) => segment.sourceRangePolicy && segment.sourceRangePolicy !== 'caret'
  )?.sourceRangePolicy;
  if (
    !mathSpan &&
    sourceRangePolicy == null &&
    caretStops.length !== groupRawEnd - groupRawStart + 1
  ) {
    return {
      error:
        `Explicit math segment ${groupRawStart}:${groupRawEnd} has neither a parsed math span ` +
        'nor a complete caret-stop map.',
    };
  }

  for (const groupedSegment of segments) {
    annotateSegmentSource(
      groupedSegment,
      groupRawStart,
      groupRawEnd,
      'math',
      sourceCoordinateSpace
    );
  }

  return {
    endSegmentIndex,
    entry: {
      lineIndex: line.lineIndex,
      line,
      segment: {
        runIndex: first.runIndex,
        kind: 'math',
        x: groupStartX,
        width: texLength(Math.max(0, groupEndX - groupStartX)),
        caretStops,
        ...(sourceRangePolicy ? { sourceRangePolicy: sourceRangePolicy } : {}),
      },
      rawStart: groupRawStart,
      rawEnd: groupRawEnd,
      sourceKind: 'math',
      ...(mathSpan !== undefined ? { mathSpan: mathSpan } : {}),
      ...(mathConstructRanges !== undefined ? { mathConstructRanges: mathConstructRanges } : {}),
      ...(mathCaretEntries !== undefined ? { mathCaretEntries: mathCaretEntries } : {}),
    },
  };
}

function isTransparentMathFragmentSeparator(
  segment: LineSegmentReport | undefined
): boolean {
  if (segment?.kind !== 'space') {
    return false;
  }
  const rawStart = Number(segment.sourceStartRaw);
  const rawEnd = Number(segment.sourceEndRaw);
  return segment.sourceKind === 'math' &&
    Number.isFinite(rawStart) &&
    rawStart === rawEnd;
}

function combineExplicitMathGroupCaretStops(
  segments: readonly LineSegmentReport[],
  groupRawStart: number,
  groupRawEnd: number,
  groupStartX: TexLineX,
  groupEndX: TexLineX
): TexLineX[] {
  const stops = Array.from({ length: Math.max(0, groupRawEnd - groupRawStart) + 1 }, () => Number.NaN);
  stops[0] = groupStartX;
  stops[stops.length - 1] = groupEndX;
  for (const segment of segments) {
    const rawStart = Number(segment.sourceStartRaw);
    const rawEnd = Number(segment.sourceEndRaw);
    if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) {
      continue;
    }
    if (!Array.isArray(segment.caretStops)) {
      continue;
    }
    for (let rawOffset = rawStart; rawOffset <= rawEnd; rawOffset += 1) {
      const groupIndex = rawOffset - groupRawStart;
      const segmentIndex = rawOffset - rawStart;
      const stop = segment.caretStops[segmentIndex];
      if (groupIndex >= 0 && groupIndex < stops.length && stop !== undefined && Number.isFinite(stop)) {
        stops[groupIndex] = stop;
      }
    }
  }
  interpolateLineStops(stops, groupStartX, groupEndX);
  return stops.map(texLineX);
}

function interpolateLineStops(stops: number[], startX: number, endX: number): void {
  if (!Number.isFinite(stops[0])) {
    stops[0] = startX;
  }
  if (!Number.isFinite(stops[stops.length - 1])) {
    stops[stops.length - 1] = endX;
  }
  let previousKnown = 0;
  for (let index = 1; index < stops.length; index += 1) {
    if (!Number.isFinite(stops[index])) {
      continue;
    }
    const left = stops[previousKnown] ?? startX;
    const right = stops[index] ?? left;
    const gap = index - previousKnown;
    for (let fill = previousKnown + 1; fill < index; fill += 1) {
      stops[fill] = left + ((right - left) * (fill - previousKnown)) / gap;
    }
    previousKnown = index;
  }
}

function combineExplicitMathConstructRanges(
  segments: readonly LineSegmentReport[]
): MathConstructRange[] | undefined {
  const ranges = segments.flatMap((segment) => normalizeMathConstructRanges(segment.mathConstructRanges) ?? []);
  return ranges.length > 0 ? ranges : undefined;
}

function combineExplicitMathCaretEntries(
  segments: readonly LineSegmentReport[]
): MathCaretEntry[] | undefined {
  const entries = segments.flatMap((segment) => normalizeMathCaretEntries(segment.mathCaretEntries) ?? []);
  return entries.length > 0 ? entries : undefined;
}

function markLineEndpoints(stops: Stop[]): Stop[] {
  if (!stops.length) {
    return stops;
  }
  let minX = Number(requireArrayValue(stops, 0).x);
  let maxX = Number(requireArrayValue(stops, 0).x);
  for (const stop of stops) {
    minX = Math.min(minX, stop.x);
    maxX = Math.max(maxX, stop.x);
  }
  for (const stop of stops) {
    stop.lineStart = Math.abs(stop.x - minX) < EPSILON;
    stop.lineEnd = Math.abs(stop.x - maxX) < EPSILON;
  }
  return stops;
}

function buildStopsByLine(
  alignedSegments: AlignedSegment[]
): Map<number, Stop[]> {
  const stopsByLine = new Map<number, Stop[]>();

  const addStop = (lineIndex: number, stop: Stop) => {
    const list = stopsByLine.get(lineIndex) ?? [];
    list.push(stop);
    stopsByLine.set(lineIndex, list);
  };

  for (const aligned of alignedSegments) {
    const rawLength = Math.max(0, aligned.rawEnd - aligned.rawStart);
    const segLeft = Number(aligned.segment.x) || 0;
    const segWidth = Math.max(0, Number(aligned.segment.width) || 0);

    if (aligned.sourceKind === 'math') {
      const span = aligned.mathSpan;
      const providedStops = (getOrBuildTextSegmentCaretStops(aligned.segment) ?? [])
        .map((value) => Number(value));
      if (aligned.segment.sourceRangePolicy && aligned.segment.sourceRangePolicy !== 'caret') {
        if (providedStops.length < 2 || !providedStops.every((value) => Number.isFinite(value))) {
          throw new Error(
            `Source-range math segment ${aligned.rawStart}:${aligned.rawEnd} has no endpoint caret stops.`
          );
        }
        addStop(aligned.lineIndex, {
          offset: aligned.rawStart,
          x: lineReportCoord(providedStops[0] ?? segLeft),
          kind: 'math',
          lineStart: false,
          lineEnd: false,
        });
        addStop(aligned.lineIndex, {
          offset: aligned.rawEnd,
          x: lineReportCoord(providedStops.at(-1) ?? segLeft + segWidth),
          kind: 'math',
          lineStart: false,
          lineEnd: false,
        });
        continue;
      }
      if (
        providedStops.length === rawLength + 1 &&
        providedStops.every((value) => Number.isFinite(value))
      ) {
        for (let i = 0; i <= rawLength; i++) {
          const offset = aligned.rawStart + i;
          const mathEntry = bestMathCaretEntryForOffset(aligned.mathCaretEntries, offset);
          addStop(aligned.lineIndex, {
            offset,
            x: lineReportCoord(providedStops[i] ?? 0),
            ...(mathEntry ? { y: mathEntry.y } : {}),
            kind: 'math',
            lineStart: false,
            lineEnd: false,
          });
        }
        continue;
      }
      if (!span) {
        throw new Error(
          `Explicit math source range ${aligned.rawStart}:${aligned.rawEnd} has no complete caret-stop map.`
        );
      }
      const spanRawLength = Math.max(0, span.rawEnd - span.rawStart);
      if (
        providedStops.length === spanRawLength + 1 &&
        providedStops.every((value) => Number.isFinite(value))
      ) {
        for (let i = 0; i <= spanRawLength; i++) {
          const offset = span.rawStart + i;
          const mathEntry = bestMathCaretEntryForOffset(aligned.mathCaretEntries, offset);
          addStop(aligned.lineIndex, {
            offset,
            x: lineReportCoord(providedStops[i] ?? 0),
            ...(mathEntry ? { y: mathEntry.y } : {}),
            kind: 'math',
            lineStart: false,
            lineEnd: false,
          });
        }
        continue;
      }
      throw new Error(
        `Native math source range ${span.rawStart}:${span.rawEnd} has no complete caret-stop map.`
      );
    }

    if (aligned.segment.kind === 'space') {
      for (let i = 0; i <= rawLength; i++) {
        const t = rawLength > 0 ? i / rawLength : 0;
        addStop(aligned.lineIndex, {
          offset: aligned.rawStart + i,
          x: lineReportCoord(segLeft + segWidth * t),
          kind: 'space',
          lineStart: false,
          lineEnd: false,
        });
      }
      continue;
    }

    const providedStops = (getOrBuildTextSegmentCaretStops(aligned.segment) ?? [])
      .map((value) => Number(value));
    if (aligned.segment.sourceRangePolicy && aligned.segment.sourceRangePolicy !== 'caret') {
      if (providedStops.length < 2 || !providedStops.every((value) => Number.isFinite(value))) {
        throw new Error(
          `Source-range text segment ${aligned.rawStart}:${aligned.rawEnd} has no endpoint caret stops.`
        );
      }
      addStop(aligned.lineIndex, {
        offset: aligned.rawStart,
        x: lineReportCoord(providedStops[0] ?? segLeft),
        kind: 'text',
        lineStart: false,
        lineEnd: false,
      });
      addStop(aligned.lineIndex, {
        offset: aligned.rawEnd,
        x: lineReportCoord(providedStops.at(-1) ?? segLeft + segWidth),
        kind: 'text',
        lineStart: false,
        lineEnd: false,
      });
      continue;
    }
    if (
      providedStops.length !== rawLength + 1 ||
      !providedStops.every((value) => Number.isFinite(value))
    ) {
      throw new Error(
        `Text segment for runIndex=${aligned.segment.runIndex} range ` +
        `${aligned.rawStart}:${aligned.rawEnd} has ${providedStops.length} caret stops; ` +
        `expected ${rawLength + 1} for ${JSON.stringify(aligned.segment.text ?? '')}.`
      );
    }

    for (let i = 0; i <= rawLength; i++) {
      addStop(aligned.lineIndex, {
        offset: aligned.rawStart + i,
        x: lineReportCoord(providedStops[i] ?? 0),
        kind: 'text',
        lineStart: false,
        lineEnd: false,
      });
    }
  }

  for (const [lineIndex, stops] of stopsByLine.entries()) {
    stops.sort((a, b) => {
      if (Math.abs(a.x - b.x) > EPSILON) {
        return a.x - b.x;
      }
      return a.offset - b.offset;
    });
    stopsByLine.set(lineIndex, markLineEndpoints(stops));
  }

  return stopsByLine;
}

function buildLineHitMaps(
  report: ParagraphLayoutReport,
  stopsByLine: Map<number, Stop[]>,
  geometryByLineIndex: Map<number, LineGeometry>,
  sourceLength: number,
  visibleHyphenBreakOffsetByLine: Map<number, number>,
  mathConstructRangesByLine: Map<number, MathConstructRange[]>,
  mathCaretEntriesByLine: Map<number, MathCaretEntry[]>
): LineHitMap[] {
  const lines = [...report.lines].sort((a, b) => a.lineIndex - b.lineIndex);
  return lines.map((line) => {
    const byX = [...(stopsByLine.get(line.lineIndex) ?? [])];
    if (!byX.length) {
      throw new Error(`No measured caret stops available for line ${line.lineIndex}.`);
    }
    const byOffset = [...byX].sort((a, b) => {
      if (a.offset !== b.offset) {
        return a.offset - b.offset;
      }
      return a.x - b.x;
    });
    const exact = new Map<number, Stop[]>();
    for (const stop of byOffset) {
      const list = exact.get(stop.offset) ?? [];
      list.push(stop);
      exact.set(stop.offset, list);
    }
    const minOffset = requireArrayValue(byOffset, 0).offset;
    const maxOffset = requireArrayValue(byOffset, byOffset.length - 1).offset;
    const geometry = geometryByLineIndex.get(line.lineIndex);
    if (!geometry) {
      throw new Error(`Missing geometry for line ${line.lineIndex}.`);
    }

    return {
      ...geometry,
      reportLine: line,
      stopsByX: byX,
      stopsByOffset: byOffset,
      stopsByOffsetExact: exact,
      mathConstructRanges: mathConstructRangesByLine.get(line.lineIndex) ?? [],
      mathCaretEntries: mathCaretEntriesByLine.get(line.lineIndex) ?? [],
      minOffset,
      maxOffset,
      breakInfo: line.break,
      visibleHyphenBreakOffset: visibleHyphenBreakOffsetByLine.get(line.lineIndex) ?? null,
    };
  });
}

function buildDisplayMathLineHitMaps(
  layoutContext: unknown,
  report: ParagraphLayoutReport,
  containerElement: Element
): LineHitMap[] {
  const layout = getTexVListLayout(layoutContext, report.paragraphId);
  const rootMatrix = containerElement.getScreenCTM?.();
  const reportToSvgScaleX = reportToContainerSvgScaleX(
    containerElement,
    Number(report.width)
  );
  if (!layout || !rootMatrix || reportToSvgScaleX == null) {
    return [];
  }

  const baseMatrix = normalizedScreenMatrix(rootMatrix, `paragraph '${report.paragraphId}'`);
  if (!Number.isFinite(reportToSvgScaleX) || reportToSvgScaleX <= EPSILON) {
    return [];
  }

  const baseLineIndex = Math.max(-1, ...report.lines.map((line) => line.lineIndex));
  return flattenPositionedTexVListItems(layout.items)
    .flatMap((item, displayIndex) =>
      displayMathLineHitMapFromPositionedItem({
        item,
        lineIndex: baseLineIndex + 1 + displayIndex,
        report,
        matrix: baseMatrix,
        reportToSvgScaleX,
      })
    )
    .sort((left, right) => {
      if (Math.abs(left.clientCenterY - right.clientCenterY) > EPSILON) {
        return left.clientCenterY - right.clientCenterY;
      }
      return left.lineIndex - right.lineIndex;
    });
}

function displayMathLineHitMapFromPositionedItem(params: {
  readonly item: PositionedTexVListItem;
  readonly lineIndex: number;
  readonly report: ParagraphLayoutReport;
  readonly matrix: ScreenMatrixLike;
  readonly reportToSvgScaleX: number;
}): LineHitMap[] {
  const source = displayMathSourceForPositionedItem(params.item);
  if (!source) {
    return [];
  }
  const metrics = params.item.metrics;
  const totalHeight = Math.max(1, metrics.height + metrics.depth);
  const width = texLength(Math.max(0, metrics.width));
  const sourceStart = Math.max(0, Math.floor(source.sourceStart));
  const sourceEnd = Math.max(sourceStart, Math.floor(source.sourceEnd));
  if (sourceEnd <= sourceStart || width <= EPSILON) {
    return [];
  }

  const xStart = projectTexVListXToLine(
    params.item.x,
    texVListX(0),
    texLineX(0)
  );
  const y = params.item.y;
  if (!Number.isFinite(xStart) || !Number.isFinite(y)) {
    return [];
  }
  const xEnd = texLineX(xStart + width);
  // Synthetic display lines use the same top-left frame as paragraph lines.
  // mathBaselineYToLineY adds the ascent when projecting caret/selection data.
  const lineMatrix = translatedScreenMatrix(params.matrix, xStart, y);
  const inverseScreenMatrix = inverseScreenMatrixForLine(lineMatrix, params.lineIndex);
  const bounds = clientRectForLocalBox(
    0,
    0,
    width,
    totalHeight,
    lineMatrix
  );
  if (!bounds) {
    return [];
  }

  const reportLine = displayMathSyntheticReportLine({
    lineIndex: params.lineIndex,
    source,
    metrics,
    xStart,
    xEnd,
    sourceCoordinateSpace: params.report.sourceCoordinateSpace,
  });
  const stops = displayMathStopsForBox(source, xStart, width);
  const exact = new Map<number, Stop[]>();
  for (const stop of stops) {
    const list = exact.get(stop.offset) ?? [];
    list.push(stop);
    exact.set(stop.offset, list);
  }
  const constructRangeReports = displayMathConstructRangesForBox(
    source,
    xStart,
    width,
    params.report.sourceCoordinateSpace
  );
  const constructRanges = normalizeMathConstructRanges(constructRangeReports) ?? [];
  const mathCaretEntryReports = displayMathCaretEntriesForBox(
    source,
    xStart,
    params.report.sourceCoordinateSpace
  );
  const mathCaretEntries = normalizeMathCaretEntries(mathCaretEntryReports) ?? [];
  return [{
    lineIndex: params.lineIndex,
    clientLeft: bounds.clientLeft,
    clientRight: bounds.clientRight,
    clientTop: bounds.clientTop,
    clientBottom: bounds.clientBottom,
    clientCenterY: px((bounds.clientTop + bounds.clientBottom) / 2),
    reportToSvgScaleX: params.reportToSvgScaleX,
    screenMatrix: lineMatrix,
    inverseScreenMatrix,
    clientNormalHeight: transformedLineNormalHeight(lineMatrix, totalHeight * params.reportToSvgScaleX),
    reportLine,
    stopsByX: stops,
    stopsByOffset: [...stops].sort((left, right) => {
      if (left.offset !== right.offset) {
        return left.offset - right.offset;
      }
      return left.x - right.x;
    }),
    stopsByOffsetExact: exact,
    mathConstructRanges: constructRanges,
    mathCaretEntries,
    minOffset: sourceStart,
    maxOffset: sourceEnd,
    breakInfo: null,
    visibleHyphenBreakOffset: null,
  }];
}

function displayMathSyntheticReportLine<Space extends SourceCoordinateSpace>(params: {
  readonly lineIndex: number;
  readonly source: TexMathBox;
  readonly metrics: TexBoxMetrics;
  readonly xStart: TexLineX;
  readonly xEnd: TexLineX;
  readonly sourceCoordinateSpace: Space;
}): ParagraphLayoutReport<Space>['lines'][number] {
  const width = texLength(Math.max(0, params.xEnd - params.xStart));
  const mathConstructRanges = displayMathConstructRangesForBox(
    params.source,
    params.xStart,
    width,
    params.sourceCoordinateSpace
  );
  const mathCaretEntries = displayMathCaretEntriesForBox(
    params.source,
    params.xStart,
    params.sourceCoordinateSpace
  );
  const mathBreakpoints = displayMathBreakpointsForBox(
    params.source,
    params.xStart,
    width,
    params.sourceCoordinateSpace
  );
  return {
    lineIndex: params.lineIndex,
    startRun: -1,
    endRun: -1,
    width,
    targetWidth: width,
    naturalWidth: width,
    glueSetRatio: 0,
    badness: 0,
    spaceCount: 0,
    spaceDeltaPerGap: texLength(0),
    ascent: params.metrics.height,
    descent: params.metrics.depth,
    xStart: params.xStart,
    xEnd: params.xEnd,
    break: null,
    segments: [{
      runIndex: -1,
      kind: 'math',
      text: params.source.content,
      sourceStartRaw: sourceOffsetForSpace(params.source.sourceStart, params.sourceCoordinateSpace),
      sourceEndRaw: sourceOffsetForSpace(params.source.sourceEnd, params.sourceCoordinateSpace),
      sourceKind: 'math',
      x: params.xStart,
      width,
      caretStops: displayMathCaretStopsForBox(params.source, params.xStart, width),
      ...(mathConstructRanges !== undefined ? { mathConstructRanges } : {}),
      ...(mathCaretEntries !== undefined ? { mathCaretEntries } : {}),
      ...(mathBreakpoints !== undefined ? { mathBreakpoints } : {}),
      ...(params.source.svgBody !== undefined ? { mathSvgBody: params.source.svgBody } : {}),
    }],
  };
}

function displayMathSourceForPositionedItem(item: PositionedTexVListItem): TexMathBox | null {
  if (item.item.kind === 'display-math') {
    return item.item.box;
  }
  if (item.item.kind !== 'hbox') {
    return null;
  }
  return displayMathSourceForHBox(item.item);
}

function displayMathSourceForHBox(item: TexHBoxItem): TexMathBox | null {
  if (item.role?.kind !== 'display-align-row') {
    return null;
  }
  const hitMap = item.box.hitMap;
  if (hitMap?.kind !== 'tex-math') {
    return null;
  }
  if (
    typeof hitMap.sourceStart !== 'number' || !Number.isFinite(hitMap.sourceStart) ||
    typeof hitMap.sourceEnd !== 'number' || !Number.isFinite(hitMap.sourceEnd) ||
    typeof hitMap.contentStart !== 'number' || !Number.isFinite(hitMap.contentStart) ||
    typeof hitMap.contentEnd !== 'number' || !Number.isFinite(hitMap.contentEnd) ||
    typeof hitMap.width !== 'number' || !Number.isFinite(hitMap.width) ||
    typeof hitMap.height !== 'number' || !Number.isFinite(hitMap.height) ||
    typeof hitMap.depth !== 'number' || !Number.isFinite(hitMap.depth)
  ) {
    return null;
  }
  return {
    source: '',
    content: '',
    sourceStart: hitMap.sourceStart,
    sourceEnd: hitMap.sourceEnd,
    contentStart: hitMap.contentStart,
    contentEnd: hitMap.contentEnd,
    width: texLength(hitMap.width),
    height: texLength(hitMap.height),
    depth: texLength(hitMap.depth),
    ...(hitMap.caretMap !== undefined ? { caretMap: hitMap.caretMap } : {}),
    ...(hitMap.caretStops !== undefined ? { caretStops: hitMap.caretStops } : {}),
    ...(hitMap.constructRanges !== undefined ? { constructRanges: hitMap.constructRanges } : {}),
    ...(hitMap.breakpoints !== undefined ? { breakpoints: hitMap.breakpoints } : {}),
  };
}

function displayMathStopsForBox(
  box: TexMathBox,
  x: TexLineX,
  width: TexLength
): Stop[] {
  const stops = displayMathCaretStopsForBox(box, x, width);
  const rawLength = Math.max(0, Math.floor(box.sourceEnd - box.sourceStart));
  return markLineEndpoints(stops.map((stopX, index): Stop => ({
    offset: Math.max(0, Math.floor(box.sourceStart + index)),
    x: lineReportCoord(stopX),
    kind: 'math',
    lineStart: false,
    lineEnd: false,
  })).filter((stop, index) => index <= rawLength));
}

function displayMathCaretStopsForBox(
  box: Pick<TexMathBox, 'sourceStart' | 'sourceEnd' | 'caretStops'>,
  x: TexLineX,
  width: TexLength
): TexLineX[] {
  const rawLength = Math.max(0, Math.floor(box.sourceEnd - box.sourceStart));
  const localStops = box.caretStops;
  if (Array.isArray(localStops) && localStops.length === rawLength + 1) {
    return localStops.map((stop) => {
      const numericStop = Number(stop);
      return projectDisplayMathHBoxXToLine(
        texHBoxX(Math.max(
          0,
          Math.min(width, Number.isFinite(numericStop) ? numericStop : 0)
        )),
        x
      );
    });
  }
  return Array.from({ length: rawLength + 1 }, (_, index) =>
    texLineX(x + (rawLength > 0 ? (width * index) / rawLength : 0))
  );
}

function displayMathConstructRangesForBox<Space extends SourceCoordinateSpace>(
  box: Pick<TexMathBox, 'constructRanges'>,
  x: TexLineX,
  width: TexLength,
  sourceCoordinateSpace: Space
): LineSegmentReport<Space>['mathConstructRanges'] {
  const ranges = box.constructRanges;
  if (!ranges?.length) {
    return undefined;
  }
  return ranges.map((range) => ({
    sourceStartRaw: sourceOffsetForSpace(range.sourceStart, sourceCoordinateSpace),
    sourceEndRaw: sourceOffsetForSpace(range.sourceEnd, sourceCoordinateSpace),
    xStart: projectDisplayMathHBoxXToLine(
      texHBoxX(Math.max(0, Math.min(width, range.xStart))),
      x
    ),
    xEnd: projectDisplayMathHBoxXToLine(
      texHBoxX(Math.max(0, Math.min(width, range.xEnd))),
      x
    ),
  }));
}

function displayMathCaretEntriesForBox<Space extends SourceCoordinateSpace>(
  box: Pick<TexMathBox, 'caretMap'>,
  x: TexLineX,
  sourceCoordinateSpace: Space
): LineSegmentReport<Space>['mathCaretEntries'] {
  const entries = box.caretMap?.entries;
  if (!entries?.length) {
    return undefined;
  }
  return entries.map((entry) => ({
    sourceOffsetRaw: sourceOffsetForSpace(entry.sourceOffset, sourceCoordinateSpace),
    ...(entry.sourceSpan ? {
      sourceStartRaw: sourceOffsetForSpace(entry.sourceSpan.start, sourceCoordinateSpace),
      sourceEndRaw: sourceOffsetForSpace(entry.sourceSpan.end, sourceCoordinateSpace),
    } : {}),
    x: projectDisplayMathHBoxXToLine(
      entry.x,
      x
    ),
    y: projectDisplayMathHBoxYToLine(entry.y),
    height: entry.height,
    depth: entry.depth,
    kind: entry.kind,
    ...(entry.priority !== undefined ? { priority: entry.priority } : {}),
    ...(entry.caretExtent ? {
      caretTop: projectDisplayMathHBoxYToLine(entry.caretExtent.top),
      caretBottom: projectDisplayMathHBoxYToLine(entry.caretExtent.bottom),
    } : {}),
    hitBounds: {
      xStart: projectDisplayMathHBoxXToLine(
        entry.hitBounds.xStart,
        x
      ),
      xEnd: projectDisplayMathHBoxXToLine(
        entry.hitBounds.xEnd,
        x
      ),
      yStart: projectDisplayMathHBoxYToLine(entry.hitBounds.yStart),
      yEnd: projectDisplayMathHBoxYToLine(entry.hitBounds.yEnd),
    },
  }));
}

function displayMathBreakpointsForBox<Space extends SourceCoordinateSpace>(
  box: Pick<TexMathBox, 'breakpoints'>,
  x: TexLineX,
  width: TexLength,
  sourceCoordinateSpace: Space
): LineSegmentReport<Space>['mathBreakpoints'] {
  const breakpoints = box.breakpoints;
  if (!breakpoints?.length) {
    return undefined;
  }
  return breakpoints.map((breakpoint) => ({
    kind: breakpoint.kind,
    sourceOffsetRaw: sourceOffsetForSpace(breakpoint.sourceOffset, sourceCoordinateSpace),
    x: projectDisplayMathHBoxXToLine(
      texHBoxX(Math.max(0, Math.min(width, breakpoint.x))),
      x
    ),
    penalty: breakpoint.penalty,
  }));
}

function projectDisplayMathHBoxXToLine(
  position: TexHBoxX,
  lineOrigin: TexLineX
): TexLineX {
  return projectTexHBoxXToLine(position, texHBoxX(0), lineOrigin);
}

function projectDisplayMathHBoxYToLine(position: TexHBoxY): TexLineY {
  return projectTexHBoxYToLine(position, texHBoxY(0), texLineY(0));
}

function buildMathConstructRangesByLine(
  alignedSegments: readonly AlignedSegment[]
): Map<number, MathConstructRange[]> {
  const byLine = new Map<number, MathConstructRange[]>();
  for (const segment of alignedSegments) {
    if (segment.sourceKind !== 'math' || !segment.mathConstructRanges?.length) {
      continue;
    }
    const ranges = byLine.get(segment.lineIndex) ?? [];
    ranges.push(...segment.mathConstructRanges);
    byLine.set(segment.lineIndex, ranges);
  }
  return byLine;
}

function buildMathCaretEntriesByLine(
  alignedSegments: readonly AlignedSegment[]
): Map<number, MathCaretEntry[]> {
  const byLine = new Map<number, MathCaretEntry[]>();
  for (const segment of alignedSegments) {
    if (segment.sourceKind !== 'math' || !segment.mathCaretEntries?.length) {
      continue;
    }
    const entries = byLine.get(segment.lineIndex) ?? [];
    entries.push(...segment.mathCaretEntries);
    byLine.set(segment.lineIndex, entries);
  }
  return byLine;
}

function buildVisibleHyphenBreakOffsetByLine(
  report: ParagraphLayoutReport,
  alignedSegments: AlignedSegment[]
): Map<number, number> {
  const byLine = new Map<number, number>();

  for (const line of report.lines) {
    if (line.break?.kind !== 'hyphen' || !line.break.visibleHyphen) {
      continue;
    }
    const candidates = alignedSegments.filter(
      (segment) =>
        segment.lineIndex === line.lineIndex &&
        segment.sourceKind === 'text' &&
        segment.segment.runIndex === line.break?.runIndex
    );
    if (!candidates.length) {
      continue;
    }
    byLine.set(
      line.lineIndex,
      Math.max(...candidates.map((candidate) => candidate.rawEnd))
    );
  }

  return byLine;
}

function buildParagraphHitMap(
  layoutContext: unknown,
  report: ParagraphLayoutReport,
  sourceText: string,
  sourceTextStartOffset: number,
  containerElement: Element
): ParagraphHitMap {
  const aligned = alignSegmentsToSource(report, sourceText, sourceTextStartOffset);
  if (aligned.error) {
    throw new Error(aligned.error);
  }

  const lineGeometry = readLineGeometry(containerElement, report, layoutContext);
  const geometryByLineIndex = new Map(lineGeometry.map((entry) => [entry.lineIndex, entry]));
  const stopsByLine = buildStopsByLine(aligned.aligned);
  const visibleHyphenBreakOffsetByLine = buildVisibleHyphenBreakOffsetByLine(report, aligned.aligned);
  const mathConstructRangesByLine = buildMathConstructRangesByLine(aligned.aligned);
  const mathCaretEntriesByLine = buildMathCaretEntriesByLine(aligned.aligned);
  const lines = buildLineHitMaps(
    report,
    stopsByLine,
    geometryByLineIndex,
    sourceText.length,
    visibleHyphenBreakOffsetByLine,
    mathConstructRangesByLine,
    mathCaretEntriesByLine
  );
  const displayLines = buildDisplayMathLineHitMaps(layoutContext, report, containerElement);

  return {
    report,
    sourceText,
    lines: [...lines, ...displayLines],
  };
}

export interface KnuthPlassParagraphCaretStop {
  readonly offset: number;
  /** Line-frame x in report pt (same frame as `line.xStart`/segment x). */
  readonly x: number;
  readonly kind: 'text' | 'math' | 'space';
}

export interface KnuthPlassParagraphCaretStopsLine {
  readonly lineIndex: number;
  readonly kind: 'report' | 'display-math';
  /** Sorted by x, ties by ascending offset — the click map's stop order. */
  readonly stops: readonly KnuthPlassParagraphCaretStop[];
  /** Display-math rows only: box placement in the vlist frame. */
  readonly display?: { x: number; y: number; width: number; height: number };
}

/**
 * The ordered caret-stop domain of a paragraph, DOM-free: exactly the stops
 * `getKnuthPlassCaretFromPoint` can resolve a click to, derived from the
 * same alignment + stop-building pass as the hit map (single source of
 * truth). Display-math rows are included when the paragraph's positioned
 * vlist items are provided; only their client-rect conversion needs a DOM,
 * not the stops themselves.
 */
export function getKnuthPlassParagraphCaretStops(params: {
  report: ParagraphLayoutReport;
  sourceText: string;
  sourceTextStartOffset: number;
  vlistItems?: readonly PositionedTexVListItem[];
}): { lines: KnuthPlassParagraphCaretStopsLine[]; error: string | null } {
  const aligned = alignSegmentsToSource(
    params.report,
    params.sourceText,
    params.sourceTextStartOffset
  );
  if (aligned.error) {
    return { lines: [], error: aligned.error };
  }
  let stopsByLine: Map<number, Stop[]>;
  try {
    stopsByLine = buildStopsByLine(aligned.aligned);
  } catch (error) {
    return { lines: [], error: error instanceof Error ? error.message : String(error) };
  }
  const lines: KnuthPlassParagraphCaretStopsLine[] = [...stopsByLine.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([lineIndex, stops]) => ({
      lineIndex,
      kind: 'report',
      stops: stops.map((stop) => ({
        offset: stop.offset,
        x: Number(stop.x),
        kind: stop.kind,
      })),
    }));

  const baseLineIndex = Math.max(-1, ...params.report.lines.map((line) => line.lineIndex));
  const displayLines = (params.vlistItems
    ? flattenPositionedTexVListItems(params.vlistItems)
    : []
  ).flatMap((item, displayIndex): KnuthPlassParagraphCaretStopsLine[] => {
    const source = displayMathSourceForPositionedItem(item);
    if (!source) {
      return [];
    }
    const metrics = item.metrics;
    const width = texLength(Math.max(0, metrics.width));
    const sourceStart = Math.max(0, Math.floor(source.sourceStart));
    const sourceEnd = Math.max(sourceStart, Math.floor(source.sourceEnd));
    if (sourceEnd <= sourceStart || width <= EPSILON) {
      return [];
    }
    const xStart = projectTexVListXToLine(item.x, texVListX(0), texLineX(0));
    const y = Number(item.y);
    if (!Number.isFinite(xStart) || !Number.isFinite(y)) {
      return [];
    }
    const stops = displayMathStopsForBox(source, xStart, width);
    if (!stops.length) {
      return [];
    }
    return [{
      lineIndex: baseLineIndex + 1 + displayIndex,
      kind: 'display-math',
      stops: stops.map((stop) => ({
        offset: stop.offset,
        x: Number(stop.x),
        kind: stop.kind,
      })),
      display: {
        x: Number(xStart),
        y,
        width: Number(width),
        height: Math.max(1, metrics.height + metrics.depth),
      },
    }];
  });

  return { lines: [...lines, ...displayLines], error: null };
}

async function getParagraphHitMap(
  layoutContext: unknown,
  report: ParagraphLayoutReport,
  sourceText: string,
  sourceTextStartOffset: number,
  containerElement: Element
): Promise<ParagraphHitMap> {
  if (!layoutContext || typeof layoutContext !== 'object') {
    return buildParagraphHitMap(layoutContext, report, sourceText, sourceTextStartOffset, containerElement);
  }

  let map = paragraphCacheByOutput.get(layoutContext);
  if (!map) {
    map = new Map<string, CachedParagraphEntry>();
    paragraphCacheByOutput.set(layoutContext, map);
  }

  const existing = map.get(report.paragraphId);
  const containerGeometry = readContainerGeometrySnapshot(containerElement);
  if (
    existing?.report === report &&
    existing.sourceText === sourceText &&
    existing.sourceTextStartOffset === sourceTextStartOffset &&
    existing.containerElement === containerElement &&
    sameContainerGeometry(existing.containerGeometry, containerGeometry)
  ) {
    return existing.mapPromise;
  }

  const mapPromise = Promise.resolve().then(() => buildParagraphHitMap(
    layoutContext,
    report,
    sourceText,
    sourceTextStartOffset,
    containerElement
  )).catch((error: unknown) => {
    const current = map.get(report.paragraphId);
    if (current?.mapPromise === mapPromise) {
      map.delete(report.paragraphId);
    }
    throw error;
  });

  map.set(report.paragraphId, {
    sourceText,
    sourceTextStartOffset,
    report,
    containerElement,
    containerGeometry,
    mapPromise,
  });

  return mapPromise;
}

function nearestStopByX(stops: Stop[], x: number): Stop {
  let best = requireArrayValue(stops, 0);
  let bestDistance = Math.abs(best.x - x);
  for (let i = 1; i < stops.length; i++) {
    const candidate = requireArrayValue(stops, i);
    const distance = Math.abs(candidate.x - x);
    if (distance < bestDistance - EPSILON) {
      best = candidate;
      bestDistance = distance;
      continue;
    }
    if (Math.abs(distance - bestDistance) < EPSILON && candidate.offset < best.offset) {
      best = candidate;
    }
  }
  return best;
}

function nearestMathCaretEntryByPoint(
  entries: readonly MathCaretEntry[],
  point: MathBaselinePoint
): MathCaretEntry | null {
  const containing = entries.filter((entry) =>
    point.x >= entry.hitBounds.xStart - EPSILON &&
    point.x <= entry.hitBounds.xEnd + EPSILON &&
    point.y >= entry.hitBounds.yStart - EPSILON &&
    point.y <= entry.hitBounds.yEnd + EPSILON
  );
  if (!containing.length) {
    return null;
  }
  let best = requireArrayValue(containing, 0);
  let bestDistance = mathCaretEntryDistance(best, point);
  for (let index = 1; index < containing.length; index += 1) {
    const candidate = requireArrayValue(containing, index);
    const distance = mathCaretEntryDistance(candidate, point);
    if ((candidate.priority ?? 0) > (best.priority ?? 0)) {
      best = candidate;
      bestDistance = distance;
      continue;
    }
    if ((candidate.priority ?? 0) < (best.priority ?? 0)) {
      continue;
    }
    if (distance < bestDistance - EPSILON) {
      best = candidate;
      bestDistance = distance;
      continue;
    }
    if (
      Math.abs(distance - bestDistance) <= EPSILON &&
      candidate.sourceOffsetRaw < best.sourceOffsetRaw
    ) {
      best = candidate;
    }
  }
  return best;
}

function mathCaretEntryDistance(
  entry: MathCaretEntry,
  point: MathBaselinePoint
): number {
  const dx = point.x - entry.x;
  const dy = point.y - mathCaretEntryCenterY(entry);
  return dx * dx + dy * dy;
}

function stopFromMathCaretEntry(entry: MathCaretEntry): Stop {
  return {
    offset: entry.sourceOffsetRaw,
    x: entry.x,
    y: entry.y,
    kind: 'math',
    lineStart: false,
    lineEnd: false,
  };
}

function mathCaretEntryCenterY(entry: MathCaretEntry): MathBaselineCoord {
  return mathBaselineCoord(entry.y + (entry.depth - entry.height) / 2);
}

function bestMathCaretEntryForOffset(
  entries: readonly MathCaretEntry[] | undefined,
  offset: number
): MathCaretEntry | null {
  const exact = entries?.filter((entry) => entry.sourceOffsetRaw === offset) ?? [];
  if (!exact.length) {
    return null;
  }
  return exact.sort((left, right) =>
    (right.priority ?? 0) - (left.priority ?? 0) ||
    mathCaretOffsetAnchorScore(right, offset) - mathCaretOffsetAnchorScore(left, offset) ||
    left.y - right.y ||
    left.x - right.x
  )[0] ?? null;
}

/**
 * The math caret entry for an offset on a given side of the items there:
 * an item ending at the offset inside `within` ('after'), or one starting
 * there inside it ('before'). Null when the layout has no such entry.
 */
function edgeMathCaretEntry(
  entries: readonly MathCaretEntry[] | undefined,
  offset: number,
  edge: NonNullable<PointFromOffsetParams['edge']>
): MathCaretEntry | null {
  if (edge.whole && edge.side === 'after') {
    // After a whole item: its start entry's level, at its right edge.
    const start = edgeMathCaretEntry(entries, edge.within.from, { side: 'before', within: edge.within });
    const inside = entries?.filter((entry) =>
      entry.sourceOffsetRaw >= edge.within.from && entry.sourceOffsetRaw <= edge.within.to) ?? [];
    if (!start || inside.length === 0) {
      return null;
    }
    return { ...start, x: inside.reduce((right, entry) => (entry.x > right ? entry.x : right), start.x) };
  }
  const matching = entries?.filter((entry) => {
    if (entry.sourceOffsetRaw !== offset || entry.sourceStartRaw == null || entry.sourceEndRaw == null) {
      return false;
    }
    return edge.side === 'after'
      ? entry.sourceEndRaw === offset && entry.sourceStartRaw >= edge.within.from && entry.sourceStartRaw < offset
      : entry.sourceStartRaw === offset && entry.sourceEndRaw <= edge.within.to && entry.sourceEndRaw > offset;
  }) ?? [];
  return matching.sort((left, right) => (right.priority ?? 0) - (left.priority ?? 0))[0] ?? null;
}

function mathCaretOffsetAnchorScore(entry: MathCaretEntry, offset: number): number {
  if (entry.sourceStartRaw === offset) {
    return 2;
  }
  if (entry.sourceEndRaw === offset) {
    return 1;
  }
  return 0;
}

interface MathSelectionLocalBox {
  xStart: TexLineX;
  xEnd: TexLineX;
  yStart: MathBaselineCoord;
  yEnd: MathBaselineCoord;
}

function mathSelectionLocalBoxesForRange(
  line: LineHitMap,
  rangeStart: number,
  rangeEnd: number,
  startStop: Stop,
  endStop: Stop
): MathSelectionLocalBox[] {
  if (
    startStop.kind !== 'math' ||
    endStop.kind !== 'math' ||
    !line.mathCaretEntries.length ||
    !mathSelectionContainedBySingleSegment(line, rangeStart, rangeEnd)
  ) {
    return [];
  }
  const selectedEntries = line.mathCaretEntries.filter((entry) =>
    mathCaretEntryContainedByRange(entry, rangeStart, rangeEnd)
  );
  if (!selectedEntries.length) {
    return [];
  }
  const visibleEntries = selectedEntries.filter((entry) =>
    entry.hitBounds.yEnd - entry.hitBounds.yStart > EPSILON
  );
  if (!visibleEntries.length) {
    return [];
  }
  const startEntry = bestMathCaretEntryForOffset(line.mathCaretEntries, startStop.offset);
  const endEntry = bestMathCaretEntryForOffset(line.mathCaretEntries, endStop.offset);
  // The selected items' boxes, and the carets at the range's ends: an end caret's own item
  // (the `\nabla` after `\lambda_i`) can lie outside the range.
  return mathSelectionEntryRowGroups(visibleEntries).map((group) => {
    const ends = [startEntry, endEntry].filter((entry): entry is MathCaretEntry =>
      entry != null && mathCaretEntryOverlapsRow(entry, group));
    return {
      xStart: lineReportCoord(Math.min(...group.entries.map((entry) => entry.hitBounds.xStart), ...ends.map((entry) => entry.x))),
      xEnd: lineReportCoord(Math.max(...group.entries.map((entry) => entry.hitBounds.xEnd), ...ends.map((entry) => entry.x))),
      yStart: group.yStart,
      yEnd: group.yEnd,
    };
  });
}

interface MathSelectionEntryRowGroup {
  entries: MathCaretEntry[];
  yStart: MathBaselineCoord;
  yEnd: MathBaselineCoord;
}

function mathSelectionEntryRowGroups(entries: readonly MathCaretEntry[]): MathSelectionEntryRowGroup[] {
  const groups: MathSelectionEntryRowGroup[] = [];
  for (const entry of [...entries].sort((left, right) =>
    left.hitBounds.yStart - right.hitBounds.yStart ||
    left.hitBounds.yEnd - right.hitBounds.yEnd ||
    left.hitBounds.xStart - right.hitBounds.xStart
  )) {
    const group = groups.find((candidate) => mathCaretEntryOverlapsRow(entry, candidate));
    if (!group) {
      groups.push({
        entries: [entry],
        yStart: entry.hitBounds.yStart,
        yEnd: entry.hitBounds.yEnd,
      });
      continue;
    }
    group.entries.push(entry);
    group.yStart = mathBaselineCoord(Math.min(group.yStart, entry.hitBounds.yStart));
    group.yEnd = mathBaselineCoord(Math.max(group.yEnd, entry.hitBounds.yEnd));
  }
  return groups;
}

function mathCaretEntryOverlapsRow(
  entry: MathCaretEntry,
  row: Pick<MathSelectionEntryRowGroup, 'yStart' | 'yEnd'>
): boolean {
  return entry.hitBounds.yStart <= row.yEnd + EPSILON &&
    entry.hitBounds.yEnd >= row.yStart - EPSILON;
}

function mathSelectionContainedBySingleSegment(
  line: LineHitMap,
  rangeStart: number,
  rangeEnd: number
): boolean {
  return line.reportLine.segments.some((segment) => {
    if (segment.kind !== 'math' && segment.sourceKind !== 'math') {
      return false;
    }
    const sourceStart = Number(segment.sourceStartRaw);
    const sourceEnd = Number(segment.sourceEndRaw);
    return Number.isFinite(sourceStart) &&
      Number.isFinite(sourceEnd) &&
      rangeStart >= sourceStart &&
      rangeEnd <= sourceEnd;
  });
}

function mathSelectionClientHeight(
  line: LineHitMap,
  reportLine: ParagraphLayoutReport['lines'][number],
  localX: TexLineX,
  box: MathSelectionLocalBox
): Px {
  const top = lineLocalClientPoint(line, reportLine, localX, mathBaselineYToLineY(reportLine, box.yStart));
  const bottom = lineLocalClientPoint(line, reportLine, localX, mathBaselineYToLineY(reportLine, box.yEnd));
  return px(Math.max(1, Math.hypot(bottom.x - top.x, bottom.y - top.y)));
}

function selectionRectForLineLocalSpan(
  line: LineHitMap,
  reportLine: ParagraphLayoutReport['lines'][number],
  startOffset: number,
  endOffset: number,
  localStartX: TexLineX,
  localEndX: TexLineX,
  localCenterY: TexLineY,
  height: Px,
  normalOffset: Px
): SelectionRect | null {
  const startPoint = lineLocalClientPoint(line, reportLine, localStartX, localCenterY);
  const endPoint = lineLocalClientPoint(line, reportLine, localEndX, localCenterY);
  const segmentWidth = Math.hypot(endPoint.x - startPoint.x, endPoint.y - startPoint.y);
  if (segmentWidth <= EPSILON) {
    return null;
  }
  const baselineCenterX = (startPoint.x + endPoint.x) / 2;
  const baselineCenterY = (startPoint.y + endPoint.y) / 2;
  const normal = lineNormalUnit(line);
  const centerX = baselineCenterX + normal.x * normalOffset;
  const centerY = baselineCenterY + normal.y * normalOffset;
  const left = centerX - segmentWidth / 2;

  return {
    lineIndex: line.lineIndex,
    startOffset,
    endOffset,
    bounds: clientBounds(
      px(left),
      px(centerY - height / 2),
      px(left + Math.max(1, segmentWidth)),
      px(centerY + height / 2)
    ),
    center: makeClientPoint(px(centerX), px(centerY)),
    rotationDeg: (Math.atan2(line.screenMatrix.b, line.screenMatrix.a) * 180) / Math.PI,
  };
}

function mathCaretEntryContainedByRange(
  entry: MathCaretEntry,
  rangeStart: number,
  rangeEnd: number
): boolean {
  const sourceStart = entry.sourceStartRaw;
  const sourceEnd = entry.sourceEndRaw;
  return sourceStart !== undefined &&
    sourceEnd !== undefined &&
    sourceEnd > sourceStart &&
    sourceStart >= rangeStart &&
    sourceEnd <= rangeEnd;
}

function stopForOffset(line: LineHitMap, offset: number, preferLineStart: boolean): Stop | null {
  const exact = line.stopsByOffsetExact.get(offset) ?? [];
  if (!exact.length) {
    return null;
  }
  if (preferLineStart) {
    return exact.find((entry) => entry.lineStart) ?? exact[0] ?? null;
  }
  return exact.find((entry) => entry.lineEnd) ?? exact[exact.length - 1] ?? null;
}

function firstStopAtOrAfter(line: LineHitMap, offset: number): Stop | null {
  const exact = stopForOffset(line, offset, true);
  if (exact) {
    return exact;
  }
  for (const stop of line.stopsByOffset) {
    if (stop.offset > offset) {
      return stop;
    }
  }
  return null;
}

function lastStopAtOrBefore(line: LineHitMap, offset: number): Stop | null {
  const exact = stopForOffset(line, offset, false);
  if (exact) {
    return exact;
  }
  for (let index = line.stopsByOffset.length - 1; index >= 0; index -= 1) {
    const stop = requireArrayValue(line.stopsByOffset, index);
    if (stop.offset < offset) {
      return stop;
    }
  }
  return null;
}

function offsetPreferenceScore(line: LineHitMap, stop: Stop, offset: number): number {
  if (
    stop.lineEnd &&
    line.breakInfo?.kind === 'hyphen' &&
    line.breakInfo.visibleHyphen &&
    line.visibleHyphenBreakOffset === offset
  ) {
    return 3;
  }
  if (stop.lineStart) {
    return 2;
  }
  if (stop.lineEnd) {
    return 1;
  }
  return 0;
}

function findBestStopForOffset(lines: LineHitMap[], offset: number): { line: LineHitMap; stop: Stop } | null {
  let best: { line: LineHitMap; stop: Stop } | null = null;

  for (const line of lines) {
    const breakPrefersLineEnd =
      line.breakInfo?.kind === 'hyphen' &&
      line.breakInfo.visibleHyphen &&
      line.visibleHyphenBreakOffset === offset;
    const candidate = stopForOffset(line, offset, !breakPrefersLineEnd);
    if (!candidate) {
      continue;
    }
    if (!best) {
      best = { line, stop: candidate };
      continue;
    }
    const candidateScore = offsetPreferenceScore(line, candidate, offset);
    const bestScore = offsetPreferenceScore(best.line, best.stop, offset);
    if (candidateScore > bestScore) {
      best = { line, stop: candidate };
      continue;
    }
    if (candidateScore === bestScore && candidate.x < best.stop.x) {
      best = { line, stop: candidate };
    }
  }

  return best;
}

function findNearestStopForOffset(
  lines: LineHitMap[],
  offset: number
): { line: LineHitMap; stop: Stop } | null {
  let best: { line: LineHitMap; stop: Stop } | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  let bestScore = -1;

  for (const line of lines) {
    for (const stop of line.stopsByOffset) {
      const distance = Math.abs(stop.offset - offset);
      if (distance < bestDistance - EPSILON) {
        best = { line, stop };
        bestDistance = distance;
        bestScore = offsetPreferenceScore(line, stop, offset);
        continue;
      }

      if (Math.abs(distance - bestDistance) > EPSILON || !best) {
        continue;
      }

      const score = offsetPreferenceScore(line, stop, offset);
      if (score > bestScore) {
        best = { line, stop };
        bestScore = score;
        continue;
      }

      if (
        score === bestScore &&
        (stop.offset < best.stop.offset ||
          (stop.offset === best.stop.offset && stop.x < best.stop.x))
      ) {
        best = { line, stop };
      }
    }
  }

  return best;
}

function inferLineByClientPoint(
  hitMap: ParagraphHitMap,
  clientPoint: ClientPoint
): LineHitMap {
  const reportLineByIndex = new Map(
    hitMap.report.lines.map((line) => [line.lineIndex, line])
  );
  let best: LineHitMap | null = null;
  let bestNormalDistance = Number.POSITIVE_INFINITY;
  let bestOutsideDistance = Number.POSITIVE_INFINITY;
  let bestFallbackDistance = Number.POSITIVE_INFINITY;

  for (const line of hitMap.lines) {
    const reportLine = reportLineByIndex.get(line.lineIndex) ?? line.reportLine;

    const origin = lineBaselineOriginPoint(line, reportLine);
    const reportLineEnd = Number(reportLine.xEnd);
    const reportLineStart = Number(reportLine.xStart);
    const effectiveLineEnd =
      Number.isFinite(reportLineEnd)
        ? reportLineEnd
        : Number.isFinite(reportLineStart)
          ? reportLineStart
          : 0;
    const end = lineLocalClientPoint(line, reportLine, lineReportCoord(effectiveLineEnd));
    const tangent = lineTangentUnit(line);
    const normal = lineNormalUnit(line);
    const dx = clientPoint.x - origin.x;
    const dy = clientPoint.y - origin.y;
    const normalPosition = dx * normal.x + dy * normal.y;
    const normalOffset = lineBoxNormalOffset(line, reportLine);
    const normalHalfHeight = lineClientHeight(line, reportLine) / 2;
    const normalMin = normalOffset - normalHalfHeight;
    const normalMax = normalOffset + normalHalfHeight;
    let normalDistance = normalPosition < normalMin
      ? normalMin - normalPosition
      : normalPosition > normalMax
        ? normalPosition - normalMax
        : 0;
    const tangentPosition = dx * tangent.x + dy * tangent.y;
    const lineLength = Math.max(0, Math.hypot(end.x - origin.x, end.y - origin.y));
    let outsideDistance = 0;
    if (tangentPosition < 0) {
      outsideDistance = -tangentPosition;
    } else if (tangentPosition > lineLength) {
      outsideDistance = tangentPosition - lineLength;
    }
    let fallbackDistance = Math.abs(clientPoint.y - line.clientCenterY);
    const mathLinePoint = clientToLineLocalPoint(line, reportLine, clientPoint);
    const mathPoint = linePointToMathBaselinePoint(reportLine, mathLinePoint);
    const mathEntry = nearestMathCaretEntryByPoint(line.mathCaretEntries, mathPoint);
    if (mathEntry) {
      normalDistance = 0;
      outsideDistance = 0;
      fallbackDistance = Math.sqrt(mathCaretEntryDistance(mathEntry, mathPoint));
    }

    const betterNormal = normalDistance < bestNormalDistance - EPSILON;
    const tiedNormal = Math.abs(normalDistance - bestNormalDistance) <= EPSILON;
    const betterOutside = outsideDistance < bestOutsideDistance - EPSILON;
    const tiedOutside = Math.abs(outsideDistance - bestOutsideDistance) <= EPSILON;
    const betterFallback = fallbackDistance < bestFallbackDistance - EPSILON;

    if (
      !best ||
      betterNormal ||
      (tiedNormal && betterOutside) ||
      (tiedNormal && tiedOutside && betterFallback)
    ) {
      best = line;
      bestNormalDistance = normalDistance;
      bestOutsideDistance = outsideDistance;
      bestFallbackDistance = fallbackDistance;
    }
  }

  return requireDefined(best, "Hit map must contain at least one line.");
}

function mapBuildFailureCode(message: string): CaretMappingErrorCode {
  if (/opening|closing|parse/i.test(message)) {
    return 'source-parse-error';
  }
  if (/rect|svg|geometry|rendered line|screen transform|viewBox|report width|xStart|xEnd/i.test(message)) {
    return 'geometry-error';
  }
  return 'alignment-error';
}

type HitMapResolution<T extends ResultBase> =
  | { kind: 'resolved'; hitMap: ParagraphHitMap }
  | { kind: 'error'; result: T };

async function resolveHitMap<T extends ResultBase>(
  layoutContext: unknown,
  params: CaretBaseParams,
  createError: CaretMappingErrorFactory<T>
): Promise<HitMapResolution<T>> {
  const { paragraphId, sourceText, containerElement } = params;
  const sourceTextStartOffset = Math.floor(params.sourceTextStartOffset ?? 0);
  if (!Number.isFinite(sourceTextStartOffset) || sourceTextStartOffset < 0) {
    return {
      kind: 'error',
      result: createError('invalid-params', 'sourceTextStartOffset must be a non-negative integer.'),
    };
  }
  const { report } = findReportByParagraphId(layoutContext, paragraphId);
  if (!report) {
    return {
      kind: 'error',
      result: createError(
        'paragraph-not-found',
        `Paragraph '${paragraphId}' was not found in Knuth-Plass reports.`
      ),
    };
  }
  const requestedSourceSpace = params.sourceCoordinateSpace ?? 'layout';
  if (report.sourceCoordinateSpace !== requestedSourceSpace) {
    return {
      kind: 'error',
      result: createError(
        'alignment-error',
        `Paragraph '${paragraphId}' uses ${report.sourceCoordinateSpace} source coordinates, ` +
          `but the hit-test source was declared as ${requestedSourceSpace}.`
      ),
    };
  }

  let hitMap: ParagraphHitMap;
  try {
    hitMap = await getParagraphHitMap(
      layoutContext,
      report,
      sourceText,
      sourceTextStartOffset,
      containerElement
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to build paragraph caret map.';
    return {
      kind: 'error',
      result: createError(mapBuildFailureCode(message), message),
    };
  }

  if (!hitMap.lines.length) {
    return {
      kind: 'error',
      result: createError('alignment-error', 'Paragraph hitmap contains no line data.'),
    };
  }

  return { kind: 'resolved', hitMap };
}

export function getKnuthPlassCaretFromPoint(
  layoutContext: unknown,
  params: Partial<CaretFromPointParams<'document'>> & { sourceCoordinateSpace: 'document' }
): Promise<CaretHitResult<'document'>>;
export function getKnuthPlassCaretFromPoint(
  layoutContext: unknown,
  params: (Partial<CaretFromPointParams<'layout'>> & { sourceCoordinateSpace?: 'layout' }) | null | undefined
): Promise<CaretHitResult<'layout'>>;
export async function getKnuthPlassCaretFromPoint(
  layoutContext: unknown,
  params: Partial<CaretFromPointParams> | null | undefined
): Promise<CaretHitResult> {
  const paragraphId = String(params?.paragraphId ?? '');
  const createError = createCaretMappingErrorFactory(paragraphId, {
    offset: null,
    lineIndex: null,
    kind: null,
  });
  if (!params || !paragraphId || typeof params.sourceText !== 'string' || !params.containerElement || !params.clientPoint) {
    return createError(
      'invalid-params',
      'Expected paragraphId, sourceText, containerElement, and clientPoint.'
    );
  }

  const resolution = await resolveHitMap(
    layoutContext,
    {
      paragraphId,
      sourceText: params.sourceText,
      ...(params.sourceTextStartOffset !== undefined ? { sourceTextStartOffset: params.sourceTextStartOffset } : {}),
      ...(params.sourceCoordinateSpace !== undefined ? { sourceCoordinateSpace: params.sourceCoordinateSpace } : {}),
      containerElement: params.containerElement,
    },
    createError
  );
  if (resolution.kind === 'error') {
    return resolution.result;
  }
  const { hitMap } = resolution;

  const line = inferLineByClientPoint(hitMap, params.clientPoint);
  const reportLine = line.reportLine;

  const linePoint = clientToLineLocalPoint(line, reportLine, params.clientPoint);
  const mathPoint = linePointToMathBaselinePoint(reportLine, linePoint);
  const mathEntry = nearestMathCaretEntryByPoint(line.mathCaretEntries, mathPoint);
  const stop = mathEntry ? stopFromMathCaretEntry(mathEntry) : nearestStopByX(line.stopsByX, linePoint.x);
  const sourceStart = Math.floor(params.sourceTextStartOffset ?? 0);
  const sourceEnd = sourceStart + params.sourceText.length;
  if (stop.offset < sourceStart || stop.offset > sourceEnd) {
    return createError(
      'alignment-error',
      `Measured stop offset ${stop.offset} is outside source bounds.`
    );
  }

  return {
    ok: true,
    paragraphId,
    offset: sourceOffsetForSpace(
      stop.offset,
      params.sourceCoordinateSpace ?? 'layout'
    ),
    lineIndex: line.lineIndex,
    kind: stop.kind,
    error: null,
  };
}

export function getKnuthPlassPointFromOffset(
  layoutContext: unknown,
  params: Partial<PointFromOffsetParams<'document'>> & { sourceCoordinateSpace: 'document' }
): Promise<CaretPointResult<'document'>>;
export function getKnuthPlassPointFromOffset(
  layoutContext: unknown,
  params: (Partial<PointFromOffsetParams<'layout'>> & { sourceCoordinateSpace?: 'layout' }) | null | undefined
): Promise<CaretPointResult<'layout'>>;
export async function getKnuthPlassPointFromOffset(
  layoutContext: unknown,
  params: Partial<PointFromOffsetParams> | null | undefined
): Promise<CaretPointResult> {
  const paragraphId = String(params?.paragraphId ?? '');
  const createError = createCaretMappingErrorFactory(paragraphId, {
    offset: null,
    lineIndex: null,
    lineLocalX: null,
    clientPoint: null,
    rotationDeg: null,
    kind: null,
  });
  if (!params || !paragraphId || typeof params.sourceText !== 'string' || !params.containerElement) {
    return createError(
      'invalid-params',
      'Expected paragraphId, sourceText, containerElement, and offset.'
    );
  }

  const resolution = await resolveHitMap(
    layoutContext,
    {
      paragraphId,
      sourceText: params.sourceText,
      ...(params.sourceTextStartOffset !== undefined ? { sourceTextStartOffset: params.sourceTextStartOffset } : {}),
      ...(params.sourceCoordinateSpace !== undefined ? { sourceCoordinateSpace: params.sourceCoordinateSpace } : {}),
      containerElement: params.containerElement,
    },
    createError
  );
  if (resolution.kind === 'error') {
    return resolution.result;
  }
  const { hitMap } = resolution;

  const sourceStart = Math.floor(params.sourceTextStartOffset ?? 0);
  const sourceEnd = sourceStart + params.sourceText.length;
  const targetOffset = clamp(Math.floor(params.offset ?? sourceStart), sourceStart, sourceEnd);
  const exact = findBestStopForOffset(hitMap.lines, targetOffset);
  const selected = exact ?? findNearestStopForOffset(hitMap.lines, targetOffset);
  if (!selected) {
    return createError(
      'alignment-error',
      `Offset ${targetOffset} has no measured caret stop.`
    );
  }

  const reportLine = selected.line.reportLine;

  const mathPointEntry = selected.stop.kind === 'math'
    ? (params.edge ? edgeMathCaretEntry(selected.line.mathCaretEntries, selected.stop.offset, params.edge) : null) ??
      bestMathCaretEntryForOffset(selected.line.mathCaretEntries, selected.stop.offset)
    : null;
  const mathLocalY = mathPointEntry
    ? mathCaretEntryCenterY(mathPointEntry)
    : selected.stop.kind === 'math' && selected.stop.y !== undefined
      ? selected.stop.y
      : null;
  const pointX = mathPointEntry?.x ?? selected.stop.x;
  const pointY = mathLocalY === null
    ? lineReportY(0)
    : mathBaselineYToLineY(reportLine, mathLocalY);
  const localPoint = lineLocalClientPoint(selected.line, reportLine, pointX, pointY);
  const normal = lineNormalUnit(selected.line);
  const normalOffset = mathLocalY === null ? lineBoxNormalOffset(selected.line, reportLine) : px(0);
  const clientPoint = makeClientPoint(
    px(localPoint.x + normal.x * normalOffset),
    px(localPoint.y + normal.y * normalOffset)
  );
  const caretExtent = mathPointEntry
    ? {
        caretTop: lineLocalClientPoint(selected.line, reportLine, pointX, mathBaselineYToLineY(reportLine,
          mathBaselineCoord(mathPointEntry.caretTop ?? mathPointEntry.y - mathPointEntry.height))),
        caretBottom: lineLocalClientPoint(selected.line, reportLine, pointX, mathBaselineYToLineY(reportLine,
          mathBaselineCoord(mathPointEntry.caretBottom ?? mathPointEntry.y + mathPointEntry.depth))),
      }
    : {};

  return {
    ...caretExtent,
    ok: true,
    paragraphId,
    offset: sourceOffsetForSpace(
      selected.stop.offset,
      params.sourceCoordinateSpace ?? 'layout'
    ),
    lineIndex: selected.line.lineIndex,
    lineLocalX: pointX,
    clientPoint,
    rotationDeg: (Math.atan2(selected.line.screenMatrix.b, selected.line.screenMatrix.a) * 180) / Math.PI,
    kind: selected.stop.kind,
    error: null,
  };
}

export function getKnuthPlassSelectionRects(
  layoutContext: unknown,
  params: Partial<SelectionRectsParams<'document'>> & { sourceCoordinateSpace: 'document' }
): Promise<SelectionRectsResult<'document'>>;
export function getKnuthPlassSelectionRects(
  layoutContext: unknown,
  params: (Partial<SelectionRectsParams<'layout'>> & { sourceCoordinateSpace?: 'layout' }) | null | undefined
): Promise<SelectionRectsResult<'layout'>>;
export async function getKnuthPlassSelectionRects(
  layoutContext: unknown,
  params: Partial<SelectionRectsParams> | null | undefined
): Promise<SelectionRectsResult> {
  const paragraphId = String(params?.paragraphId ?? '');
  const sourceCoordinateSpace = params?.sourceCoordinateSpace ?? 'layout';
  const createError = createCaretMappingErrorFactory(paragraphId, {
    startOffset: sourceOffsetForSpace(0, sourceCoordinateSpace),
    endOffset: sourceOffsetForSpace(0, sourceCoordinateSpace),
    rects: [],
  });
  if (!params || !paragraphId || typeof params.sourceText !== 'string' || !params.containerElement) {
    return createError(
      'invalid-params',
      'Expected paragraphId, sourceText, containerElement, startOffset, and endOffset.'
    );
  }

  const resolution = await resolveHitMap(
    layoutContext,
    {
      paragraphId,
      sourceText: params.sourceText,
      ...(params.sourceTextStartOffset !== undefined ? { sourceTextStartOffset: params.sourceTextStartOffset } : {}),
      ...(params.sourceCoordinateSpace !== undefined ? { sourceCoordinateSpace: params.sourceCoordinateSpace } : {}),
      containerElement: params.containerElement,
    },
    createError
  );
  if (resolution.kind === 'error') {
    return resolution.result;
  }
  const { hitMap } = resolution;

  const sourceStart = Math.floor(params.sourceTextStartOffset ?? 0);
  const sourceEnd = sourceStart + params.sourceText.length;
  const start = clamp(Math.floor(params.startOffset ?? sourceStart), sourceStart, sourceEnd);
  const end = clamp(Math.floor(params.endOffset ?? sourceStart), sourceStart, sourceEnd);
  const rangeStart = Math.min(start, end);
  const rangeEnd = Math.max(start, end);
  if (rangeStart === rangeEnd) {
    return {
      ok: true,
      paragraphId,
      startOffset: sourceOffsetForSpace(rangeStart, sourceCoordinateSpace),
      endOffset: sourceOffsetForSpace(rangeEnd, sourceCoordinateSpace),
      rects: [],
      error: null,
    };
  }

  const rects: SelectionRect[] = [];

  for (const line of hitMap.lines) {
    if (rangeEnd < line.minOffset || rangeStart > line.maxOffset) {
      continue;
    }

    const startStop = firstStopAtOrAfter(line, rangeStart);
    const endStop = lastStopAtOrBefore(line, rangeEnd);
    if (!startStop || !endStop) {
      continue;
    }
    if (endStop.offset < startStop.offset) {
      continue;
    }
    const reportLine = line.reportLine;
    const mathSelectionBoxes = mathSelectionLocalBoxesForRange(line, rangeStart, rangeEnd, startStop, endStop);
    if (mathSelectionBoxes.length) {
      for (const mathSelectionBox of mathSelectionBoxes) {
        const rect = selectionRectForLineLocalSpan(
          line,
          reportLine,
          startStop.offset,
          endStop.offset,
          mathSelectionBox.xStart,
          mathSelectionBox.xEnd,
          mathBaselineYToLineY(
            reportLine,
            mathBaselineCoord((mathSelectionBox.yStart + mathSelectionBox.yEnd) / 2)
          ),
          mathSelectionClientHeight(line, reportLine, mathSelectionBox.xStart, mathSelectionBox),
          px(0)
        );
        if (rect) {
          rects.push(rect);
        }
      }
      continue;
    }

    const selectedMathConstructs = line.mathConstructRanges.filter((range) =>
      rangeEnd > range.sourceStartRaw && rangeStart < range.sourceEndRaw
    );
    const localStartX = lineReportCoord(Math.min(
      startStop.x,
      ...selectedMathConstructs.map((range) => range.xStart)
    ));
    const localEndX = lineReportCoord(Math.max(
      endStop.x,
      ...selectedMathConstructs.map((range) => range.xEnd)
    ));
    const rect = selectionRectForLineLocalSpan(
      line,
      reportLine,
      startStop.offset,
      endStop.offset,
      localStartX,
      localEndX,
      lineReportY(0),
      lineClientHeight(line, reportLine),
      lineBoxNormalOffset(line, reportLine)
    );
    if (rect) {
      rects.push(rect);
    }
  }

  return {
    ok: true,
    paragraphId,
    startOffset: sourceOffsetForSpace(rangeStart, sourceCoordinateSpace),
    endOffset: sourceOffsetForSpace(rangeEnd, sourceCoordinateSpace),
    rects,
    error: null,
  };
}

export function getKnuthPlassLineRangeFromPoint(
  layoutContext: unknown,
  params: Partial<CaretFromPointParams<'document'>> & { sourceCoordinateSpace: 'document' }
): Promise<LineRangeFromPointResult<'document'>>;
export function getKnuthPlassLineRangeFromPoint(
  layoutContext: unknown,
  params: (Partial<CaretFromPointParams<'layout'>> & { sourceCoordinateSpace?: 'layout' }) | null | undefined
): Promise<LineRangeFromPointResult<'layout'>>;
export async function getKnuthPlassLineRangeFromPoint(
  layoutContext: unknown,
  params: Partial<CaretFromPointParams> | null | undefined
): Promise<LineRangeFromPointResult> {
  const paragraphId = String(params?.paragraphId ?? '');
  const createError = createCaretMappingErrorFactory(paragraphId, {
    lineIndex: null,
    lineStartOffset: null,
    lineEndOffset: null,
  });
  if (!params || !paragraphId || typeof params.sourceText !== 'string' || !params.containerElement || !params.clientPoint) {
    return createError(
      'invalid-params',
      'Expected paragraphId, sourceText, containerElement, and clientPoint.'
    );
  }

  const resolution = await resolveHitMap(
    layoutContext,
    {
      paragraphId,
      sourceText: params.sourceText,
      ...(params.sourceTextStartOffset !== undefined ? { sourceTextStartOffset: params.sourceTextStartOffset } : {}),
      ...(params.sourceCoordinateSpace !== undefined ? { sourceCoordinateSpace: params.sourceCoordinateSpace } : {}),
      containerElement: params.containerElement,
    },
    createError
  );
  if (resolution.kind === 'error') {
    return resolution.result;
  }
  const { hitMap } = resolution;

  const line = inferLineByClientPoint(hitMap, params.clientPoint);
  const sourceStart = Math.floor(params.sourceTextStartOffset ?? 0);
  const sourceEnd = sourceStart + params.sourceText.length;
  const lineStartOffset = clamp(Math.floor(line.minOffset), sourceStart, sourceEnd);
  const lineEndOffset = clamp(Math.floor(line.maxOffset), sourceStart, sourceEnd);
  return {
    ok: true,
    paragraphId,
    lineIndex: line.lineIndex,
    lineStartOffset: sourceOffsetForSpace(
      Math.min(lineStartOffset, lineEndOffset),
      params.sourceCoordinateSpace ?? 'layout'
    ),
    lineEndOffset: sourceOffsetForSpace(
      Math.max(lineStartOffset, lineEndOffset),
      params.sourceCoordinateSpace ?? 'layout'
    ),
    error: null,
  };
}

export function clearKnuthPlassCaretMappingCache(layoutContext?: unknown): void {
  if (layoutContext && typeof layoutContext === 'object') {
    paragraphCacheByOutput.delete(layoutContext);
    return;
  }
  paragraphCacheByOutput = new WeakMap<object, Map<string, CachedParagraphEntry>>();
}

export function __getKnuthPlassCaretMappingCacheSize(layoutContext: unknown): number {
  if (!layoutContext || typeof layoutContext !== 'object') {
    return 0;
  }
  return paragraphCacheByOutput.get(layoutContext)?.size ?? 0;
}
