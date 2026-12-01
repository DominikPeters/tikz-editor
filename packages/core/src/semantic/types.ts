import type { AxisBasis } from "./coords/axis-basis.js";
import type { CoordinateSpelling, SiteContext } from "./site-context.js";
import { isObjectRecord } from "../utils/records.js";
import type { AdornmentOwnerGeometry, CoordinateForm, Span } from "../ast/types.js";
import type { DocumentGraphicsResolver } from "../graphics/types.js";
import type { OptionListAst } from "../options/types.js";
import type { NodeTextEngine, NodeTextRenderInfo } from "../text/types.js";
import type { MacroOriginFrame } from "../macros/index.js";
import type {
  AnchorLocalPoint,
  FrameLocalPoint,
  SourceCmPoint,
  SvgPoint,
  WorldBounds,
  WorldPoint,
  WorldVector
} from "../coords/points.js";
import type { AnchorTransform, FrameTransform, WorldTransform } from "../coords/transforms.js";
import type { StyleChainEntry } from "./style-chain.js";
import type { PlacementSegment } from "./path/types.js";

export const SHADOW_INHERIT_STROKE = "__tikz-shadow-inherit-stroke__";
export const SHADOW_INHERIT_FILL = "__tikz-shadow-inherit-fill__";
export const MAIN_SCENE_LAYER = "main";
export const BACKGROUND_SCENE_LAYER = "background";

export type SourceCmPoint2D = SourceCmPoint;
export type FrameLocalPoint2D = FrameLocalPoint;
export type AnchorLocalPoint2D = AnchorLocalPoint;
export type SvgPoint2D = SvgPoint;
export type WorldPoint2D = WorldPoint;

export type NodeAnchorTarget = {
  nodeName: string;
  nodeSourceId?: string;
  anchor: string;
  world: WorldPoint;
  tier: "basic" | "special";
};

export type ArrowTipKind =
  | "to"
  | "cm-rightarrow"
  | "stealth"
  | "latex"
  | "triangle"
  | "bar"
  | "hooks"
  | "implies"
  | "straight-barb"
  | "arc-barb"
  | "tee-barb"
  | "kite"
  | "square"
  | "circle"
  | "rays"
  | "round-cap"
  | "butt-cap"
  | "triangle-cap";

export type ArrowTip = {
  kind: ArrowTipKind;
  open: boolean;
  round: boolean;
  reversed: boolean;
  bend: boolean;
  afterLineEnd: boolean;
  color: string | null;
  fill: string | null;
  length: number;
  width: number;
  inset: number | null;
  sep: number;
  lineWidth: number | null;
  arc: number | null;
  rayCount: number | null;
  /**
   * PGF's own `latex` tip (pgfcorearrows), not arrows.meta's `Latex`: sized from
   * the line width where the path is drawn, filled and unstroked.
   */
  legacy?: boolean;
};

export type ArrowMarker = {
  tips: ArrowTip[];
  /** The class-default To shorthand follows a later arrows.meta library load. */
  defaultTo?: boolean;
  /**
   * The arrow specification this came from, when it names the `>`/`<`
   * shorthand tips. PGF looks those up when the path is drawn, so a later
   * `>=latex` in the same option list changes them (`->, >=latex`).
   */
  shorthandSpec?: string;
};

export type TipsMode = "true" | "proper" | "on draw" | "on proper draw" | "never";

export type FrameTransform2D = FrameTransform;
export type AnchorTransform2D = AnchorTransform;
export type WorldTransform2D = WorldTransform;

export type SceneFigure = {
  kind: "SceneFigure";
  span: Span;
  requiredTikzLibraries: readonly string[];
  /**
   * LaTeX packages beyond `tikz` the picture needs to compile, such as
   * `pgfplots` for an axis. The exporter adds each package's preamble.
   * Absent when there are none.
   */
  requiredPackages?: readonly string[];
  /** pgfplots libraries the picture needs (`fillbetween`); absent when there are none. */
  requiredPgfplotsLibraries?: readonly string[];
  layers: SceneLayer[];
  elements: SceneElement[];
  bounds?: WorldBounds;
  hasStatefulGraphicsState?: boolean;
  /** What the picture's own options do to its coordinates (`shift`, `scale`, …): its statements' world. Absent when nothing. */
  rootTransform?: WorldTransform;
};

export type SceneLayer = {
  name: string;
  order: number;
};

export type SceneAdornment = {
  targetId: string;
  kind: "label" | "pin";
  ownerSourceId: string;
  ownerNodeId: string;
  adornmentIndex: number;
  optionSpan: Span;
  valueSpan: Span;
  textSpan: Span;
  angleRaw: string;
  angleSpan?: Span;
  distancePt: number;
  defaultDistancePt: number;
  distanceExplicit: boolean;
  ownerPoint?: WorldPoint;
  ownerGeometry?: AdornmentOwnerGeometry;
};

export type PathAttachedNodePlacementRegime =
  | {
      kind: "neutral";
    }
  | {
      kind: "explicit-direction";
      direction: string;
      family: "cardinal-diagonal" | "base" | "mid";
    }
  | {
      kind: "auto-side";
      side: "left" | "right";
      swap: boolean;
      autoExplicit: boolean;
      swapExplicit: boolean;
    };

export type ScenePathAttachment = {
  hostPathSourceId: string;
  nodeSourceId: string;
  segment: PlacementSegment;
  pos: number;
  regime: PathAttachedNodePlacementRegime;
  sloped: boolean;
};

export type SceneElement = (ScenePath | SceneCircle | SceneEllipse | SceneText) & {
  /**
   * Covered on this overlay step (`\uncover`, `\pause`): it keeps its
   * geometry, names and room in the picture, and is not painted.
   */
  overlayCovered?: true;
};

/** A statement on one overlay step: there, covered (kept, not painted), or absent. */
export type OverlayStatementVisibility = "visible" | "hidden" | "removed";

/**
 * Where a scene element comes from. It names no source revision: a reused
 * element whose source did not move stays as it is.
 */
export type SourceRef = {
  sourceId: string;
  sourceSpan: Span;
};

/** An edit handle's source, with the source revision an edit through it must find. */
export type EditHandleSourceRef = SourceRef & {
  sourceFingerprint: string;
};

export type GeneratedSourceRef = {
  sourceId: string;
  sourceSpan?: Span;
  sourceFingerprint?: string;
  sourceKind?: string;
};

export type IdentitySourceRef = GeneratedSourceRef & {
  sourceSpan: Span;
};

export type MatrixCellInfo = {
  matrixSourceId: string;
  cellSourceId: string;
  row: number;
  column: number;
  textMode: "text" | "math";
  textSpan: Span;
  cellSpan: Span;
};

export type TreeChildInfo = {
  treeRootSourceId: string;
  parentSourceId: string;
  childOperationId: string;
  childSourceId: string;
  childIndex: number;
  level: number;
  childOperationSpan: Span;
  bodySpan?: Span;
  optionsSpan?: Span;
};

export type ScenePathCommand =
  | { kind: "M"; to: WorldPoint }
  | { kind: "L"; to: WorldPoint }
  | { kind: "C"; c1: WorldPoint; c2: WorldPoint; to: WorldPoint }
  | { kind: "A"; rx: number; ry: number; xAxisRotation: number; largeArc: boolean; sweep: boolean; to: WorldPoint }
  | { kind: "Z" };

export type SceneClipPath = {
  id: string;
  sourceRef: SourceRef;
  commands: ScenePathCommand[];
  fillRule: "nonzero" | "evenodd";
};

export type ScenePathShapeHint = "rectangle" | "circle" | "ellipse";

/**
 * Editing geometry of a pgfplots axis, carried by the axis box path so the
 * editor can place handles and invert the size model without re-evaluating.
 * Local coordinates are pt in the frame the axis is written in; `frame` maps
 * them to world.
 */
export type PgfplotsAxisEditInfo = {
  axisId: string;
  frame: { a: number; b: number; c: number; d: number; e: number; f: number };
  box: { x0: number; y0: number; x1: number; y1: number };
  bbox: { minX: number; minY: number; maxX: number; maxY: number };
  /** `current axis` anchors (local). */
  anchors: Record<string, { x: number; y: number }>;
  /** The `anchor=` the axis is placed by. */
  anchor: string;
  map: { origin: { x: number; y: number }; xUnit: { x: number; y: number }; yUnit: { x: number; y: number } };
  limits: { xmin: number; xmax: number; ymin: number; ymax: number };
  /** Size model inputs (behaviour A2–A4), pt. */
  size: { width?: number; height?: number; scaleOnlyAxis: boolean; scale: number; xUnit?: number; yUnit?: number };
  /** The drawn legend: its node box with outer sep (local) and the anchor it is placed by. */
  legend?: { bbox: { minX: number; minY: number; maxX: number; maxY: number }; anchor: string };
  /** Whether bare coordinates in the axis map linearly to the canvas (point editing). */
  linear: boolean;
  /** The enclosing frame's x/y vectors (canvas pt per unit), how a unitless `at` is read. */
  parentBasis: { x: { x: number; y: number }; y: { x: number; y: number } };
};

/** A pgfplots group plot (behaviour AD), on the group's edit carrier: its cells and their united bounding box (world). */
export type PgfplotsGroupEditInfo = {
  groupId: string;
  /** The cells' axis ids, in order. */
  cellIds: string[];
  bounds?: { minX: number; minY: number; maxX: number; maxY: number };
};

export type ScenePath = {
  kind: "Path";
  /** The edit geometry of a pgfplots axis, on the axis' edit carrier. */
  pgfplotsAxis?: PgfplotsAxisEditInfo;
  /** The edit geometry of a pgfplots group plot, on the group's edit carrier. */
  pgfplotsGroup?: PgfplotsGroupEditInfo;
  /**
   * The element only carries editing metadata (a pgfplots axis' edit
   * geometry, whatever the axis paints: `hide axis` included); it has no
   * commands and paints nothing.
   */
  editCarrier?: true;
  id: string;
  runtimeId: string;
  layer: string;
  sourceRef: SourceRef;
  identityRef?: IdentitySourceRef;
  matrixCell?: MatrixCellInfo;
  treeChild?: TreeChildInfo;
  adornment?: SceneAdornment;
  pathAttachment?: ScenePathAttachment;
  origin?: SceneElementOrigin;
  shapeHint?: ScenePathShapeHint | null;
  undecoratedCommands?: ScenePathCommand[];
  /** A closed subpath in the authored path suppresses arrows on every emitted piece. */
  arrowTipsSuppressed?: boolean;
  /** Mirrors the semantic frame's permission to enlarge automatic picture bounds. */
  pictureSizeRelevant?: boolean;
  style: ResolvedStyle;
  styleChain: StyleChainEntry[];
  clipChain?: SceneClipPath[];
  commands: ScenePathCommand[];
  transform?: WorldTransform;
};

export type SceneCircle = {
  kind: "Circle";
  id: string;
  runtimeId: string;
  layer: string;
  sourceRef: SourceRef;
  identityRef?: IdentitySourceRef;
  matrixCell?: MatrixCellInfo;
  treeChild?: TreeChildInfo;
  adornment?: SceneAdornment;
  pathAttachment?: ScenePathAttachment;
  origin?: SceneElementOrigin;
  style: ResolvedStyle;
  styleChain: StyleChainEntry[];
  clipChain?: SceneClipPath[];
  center: WorldPoint;
  radius: number;
  transform?: WorldTransform;
};

export type SceneEllipse = {
  kind: "Ellipse";
  id: string;
  runtimeId: string;
  layer: string;
  sourceRef: SourceRef;
  identityRef?: IdentitySourceRef;
  matrixCell?: MatrixCellInfo;
  treeChild?: TreeChildInfo;
  adornment?: SceneAdornment;
  pathAttachment?: ScenePathAttachment;
  origin?: SceneElementOrigin;
  style: ResolvedStyle;
  styleChain: StyleChainEntry[];
  clipChain?: SceneClipPath[];
  center: WorldPoint;
  rx: number;
  ry: number;
  rotation?: number;
  transform?: WorldTransform;
};

export type SceneText = {
  kind: "Text";
  id: string;
  runtimeId: string;
  layer: string;
  sourceRef: SourceRef;
  identityRef?: IdentitySourceRef;
  matrixCell?: MatrixCellInfo;
  treeChild?: TreeChildInfo;
  adornment?: SceneAdornment;
  pathAttachment?: ScenePathAttachment;
  textSourceSpan?: Span;
  textHasFixedWidth?: boolean;
  origin?: SceneElementOrigin;
  style: ResolvedStyle;
  styleChain: StyleChainEntry[];
  clipChain?: SceneClipPath[];
  position: WorldPoint;
  text: string;
  textBlockWidth?: number;
  textBlockHeight?: number;
  nodeVisualWidth?: number;
  nodeVisualHeight?: number;
  /** Center of the node shape whose box contributes to the PGF picture bounds. */
  nodeVisualCenter?: WorldPoint;
  textRenderInfo?: NodeTextRenderInfo;
  rotation?: number;
  transform?: WorldTransform;
};

export type ForeachOriginFrame = {
  loopId: string;
  loopSpan: Span;
  iterationIndex: number;
  bindings: Record<string, string>;
};

export type PicOriginFrame = {
  invocationId: string;
  invocationSpan: Span;
  picType: string;
  codeSpan?: Span;
  codeSource: "inline" | "definition";
  parameterized: boolean;
};

export type SceneElementOrigin = {
  foreachStack: ForeachOriginFrame[];
  foreachTemplateLocalTargetId?: string;
  picStack?: PicOriginFrame[];
  picTemplateLocalTargetId?: string;
  macroStack?: MacroOriginFrame[];
};

export type ShadowFadeKind = "none" | "circle-fuzzy-edge-15";

export type ShadowPaintStyle = {
  stroke: string | null;
  fill: string | null;
  fillRule: "nonzero" | "evenodd";
  doubleStroke: boolean;
  doubleDistance: number;
  doubleLineCenterDistance: number | null;
  doubleColor: string;
  lineWidth: number;
  dashArray: number[] | null;
  dashOffset: number;
  lineCap: "butt" | "round" | "square";
  lineJoin: "miter" | "round" | "bevel";
  opacity: number;
  strokeOpacity: number;
  fillOpacity: number;
  shadeEnabled: boolean;
  shading: string;
  shadingAngle: number;
  axisTopColor: string;
  axisMiddleColor: string;
  axisBottomColor: string;
  radialInnerColor: string;
  radialOuterColor: string;
  ballColor: string;
  bilinearLowerLeft: string;
  bilinearLowerRight: string;
  bilinearUpperLeft: string;
  bilinearUpperRight: string;
};

export type ShadowLayer = {
  scale: number;
  xshift: number;
  yshift: number;
  fade: ShadowFadeKind;
  style: ShadowPaintStyle;
};

export type DecorationStyle = {
  enabled: boolean;
  name: string | null;
  raise: number;
  mirror: boolean;
  transformRaw: string | null;
  pre: string;
  preLength: number;
  post: string;
  postLength: number;
  params: Record<string, string>;
};

export type LegacyPatternName =
  | "horizontal lines"
  | "vertical lines"
  | "north east lines"
  | "north west lines"
  | "grid"
  | "crosshatch"
  | "dots"
  | "crosshatch dots"
  | "fivepointed stars"
  | "sixpointed stars"
  | "bricks"
  | "checkerboard"
  | "checkerboard light gray"
  | "horizontal lines light gray"
  | "horizontal lines gray"
  | "horizontal lines dark gray"
  | "horizontal lines light blue"
  | "horizontal lines dark blue"
  | "crosshatch dots gray"
  | "crosshatch dots light steel blue";

export type ResolvedPattern =
  | {
      kind: "legacy";
      name: LegacyPatternName;
      inherentlyColored: boolean;
    }
  | {
      kind: "meta-lines";
      distance: number;
      angle: number;
      xshift: number;
      yshift: number;
      lineWidth: number;
    }
  | {
      kind: "meta-hatch";
      distance: number;
      angle: number;
      xshift: number;
      yshift: number;
      lineWidth: number;
    }
  | {
      kind: "meta-dots";
      distance: number;
      angle: number;
      xshift: number;
      yshift: number;
      radius: number;
    }
  | {
      kind: "meta-stars";
      distance: number;
      angle: number;
      xshift: number;
      yshift: number;
      radius: number;
      points: number;
    };

export type ResolvedStyle = {
  stroke: string | null;
  fill: string | null;
  fillPattern: ResolvedPattern | null;
  patternColor: string;
  fillRule: "nonzero" | "evenodd";
  clip: boolean;
  useAsBoundingBox: boolean;
  /** `overlay`: what is drawn does not count towards the picture's size. */
  overlay: boolean;
  textColor: string | null;
  textOpacity: number;
  fontSize: number;
  fontStyle: "normal" | "italic";
  fontWeight: "normal" | "bold";
  /** "serif" is no family (or \normalfont: \familydefault's), "roman" an explicit \rmfamily (\rmdefault's). */
  fontFamily: "serif" | "roman" | "sans" | "monospace";
  /** The \baselineskip an explicit `\fontsize{size}{skip}` set with `fontSize`, in pt. */
  fontBaselineSkip?: number;
  /** Last /tikz/node font and /tikz/font assignments, executed in that order at a node. */
  nodeFont?: Partial<Pick<ResolvedStyle, "fontSize" | "fontBaselineSkip" | "fontStyle" | "fontWeight" | "fontFamily">>;
  textFont?: Partial<Pick<ResolvedStyle, "fontSize" | "fontBaselineSkip" | "fontStyle" | "fontWeight" | "fontFamily">>;
  /** Ambient TeX font, independent of the last /tikz/font assignment. */
  fontContext?: {
    fontSize: number; fontStyle: "normal" | "italic"; fontWeight: "normal" | "bold";
    fontFamily: "serif" | "roman" | "sans" | "monospace";
    namedSizes?: Readonly<Record<string, number>>;
  };
  doubleStroke: boolean;
  doubleDistance: number;
  doubleLineCenterDistance: number | null;
  doubleColor: string;
  textAlign: "left" | "flush left" | "right" | "flush right" | "center" | "flush center" | "justify" | "none";
  // Whether draw mode was explicitly enabled via options (for example `draw`).
  drawExplicit: boolean;
  radius: number | null;
  radiusUsesBasis?: boolean;
  xRadiusUsesBasis?: boolean;
  yRadiusUsesBasis?: boolean;
  xRadius: number | null;
  yRadius: number | null;
  roundedCorners: number | null;
  lineWidth: number;
  dashArray: number[] | null;
  /**
   * Entries of `dashArray` that are `\pgflinewidth` (`dotted`): TikZ sets the
   * dash after the line width keys of the same option list (tikz.code.tex
   * `\tikz@addoption`; `dash dot` uses `\the\pgflinewidth`, read at once),
   * so they take the list's final width.
   * Resolved and removed at the end of the option list (behaviour Z4).
   */
  dashLineWidthSlots?: { array: number[]; slots: number[] };
  dashOffset: number;
  lineCap: "butt" | "round" | "square";
  lineJoin: "miter" | "round" | "bevel";
  shortenStart: number;
  shortenEnd: number;
  markerStart: ArrowMarker | null;
  markerEnd: ArrowMarker | null;
  arrowShorthandStart: ArrowMarker;
  arrowShorthandEnd: ArrowMarker;
  tipsMode: TipsMode;
  opacity: number;
  strokeOpacity: number;
  fillOpacity: number;
  shadeEnabled: boolean;
  shading: string;
  shadingAngle: number;
  axisTopColor: string;
  axisMiddleColor: string;
  axisBottomColor: string;
  radialInnerColor: string;
  radialOuterColor: string;
  ballColor: string;
  bilinearLowerLeft: string;
  bilinearLowerRight: string;
  bilinearUpperLeft: string;
  bilinearUpperRight: string;
  shadowScale: number;
  shadowXShift: number;
  shadowYShift: number;
  shadowFade: ShadowFadeKind;
  everyShadowStyles: OptionListAst[];
  shadowLayers: ShadowLayer[];
  decoration: DecorationStyle;
  decorationPreActions: DecorationStyle[];
  decorationPostActions: DecorationStyle[];
};

export type FeatureUsageState = "unused" | "used-supported" | "used-unsupported";

export type FeatureUsage = Record<string, FeatureUsageState>;

export type EvaluateOptions = {
  defaultLengthUnit?: "cm" | "pt";
  maxForeachExpansions?: number;
  sourceFingerprint?: string;
  textEngine?: NodeTextEngine | null;
  graphicsResolver?: DocumentGraphicsResolver;
  /**
   * Document lengths the host knows where the picture is set (a Beamer
   * column's `\textwidth`), pt; pgfplots sizes such as `width=\linewidth`
   * read them. Unknown ones come from the document class (pgfplots/document-lengths.ts).
   */
  documentLengths?: Readonly<Partial<Record<"textwidth" | "textheight" | "linewidth" | "columnwidth" | "paperwidth" | "paperheight", number>>>;
  /**
   * The page, in this picture's coordinates (pt), for a picture whose place
   * on a page is known: PGF's `current page` node.
   */
  currentPage?: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number };
  /** The font the picture's surroundings set (a `font=` value), before its own options. */
  initialFont?: string;
  namedFontSizes?: Readonly<Record<string, number>>;
  /** Options the picture's environment implies, applied before its own (a `tikzlayer`'s). */
  pictureOptions?: string;
  /** Placement of the picture's origin in an enclosing scene. */
  initialTransform?: WorldTransform;
  /**
   * The Beamer overlay step: what the statement at an authored source span
   * is on it. A removed statement is skipped whole, as `\alt<spec>{…}{}`
   * leaves nothing; a hidden one is evaluated and its elements are covered.
   * A statement a loop makes is asked about once per iteration, `instance`
   * naming it (outermost loop first). Without it every statement is there.
   */
  overlayVisibility?: (span: Span, instance: readonly number[]) => OverlayStatementVisibility;
};

export type { CoordinateForm };

/**
 * A `to` curve's angles are read in the coordinates the curve is computed
 * in: `baseHeading` (degrees) is the heading from start to end there, and
 * `linear` maps those coordinates to world (the CTM's linear part).
 */
export type CurveEditHandleData =
  | {
      kind: "to-angle";
      operationItemId: string;
      role: "out" | "in";
      startWorld: WorldPoint;
      endWorld: WorldPoint;
      relative: boolean;
      baseHeading: number;
      linear: Readonly<{ a: number; b: number; c: number; d: number }>;
    }
  | {
      kind: "to-bend";
      operationItemId: string;
      startWorld: WorldPoint;
      endWorld: WorldPoint;
      baseHeading: number;
      linear: Readonly<{ a: number; b: number; c: number; d: number }>;
    };

export type EditHandleInsertion = {
  kind: "node-inline-at";
};

export type EditHandlePathAttachmentContext = {
  hostPathSourceId: string;
  segment: PlacementSegment;
  pos: number;
  regime: PathAttachedNodePlacementRegime;
  sloped: boolean;
};

type EditHandleBase = {
  /** Document-session identity, assigned by the editor after reconciliation. */
  editingId?: string;
  id: string;
  runtimeId: string;
  sourceRef: EditHandleSourceRef;
  identityRef?: IdentitySourceRef;
  world: WorldPoint;
  transform: WorldTransform;
  sourceText: string;
  coordinateForm: CoordinateForm;
  relativePrefix?: "+" | "++";
  rewriteTargetHandleId?: string;
};

export type EditHandlePositioningContext = {
  direction: string;
  targetNodeName: string;
  targetCenter: WorldPoint;
  currentCenter: WorldPoint;
  legacyOf: boolean;
  anchorOffsetsByDirection?: Record<string, { targetAnchor: WorldPoint; currentAnchor: WorldPoint }>;
  /** Anchor half-dimensions for the target node (A), used for anchor compensation */
  targetAnchorHW: number;
  targetAnchorHH: number;
  /** Anchor half-dimensions for the current node (B), used for anchor compensation */
  currentAnchorHW: number;
  currentAnchorHH: number;
};

/**
 * Where a node was drawn, for editing its placement: the center it ended at
 * (after its own shifts) and its anchors relative to that center, in world
 * space (the node's own rotation and scale applied).
 */
export type NodePlacementRecord = {
  drawnCenter: WorldPoint;
  anchorOffsets: Readonly<Record<string, WorldVector>>;
};

export type CoordinateSourceUnits = { x?: string; y?: string; radius?: string };

type CoordinateEditHandleBase = EditHandleBase & {
  axisBasis?: AxisBasis;
  /** The raw frame the coordinate was read in; `frame` is it composed for the coordinate's own spelling. */
  siteContext: SiteContext;
  sourceUnits?: CoordinateSourceUnits;
  /** On a node's placement handle: where the node was drawn. */
  nodePlacement?: NodePlacementRecord;
  handleType: "coordinate";
  kind: "node-position" | "path-point" | "path-control";
  insertion?: EditHandleInsertion;
  curveEdit?: never;
  positioningContext?: never;
  pathAttachmentContext?: never;
};

export type FrameLocalCoordinateEditHandle = CoordinateEditHandleBase & {
  coordinateSpace: "frame-local";
  rewriteMode: "direct" | "unsupported";
  local: FrameLocalPoint;
  frame: FrameTransform;
  /** `frame` is `spelledCoordinateFrame(siteContext, spelling)`. */
  spelling: CoordinateSpelling;
  relativeBase?: never;
};

export type RelativeCoordinateEditHandle = CoordinateEditHandleBase & {
  coordinateSpace: "frame-local";
  rewriteMode: "delta";
  local: FrameLocalPoint;
  frame: FrameTransform;
  /** `frame`'s linear part is that of `spelledCoordinateFrame(siteContext, spelling)`. */
  spelling: CoordinateSpelling;
  relativeBase: WorldPoint;
};

export type WorldCoordinateEditHandle = CoordinateEditHandleBase & {
  coordinateSpace: "world-only";
  rewriteMode: "unsupported";
  /** Frame for a numeric replacement; the named reference itself remains world-valued. */
  detachFrame?: FrameTransform;
  local?: never;
  frame?: never;
  relativeBase?: never;
};

/** Calc results are world points; their additive offsets use the active frame. */
export type CalcCoordinateEditHandle = CoordinateEditHandleBase & {
  coordinateForm: "calc";
  coordinateSpace: "world-only";
  rewriteMode: "calc";
  frame: FrameTransform;
  local?: never;
  relativeBase?: never;
};

export type CoordinateEditHandle =
  | FrameLocalCoordinateEditHandle
  | RelativeCoordinateEditHandle
  | WorldCoordinateEditHandle
  | CalcCoordinateEditHandle;

export type CurveControlEditHandle = EditHandleBase & {
  handleType: "curve-control";
  kind: "path-control" | "path-bend";
  rewriteMode: "direct";
  curveEdit: CurveEditHandleData;
  local?: never;
  frame?: never;
  relativeBase?: never;
  insertion?: never;
  positioningContext?: never;
  pathAttachmentContext?: never;
};

export type NodePositionEditHandle = EditHandleBase & {
  handleType: "node-positioning";
  kind: "node-position";
  /** Where an `at` coordinate of this node would be read. */
  siteContext: SiteContext;
  rewriteMode: "positioning";
  positioningContext: EditHandlePositioningContext;
  local?: never;
  frame?: never;
  relativeBase?: never;
  insertion?: never;
  curveEdit?: never;
  pathAttachmentContext?: never;
};

export type PathAttachmentEditHandle = EditHandleBase & {
  handleType: "path-attachment";
  kind: "node-position";
  rewriteMode: "positioning";
  pathAttachmentContext: EditHandlePathAttachmentContext;
  local?: never;
  frame?: never;
  relativeBase?: never;
  insertion?: never;
  curveEdit?: never;
  positioningContext?: never;
};

export type EditHandle =
  | CoordinateEditHandle
  | CurveControlEditHandle
  | NodePositionEditHandle
  | PathAttachmentEditHandle;

export function isCoordinateEditHandle(handle: EditHandle): handle is CoordinateEditHandle {
  return handle.handleType === "coordinate";
}

export function isFrameLocalCoordinateEditHandle(
  handle: EditHandle
): handle is FrameLocalCoordinateEditHandle | RelativeCoordinateEditHandle {
  return handle.handleType === "coordinate" && handle.coordinateSpace === "frame-local";
}

export function isRelativeCoordinateEditHandle(handle: EditHandle): handle is RelativeCoordinateEditHandle {
  if (handle.handleType !== "coordinate" || handle.rewriteMode !== "delta") return false;
  const base: unknown = handle.relativeBase;
  return isObjectRecord(base) && typeof base.x === "number" && typeof base.y === "number";
}
