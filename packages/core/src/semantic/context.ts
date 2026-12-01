import type { WorldTransform } from "../coords/transforms.js";
import { worldBounds, type WorldPoint, type WorldBounds } from "../coords/points.js";
import { pt } from "../coords/scalars.js";
import { defaultAxisBasis, type AxisBasis } from "./coords/axis-basis.js";
import { PT_PER_CM } from "../coords/source.js";
import type { DocumentGraphicsResolver } from "../graphics/types.js";
import type { OptionListAst } from "../options/types.js";
import type { NodeTextDocumentFonts, NodeTextEngine } from "../text/types.js";
import type { MacroBinding, MacroExpansionTraceEvent } from "../macros/index.js";
import { parseLength } from "./coords/parse-length.js";
import type { AxisBodyItem, Statement } from "../ast/types.js";
import type { EditHandle, OverlayStatementVisibility, ResolvedStyle, SceneClipPath, SceneElement, SceneLayer } from "./types.js";
import { BACKGROUND_SCENE_LAYER, MAIN_SCENE_LAYER } from "./types.js";
import type { CustomStyleRegistry } from "./style/custom-styles.js";
import { cloneCustomStyleRegistry, createDefaultCustomStyleRegistry } from "./style/custom-styles.js";
import type { PicDefinitionRegistry } from "./pics/registry.js";
import { clonePicDefinitionRegistry, createDefaultPicDefinitionRegistry } from "./pics/registry.js";
import { computeSourceFingerprint } from "../utils/source-fingerprint.js";
import type { StyleChainEntry, StyleSourceRef } from "./style-chain.js";
import { cloneResolvedStyle } from "./style-chain.js";
import { PersistentMap, type PersistentMapSnapshot } from "./persistent-map.js";
import {
  SemanticDependencyGraphBuilder,
  type SemanticDependencyGraphBuilderState,
  type SemanticDependencyOpaqueReason,
  type SemanticDependencyResourceKind
} from "./dependencies.js";
import {
  createSemanticSymbolResolver,
  defineSemanticSymbol,
  exportSemanticSymbolResolverState,
  requireSemanticLibrary,
  resolveSemanticSymbol,
  importSemanticSymbolResolverState,
  popSemanticSymbolScope,
  pushSemanticSymbolScope,
  type SemanticSymbolDefinition,
  type SemanticSymbolDependencyEdge,
  type SemanticSymbolKind,
  type SemanticSymbolResolver,
  type SemanticUnresolvedSymbol,
  type SemanticSymbolResolverState
} from "./symbol-resolver.js";
import { createPgfRandom, type PgfRandom } from "./pgfmath/rng.js";

export type NodeLayerMode = "front" | "behind";
export type NodeDistanceValue =
  | {
      kind: "dimension";
      value: number;
    }
  | {
      kind: "number";
      value: number;
    };

export type NodeDistanceSpec =
  | {
      kind: "single";
      value: NodeDistanceValue;
    }
  | {
      kind: "pair";
      vertical: NodeDistanceValue;
      horizontal: NodeDistanceValue;
    };

export type NodeQuotesMode = "label" | "pin";

export type NamedNodeGeometry = {
  sourceId?: string;
  shape:
    | "rectangle"
    | "rounded rectangle"
    | "chamfered rectangle"
    | "cross out"
    | "strike out"
    | "circle"
    | "magnifying glass"
    | "circle split"
    | "circle solidus"
    | "ellipse split"
    | "diamond split"
    | "rectangle split"
    | "ellipse"
    | "diamond"
    | "trapezium"
    | "semicircle"
    | "regular polygon"
    | "star"
    | "isosceles triangle"
    | "kite"
    | "dart"
    | "circular sector"
    | "cylinder"
    | "cloud"
    | "starburst"
    | "signal"
    | "tape"
    | "rectangle callout"
    | "ellipse callout"
    | "cloud callout"
    | "single arrow"
    | "double arrow"
    | "coordinate";
  center: WorldPoint;
  anchorTransform?: WorldTransform;
  anchorHalfWidth: number;
  anchorHalfHeight: number;
  anchorRadius: number;
  diamondAspect?: number;
  trapeziumLeftAngle?: number;
  trapeziumRightAngle?: number;
  shapeBorderRotate?: number;
  trapeziumStretches?: boolean;
  trapeziumStretchesBody?: boolean;
  anchorPolygon?: WorldPoint[];
};

export type ProvenanceOptionList = {
  options: OptionListAst;
  sourceRef: StyleSourceRef;
};

export type SemanticContextFrame = {
  style: ResolvedStyle;
  styleChain: StyleChainEntry[];
  transform: WorldTransform;
  axisBasis: AxisBasis;
  layer: string;
  /**
   * A `\pgfsetlayers` list given at this level of the picture, local to it
   * like any TeX assignment. Absent: the enclosing frame's, or the document's
   * (`SemanticLayerState.list`).
   */
  layerList?: readonly string[];
  /** A `{pgfonlayer}`'s frame: leaving it, the enclosing scope's line width is 0.4pt (semantic/layers.ts). */
  pgfLayerLineWidthReset?: true;
  /** Immutable by convention so child frames can share it until a clip operation replaces it. */
  clipChain: readonly SceneClipPath[];
  pictureSizeRelevant: boolean;
  customStyles: CustomStyleRegistry;
  picDefinitions: PicDefinitionRegistry;
  colorAliases: PersistentMap<string, string>;
  macroBindings: PersistentMap<string, MacroBinding>;
  namePrefix: string;
  nameSuffix: string;
  nodeLayerMode: NodeLayerMode;
  onGrid: boolean;
  nodeDistance: NodeDistanceSpec;
  nodeQuotesMode: NodeQuotesMode;
  labelPosition: string;
  pinPosition: string;
  labelDistancePt: number;
  pinDistancePt: number;
  pinEdgeRaw: string | null;
  transformShape: boolean;
  everyPathStyles: ProvenanceOptionList[];
  everyNodeStyles: ProvenanceOptionList[];
  everyTextNodePartStyles: ProvenanceOptionList[];
  everyFitStyles: ProvenanceOptionList[];
  everyPicStyles: ProvenanceOptionList[];
  everyShapeNodeStyles: Map<string, ProvenanceOptionList[]>;
  treeLevel: number;
  treeLevelDistancePt: number;
  treeSiblingDistancePt: number;
  treeCurrentLevelSiblingDistancePt: number | null;
  treeGrowDirectionDegrees: number;
  treeGrowReverse: boolean;
  treeGrowthParentAnchor: string;
  treeParentAnchor: string;
  treeChildAnchor: string;
  treeMissing: boolean;
  treeEveryChildStyles: ProvenanceOptionList[];
  treeEveryChildNodeStyles: ProvenanceOptionList[];
  treeLevelStyleTemplateLayers: ProvenanceOptionList[];
  treeLevelStyleLayers: Array<{ level: number; layers: ProvenanceOptionList[] }>;
  treeDeferredGrowthFunction: boolean;
  treeDeferredEdgeFromParentPath: boolean;
  treeDeferredEdgeFromParentMacro: boolean;
};

export type SemanticContext = {
  /**
   * On a Beamer overlay step: what a statement is there (see
   * `EvaluateOptions.overlayVisibility`). Asked for every statement that
   * draws, wherever it is evaluated: at the picture's level, or inside a
   * scope a loop made, which is evaluated whole. With `at: "end"`, what the
   * step is at the statement's end (where pgfplots draws an axis).
   */
  overlayVisibilityOf?: (statement: Statement | AxisBodyItem, at?: "end") => OverlayStatementVisibility;
  stack: SemanticContextFrame[];
  source: string;
  sourceFingerprint: string;
  layers: Map<string, SceneLayer>;
  layerState: SemanticLayerState;
  backgroundState: SemanticBackgroundState;
  pictureBounds: WorldBounds | null;
  namedCoordinates: PersistentMap<string, WorldPoint>;
  namedNodeSets: PersistentMap<string, Set<string>>;
  namedCoordinateRewriteHandles: PersistentMap<string, string>;
  namedNodeGeometries: PersistentMap<string, NamedNodeGeometry>;
  namedPaths: PersistentMap<string, SceneElement[]>;
  /** Enclosing named-path registries; null denotes a temporary path frame. */
  namedPathFrames: Array<PersistentMap<string, SceneElement[]> | null>;
  currentPoint: WorldPoint | null;
  pathStartPoint: WorldPoint | null;
  textEngine: NodeTextEngine | null;
  /** The document's preamble fonts, which node text requests carry (a TikZ document's; tikz-document-fonts.ts). */
  documentFonts?: NodeTextDocumentFonts;
  graphicsResolver?: DocumentGraphicsResolver;
  /** Document lengths the host knows for this picture (`\textwidth` where it is set), pt. */
  documentLengths?: Readonly<Partial<Record<"textwidth" | "textheight" | "linewidth" | "columnwidth" | "paperwidth" | "paperheight", number>>>;
  macroTraceCollector: MacroExpansionTraceEvent[] | null;
  picEvaluationStack: string[];
  editHandles: EditHandle[];
  dependencyBuilder: SemanticDependencyGraphBuilder;
  dependencyActiveSourceId: string | null;
  statementEffectTracker: SemanticStatementEffectTracker | null;
  symbolResolver: SemanticSymbolResolver;
  mathRandom: PgfRandom;
  /**
   * Coordinate systems registered by an enclosing environment (`axis cs`,
   * `rel axis cs`, `axis description cs` while a pgfplots axis is open),
   * keyed by name without ` cs`. Installed and removed around the
   * environment's body, so it is frame-scoped in effect.
   */
  coordinateSystems?: ReadonlyMap<string, CoordinateSystemResolver> | undefined;
  /** Observes every node placed while set (pgfplots measures its generated labels with it). */
  nodeGeometryProbe?: ((probe: NodeGeometryProbe) => void) | undefined;
};

/** Resolves the argument of `(<name> cs:<argument>)` to a world point, or explains why not. */
export type CoordinateSystemResolver = (argumentRaw: string, context: SemanticContext) => { point: WorldPoint } | { error: string };

export type NodeGeometryProbe = {
  /** World position of a node anchor (outer sep included, as TikZ's anchors). */
  anchor: (name: string) => WorldPoint;
  outerXSep: number;
  outerYSep: number;
  /** Text box: baseline left end (world), and the box extents (pt). */
  textOrigin: WorldPoint;
  textWidth: number;
  textHeight: number;
  textDepth: number;
  /** Linear part of the node transform (rotation). */
  linear: { a: number; b: number; c: number; d: number };
};

export type SemanticBackgroundHookKind = "rectangle" | "grid" | "top" | "bottom" | "left" | "right";

export type SemanticBackgroundHook = {
  kind: SemanticBackgroundHookKind;
  sourceRef: StyleSourceRef;
  sequence: number;
};

/**
 * PGF's layers (pgfcorelayers.code.tex): what `\pgfdeclarelayer` declared
 * (globally, like the box registers it allocates), the document's
 * `\pgfsetlayers` list, and the clip paths a layer's content left in force
 * (a layer's boxes have no graphic-state group of their own, so a clip on a
 * layer outside a scope holds for that layer's later content).
 */
export type SemanticLayerState = {
  declared: string[];
  list: string[];
  /** Where `list` came from: PGF's default `{main}`, the `backgrounds` library (loaded or implied by its keys), or `\pgfsetlayers`. */
  listSource: "default" | "backgrounds" | "explicit";
  clipChains: Record<string, SceneClipPath[]>;
};

export function createDefaultSemanticLayerState(): SemanticLayerState {
  return { declared: [MAIN_SCENE_LAYER], list: [MAIN_SCENE_LAYER], listSource: "default", clipChains: {} };
}

export type SemanticBackgroundState = {
  used: boolean;
  innerFrameXSep: number;
  innerFrameYSep: number;
  outerFrameXSep: number;
  outerFrameYSep: number;
  hooks: SemanticBackgroundHook[];
  nextHookSequence: number;
};

export type SemanticStatementConsumedResource = {
  kind: SemanticDependencyResourceKind;
  key: string;
};

export type SemanticStatementSuffixSkipKind =
  | "safe"
  | "scope-safe"
  | "foreach-origin-safe"
  | "unsafe";

export type SemanticStatementEffectSummary = {
  exitsScope?: boolean;
  entersScope?: boolean;
  producesNamedCoordinates: Array<{ key: string; point: WorldPoint }>;
  producesNamedNodeGeometries: Array<{ key: string; geometry: NamedNodeGeometry }>;
  producesNamedPaths: string[];
  consumesNamedResources: SemanticStatementConsumedResource[];
  mutatesCurrentPoint: boolean;
  nextCurrentPoint: WorldPoint | null;
  mutatesPathStartPoint: boolean;
  nextPathStartPoint: WorldPoint | null;
  requiresSequentialContext: boolean;
  /** What the statement added to the picture's bounds, for statements a replay reuses. */
  extendsPictureBounds: WorldBounds | null;
  dependsOnPictureBounds?: boolean;
  /** Named path assignments that survive the statement's temporary frames. */
  writesNamedPaths: Array<{ key: string; elements: SceneElement[]; global: boolean }>;
  /** Node names the statement added to named node sets. */
  addsNamedNodeSetMembers: Array<{ key: string; members: string[] }>;
  /** Handles that edit the statement's named coordinates where they are referenced. */
  producesNamedCoordinateRewriteHandles: Array<{ key: string; handleId: string }>;
  suffixSkipKind: SemanticStatementSuffixSkipKind;
  opaque: boolean;
  opaqueReasons: SemanticDependencyOpaqueReason[];
};

export type SemanticContextSnapshot = {
  stack: SemanticContextFrame[];
  layers: SceneLayer[];
  layerState: SemanticLayerState;
  backgroundState: SemanticBackgroundState;
  pictureBounds: WorldBounds | null;
  namedCoordinatesState: PersistentMapSnapshot<string, WorldPoint>;
  namedNodeSetsState: PersistentMapSnapshot<string, Set<string>>;
  namedCoordinateRewriteHandlesState: PersistentMapSnapshot<string, string>;
  namedNodeGeometriesState: PersistentMapSnapshot<string, NamedNodeGeometry>;
  namedPathsState: PersistentMapSnapshot<string, SceneElement[]>;
  namedPathFrameStates: Array<PersistentMapSnapshot<string, SceneElement[]> | null>;
  currentPoint: WorldPoint | null;
  pathStartPoint: WorldPoint | null;
  editHandles: EditHandle[] | null;
  editHandlesLength: number;
  dependencyBuilderState: SemanticDependencyGraphBuilderState;
  dependencyActiveSourceId: string | null;
  symbolResolverState: SemanticSymbolResolverState;
  mathRandomSeed: number;
};

export type SnapshotSemanticContextOptions = {
  editHandlesMode?: "clone" | "length";
};

export type RestoreSemanticContextOptions = {
  editHandleSource?: readonly EditHandle[];
};

type SemanticStatementEffectTracker = {
  producedNamedCoordinates: Map<string, WorldPoint>;
  producedNamedNodeGeometries: Map<string, NamedNodeGeometry>;
  producedNamedPaths: Set<string>;
  consumedNamedResources: Map<string, SemanticStatementConsumedResource>;
  opaqueReasons: Set<SemanticDependencyOpaqueReason>;
  pictureBounds: WorldBounds | null;
  dependsOnPictureBounds?: boolean;
  namedPathWrites: Map<string, { elements: SceneElement[]; global: boolean }>;
  globalNamedPathWrites: Map<string, SceneElement[]>;
  addedNamedNodeSetMembers: Map<string, Set<string>>;
  namedCoordinateRewriteHandles: Map<string, string>;
};

export function createSemanticContext(
  initialStyle: ResolvedStyle,
  initialTransform: WorldTransform,
  textEngine: NodeTextEngine | null = null,
  source = "",
  sourceFingerprint = computeSourceFingerprint(source),
  graphicsResolver?: DocumentGraphicsResolver
): SemanticContext {
  const defaultNodeDistance = PT_PER_CM;
  const defaultTreeDistance = 15 * 2.84527559055;
  const clonedStyle = cloneResolvedStyle(initialStyle);
  const defaultBackgroundState = createDefaultSemanticBackgroundState();
  const defaultGlobalSource: StyleSourceRef = {
    sourceId: "__global__",
    sourceKind: "global-default",
    label: "TikZ defaults"
  };
  return {
    stack: [
      {
        style: clonedStyle,
        styleChain: [
          {
            kind: "global",
            sourceRef: defaultGlobalSource,
            rawOptions: [],
            before: cloneResolvedStyle(clonedStyle),
            after: cloneResolvedStyle(clonedStyle),
            resolvedContributions: cloneResolvedStyle(clonedStyle)
          }
        ],
        transform: initialTransform,
        axisBasis: defaultAxisBasis(),
        layer: MAIN_SCENE_LAYER,
        clipChain: [],
        pictureSizeRelevant: true,
        customStyles: createDefaultCustomStyleRegistry(),
        picDefinitions: createDefaultPicDefinitionRegistry(),
        colorAliases: new PersistentMap(),
        macroBindings: new PersistentMap(),
        namePrefix: "",
        nameSuffix: "",
        nodeLayerMode: "front",
        onGrid: false,
        nodeDistance: {
          kind: "pair",
          vertical: { kind: "dimension", value: defaultNodeDistance },
          horizontal: { kind: "dimension", value: defaultNodeDistance }
        },
        nodeQuotesMode: "label",
        labelPosition: "above",
        pinPosition: "above",
        labelDistancePt: 0,
        pinDistancePt: 12.9,
        pinEdgeRaw: null,
        transformShape: false,
        everyPathStyles: [],
        everyNodeStyles: [],
        everyTextNodePartStyles: [],
        everyFitStyles: [],
        everyPicStyles: [],
        everyShapeNodeStyles: new Map(),
        treeLevel: 0,
        treeLevelDistancePt: defaultTreeDistance,
        treeSiblingDistancePt: defaultTreeDistance,
        treeCurrentLevelSiblingDistancePt: null,
        treeGrowDirectionDegrees: -90,
        treeGrowReverse: false,
        treeGrowthParentAnchor: "center",
        treeParentAnchor: "border",
        treeChildAnchor: "border",
        treeMissing: false,
        treeEveryChildStyles: [],
        treeEveryChildNodeStyles: [],
        treeLevelStyleTemplateLayers: [],
        treeLevelStyleLayers: [],
        treeDeferredGrowthFunction: false,
        treeDeferredEdgeFromParentPath: false,
        treeDeferredEdgeFromParentMacro: false
      }
    ],
    source,
    sourceFingerprint,
    layers: createDefaultSceneLayerMap(),
    layerState: createDefaultSemanticLayerState(),
    backgroundState: defaultBackgroundState,
    pictureBounds: null,
    namedCoordinates: new PersistentMap<string, WorldPoint>(),
    namedNodeSets: new PersistentMap<string, Set<string>>(),
    namedCoordinateRewriteHandles: new PersistentMap<string, string>(),
    namedNodeGeometries: new PersistentMap<string, NamedNodeGeometry>(),
    namedPaths: new PersistentMap<string, SceneElement[]>(),
    namedPathFrames: [],
    currentPoint: null,
    pathStartPoint: null,
    textEngine,
    ...(graphicsResolver === undefined ? {} : { graphicsResolver: graphicsResolver }),
    macroTraceCollector: null,
    picEvaluationStack: [],
    editHandles: [],
    dependencyBuilder: new SemanticDependencyGraphBuilder(),
    dependencyActiveSourceId: null,
    statementEffectTracker: null,
    symbolResolver: createSemanticSymbolResolver(),
    mathRandom: createPgfRandom(1)
  };
}

export function createDefaultSemanticBackgroundState(): SemanticBackgroundState {
  return {
    used: false,
    innerFrameXSep: parseLength("1ex", "pt") ?? 4.3,
    innerFrameYSep: parseLength("1ex", "pt") ?? 4.3,
    outerFrameXSep: 0,
    outerFrameYSep: 0,
    hooks: [],
    nextHookSequence: 0
  };
}

function createDefaultSceneLayerMap(): Map<string, SceneLayer> {
  return new Map([[MAIN_SCENE_LAYER, { name: MAIN_SCENE_LAYER, order: 0 }]]);
}

/**
 * The `backgrounds` library is in use (its keys imply it; the exporter loads
 * it): it declares the `background` layer and, unless the document set its
 * own list, sets the layers to `background,main`.
 */
export function markBackgroundLayerUsed(context: SemanticContext): void {
  context.backgroundState.used = true;
  loadBackgroundsLibraryLayers(context, false);
}

/**
 * `\usetikzlibrary{backgrounds}` runs `\pgfdeclarelayer{background}` and
 * `\pgfsetlayers{background,main}` (tikzlibrarybackgrounds.code.tex); a key
 * of the library used without it loaded visibly only fills in a default list.
 */
export function loadBackgroundsLibraryLayers(context: SemanticContext, loaded: boolean): void {
  const state = context.layerState;
  if (!state.declared.includes(BACKGROUND_SCENE_LAYER)) state.declared.push(BACKGROUND_SCENE_LAYER);
  if (loaded || (state.listSource === "default" && !context.stack.some((frame) => frame.layerList))) {
    state.list = [BACKGROUND_SCENE_LAYER, MAIN_SCENE_LAYER];
    if (state.listSource !== "explicit" || loaded) state.listSource = "backgrounds";
  }
}

export function listContextSceneLayers(context: SemanticContext): SceneLayer[] {
  return [...context.layers.values()].sort((left, right) => {
    if (left.order !== right.order) {
      return left.order - right.order;
    }
    return left.name.localeCompare(right.name);
  });
}

export function currentFrame(context: SemanticContext): SemanticContextFrame {
  const frame = context.stack[context.stack.length - 1];
  if (!frame) throw new Error("Semantic context requires a root frame");
  return frame;
}

export function pushFrame(
  context: SemanticContext,
  frame: SemanticContextFrame,
  options: { shareNamedPaths?: boolean } = {}
): void {
  context.namedPathFrames.push(options.shareNamedPaths ? null : context.namedPaths);
  if (!options.shareNamedPaths) context.namedPaths = context.namedPaths.fork();
  context.stack.push(frame);
  pushSemanticSymbolScope(context.symbolResolver);
}

export function popFrame(context: SemanticContext): void {
  if (context.stack.length > 1) {
    context.stack.pop();
    const namedPaths = context.namedPathFrames.pop();
    if (namedPaths) context.namedPaths = namedPaths;
    popSemanticSymbolScope(context.symbolResolver);
  }
}

function forkSemanticContextFrame(frame: SemanticContextFrame): SemanticContextFrame {
  // The four registries must be excluded from structuredClone: it would strip
  // their class prototypes (PersistentMap and the copy-on-write registries)
  // and silently break layered lookups. They fork through their own APIs.
  const { customStyles, picDefinitions, colorAliases, macroBindings, ...cloneable } = frame;
  return {
    ...structuredClone(cloneable),
    customStyles: cloneCustomStyleRegistry(customStyles),
    picDefinitions: clonePicDefinitionRegistry(picDefinitions),
    colorAliases: colorAliases.fork(),
    macroBindings: macroBindings.fork()
  };
}

export function snapshotSemanticContext(
  context: SemanticContext,
  options: SnapshotSemanticContextOptions = {}
): SemanticContextSnapshot {
  const editHandlesMode = options.editHandlesMode ?? "clone";
  return {
    stack: context.stack.map(forkSemanticContextFrame),
    layers: listContextSceneLayers(context),
    layerState: structuredClone(context.layerState),
    backgroundState: structuredClone(context.backgroundState),
    pictureBounds: context.pictureBounds ? { ...context.pictureBounds } : null,
    namedCoordinatesState: context.namedCoordinates.snapshot(),
    namedNodeSetsState: context.namedNodeSets.snapshot(),
    namedCoordinateRewriteHandlesState: context.namedCoordinateRewriteHandles.snapshot(),
    namedNodeGeometriesState: context.namedNodeGeometries.snapshot(),
    namedPathsState: context.namedPaths.snapshot(),
    namedPathFrameStates: context.namedPathFrames.map(paths => paths?.snapshot() ?? null),
    currentPoint: context.currentPoint ? { ...context.currentPoint } : null,
    pathStartPoint: context.pathStartPoint ? { ...context.pathStartPoint } : null,
    editHandles:
      editHandlesMode === "clone" ? structuredClone(context.editHandles) : null,
    editHandlesLength: context.editHandles.length,
    dependencyBuilderState: context.dependencyBuilder.exportState(),
    dependencyActiveSourceId: context.dependencyActiveSourceId,
    symbolResolverState: exportSemanticSymbolResolverState(context.symbolResolver),
    mathRandomSeed: context.mathRandom.getSeed()
  };
}

export function restoreSemanticContext(
  context: SemanticContext,
  snapshot: SemanticContextSnapshot,
  options: RestoreSemanticContextOptions = {}
): void {
  context.stack = snapshot.stack.map(forkSemanticContextFrame);
  context.layers = new Map(snapshot.layers.map((layer) => [layer.name, { ...layer }]));
  context.layerState = structuredClone(snapshot.layerState);
  context.backgroundState = structuredClone(snapshot.backgroundState);
  context.pictureBounds = snapshot.pictureBounds ? { ...snapshot.pictureBounds } : null;
  context.namedCoordinates.restore(snapshot.namedCoordinatesState);
  context.namedNodeSets.restore(snapshot.namedNodeSetsState);
  context.namedCoordinateRewriteHandles.restore(snapshot.namedCoordinateRewriteHandlesState);
  context.namedNodeGeometries.restore(snapshot.namedNodeGeometriesState);
  context.namedPaths.restore(snapshot.namedPathsState);
  context.namedPathFrames = snapshot.namedPathFrameStates.map(state => state ? new PersistentMap(state) : null);
  context.currentPoint = snapshot.currentPoint ? { ...snapshot.currentPoint } : null;
  context.pathStartPoint = snapshot.pathStartPoint ? { ...snapshot.pathStartPoint } : null;
  if (snapshot.editHandles) {
    context.editHandles = snapshot.editHandles.slice();
  } else {
    const source = options.editHandleSource;
    if (!source || snapshot.editHandlesLength > source.length) {
      throw new Error("Missing edit handle source for compact semantic context restore");
    }
    context.editHandles = source.slice(0, snapshot.editHandlesLength);
  }
  context.dependencyBuilder.importState(snapshot.dependencyBuilderState);
  context.dependencyActiveSourceId = snapshot.dependencyActiveSourceId;
  importSemanticSymbolResolverState(context.symbolResolver, snapshot.symbolResolverState);
  context.mathRandom.setSeed(snapshot.mathRandomSeed);
  context.statementEffectTracker = null;
}

export function retargetEditHandlesSourceFingerprint(
  handles: EditHandle[],
  sourceFingerprint: string
): void {
  for (const [index, handle] of handles.entries()) {
    if (handle.sourceRef.sourceFingerprint === sourceFingerprint) {
      continue;
    }
    handles[index] = {
      ...handle,
      sourceRef: {
        ...handle.sourceRef,
        sourceFingerprint
      }
    };
  }
}

export function withDependencySource<T>(
  context: SemanticContext,
  sourceId: string,
  fn: () => T
): T {
  const previous = context.dependencyActiveSourceId;
  context.dependencyBuilder.ensureSourceNode(sourceId);
  context.dependencyActiveSourceId = sourceId;
  try {
    return fn();
  } finally {
    context.dependencyActiveSourceId = previous;
  }
}

export function defineContextSymbol(
  context: SemanticContext,
  definition: SemanticSymbolDefinition
): void {
  defineSemanticSymbol(context.symbolResolver, definition);
}

export function resolveContextSymbol(
  context: SemanticContext,
  kind: SemanticSymbolKind,
  name: string,
  explicitConsumerStatementId?: string | null
): SemanticSymbolDefinition | null {
  const consumerStatementId = explicitConsumerStatementId ?? context.dependencyActiveSourceId ?? null;
  return resolveSemanticSymbol(context.symbolResolver, kind, name, consumerStatementId);
}

export function requireContextLibrary(
  context: SemanticContext,
  libraryName: string,
  explicitConsumerStatementId?: string | null
): void {
  const consumerStatementId = explicitConsumerStatementId ?? context.dependencyActiveSourceId ?? null;
  requireSemanticLibrary(context.symbolResolver, libraryName, consumerStatementId);
}

export function listContextSymbolDependencyEdges(context: SemanticContext): SemanticSymbolDependencyEdge[] {
  return [...context.symbolResolver.dependencyEdges.values()].sort((left, right) => {
    if (left.consumerStatementId !== right.consumerStatementId) {
      return left.consumerStatementId.localeCompare(right.consumerStatementId);
    }
    if (left.providerStatementId !== right.providerStatementId) {
      return left.providerStatementId.localeCompare(right.providerStatementId);
    }
    if (left.kind !== right.kind) {
      return left.kind.localeCompare(right.kind);
    }
    return left.name.localeCompare(right.name);
  });
}

export function listContextUnresolvedSymbols(context: SemanticContext): SemanticUnresolvedSymbol[] {
  return [...context.symbolResolver.unresolvedSymbols.values()].sort((left, right) => {
    if (left.consumerStatementId !== right.consumerStatementId) {
      return left.consumerStatementId.localeCompare(right.consumerStatementId);
    }
    if (left.kind !== right.kind) {
      return left.kind.localeCompare(right.kind);
    }
    return left.name.localeCompare(right.name);
  });
}

export function listContextRequiredLibraries(context: SemanticContext): string[] {
  return [...context.symbolResolver.requiredLibraries].sort((left, right) => left.localeCompare(right));
}

export function writeContextMacroBinding(
  context: SemanticContext,
  name: string,
  binding: MacroBinding,
  definition?: { statementId: string; span: { from: number; to: number } }
): void {
  const frame = currentFrame(context);
  frame.macroBindings.set(name, binding);
  if (definition) {
    defineContextSymbol(context, {
      kind: "macro",
      name,
      statementId: definition.statementId,
      span: definition.span
    });
  }
}

export function readContextMacroBinding(
  context: SemanticContext,
  name: string,
  explicitConsumerStatementId?: string | null
): MacroBinding | undefined {
  const frame = currentFrame(context);
  const binding = frame.macroBindings.get(name);
  if (isInternalMacroBinding(binding)) return binding;
  void resolveContextSymbol(context, "macro", name, explicitConsumerStatementId);
  return binding;
}

/** Whether a binding is editor-internal state rather than a user macro (see `TextMacroBinding.internal`). */
export function isInternalMacroBinding(binding: MacroBinding | undefined): boolean {
  return binding?.kind === "text" && binding.internal === true;
}

/**
 * Editor-internal state scoped like a macro (it follows TeX grouping), under
 * a name that is not a control sequence. It defines no symbol, so it never
 * appears among a document's macros, dependencies or unresolved symbols.
 */
export function writeContextStateBinding(context: SemanticContext, name: string, value: string): void {
  currentFrame(context).macroBindings.set(name, { kind: "text", value, provenance: [], internal: true });
}

/** Reads state written by `writeContextStateBinding`, without resolving a symbol. */
export function readContextStateBinding(context: SemanticContext, name: string): string | undefined {
  const binding = currentFrame(context).macroBindings.get(name);
  return binding?.kind === "text" ? binding.value : undefined;
}

export function deleteContextMacroBinding(context: SemanticContext, name: string): void {
  const frame = currentFrame(context);
  frame.macroBindings.delete(name);
}

export function writeContextColorAlias(
  context: SemanticContext,
  name: string,
  value: string,
  definition?: { statementId: string; span: { from: number; to: number } }
): void {
  const normalized = normalizeColorAliasKey(name);
  if (!normalized) {
    return;
  }
  const frame = currentFrame(context);
  frame.colorAliases.set(normalized, value);
  if (definition) {
    defineContextSymbol(context, {
      kind: "color",
      name: normalized,
      statementId: definition.statementId,
      span: definition.span
    });
  }
}

export function resolveContextColorAliasValue(
  context: SemanticContext,
  rawColorName: string,
  explicitConsumerStatementId?: string | null
): string | null {
  const initialKey = normalizeColorAliasKey(rawColorName);
  if (!initialKey) {
    return null;
  }
  const consumerStatementId = explicitConsumerStatementId ?? context.dependencyActiveSourceId ?? null;
  const frame = currentFrame(context);
  if (!frame.colorAliases.has(initialKey)) {
    return null;
  }
  void resolveContextSymbol(context, "color", initialKey, consumerStatementId);
  let resolved = frame.colorAliases.get(initialKey);
  if (!resolved) {
    return null;
  }

  const seen = new Set<string>([initialKey]);
  for (;;) {
    const nextKey = normalizeColorAliasKey(resolved);
    if (!nextKey || seen.has(nextKey)) {
      break;
    }
    if (!frame.colorAliases.has(nextKey)) {
      break;
    }
    void resolveContextSymbol(context, "color", nextKey, consumerStatementId);
    const nextResolved = frame.colorAliases.get(nextKey);
    if (!nextResolved) {
      break;
    }
    seen.add(nextKey);
    resolved = nextResolved;
  }
  return resolved;
}

function normalizeColorAliasKey(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length === 0) {
    return null;
  }
  return trimmed;
}

export function recordDependencyProducer(
  context: SemanticContext,
  resourceKind: SemanticDependencyResourceKind,
  resourceKey: string,
  explicitSourceId?: string
): void {
  const sourceId = explicitSourceId ?? context.dependencyActiveSourceId;
  if (!sourceId) {
    return;
  }
  const tracker = context.statementEffectTracker;
  if (tracker) {
    if (resourceKind === "named-path") {
      tracker.producedNamedPaths.add(resourceKey);
    }
  }
  context.dependencyBuilder.addProducer(sourceId, resourceKind, resourceKey);
}

export function recordDependencyConsumer(
  context: SemanticContext,
  resourceKind: SemanticDependencyResourceKind,
  resourceKey: string,
  explicitSourceId?: string
): void {
  const sourceId = explicitSourceId ?? context.dependencyActiveSourceId;
  if (!sourceId) {
    return;
  }
  const tracker = context.statementEffectTracker;
  if (tracker) {
    tracker.consumedNamedResources.set(`${resourceKind}\u0000${resourceKey}`, {
      kind: resourceKind,
      key: resourceKey
    });
  }
  context.dependencyBuilder.addConsumer(sourceId, resourceKind, resourceKey);
}

export function markDependencyOpaque(
  context: SemanticContext,
  sourceId: string,
  reason: SemanticDependencyOpaqueReason
): void {
  const tracker = context.statementEffectTracker;
  if (tracker && (context.dependencyActiveSourceId == null || context.dependencyActiveSourceId === sourceId)) {
    tracker.opaqueReasons.add(reason);
  }
  context.dependencyBuilder.markSourceOpaque(sourceId, reason);
}

export function writeNamedCoordinate(
  context: SemanticContext,
  name: string,
  point: WorldPoint,
  explicitSourceId?: string
): void {
  context.namedCoordinates.set(name, point);
  const tracker = context.statementEffectTracker;
  if (tracker) {
    tracker.producedNamedCoordinates.set(name, { ...point });
  }
  recordDependencyProducer(context, "named-coordinate", name, explicitSourceId);
}

/** Records that edits to `name`'s references should rewrite the handle that defined it. */
export function writeNamedCoordinateRewriteHandle(context: SemanticContext, name: string, handleId: string): void {
  context.namedCoordinateRewriteHandles.set(name, handleId);
  context.statementEffectTracker?.namedCoordinateRewriteHandles.set(name, handleId);
}

/** Adds nodes to a named node set (`node set=`... membership), keeping earlier members. */
export function addNamedNodeSetMembers(context: SemanticContext, setName: string, nodeNames: readonly string[]): void {
  const existingMembers = context.namedNodeSets.get(setName);
  const members = existingMembers ? new Set(existingMembers) : new Set<string>();
  const added = nodeNames.filter((nodeName) => !members.has(nodeName));
  if (existingMembers && added.length === 0) return;
  for (const nodeName of added) members.add(nodeName);
  context.namedNodeSets.set(setName, members);
  const tracker = context.statementEffectTracker;
  if (tracker) {
    const recorded = tracker.addedNamedNodeSetMembers.get(setName) ?? new Set<string>();
    for (const nodeName of nodeNames) recorded.add(nodeName);
    tracker.addedNamedNodeSetMembers.set(setName, recorded);
  }
}

export function readNamedCoordinate(
  context: SemanticContext,
  name: string,
  explicitSourceId?: string
): WorldPoint | undefined {
  const point = context.namedCoordinates.get(name);
  if (point != null) {
    recordDependencyConsumer(context, "named-coordinate", name, explicitSourceId);
  }
  return point;
}

export function writeNamedNodeGeometry(
  context: SemanticContext,
  name: string,
  geometry: NamedNodeGeometry,
  explicitSourceId?: string
): void {
  context.namedNodeGeometries.set(name, geometry);
  const tracker = context.statementEffectTracker;
  if (tracker) {
    tracker.producedNamedNodeGeometries.set(name, structuredClone(geometry));
  }
  recordDependencyProducer(context, "named-node-geometry", name, explicitSourceId);
}

export function readNamedNodeGeometry(
  context: SemanticContext,
  name: string,
  explicitSourceId?: string
): NamedNodeGeometry | undefined {
  const geometry = context.namedNodeGeometries.get(name);
  if (geometry != null) {
    recordDependencyConsumer(context, "named-node-geometry", name, explicitSourceId);
  }
  return geometry;
}

export function writeNamedPathElements(
  context: SemanticContext,
  name: string,
  elements: SceneElement[],
  producerSourceIds: Iterable<string>,
  global = false
): void {
  const stored = [...elements];
  context.namedPaths.set(name, stored);
  if (global) {
    for (const paths of context.namedPathFrames) paths?.set(name, stored);
  }
  const tracker = context.statementEffectTracker;
  if (tracker) {
    tracker.producedNamedPaths.add(name);
    tracker.namedPathWrites.set(name, { elements: stored, global });
    if (global) tracker.globalNamedPathWrites.set(name, stored);
  }
  for (const sourceId of producerSourceIds) {
    context.dependencyBuilder.addProducer(sourceId, "named-path", name);
  }
}

export function readNamedPath(
  context: SemanticContext,
  name: string,
  explicitSourceId?: string
): SceneElement[] | undefined {
  const elements = context.namedPaths.get(name);
  if (elements != null) {
    recordDependencyConsumer(context, "named-path", name, explicitSourceId);
  }
  return elements;
}

export function beginStatementEffectTracking(context: SemanticContext): void {
  context.statementEffectTracker = {
    producedNamedCoordinates: new Map<string, WorldPoint>(),
    producedNamedNodeGeometries: new Map<string, NamedNodeGeometry>(),
    producedNamedPaths: new Set<string>(),
    consumedNamedResources: new Map<string, SemanticStatementConsumedResource>(),
    opaqueReasons: new Set<SemanticDependencyOpaqueReason>(),
    pictureBounds: null,
    namedPathWrites: new Map(),
    globalNamedPathWrites: new Map(),
    addedNamedNodeSetMembers: new Map<string, Set<string>>(),
    namedCoordinateRewriteHandles: new Map<string, string>()
  };
}

export function recordPictureBoundsDependency(context: SemanticContext): void {
  if (context.statementEffectTracker) context.statementEffectTracker.dependsOnPictureBounds = true;
}

function unionBounds(left: WorldBounds | null, right: WorldBounds): WorldBounds {
  return left
    ? worldBounds(pt(Math.min(left.minX, right.minX)), pt(Math.min(left.minY, right.minY)), pt(Math.max(left.maxX, right.maxX)), pt(Math.max(left.maxY, right.maxY)))
    : worldBounds(right.minX, right.minY, right.maxX, right.maxY);
}

/** Grows the picture's bounds, and records the growth for the statement being evaluated. */
export function extendPictureBounds(context: SemanticContext, bounds: WorldBounds | undefined | null): void {
  if (!bounds) {
    return;
  }
  context.pictureBounds = unionBounds(context.pictureBounds, bounds);
  if (context.statementEffectTracker) {
    context.statementEffectTracker.pictureBounds = unionBounds(context.statementEffectTracker.pictureBounds, bounds);
  }
}

export function endStatementEffectTracking(
  context: SemanticContext,
  options: {
    beforeCurrentPoint: WorldPoint | null;
    beforePathStartPoint: WorldPoint | null;
    requiresSequentialContext: boolean;
  }
): SemanticStatementEffectSummary {
  const tracker = context.statementEffectTracker;
  context.statementEffectTracker = null;
  if (!tracker) {
    return {
      producesNamedCoordinates: [],
      producesNamedNodeGeometries: [],
      producesNamedPaths: [],
      consumesNamedResources: [],
      mutatesCurrentPoint: pointsDiffer(options.beforeCurrentPoint, context.currentPoint),
      nextCurrentPoint: context.currentPoint ? { ...context.currentPoint } : null,
      mutatesPathStartPoint: pointsDiffer(options.beforePathStartPoint, context.pathStartPoint),
      nextPathStartPoint: context.pathStartPoint ? { ...context.pathStartPoint } : null,
      requiresSequentialContext: options.requiresSequentialContext,
      extendsPictureBounds: null,
      writesNamedPaths: [],
      addsNamedNodeSetMembers: [],
      producesNamedCoordinateRewriteHandles: [],
      suffixSkipKind: "unsafe",
      opaque: false,
      opaqueReasons: []
    };
  }
  return {
    producesNamedCoordinates: [...tracker.producedNamedCoordinates.entries()].map(([key, point]) => ({
      key,
      point: { ...point }
    })),
    producesNamedNodeGeometries: [...tracker.producedNamedNodeGeometries.entries()].map(([key, geometry]) => ({
      key,
      geometry: structuredClone(geometry)
    })),
    producesNamedPaths: [...tracker.producedNamedPaths],
    consumesNamedResources: [...tracker.consumedNamedResources.values()].sort((left, right) => {
      const leftKey = `${left.kind}\u0000${left.key}`;
      const rightKey = `${right.kind}\u0000${right.key}`;
      return leftKey.localeCompare(rightKey);
    }),
    mutatesCurrentPoint: pointsDiffer(options.beforeCurrentPoint, context.currentPoint),
    nextCurrentPoint: context.currentPoint ? { ...context.currentPoint } : null,
    mutatesPathStartPoint: pointsDiffer(options.beforePathStartPoint, context.pathStartPoint),
    nextPathStartPoint: context.pathStartPoint ? { ...context.pathStartPoint } : null,
    requiresSequentialContext: options.requiresSequentialContext,
    extendsPictureBounds: tracker.pictureBounds ? { ...tracker.pictureBounds } : null,
    ...(tracker.dependsOnPictureBounds ? { dependsOnPictureBounds: true } : {}),
    writesNamedPaths: [
      // Pics may define globals and then shadow them locally. Replay the global
      // assignments, and only those local assignments still visible at exit.
      ...[...tracker.globalNamedPathWrites].map(([key, elements]) => ({ key, elements, global: true })),
      ...[...tracker.namedPathWrites].flatMap(([key, write]) =>
        !write.global && context.namedPaths.get(key) === write.elements ? [{ key, ...write }] : [])
    ],
    addsNamedNodeSetMembers: [...tracker.addedNamedNodeSetMembers].map(([key, members]) => ({ key, members: [...members] })),
    producesNamedCoordinateRewriteHandles: [...tracker.namedCoordinateRewriteHandles].map(([key, handleId]) => ({ key, handleId })),
    suffixSkipKind: "unsafe",
    opaque: tracker.opaqueReasons.size > 0,
    opaqueReasons: [...tracker.opaqueReasons].sort()
  };
}

export function applyStatementEffectSummary(
  context: SemanticContext,
  summary: SemanticStatementEffectSummary,
  /**
   * `sourceId` is the evaluated statement (a foreach iteration has its own);
   * `elementSourceId` is the source its elements name, which carries opacity.
   */
  options: { sourceId?: string; elementSourceId?: string } = {}
): void {
  const sourceId = options.sourceId;
  if (sourceId) {
    context.dependencyBuilder.ensureSourceNode(sourceId);
  }
  if (summary.exitsScope) { popFrame(context); return; }
  for (const produced of summary.producesNamedCoordinates) {
    context.namedCoordinates.set(produced.key, { ...produced.point });
    recordDependencyProducer(context, "named-coordinate", produced.key, sourceId);
  }
  for (const produced of summary.producesNamedNodeGeometries) {
    context.namedNodeGeometries.set(produced.key, structuredClone(produced.geometry));
    recordDependencyProducer(context, "named-node-geometry", produced.key, sourceId);
  }
  for (const producedPath of summary.producesNamedPaths) {
    recordDependencyProducer(context, "named-path", producedPath, sourceId);
  }
  for (const write of summary.writesNamedPaths) {
    writeNamedPathElements(context, write.key, write.elements, [], write.global);
  }
  for (const added of summary.addsNamedNodeSetMembers) {
    addNamedNodeSetMembers(context, added.key, added.members);
  }
  for (const produced of summary.producesNamedCoordinateRewriteHandles) {
    writeNamedCoordinateRewriteHandle(context, produced.key, produced.handleId);
  }
  for (const consumed of summary.consumesNamedResources) {
    recordDependencyConsumer(context, consumed.kind, consumed.key, sourceId);
  }
  const opaqueSourceId = options.elementSourceId ?? sourceId;
  if (opaqueSourceId) {
    for (const reason of summary.opaqueReasons) {
      markDependencyOpaque(context, opaqueSourceId, reason);
    }
  }
  extendPictureBounds(context, summary.extendsPictureBounds);
  context.currentPoint = summary.nextCurrentPoint ? { ...summary.nextCurrentPoint } : null;
  context.pathStartPoint = summary.nextPathStartPoint ? { ...summary.nextPathStartPoint } : null;
}

function pointsDiffer(left: WorldPoint | null, right: WorldPoint | null): boolean {
  if (left == null || right == null) {
    return left !== right;
  }
  return left.x !== right.x || left.y !== right.y;
}
