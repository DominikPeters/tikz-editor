import { defBinding } from "../macros/bindings.js";
import { requireDefined } from "../utils/invariants.js";
import { requireArrayValue } from "../utils/collections.js";
import { axisBodyStatements, groupPlotStatements, nestedStatements } from "../ast/walk.js";
import { finishWork, runCooperatively, type CooperativeWorkOptions } from "./cooperative-work.js";
import { PGF_LAYER_LINE_WIDTH, declareLayer, effectiveLayerList, enterLayer, finalizeLayers, layerEntryStyle, leaveLayer, setLayerList } from "./layers.js";
import { parsePgfPoint, parsePgfTransformationCode, viewBoxTransform } from "./pgf-canvas.js";
import { applyMatrix as applyWorldMatrix, multiplyMatrix as multiplyWorldMatrix } from "./transform.js";
import type {
  AxisStatement,
  ColorletStatement,
  DefineColorStatement,
  MacroAliasStatement,
  MacroCommandDefinitionStatement,
  MacroDefinitionStatement,
  PgfMathStatement,
  PgfScopeEnvironment,
  PgfkeysStatement,
  PathItem,
  PicOperationItem,
  Span,
  TikzLibraryStatement,
  TikzSetStatement,
  TikzStyleStatement,
  TikzFigure,
  Statement
} from "../ast/types.js";
import { pt } from "../coords/scalars.js";
import { makeDefaultArrowMarker } from "./style/arrows.js";
import { includeGraphicsDiagnostics } from "../graphics/diagnostics.js";
import { tikzDocumentFontDiagnostics, tikzDocumentFonts } from "../text/tikz-document-fonts.js";
import type { Diagnostic } from "../diagnostics/types.js";
import { initializeFeatureUsage, markFeatureUsage as markFeature, mergeFeatureUsage } from "./feature-usage.js";
export { initializeFeatureUsage } from "./feature-usage.js";
import { expandForeachFigure } from "../foreach/index.js";
import {
  DEFAULT_MACRO_EXPANSION_MAX_DEPTH,
  expandMacroBindings,
  isControlSequenceToken,
  type MacroBinding,
  type MacroExpansionTraceEvent,
  type MacroOriginFrame
} from "../macros/index.js";
import type {
  ExpansionSourceMap,
  ForeachOriginFrame as ExpansionForeachOriginFrame,
  ForeachStatementAttribution
} from "../foreach/types.js";
import { parseStatementsFromBodyWithMapping } from "../foreach/snippet-parse.js";
import {
  finalizeExpandedStatementElements,
  finalizeExpandedStatementHandles,
  mapExpansionSpan,
  remapDiagnostics
} from "./attribution.js";
import type { OptionEntry, OptionListAst } from "../options/types.js";
import {
  beginStatementEffectTracking,
  readContextMacroBinding,
  resolveContextColorAliasValue,
  defineContextSymbol,
  createSemanticContext,
  currentFrame,
  endStatementEffectTracking,
  listContextRequiredLibraries,
  listContextSymbolDependencyEdges,
  listContextUnresolvedSymbols,
  loadBackgroundsLibraryLayers,
  markBackgroundLayerUsed,
  markDependencyOpaque,
  popFrame,
  pushFrame,
  requireContextLibrary,
  resolveContextSymbol,
  withDependencySource,
  writeContextColorAlias,
  writeContextMacroBinding,
  writeContextStateBinding,
  readContextStateBinding,
  snapshotSemanticContext,
  type SemanticContextSnapshot,
  type SemanticContext,
  type SemanticStatementEffectSummary,
  type SemanticStatementSuffixSkipKind,
  type ProvenanceOptionList,
  type NodeDistanceSpec,
  type NodeQuotesMode
} from "./context.js";
import { captureSiteContext, type FigureSiteContexts, type StatementEntryContext } from "./site-context.js";
import {
  collectBackgroundOptionEffects,
  extractOnBackgroundLayerOptionLayers,
  generateBackgroundHookElements,
  makeEveryOnBackgroundLayerOptionLayer
} from "./backgrounds.js";
import type { SemanticDependencyGraph } from "./dependencies.js";
import { evaluateTransformCoordinate } from "./coords/evaluate.js";
import { parseLength } from "./coords/parse-length.js";
import { evaluatePathStatement } from "./path/evaluate.js";
import { recordPgfplotsTableRead } from "../pgfplots/table-io.js";
import { evaluateAxisStatement, PGFPLOTS_SETTINGS_BINDING, readPgfplotsSettings, rememberAxisEvaluations } from "../pgfplots/evaluate-axis.js";
import { evaluateGroupPlotStatement } from "../pgfplots/group-plot.js";
import type { PlacementSegment } from "./path/types.js";
import { tangentAtPlacementSegment, resolvePathAttachedNodeSloped } from "./path/path-attached.js";
import { applyNameIntersectionsDirective, collectPathIntersectionDirectives, registerNamedPath } from "./path/intersections.js";
import { parseNodeDistance } from "./path/node-positioning.js";
import { parseFontStyle } from "./style/option-utils.js";
import { DEFAULT_TEXT_FONT_SIZE, defaultStyle, commandDefaultStyle, parseStyleValueAsOptionList, resolveContextDelta } from "./style/resolve.js";
import { normalizeOptionValue } from "./style/option-utils.js";
import { styleDiagnosticCode, styleDiagnosticSpan, type StyleDiagnostic } from "./style/diagnostics.js";
import { applyCustomStyleDefinition, cloneCustomStyleRegistry } from "./style/custom-styles.js";
import {
  applyPicDefinitionsFromOptionLists,
  clonePicDefinitionRegistry,
  resolvePicCode,
  type ResolvedPicCode
} from "./pics/registry.js";
import { expandOptionListMacros } from "./style/macro-options.js";
import { FONT_SIZE_COMMAND_FACTORS } from "./style/constants.js";
import { resolveDefineColorModel } from "./style/colors.js";
import { applyMatrix, identityMatrix, multiplyMatrix, rotationMatrix, translationMatrix } from "./transform.js";
import { worldTransform, type WorldTransform } from "../coords/transforms.js";
import { cloneResolvedStyle, cloneStyleChain, diffResolvedStyle, type StyleChainEntry, type StyleSourceRef, type StyleTraceLayerInput } from "./style-chain.js";
import { inferRequiredTikzLibraries } from "./required-tikz-libraries.js";
import { inferRequiredPackages, inferRequiredPgfplotsLibraries } from "./required-packages.js";
import { parseBooleanishNormalized } from "../utils/booleanish.js";
import { stripWrappingBraces } from "../utils/braces.js";
import { evaluatePgfMathExpression, evaluatePgfMathText, type PgfMathTextMeasurer } from "./pgfmath/evaluator.js";
import { withPgfMathRuntime, type PgfMathRuntime } from "./pgfmath/runtime.js";
import { applyPgfMathScopeOptions, readPgfMathScope } from "./pgfmath/scope.js";
import {
  PGF_NUMBER_FORMAT_STATE_BINDING,
  collectPgfNumberFormatKeys,
  partitionPgfNumberFormatKeys,
  diagnosePgfNumberFormatKeys,
  pgfNumberFormatState
} from "./pgfmath/print-number-text.js";
import { worldPoint, worldBounds } from "../coords/points.js";
import type { WorldBounds, WorldPoint } from "../coords/points.js";
import { resolveNodePositionFraction } from "./nodes/placement.js";
import { normalizeEveryShapeNodeStyleName } from "./nodes/options.js";
import type {
  EditHandle,
  EvaluateOptions,
  OverlayStatementVisibility,
  FeatureUsage,
  NodeAnchorTarget,
  SceneElement,
  SceneFigure,
  SceneClipPath,
  ScenePathCommand,
  SceneLayer,
  PicOriginFrame
} from "./types.js";
import { BACKGROUND_SCENE_LAYER, MAIN_SCENE_LAYER } from "./types.js";
import type { SemanticSymbolDependencyEdge, SemanticUnresolvedSymbol } from "./symbol-resolver.js";

export type EvaluateTikzResult = {
  scene: SceneFigure;
  /** Frames at every statement and at the end, for writing new text there. */
  siteContexts: FigureSiteContexts;
  diagnostics: Diagnostic[];
  featureUsage: FeatureUsage;
  editHandles: EditHandle[];
  nodeAnchorTargets: NodeAnchorTarget[];
  dependencies: SemanticDependencyGraph;
  sourceStatementFirstIndexBySourceId: Record<string, number>;
  colorAliases: ReadonlyMap<string, string>;
  symbolDependencyEdges: SemanticSymbolDependencyEdge[];
  unresolvedSymbols: SemanticUnresolvedSymbol[];
};

export type SemanticStatementEvaluationRecord = {
  statementId: string;
  sourceId: string;
  sourceSpan: { from: number; to: number };
  elements: SceneElement[];
  editHandles: EditHandle[];
  diagnostics: Diagnostic[];
  handleStart: number;
  handleEnd: number;
  diagnosticsStart: number;
  diagnosticsEnd: number;
  effectSummary: SemanticStatementEffectSummary;
  /** Sparse usage emitted by this statement, independent of prior providers. */
  featureUsage: FeatureUsage;
  entryContext: StatementEntryContext;
};

export type SemanticEvaluationRun = {
  figure: TikzFigure;
  source: string;
  context: SemanticContext;
  diagnostics: Diagnostic[];
  featureUsage: FeatureUsage;
  expandedFigureBody: Statement[];
  sourceStatementSpanById: Map<string, { from: number; to: number }>;
  statementAttribution: WeakMap<Statement, ForeachStatementAttribution>;
  statementSourceMaps: WeakMap<Statement, ExpansionSourceMap>;
  pathItemForeachStack: WeakMap<PathItem, ExpansionForeachOriginFrame[]>;
  pathItemSourceMaps: WeakMap<PathItem, ExpansionSourceMap>;
  statementMacroAttribution: WeakMap<Statement, MacroOriginFrame[]>;
  templateLocalIdByExpandedId: Map<string, string>;
  rootFramePushed: boolean;
  /** The `\pgfsetlayers` list at the picture's top level when it ends: the layers painted, in order. */
  finalLayerList?: readonly string[];
  /** The transform the picture's own options set, when not the identity. */
  rootTransform?: WorldTransform;
  baseDiagnosticsCount: number;
  scopeSteps: WeakMap<Statement, "enter" | "leave">;
  geometryCheckpoints: Map<number, SemanticContextSnapshot>;
  captureGeometryCheckpoints: boolean;
  /** Indexed like `expandedFigureBody`; sparse when only some statements were evaluated. */
  statementEntryContexts: StatementEntryContext[];
};

function pushStyleDiagnostics(
  diagnostics: Diagnostic[],
  styleDiagnostics: readonly StyleDiagnostic[],
  messagePrefix: string,
  fallbackSpan: Span
): void {
  for (const styleDiagnostic of styleDiagnostics) {
    const code = styleDiagnosticCode(styleDiagnostic);
    diagnostics.push({
      severity: "warning",
      code,
      message: `${messagePrefix}: ${code}`,
      span: styleDiagnosticSpan(styleDiagnostic, fallbackSpan)
    });
  }
}

export function evaluateTikzFigure(figure: TikzFigure, source: string, opts: EvaluateOptions = {}): EvaluateTikzResult {
  return finishWork(evaluateFigureSteps(figure, source, opts));
}

export function evaluateTikzFigureAsync(figure: TikzFigure, source: string, opts: EvaluateOptions, work: CooperativeWorkOptions): Promise<EvaluateTikzResult> {
  return runCooperatively(evaluateFigureSteps(figure, source, opts), work);
}

function* evaluateFigureSteps(figure: TikzFigure, source: string, opts: EvaluateOptions): Generator<void, EvaluateTikzResult, void> {
  const run = createSemanticEvaluationRun(figure, source, opts);
  const elementsByStatement: SceneElement[][] = [];
  for (let statementIndex = 0; statementIndex < run.expandedFigureBody.length; statementIndex += 1) {
    const evaluated = evaluateSemanticStatementByIndex(run, statementIndex);
    elementsByStatement.push(evaluated.elements);
    yield;
  }
  return finalizeSemanticEvaluationRun(run, elementsByStatement);
}

/** PGF's `current page`: a rectangle node spanning the page, without a source. */
function defineCurrentPage(context: SemanticContext, page: NonNullable<EvaluateOptions["currentPage"]>): void {
  const midX = (page.minX + page.maxX) / 2;
  const midY = (page.minY + page.maxY) / 2;
  context.namedNodeGeometries.set("current page", {
    shape: "rectangle",
    center: worldPoint(pt(midX), pt(midY)),
    anchorHalfWidth: (page.maxX - page.minX) / 2,
    anchorHalfHeight: (page.maxY - page.minY) / 2,
    anchorRadius: 0,
  });
  const anchors: Record<string, [number, number]> = {
    center: [midX, midY], north: [midX, page.maxY], south: [midX, page.minY], east: [page.maxX, midY], west: [page.minX, midY],
    "north east": [page.maxX, page.maxY], "north west": [page.minX, page.maxY],
    "south east": [page.maxX, page.minY], "south west": [page.minX, page.minY],
  };
  context.namedCoordinates.set("current page", worldPoint(pt(midX), pt(midY)));
  for (const [anchor, [x, y]] of Object.entries(anchors)) {
    context.namedCoordinates.set(`current page.${anchor}`, worldPoint(pt(x), pt(y)));
  }
}

export function createSemanticEvaluationRun(
  figure: TikzFigure,
  source: string,
  opts: EvaluateOptions = {}
): SemanticEvaluationRun {
  const diagnostics: Diagnostic[] = [];
  const featureUsage = initializeFeatureUsage();
  markForeachFeaturesFromFigure(figure, featureUsage);
  const initialFont = opts.initialFont ? parseFontStyle(opts.initialFont, opts.namedFontSizes) : null;
  const initialStyle = initialFont ? { ...defaultStyle(), ...initialFont } : defaultStyle();
  if (initialFont || opts.namedFontSizes) initialStyle.fontContext = {
    fontSize: initialStyle.fontSize, fontFamily: initialStyle.fontFamily,
    fontStyle: initialStyle.fontStyle, fontWeight: initialStyle.fontWeight,
    ...(opts.namedFontSizes ? { namedSizes: opts.namedFontSizes } : {}),
  };
  const context = createSemanticContext(
    initialStyle,
    opts.initialTransform ?? identityMatrix(),
    opts.textEngine ?? null,
    source,
    opts.sourceFingerprint,
    opts.graphicsResolver
  );
  if (opts.documentLengths) context.documentLengths = opts.documentLengths;
  // A TikZ document's preamble fonts, which its node text and math are set in.
  const documentFonts = tikzDocumentFonts(source, figure.span.from);
  if (documentFonts) context.documentFonts = documentFonts;
  if (opts.currentPage) {
    defineCurrentPage(context, opts.currentPage);
  }
  const expanded = withStatementPgfMath(
    context,
    diagnostics,
    figure.span,
    () => expandForeachFigure(figure, source, opts.maxForeachExpansions ?? 10_000)
  );
  const prePictureContextStatements = expanded.figureBody.filter((statement) =>
    isPrePictureContextStatement(statement, figure, expanded.statementAttribution, expanded.statementSourceMaps)
  );
  const activeExpandedFigureBody = expanded.figureBody.filter((statement) =>
    !isPrePictureContextStatement(statement, figure, expanded.statementAttribution, expanded.statementSourceMaps)
  );
  for (const diagnostic of expanded.diagnostics) {
    diagnostics.push({
      severity: diagnostic.severity,
      code: diagnostic.code,
      message: diagnostic.message,
      span: diagnostic.span
    });
  }
  diagnostics.push(...includeGraphicsDiagnostics(source, figure.span));
  // A TikZ document's font packages whose fonts the preview cannot read.
  diagnostics.push(...tikzDocumentFontDiagnostics(source, figure.span));

  for (const statement of prePictureContextStatements) {
    const contextStatement = remapPrePictureContextStatement(statement, expanded.statementSourceMaps.get(statement));
    withDependencySource(context, statement.id, () =>
      withStatementPgfMath(
        context,
        diagnostics,
        contextStatement.span,
        () => evaluateStatement(contextStatement, context, diagnostics, featureUsage, expanded.statementMacroAttribution)
      )
    );
  }
  const parent = currentFrame(context);
  const rootCustomStyles = cloneCustomStyleRegistry(parent.customStyles);
  const figureSourceRef: StyleSourceRef = {
    // One picture per evaluation, so a fixed id: an id made of its offsets
    // would go stale in style chains an incremental render reuses.
    sourceId: "figure-options",
    sourceSpan: figure.options?.span ?? figure.span,
    sourceKind: "figure-options",
    label: "figure"
  };
  const rootOptionLayers = buildRootPictureOptionLayers(figure, parent, context, figureSourceRef, opts.pictureOptions);
  const rootFramePushed = rootOptionLayers.length > 0;
  if (rootFramePushed) {
    markFeature(featureUsage, "options_structured", "supported");
    const rootPicDefinitions = clonePicDefinitionRegistry(parent.picDefinitions);
    applyPicDefinitionsFromOptionLists(
      rootPicDefinitions,
      rootOptionLayers.flatMap((layer) => layer.rawOptions),
      figureSourceRef
    );
    // The picture's options read pgfmath too (`x=\linewidth`).
    const rootDelta = withStatementPgfMath(context, diagnostics, figure.options?.span ?? figure.span, () => resolveContextDelta(
      parent.style,
      parent.transform,
      rootOptionLayers,
      rootCustomStyles,
      (raw, basis) => evaluateTransformCoordinate(raw, context, basis),
      parent.styleChain,
      (raw) => resolveContextColorAliasValue(context, raw),
      parent.axisBasis
    ));
    if (containsCmOption(rootDelta.expandedOptionLists)) {
      markFeature(featureUsage, "transform_cm", "supported");
    }
    const rootMeta = resolveFrameMeta(parent, rootDelta.expandedOptionLists, figureSourceRef);
    if (collectBackgroundOptionEffects(context, rootDelta.expandedOptionLists, figureSourceRef)) {
      markFeature(featureUsage, "backgrounds_library", "supported");
    }
    pushFrame(context, {
      style: rootDelta.style,
      styleChain: rootDelta.chain,
      transform: rootDelta.transform,
      axisBasis: rootDelta.axisBasis,
      layer: parent.layer,
      clipChain: parent.clipChain,
      pictureSizeRelevant: parent.pictureSizeRelevant,
      customStyles: rootCustomStyles,
      picDefinitions: rootPicDefinitions,
      colorAliases: parent.colorAliases.fork(),
      macroBindings: parent.macroBindings.fork(),
      namePrefix: rootMeta.namePrefix,
      nameSuffix: rootMeta.nameSuffix,
      nodeLayerMode: rootMeta.nodeLayerMode,
      onGrid: rootMeta.onGrid,
      nodeDistance: rootMeta.nodeDistance,
      nodeQuotesMode: rootMeta.nodeQuotesMode,
      labelPosition: rootMeta.labelPosition,
      pinPosition: rootMeta.pinPosition,
      labelDistancePt: rootMeta.labelDistancePt,
      pinDistancePt: rootMeta.pinDistancePt,
      pinEdgeRaw: rootMeta.pinEdgeRaw,
      transformShape: rootMeta.transformShape,
      ...cloneFrameStyleBuckets(rootMeta),
      treeLevel: rootMeta.treeLevel,
      treeLevelDistancePt: rootMeta.treeLevelDistancePt,
      treeSiblingDistancePt: rootMeta.treeSiblingDistancePt,
      treeCurrentLevelSiblingDistancePt: rootMeta.treeCurrentLevelSiblingDistancePt,
      treeGrowDirectionDegrees: rootMeta.treeGrowDirectionDegrees,
      treeGrowReverse: rootMeta.treeGrowReverse,
      treeGrowthParentAnchor: rootMeta.treeGrowthParentAnchor,
      treeParentAnchor: rootMeta.treeParentAnchor,
      treeChildAnchor: rootMeta.treeChildAnchor,
      treeMissing: rootMeta.treeMissing,
      treeEveryChildStyles: rootMeta.treeEveryChildStyles,
      treeEveryChildNodeStyles: rootMeta.treeEveryChildNodeStyles,
      treeLevelStyleTemplateLayers: rootMeta.treeLevelStyleTemplateLayers,
      treeLevelStyleLayers: rootMeta.treeLevelStyleLayers.map((entry) => ({
        level: entry.level,
        layers: [...entry.layers]
      })),
      treeDeferredGrowthFunction: rootMeta.treeDeferredGrowthFunction,
      treeDeferredEdgeFromParentPath: rootMeta.treeDeferredEdgeFromParentPath,
      treeDeferredEdgeFromParentMacro: rootMeta.treeDeferredEdgeFromParentMacro
    });
    applyPgfMathScopeToCurrentFrame(context, rootDelta.expandedOptionLists, diagnostics, figureSourceRef.sourceSpan ?? figure.span, featureUsage);
    pushStyleDiagnostics(diagnostics, rootDelta.diagnostics, "Figure option issue", figureSourceRef.sourceSpan ?? figure.span);
  }

  const scopeSteps = new WeakMap<Statement, "enter" | "leave">();
  const evaluationBody = splitScopeSteps(activeExpandedFigureBody, scopeSteps, expanded.statementAttribution, expanded.statementSourceMaps);
  const sourceStatementSpanById = buildSourceStatementSpanById(figure.body);
  const overlayVisibility = opts.overlayVisibility;
  if (overlayVisibility) {
    // An axis body item is asked too; only statements are in the expansion maps.
    const attribution: { get(key: object): ReturnType<typeof expanded.statementAttribution.get> } = expanded.statementAttribution;
    const sourceMaps: { get(key: object): ReturnType<typeof expanded.statementSourceMaps.get> } = expanded.statementSourceMaps;
    context.overlayVisibilityOf = (statement, at) => {
      const origin = attribution.get(statement);
      const sourceMap = sourceMaps.get(statement);
      const sourceSpan = sourceMap ? mapExpansionSpan(sourceMap, statement.span) : sourceStatementSpanById.get(origin?.sourceId ?? statement.id) ?? statement.span;
      return overlayVisibility(at === "end" ? { from: sourceSpan.to, to: sourceSpan.to } : sourceSpan, origin?.foreachStack.map((frame) => frame.iterationIndex) ?? []);
    };
  }
  return {
    figure,
    source,
    context,
    scopeSteps,
    geometryCheckpoints: new Map(),
    captureGeometryCheckpoints: true,
    statementEntryContexts: [],
    diagnostics,
    featureUsage,
    expandedFigureBody: evaluationBody,
    sourceStatementSpanById,
    statementAttribution: expanded.statementAttribution,
    statementSourceMaps: expanded.statementSourceMaps,
    pathItemForeachStack: expanded.pathItemForeachStack,
    pathItemSourceMaps: expanded.pathItemSourceMaps,
    statementMacroAttribution: expanded.statementMacroAttribution,
    templateLocalIdByExpandedId: expanded.templateLocalIdByExpandedId,
    rootFramePushed,
    ...(rootFramePushed && !isIdentityTransform(currentFrame(context).transform) ? { rootTransform: currentFrame(context).transform } : {}),
    baseDiagnosticsCount: diagnostics.length
  };
}

function isIdentityTransform(transform: WorldTransform): boolean {
  return transform.a === 1 && transform.b === 0 && transform.c === 0 && transform.d === 1 &&
    Number(transform.e) === 0 && Number(transform.f) === 0;
}

export function evaluateSemanticStatementByIndex(
  run: SemanticEvaluationRun,
  statementIndex: number
): SemanticStatementEvaluationRecord {
  const statement = run.expandedFigureBody[statementIndex];
  if (!statement) {
    throw new Error(`Statement index ${statementIndex} is out of bounds`);
  }
  // Sparse checkpoints are retained with this revision, never with later source.
  // Cap their count for very large generated figures.
  const interval = Math.max(8, Math.ceil(run.expandedFigureBody.length / 128));
  if (run.captureGeometryCheckpoints && statementIndex % interval === 0) {
    run.geometryCheckpoints.set(statementIndex, snapshotSemanticContext(run.context, { editHandlesMode: "length" }));
  }
  const scopeStep = run.scopeSteps.get(statement);
  const sourceId = run.statementAttribution.get(statement)?.sourceId ?? statement.id;
  const entryContext: StatementEntryContext = { statementId: statement.id, sourceId, context: captureSiteContext(currentFrame(run.context)) };
  run.statementEntryContexts[statementIndex] = entryContext;
  const handleStart = run.context.editHandles.length;
  const diagnosticsStart = run.diagnostics.length;
  const beforeCurrentPoint = run.context.currentPoint ? { ...run.context.currentPoint } : null;
  const beforePathStartPoint = run.context.pathStartPoint ? { ...run.context.pathStartPoint } : null;
  const featureUsage: FeatureUsage = {};
  const statementSourceMap = run.statementSourceMaps.get(statement);
  const sourceSpan = statementSourceMap
    ? mapExpansionSpan(statementSourceMap, statement.span)
    : run.sourceStatementSpanById.get(sourceId) ?? statement.span;
  const overlayVisibility = scopeStep ? "visible" : statementOverlayVisibility(run.context, statement);
  beginStatementEffectTracking(run.context);
  const statementElements = withDependencySource(run.context, statement.id, () =>
    withStatementPgfMath(
      run.context,
      run.diagnostics,
      sourceSpan,
      () => {
        if (scopeStep === "leave") { popScopeFrame(run.context); return []; }
        if (overlayVisibility === "removed") return [];
        return evaluateStatement(statement, run.context, run.diagnostics, featureUsage, run.statementMacroAttribution, scopeStep === "enter");
      }
    )
  );
  if (overlayVisibility === "hidden") for (const element of statementElements) element.overlayCovered = true;
  mergeFeatureUsage(run.featureUsage, featureUsage);
  const elements = finalizeStatementElements(
    finalizeExpandedStatementElements({
      statement,
      elements: statementElements,
      statementAttribution: run.statementAttribution,
      statementSourceMap,
      pathItemForeachStack: run.pathItemForeachStack,
      pathItemSourceMaps: run.pathItemSourceMaps,
      statementMacroAttribution: run.statementMacroAttribution,
      templateLocalIdByExpandedId: run.templateLocalIdByExpandedId,
      authoredSourceIds: run.sourceStatementSpanById
    })
  );
  finalizeExpandedStatementHandles({
    statement,
    handles: run.context.editHandles,
    startIndex: handleStart,
    statementAttribution: run.statementAttribution,
    statementSourceMap,
    pathItemSourceMaps: run.pathItemSourceMaps,
    source: run.context.source
  });
  const editHandles = finalizeStatementEditHandles(
    run.context.editHandles.slice(handleStart),
    run.context.sourceFingerprint,
    run.context.source
  );
  for (let index = 0; index < editHandles.length; index += 1) {
    run.context.editHandles[handleStart + index] = requireArrayValue(editHandles, index);
  }
  remapDiagnostics(run.diagnostics, diagnosticsStart, statementSourceMap, {
    statement,
    elements,
    pathItemSourceMaps: run.pathItemSourceMaps
  });
  const diagnostics = run.diagnostics.slice(diagnosticsStart);
  const statementMacroStack = run.statementMacroAttribution.get(statement);
  if (statementMacroStack && statementMacroStack.length > 0) {
    for (const origin of statementMacroStack) {
      resolveContextSymbol(run.context, "macro", origin.macroName, statement.id);
    }
  }
  const effectSummary = endStatementEffectTracking(run.context, {
    beforeCurrentPoint,
    beforePathStartPoint,
    requiresSequentialContext: statement.kind !== "Path"
  });
  const opaqueReasons = extractElementOpaqueReasons(elements);
  if (opaqueReasons.length > 0) {
    effectSummary.opaque = true;
    effectSummary.opaqueReasons = opaqueReasons;
  }
  effectSummary.suffixSkipKind = scopeStep === "leave" ? "safe" : classifyStatementSuffixSkipKind(statement, opaqueReasons);
  if (scopeStep === "enter") effectSummary.entersScope = true;
  if (scopeStep === "leave") effectSummary.exitsScope = true;
  return {
    statementId: statement.id,
    sourceId,
    sourceSpan,
    elements,
    editHandles,
    diagnostics,
    handleStart,
    handleEnd: run.context.editHandles.length,
    diagnosticsStart,
    diagnosticsEnd: run.diagnostics.length,
    featureUsage,
    effectSummary,
    entryContext
  };
}

export function finalizeSemanticEvaluationRun(
  run: SemanticEvaluationRun,
  elementsByStatement: readonly SceneElement[][]
): EvaluateTikzResult {
  const elements: SceneElement[] = [];
  for (const statementElements of elementsByStatement) {
    elements.push(...statementElements);
  }

  const colorAliases = new Map(currentFrame(run.context).colorAliases);
  const contentBounds = run.context.pictureBounds ?? computeBounds(elements) ?? null;
  const generatedBackground = generateBackgroundHookElements(run.context, contentBounds);
  if (generatedBackground.elements.length > 0) {
    elements.push(...generatedBackground.elements);
  }
  if (generatedBackground.diagnostics.length > 0) {
    run.diagnostics.push(...generatedBackground.diagnostics);
  }

  const siteContexts: FigureSiteContexts = {
    statementEntries: [...run.statementEntryContexts],
    figureEnd: captureSiteContext(currentFrame(run.context))
  };
  // TeX paints the layers in the list in force at the picture's top level at its end.
  run.finalLayerList = effectiveLayerList(run.context);
  if (run.rootFramePushed) {
    popFrame(run.context);
  }

  for (const [index, element] of elements.entries()) {
    elements[index] = {
      ...element,
      layer: element.layer || MAIN_SCENE_LAYER,
      runtimeId: element.runtimeId
    };
  }

  for (const [index, handle] of run.context.editHandles.entries()) {
    run.context.editHandles[index] = {
      ...handle,
      runtimeId: handle.runtimeId
    };
  }

  markOpaqueDependencySources(elements, run.context);
  const finalized = finalizeLayers(run.context, run.finalLayerList ?? effectiveLayerList(run.context), elements, run.diagnostics);
  const layers = finalized.layers;
  const orderedElements = orderSceneElementsByLayer(finalized.elements, layers);
  const inferredRequiredLibraries = inferRequiredTikzLibraries({
    featureUsage: run.featureUsage,
    elements: orderedElements
  });
  for (const libraryName of inferredRequiredLibraries) {
    requireContextLibrary(run.context, libraryName, null);
  }
  const requiredTikzLibraries = listContextRequiredLibraries(run.context);

  const optionalBounds1 = generatedBackground.elements.length > 0
          ? computeBounds(orderedElements) ?? run.context.pictureBounds ?? undefined
          : run.context.pictureBounds ?? computeBounds(orderedElements);
  const result: EvaluateTikzResult = {
    siteContexts,
    scene: {
      kind: "SceneFigure",
      span: run.figure.span,
      requiredTikzLibraries,
      requiredPackages: inferRequiredPackages(run.featureUsage),
      ...(inferRequiredPgfplotsLibraries(run.featureUsage).length > 0 ? { requiredPgfplotsLibraries: inferRequiredPgfplotsLibraries(run.featureUsage) } : {}),
      layers,
      elements: orderedElements,
      ...(optionalBounds1 === undefined ? {} : { bounds: optionalBounds1 }),
      hasStatefulGraphicsState:
        run.featureUsage.path_clipping === "used-supported" ||
        run.featureUsage.use_as_bounding_box === "used-supported" ||
        run.featureUsage.backgrounds_library === "used-supported" ||
        run.featureUsage.pgf_layers === "used-supported" ||
        run.context.backgroundState.used,
      ...(run.rootTransform ? { rootTransform: run.rootTransform } : {})
    },
    diagnostics: run.diagnostics,
    featureUsage: run.featureUsage,
    editHandles: run.context.editHandles,
    nodeAnchorTargets: collectNodeAnchorTargets(run.context),
    dependencies: run.context.dependencyBuilder.build(),
    sourceStatementFirstIndexBySourceId: buildSourceStatementFirstIndexBySourceId(run),
    colorAliases,
    symbolDependencyEdges: listContextSymbolDependencyEdges(run.context),
    unresolvedSymbols: listContextUnresolvedSymbols(run.context)
  };
  rememberGeometryCheckpoints(result, run.geometryCheckpoints);
  rememberAxisEvaluations(result.scene, run.context);
  return result;
}

function buildSourceStatementFirstIndexBySourceId(run: SemanticEvaluationRun): Record<string, number> {
  const bySourceId = new Map<string, number>();
  for (const [index, statement] of run.expandedFigureBody.entries()) {
    const attributed = run.statementAttribution.get(statement);
    const sourceId = attributed?.sourceId ?? statement.id;
    const previous = bySourceId.get(sourceId);
    if (previous == null || index < previous) {
      bySourceId.set(sourceId, index);
    }
  }
  return Object.fromEntries([...bySourceId.entries()].sort((a, b) => a[0].localeCompare(b[0])));
}

function buildRootPictureOptionLayers(
  figure: TikzFigure,
  parent: ReturnType<typeof currentFrame>,
  context: SemanticContext,
  figureSourceRef: StyleSourceRef,
  pictureOptions: string | undefined
): StyleTraceLayerInput[] {
  const layers: StyleTraceLayerInput[] = [];
  if (parent.customStyles.has("every picture")) {
    const everyPictureOptions = parseStyleValueAsOptionList("every picture");
    if (everyPictureOptions) {
      layers.push({
        kind: "scope",
        sourceRef: {
          sourceId: figureSourceRef.sourceId,
          sourceSpan: figure.span,
          sourceKind: "figure-options",
          label: "every picture",
          identityRef: { sourceId: "every-picture-invocation", sourceSpan: everyPictureOptions.span, sourceKind: "generated-options" }
        },
        rawOptions: [everyPictureOptions]
      });
    }
  }

  // Options the picture's environment implies (a tikzlayer's), before its own.
  const implied = pictureOptions ? parseStyleValueAsOptionList(pictureOptions) : null;
  if (implied) {
    layers.push({
      kind: "scope",
      sourceRef: {
        sourceId: figureSourceRef.sourceId, sourceSpan: figure.span, sourceKind: "figure-options", label: "environment",
        // These options belong to the environment's generated string, not
        // to document coordinates. Only their picture attribution moves.
        identityRef: { sourceId: "environment-options", sourceSpan: implied.span, sourceKind: "generated-options" }
      },
      rawOptions: [implied]
    });
  }

  if (figure.options) {
    layers.push({
      kind: "scope",
      sourceRef: figureSourceRef,
      rawOptions: expandOptionListMacros(
        [figure.options],
        parent.macroBindings,
        context.macroTraceCollector ?? undefined
      )
    });
  }
  return layers;
}

function isPrePictureContextStatement(
  statement: Statement,
  figure: TikzFigure,
  statementAttribution: WeakMap<Statement, ForeachStatementAttribution>,
  statementSourceMaps: WeakMap<Statement, ExpansionSourceMap>
): boolean {
  return resolveAuthoredStatementSpan(statement, statementAttribution, statementSourceMaps).to <= figure.span.from;
}

function resolveAuthoredStatementSpan(
  statement: Statement,
  statementAttribution: WeakMap<Statement, ForeachStatementAttribution>,
  statementSourceMaps: WeakMap<Statement, ExpansionSourceMap>
): Span {
  const sourceMap = statementSourceMaps.get(statement);
  if (sourceMap) {
    return mapExpansionSpan(sourceMap, statement.span);
  }

  return statementAttribution.get(statement)?.sourceSpan ?? statement.span;
}

function remapPrePictureContextStatement(
  statement: Statement,
  sourceMap: ExpansionSourceMap | undefined
): Statement {
  if (!sourceMap) {
    return statement;
  }
  // This AST-only walker preserves statement discriminants and fields, replacing only numeric span coordinates.
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
  return remapSpansDeepWithExpansionSourceMap(statement, sourceMap) as Statement;
}

function remapSpansDeepWithExpansionSourceMap(value: unknown, sourceMap: ExpansionSourceMap): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => remapSpansDeepWithExpansionSourceMap(entry, sourceMap));
  }
  if (!value || typeof value !== "object") {
    return value;
  }

  const record = value;
  let nextRecord: Record<string, unknown> | null = null;
  if (isSpanLikeRecord(record)) {
    const mapped = sourceMap.mapSpan({ from: record.from, to: record.to }) ?? sourceMap.sourceSpan;
    nextRecord = {
      ...record,
      from: mapped.from,
      to: mapped.to
    };
  }

  const sourceRecord = nextRecord ?? record;
  for (const [key, nested] of Object.entries(sourceRecord)) {
    const mapped = remapSpansDeepWithExpansionSourceMap(nested, sourceMap);
    if (mapped !== nested) {
      nextRecord ??= { ...sourceRecord };
      nextRecord[key] = mapped;
    }
  }

  return nextRecord ?? value;
}

function isSpanLikeRecord(record: object): record is object & Span {
  return "from" in record && typeof record.from === "number" && "to" in record && typeof record.to === "number";
}

function buildSourceStatementSpanById(
  statements: readonly Statement[]
): Map<string, { from: number; to: number }> {
  const spans = new Map<string, { from: number; to: number }>();
  const visit = (statement: Statement) => {
    spans.set(statement.id, { ...statement.span });
    for (const nested of nestedStatements(statement) ?? []) {
      visit(nested);
    }
  };
  for (const statement of statements) {
    visit(statement);
  }
  return spans;
}

function finalizeStatementElements(elements: SceneElement[]): SceneElement[] {
  return elements.map((element) => ({
    ...element,
    layer: element.layer || MAIN_SCENE_LAYER,
    runtimeId: element.runtimeId
  }));
}

function assignSceneElementLayer(elements: SceneElement[], layer: string): SceneElement[] {
  return elements.map((element) => ({
    ...element,
    layer
  }));
}

function orderSceneElementsByLayer(elements: SceneElement[], layers: readonly SceneLayer[]): SceneElement[] {
  const layerOrder = new Map(layers.map((layer) => [layer.name, layer.order]));
  const fallbackOrder = layerOrder.get(MAIN_SCENE_LAYER) ?? Number.MAX_SAFE_INTEGER;
  return elements
    .map((element, index) => ({
      element,
      index,
      order: layerOrder.get(element.layer || MAIN_SCENE_LAYER) ?? fallbackOrder
    }))
    .sort((left, right) => {
      if (left.order !== right.order) {
        return left.order - right.order;
      }
      return left.index - right.index;
    })
    .map((entry) => entry.element);
}

function finalizeStatementEditHandles(
  handles: EditHandle[],
  sourceFingerprint: string,
  source: string
): EditHandle[] {
  return handles.map((handle) => ({
    ...handle,
    runtimeId: handle.runtimeId,
    sourceText: source.slice(handle.sourceRef.sourceSpan.from, handle.sourceRef.sourceSpan.to),
    sourceRef: {
      ...handle.sourceRef,
      sourceFingerprint
    }
  }));
}

function extractElementOpaqueReasons(
  elements: readonly SceneElement[]
): Array<"foreach-origin" | "macro-origin"> {
  const reasons = new Set<"foreach-origin" | "macro-origin">();
  for (const element of elements) {
    const origin = element.origin;
    if (!origin) {
      continue;
    }
    if (origin.foreachStack.length > 0) {
      reasons.add("foreach-origin");
    }
    if (origin.macroStack && origin.macroStack.length > 0) {
      reasons.add("macro-origin");
    }
  }
  return [...reasons].sort();
}

function classifyStatementSuffixSkipKind(
  statement: Statement,
  opaqueReasons: ReadonlyArray<"foreach-origin" | "macro-origin">
): SemanticStatementSuffixSkipKind {
  if (opaqueReasons.includes("macro-origin")) {
    return "unsafe";
  }
  if (statement.kind === "Path") {
    if (opaqueReasons.length === 0) {
      return "safe";
    }
    if (opaqueReasons.length === 1 && opaqueReasons[0] === "foreach-origin") {
      return "foreach-origin-safe";
    }
    return "unsafe";
  }
  if (statement.kind === "Scope") {
    if (!isScopeBodySuffixSkipSafe(statement.body)) {
      return "unsafe";
    }
    return "scope-safe";
  }
  // An axis is one fragment, classified like a path (design/pgfplots.md 4.3):
  // the names it produces (`current axis`, `name=`) are dependency producers.
  if (statement.kind === "Axis") {
    return isScopeBodySuffixSkipSafe(axisBodyStatements(statement)) ? "safe" : "unsafe";
  }
  // A group plot is one fragment too; its cells name nodes (`group c1r1`) like axes do.
  if (statement.kind === "GroupPlot") {
    return isScopeBodySuffixSkipSafe(groupPlotStatements(statement).flatMap((nested) => (nested.kind === "Axis" ? axisBodyStatements(nested) : [nested]))) ? "safe" : "unsafe";
  }
  return "unsafe";
}

function isScopeBodySuffixSkipSafe(body: readonly Statement[]): boolean {
  for (const statement of body) {
    if (statement.kind === "Path") {
      continue;
    }
    if (statement.kind === "Scope" && isScopeBodySuffixSkipSafe(statement.body)) {
      continue;
    }
    return false;
  }
  return true;
}

export function collectNodeAnchorTargets(context: SemanticContext): NodeAnchorTarget[] {
  const BASIC_ANCHORS = new Set([
    "center",
    "north",
    "south",
    "east",
    "west",
    "north east",
    "north west",
    "south east",
    "south west"
  ]);

  const targets: NodeAnchorTarget[] = [];
  const seen = new Set<string>();
  const anchorsByNode = new Map<string, Array<{ anchor: string; world: WorldPoint }>>();

  for (const [coordinateName, world] of context.namedCoordinates) {
    const dot = coordinateName.indexOf(".");
    if (dot <= 0 || dot >= coordinateName.length - 1) {
      continue;
    }
    const nodeName = coordinateName.slice(0, dot);
    const anchor = coordinateName.slice(dot + 1).trim();
    if (anchor.length === 0) {
      continue;
    }
    const existing = anchorsByNode.get(nodeName);
    if (existing) {
      existing.push({ anchor, world });
    } else {
      anchorsByNode.set(nodeName, [{ anchor, world }]);
    }
  }

  for (const [nodeName, geometry] of context.namedNodeGeometries) {
    const addTarget = (anchor: string, world: WorldPoint) => {
      const normalizedAnchor = anchor.trim().toLowerCase();
      if (normalizedAnchor.length === 0) {
        return;
      }
      const key = `${nodeName}\u0000${normalizedAnchor}`;
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
      targets.push({
        nodeName,
        ...(geometry.sourceId === undefined ? {} : { nodeSourceId: geometry.sourceId }),
        anchor: normalizedAnchor,
        world: worldPoint(pt(world.x), pt(world.y)),
        tier: BASIC_ANCHORS.has(normalizedAnchor) ? "basic" : "special"
      });
    };

    addTarget("center", context.namedCoordinates.get(nodeName) ?? geometry.center);
    const anchors = anchorsByNode.get(nodeName);
    if (!anchors) {
      continue;
    }
    for (const entry of anchors) {
      addTarget(entry.anchor, entry.world);
    }
  }

  return targets;
}

export function markOpaqueDependencySources(
  elements: readonly SceneElement[],
  context: ReturnType<typeof createSemanticContext>
): void {
  const reasonsBySource = new Map<string, Set<"foreach-origin" | "macro-origin">>();

  for (const element of elements) {
    const origin = element.origin;
    if (!origin) {
      continue;
    }

    let reasons = reasonsBySource.get(element.sourceRef.sourceId);
    if (!reasons) {
      reasons = new Set();
      reasonsBySource.set(element.sourceRef.sourceId, reasons);
    }

    if (origin.foreachStack.length > 0) {
      reasons.add("foreach-origin");
    }
    if (origin.macroStack && origin.macroStack.length > 0) {
      reasons.add("macro-origin");
    }
  }

  for (const [sourceId, reasons] of reasonsBySource) {
    for (const reason of reasons) {
      markDependencyOpaque(context, sourceId, reason);
    }
  }
}

export function resolvePathBoundary(
  parent: ReturnType<typeof currentFrame>,
  context: ReturnType<typeof createSemanticContext>,
  command: Parameters<typeof commandDefaultStyle>[0],
  sourceRef: StyleSourceRef,
  explicitLayers: StyleTraceLayerInput[] = []
) {
  const before = cloneResolvedStyle(parent.style);
  const baseStyle = { ...parent.style, ...commandDefaultStyle(command, parent.style) };
  const baseChain = [...cloneStyleChain(parent.styleChain), {
    kind: "global" as const,
    sourceRef: { ...sourceRef, sourceKind: "command-default", label: command },
    rawOptions: [],
    before,
    after: cloneResolvedStyle(baseStyle),
    resolvedContributions: diffResolvedStyle(before, baseStyle)
  }];
  const customStyles = cloneCustomStyleRegistry(parent.customStyles);
  const resolved = resolveContextDelta(
    baseStyle, parent.transform,
    [
      ...parent.everyPathStyles.map((layer): StyleTraceLayerInput => ({
        kind: "scope", sourceRef: layer.sourceRef,
        rawOptions: expandOptionListMacros([layer.options], parent.macroBindings, context.macroTraceCollector ?? undefined)
      })),
      ...explicitLayers
    ],
    customStyles,
    (raw, basis) => evaluateTransformCoordinate(raw, context, basis),
    baseChain,
    (raw) => resolveContextColorAliasValue(context, raw), parent.axisBasis
  );
  return { resolved, customStyles };
}

/** Enter a scope exactly as its `enter` step does, so edit code can resolve frames inside it. */
/**
 * What a statement is on the overlay step. A scope is always entered: its
 * frame is pushed and popped whatever the step, and its statements each
 * answer for themselves.
 */
function statementOverlayVisibility(context: SemanticContext, statement: Statement): OverlayStatementVisibility {
  if (statement.kind === "Scope") return "visible";
  // pgfplots draws the whole axis at `\end{axis}`: a `\pause` or `\onslide` in its body covers all of it.
  if (statement.kind === "Axis" || statement.kind === "GroupPlot") {
    const start = context.overlayVisibilityOf?.(statement) ?? "visible";
    return start === "removed" ? start : context.overlayVisibilityOf?.(statement, "end") ?? "visible";
  }
  return context.overlayVisibilityOf?.(statement) ?? "visible";
}

/**
 * Ends a scope's frame. A frame on another layer than its parent's is a
 * layer's content ending: the clips it set stay with the layer.
 */
function popScopeFrame(context: SemanticContext): void {
  const frame = currentFrame(context);
  const parent = context.stack[context.stack.length - 2];
  if (parent && frame.layer !== parent.layer) {
    leaveLayer(context, frame.layer, frame.clipChain);
  }
  if (parent && frame.pgfLayerLineWidthReset) {
    parent.style = { ...parent.style, lineWidth: PGF_LAYER_LINE_WIDTH };
  }
  popFrame(context);
}

type PgfEnvironmentEffect = {
  resolved: ReturnType<typeof resolveContextDelta>;
  layer: string;
  clipChain: readonly SceneClipPath[];
  pictureSizeRelevant: boolean;
  resetsParentLineWidth: boolean;
};

/**
 * What a PGF environment does to the frame its body is evaluated in. All of
 * them group the body like a scope (`\pgfscope`, or a TeX group). Beyond
 * that: `{pgfonlayer}` moves the content to a layer (semantic/layers.ts);
 * `{pgfinterruptboundingbox}` keeps it out of the picture's bounding box;
 * `{pgflowlevelscope}` and `{pgfviewboxscope}` install a canvas
 * transformation and keep the content out of the bounding box
 * (`\pgf@relevantforpicturesizefalse`); `{pgftransparencygroup}` paints it as
 * one group.
 */
function enterPgfEnvironment(
  environment: PgfScopeEnvironment,
  context: SemanticContext,
  diagnostics: Diagnostic[],
  featureUsage: FeatureUsage,
  resolved: ReturnType<typeof resolveContextDelta>
): PgfEnvironmentEffect {
  const parent = currentFrame(context);
  const effect: PgfEnvironmentEffect = {
    resolved, layer: parent.layer, clipChain: parent.clipChain, pictureSizeRelevant: true, resetsParentLineWidth: false
  };
  const span = environment.beginSpan;
  if (!environment.terminated || environment.endName) {
    diagnostics.push({
      severity: "error",
      code: "pgf-environment-unterminated",
      message: environment.endName
        ? `\`${environment.name}\` is ended by \`${environment.endName}\`.`
        : `\`${environment.name}\` has no matching end.`,
      span
    });
  }
  const unsupported = (message: string): void => {
    markFeature(featureUsage, "pgf_environments", "unsupported");
    diagnostics.push({ severity: "warning", code: "unsupported-environment", message, span });
  };
  switch (environment.name) {
    case "pgfonlayer": {
      markFeature(featureUsage, "pgf_layers", "supported");
      if (environment.layer === undefined || environment.layer.length === 0) {
        diagnostics.push({
          severity: "error",
          code: "pgf-layer-missing-name",
          message: "`{pgfonlayer}` needs a layer name, as in `\\begin{pgfonlayer}{background}`.",
          span
        });
        return effect;
      }
      const entry = enterLayer(context, environment.layer, span, diagnostics);
      effect.layer = entry.layer;
      effect.clipChain = entry.clipChain;
      effect.resolved = { ...resolved, style: layerEntryStyle(resolved.style, entry) };
      effect.resetsParentLineWidth = entry.declared;
      return effect;
    }
    case "pgfscope":
      markFeature(featureUsage, "pgf_environments", "supported");
      return effect;
    case "pgfinterruptboundingbox":
      markFeature(featureUsage, "pgf_environments", "supported");
      effect.pictureSizeRelevant = false;
      return effect;
    case "pgftransparencygroup":
      markFeature(featureUsage, "pgf_environments", "supported");
      diagnostics.push({
        severity: "warning",
        code: "pgf-transparency-group-approximate",
        message: "`{pgftransparencygroup}` is drawn as ordinary content, not as one group.",
        span
      });
      return effect;
    case "pgflowlevelscope":
    case "pgfviewboxscope": {
      effect.pictureSizeRelevant = false;
      const canvas = environment.name === "pgflowlevelscope"
        ? readLowLevelTransform(environment)
        : readViewBoxTransform(environment, resolved.transform);
      if (!canvas) {
        unsupported(`\`{${environment.name}}\` with these arguments is not supported.`);
        return effect;
      }
      markFeature(featureUsage, "pgf_environments", "supported");
      effect.resolved = { ...resolved, transform: multiplyWorldMatrix(canvas, resolved.transform) };
      diagnostics.push({
        severity: "warning",
        code: "pgf-canvas-transform-approximate",
        message: `Line widths and text in \`{${environment.name}}\` are not transformed.`,
        span
      });
      return effect;
    }
  }
  return effect;
}

function readLowLevelTransform(environment: PgfScopeEnvironment): WorldTransform | null {
  const code = environment.arguments[0];
  return code?.delimiter === "{" ? parsePgfTransformationCode(code.raw) : null;
}

function readViewBoxTransform(environment: PgfScopeEnvironment, transform: WorldTransform): WorldTransform | null {
  const braces = environment.arguments.filter((argument) => argument.delimiter === "{");
  if (braces.length !== 5) return null;
  const points = braces.slice(0, 4).map((argument) => parsePgfPoint(argument.raw));
  const mode = braces[4]?.raw.trim();
  if (points.includes(null) || (mode !== "meet" && mode !== "slice")) return null;
  // `\pgf@pos@transform@glob`: the corners in canvas coordinates.
  const [a, b, c, d] = points.map((point) => applyWorldMatrix(transform, requireDefined(point, "Expected a view box corner")));
  if (!a || !b || !c || !d) return null;
  return viewBoxTransform([a, b], [c, d], mode);
}

export function enterScopeStatement(statement: Extract<Statement, { kind: "Scope" }>, context: SemanticContext): void {
  evaluateStatement(statement, context, [], {}, new WeakMap(), true);
}

function evaluateStatement(
  statement: Statement,
  context: ReturnType<typeof createSemanticContext>,
  diagnostics: Diagnostic[],
  featureUsage: FeatureUsage,
  statementMacroAttribution: WeakMap<Statement, MacroOriginFrame[]>,
  enterScopeOnly = false
): SceneElement[] {
  if (statement.kind === "Path") {
    markFeature(featureUsage, "path_statement", "supported");
    const parent = currentFrame(context);
    const commandSourceRef: StyleSourceRef = {
      sourceId: statement.id,
      sourceSpan: statement.span,
      sourceKind: "path-statement",
      label: statement.command
    };
    const optionLists = statement.options ? [statement.options] : [];
    const expandedOptionLists = expandOptionListMacros(
      optionLists,
      parent.macroBindings,
      context.macroTraceCollector ?? undefined
    );
    if (optionLists.length > 0) {
      markFeature(featureUsage, "options_structured", "supported");
      if (containsCmOption(expandedOptionLists)) {
        markFeature(featureUsage, "transform_cm", "supported");
      }
    }
    const scopedPicDefinitions = clonePicDefinitionRegistry(parent.picDefinitions);
    applyPicDefinitionsFromOptionLists(scopedPicDefinitions, expandedOptionLists, commandSourceRef);
    const { resolved, customStyles: scopedCustomStyles } = resolvePathBoundary(
      parent, context, statement.command, commandSourceRef,
      [
        {
          kind: "command",
          sourceRef: commandSourceRef,
          rawOptions: expandedOptionLists
        }
      ]
    );
    const frameMeta = resolveFrameMeta(parent, resolved.expandedOptionLists, commandSourceRef);

    if (statement.command === "shade" || statement.command === "shadedraw" || resolved.style.shadeEnabled) {
      markFeature(featureUsage, "path_shading", "supported");
    }
    const hasUnsupportedPattern = resolved.diagnostics.some((diagnostic) =>
      styleDiagnosticCode(diagnostic).startsWith("unsupported-pattern:")
    );
    if (statement.command === "pattern" || resolved.style.fillPattern || hasUnsupportedPattern) {
      markFeature(featureUsage, "path_patterns", hasUnsupportedPattern ? "unsupported" : "supported");
    }
    if (resolved.style.shadowLayers.length > 0) {
      markFeature(featureUsage, "path_shadows", "supported");
    }

    pushStyleDiagnostics(diagnostics, resolved.diagnostics, "Path option issue", statement.span);
    if (resolved.style.markerStart || resolved.style.markerEnd) {
      markFeature(featureUsage, "arrow_tips", "supported");
    }
    const intersectionDirectives = collectPathIntersectionDirectives(resolved.expandedOptionLists);
    if (intersectionDirectives.namedPathNames.length > 0 || intersectionDirectives.nameIntersections) {
      markFeature(featureUsage, "named_coordinates", "supported");
    }
    for (const code of intersectionDirectives.diagnostics) {
      diagnostics.push({
        severity: "warning",
        code,
        message: `Path option issue: ${code}`,
        span: statement.span
      });
    }

    // Named paths outlive this temporary style frame, in the enclosing scope.
    pushFrame(context, {
      style: resolved.style,
      styleChain: resolved.chain,
      transform: resolved.transform,
      axisBasis: resolved.axisBasis,
      layer: parent.layer,
      clipChain: parent.clipChain,
      pictureSizeRelevant: parent.pictureSizeRelevant,
      customStyles: scopedCustomStyles,
      picDefinitions: scopedPicDefinitions,
      colorAliases: parent.colorAliases.fork(),
      macroBindings: parent.macroBindings.fork(),
      namePrefix: frameMeta.namePrefix,
      nameSuffix: frameMeta.nameSuffix,
      nodeLayerMode: frameMeta.nodeLayerMode,
      onGrid: frameMeta.onGrid,
      nodeDistance: frameMeta.nodeDistance,
      nodeQuotesMode: frameMeta.nodeQuotesMode,
      labelPosition: frameMeta.labelPosition,
      pinPosition: frameMeta.pinPosition,
      labelDistancePt: frameMeta.labelDistancePt,
      pinDistancePt: frameMeta.pinDistancePt,
      pinEdgeRaw: frameMeta.pinEdgeRaw,
      transformShape: frameMeta.transformShape,
      ...cloneFrameStyleBuckets(frameMeta),
      treeLevel: frameMeta.treeLevel,
      treeLevelDistancePt: frameMeta.treeLevelDistancePt,
      treeSiblingDistancePt: frameMeta.treeSiblingDistancePt,
      treeCurrentLevelSiblingDistancePt: frameMeta.treeCurrentLevelSiblingDistancePt,
      treeGrowDirectionDegrees: frameMeta.treeGrowDirectionDegrees,
      treeGrowReverse: frameMeta.treeGrowReverse,
      treeGrowthParentAnchor: frameMeta.treeGrowthParentAnchor,
      treeParentAnchor: frameMeta.treeParentAnchor,
      treeChildAnchor: frameMeta.treeChildAnchor,
      treeMissing: frameMeta.treeMissing,
      treeEveryChildStyles: frameMeta.treeEveryChildStyles,
      treeEveryChildNodeStyles: frameMeta.treeEveryChildNodeStyles,
      treeLevelStyleTemplateLayers: frameMeta.treeLevelStyleTemplateLayers,
      treeLevelStyleLayers: frameMeta.treeLevelStyleLayers.map((entry) => ({
        level: entry.level,
        layers: [...entry.layers]
      })),
      treeDeferredGrowthFunction: frameMeta.treeDeferredGrowthFunction,
      treeDeferredEdgeFromParentPath: frameMeta.treeDeferredEdgeFromParentPath,
      treeDeferredEdgeFromParentMacro: frameMeta.treeDeferredEdgeFromParentMacro
    }, { shareNamedPaths: true });
    applyPgfMathScopeToCurrentFrame(context, resolved.expandedOptionLists, diagnostics, statement.span, featureUsage);
    const previousTraceCollector = context.macroTraceCollector;
    const statementMacroTrace: MacroExpansionTraceEvent[] = [];
    context.macroTraceCollector = statementMacroTrace;
    try {
      if (intersectionDirectives.nameIntersections) {
        const directiveDiagnostics = applyNameIntersectionsDirective(intersectionDirectives.nameIntersections, context);
        for (const code of directiveDiagnostics) {
          diagnostics.push({
            severity: "warning",
            code,
            message: `Path intersection issue: ${code}`,
            span: intersectionDirectives.nameIntersections.span
          });
        }
      }

      const elements = assignSceneElementLayer(
        evaluatePathStatement(
        statement,
        context,
        resolved.style,
        (featureId, status) => { markFeature(featureUsage, featureId, status); },
        (code, message, from, to) => {
          diagnostics.push({
            severity: code.startsWith("unsupported") ? "warning" : "error",
            code,
            message,
            span: { from, to }
          });
        },
        {
          evaluatePicOperation: (item, placement, segment) =>
            evaluatePicOperationInStatement(item, placement, segment, context, diagnostics, featureUsage, statementMacroAttribution)
        }
        ),
        currentFrame(context).layer
      );
      const evaluatedClipChain = currentFrame(context).clipChain;
      if (clipChainChanged(parent.clipChain, evaluatedClipChain)) {
        parent.clipChain = cloneClipChain(evaluatedClipChain);
      }
      parent.pictureSizeRelevant = currentFrame(context).pictureSizeRelevant;
      for (const name of intersectionDirectives.namedPathNames) {
        registerNamedPath(name, elements, context, intersectionDirectives.globalNamedPathNames.includes(name));
      }
      const originStack = extractStatementMacroOriginStack(statementMacroTrace);
      if (originStack.length > 0) {
        statementMacroAttribution.set(statement, originStack);
      }
      if (
        elements.some(
          (element) => element.kind === "Path" && (element.style.markerStart != null || element.style.markerEnd != null)
        )
      ) {
        markFeature(featureUsage, "arrow_tips", "supported");
      }
      return elements;
    } finally {
      context.macroTraceCollector = previousTraceCollector;
      popFrame(context);
    }
  }

  if (statement.kind === "Scope") {
    markFeature(featureUsage, "scope_statement", "supported");
    const parent = currentFrame(context);
    const scopeSourceRef: StyleSourceRef = {
      sourceId: statement.id,
      sourceSpan: statement.span,
      sourceKind: "scope-statement",
      label: "scope"
    };
    const optionLists = statement.options ? [statement.options] : [];
    const expandedOptionLists = expandOptionListMacros(
      optionLists,
      parent.macroBindings,
      context.macroTraceCollector ?? undefined
    );
    if (optionLists.length > 0) {
      markFeature(featureUsage, "options_structured", "supported");
      if (containsCmOption(expandedOptionLists)) {
        markFeature(featureUsage, "transform_cm", "supported");
      }
    }
    const scopedCustomStyles = cloneCustomStyleRegistry(parent.customStyles);
    const scopedPicDefinitions = clonePicDefinitionRegistry(parent.picDefinitions);
    applyPicDefinitionsFromOptionLists(scopedPicDefinitions, expandedOptionLists, scopeSourceRef);
    const resolved = resolveContextDelta(
      parent.style,
      parent.transform,
      [
        {
          kind: "scope",
          sourceRef: scopeSourceRef,
          rawOptions: expandedOptionLists
        }
      ],
      scopedCustomStyles,
      (raw, basis) => evaluateTransformCoordinate(raw, context, basis),
      parent.styleChain,
      (raw) => resolveContextColorAliasValue(context, raw),
      parent.axisBasis
    );
    let scopeResolved = resolved;
    let frameMeta = resolveFrameMeta(parent, resolved.expandedOptionLists, scopeSourceRef);
    let scopeLayer = parent.layer;
    let scopeClipChain = parent.clipChain;
    let scopePictureSizeRelevant = parent.pictureSizeRelevant;
    let resetsParentLineWidth = false;
    const environment = statement.environment;
    if (environment) {
      const effect = enterPgfEnvironment(environment, context, diagnostics, featureUsage, scopeResolved);
      scopeResolved = effect.resolved;
      scopeLayer = effect.layer;
      scopeClipChain = effect.clipChain;
      scopePictureSizeRelevant &&= effect.pictureSizeRelevant;
      resetsParentLineWidth = effect.resetsParentLineWidth;
    }
    const backgroundLayerOptionLayers = extractOnBackgroundLayerOptionLayers(resolved.expandedOptionLists, scopeSourceRef);
    const backgroundDiagnostics: StyleDiagnostic[] = [];
    if (backgroundLayerOptionLayers.length > 0) {
      markFeature(featureUsage, "backgrounds_library", "supported");
      markBackgroundLayerUsed(context);
      // `on background layer` is `{pgfonlayer}{background}` entered at the
      // start of the scope, with `every on background layer` and the key's
      // options applied again on the layer (tikzlibrarybackgrounds.code.tex).
      const entry = enterLayer(context, BACKGROUND_SCENE_LAYER, statement.span, diagnostics);
      scopeLayer = entry.layer;
      scopeClipChain = entry.clipChain;
      const everyLayer = makeEveryOnBackgroundLayerOptionLayer(scopeSourceRef);
      scopeResolved = resolveContextDelta(
        layerEntryStyle(resolved.style, entry),
        resolved.transform,
        [everyLayer, ...backgroundLayerOptionLayers].map((layer) => ({
          kind: "scope" as const,
          sourceRef: layer.sourceRef,
          rawOptions: layer.rawOptions
        })),
        scopedCustomStyles,
        (raw, basis) => evaluateTransformCoordinate(raw, context, basis),
        resolved.chain,
        (raw) => resolveContextColorAliasValue(context, raw),
        resolved.axisBasis
      );
      frameMeta = resolveFrameMeta(frameMeta, scopeResolved.expandedOptionLists, scopeSourceRef);
      backgroundDiagnostics.push(...scopeResolved.diagnostics);
    }
    pushFrame(context, {
      style: scopeResolved.style,
      styleChain: scopeResolved.chain,
      transform: scopeResolved.transform,
      axisBasis: scopeResolved.axisBasis,
      layer: scopeLayer,
      ...(resetsParentLineWidth ? { pgfLayerLineWidthReset: true as const } : {}),
      clipChain: scopeClipChain,
      pictureSizeRelevant: scopePictureSizeRelevant,
      customStyles: scopedCustomStyles,
      picDefinitions: scopedPicDefinitions,
      colorAliases: parent.colorAliases.fork(),
      macroBindings: parent.macroBindings.fork(),
      namePrefix: frameMeta.namePrefix,
      nameSuffix: frameMeta.nameSuffix,
      nodeLayerMode: frameMeta.nodeLayerMode,
      onGrid: frameMeta.onGrid,
      nodeDistance: frameMeta.nodeDistance,
      nodeQuotesMode: frameMeta.nodeQuotesMode,
      labelPosition: frameMeta.labelPosition,
      pinPosition: frameMeta.pinPosition,
      labelDistancePt: frameMeta.labelDistancePt,
      pinDistancePt: frameMeta.pinDistancePt,
      pinEdgeRaw: frameMeta.pinEdgeRaw,
      transformShape: frameMeta.transformShape,
      ...cloneFrameStyleBuckets(frameMeta),
      treeLevel: frameMeta.treeLevel,
      treeLevelDistancePt: frameMeta.treeLevelDistancePt,
      treeSiblingDistancePt: frameMeta.treeSiblingDistancePt,
      treeCurrentLevelSiblingDistancePt: frameMeta.treeCurrentLevelSiblingDistancePt,
      treeGrowDirectionDegrees: frameMeta.treeGrowDirectionDegrees,
      treeGrowReverse: frameMeta.treeGrowReverse,
      treeGrowthParentAnchor: frameMeta.treeGrowthParentAnchor,
      treeParentAnchor: frameMeta.treeParentAnchor,
      treeChildAnchor: frameMeta.treeChildAnchor,
      treeMissing: frameMeta.treeMissing,
      treeEveryChildStyles: frameMeta.treeEveryChildStyles,
      treeEveryChildNodeStyles: frameMeta.treeEveryChildNodeStyles,
      treeLevelStyleTemplateLayers: frameMeta.treeLevelStyleTemplateLayers,
      treeLevelStyleLayers: frameMeta.treeLevelStyleLayers.map((entry) => ({
        level: entry.level,
        layers: [...entry.layers]
      })),
      treeDeferredGrowthFunction: frameMeta.treeDeferredGrowthFunction,
      treeDeferredEdgeFromParentPath: frameMeta.treeDeferredEdgeFromParentPath,
      treeDeferredEdgeFromParentMacro: frameMeta.treeDeferredEdgeFromParentMacro
    });
    applyPgfMathScopeToCurrentFrame(context, resolved.expandedOptionLists, diagnostics, statement.span, featureUsage);
    pushStyleDiagnostics(diagnostics, resolved.diagnostics, "Scope option issue", statement.span);
    pushStyleDiagnostics(diagnostics, backgroundDiagnostics, "Scope background option issue", statement.span);
    if (enterScopeOnly) return [];
    const nested = statement.body.flatMap((entry) => {
      const overlayVisibility = statementOverlayVisibility(context, entry);
      if (overlayVisibility === "removed") return [];
      const elements = evaluateStatement(entry, context, diagnostics, featureUsage, statementMacroAttribution);
      if (overlayVisibility === "hidden") for (const element of elements) element.overlayCovered = true;
      return elements;
    });
    popScopeFrame(context);
    return nested;
  }

  if (statement.kind === "Foreach") {
    markFeature(featureUsage, "foreach_statement", "supported");
    return [];
  }

  if (statement.kind === "MacroDefinition") {
    applyMacroDefinitionStatement(statement, context);
    markFeature(featureUsage, "unknown_statement", "supported");
    return [];
  }

  if (statement.kind === "MacroAlias") {
    applyMacroAliasStatement(statement, context);
    markFeature(featureUsage, "unknown_statement", "supported");
    return [];
  }

  if (statement.kind === "MacroCommandDefinition") {
    applyMacroCommandDefinitionStatement(statement, context, diagnostics);
    markFeature(featureUsage, "unknown_statement", "supported");
    return [];
  }

  if (statement.kind === "PgfMath") {
    applyPgfMathStatement(statement, context, diagnostics, featureUsage);
    return [];
  }

  if (statement.kind === "TikzSet") {
    applyTikzSetStatement(statement, context, diagnostics, featureUsage);
    markFeature(featureUsage, "unknown_statement", "supported");
    return [];
  }

  if (statement.kind === "TikzStyle") {
    applyTikzStyleStatement(statement, context, diagnostics);
    markFeature(featureUsage, "unknown_statement", "supported");
    return [];
  }

  if (statement.kind === "Pgfkeys") {
    applyPgfkeysStatement(statement, context, diagnostics, featureUsage);
    markFeature(featureUsage, "unknown_statement", "supported");
    return [];
  }

  if (statement.kind === "TikzLibrary") {
    applyTikzLibraryStatement(statement, context, diagnostics);
    markFeature(featureUsage, "unknown_statement", "supported");
    return [];
  }

  if (statement.kind === "Colorlet") {
    applyColorletStatement(statement, context, diagnostics);
    markFeature(featureUsage, "unknown_statement", "supported");
    return [];
  }

  if (statement.kind === "DefineColor") {
    applyDefineColorStatement(statement, context, diagnostics);
    markFeature(featureUsage, "unknown_statement", "supported");
    return [];
  }

  // Overlay commands act through `overlayVisibility`; they draw nothing themselves.
  if (statement.kind === "OverlayGroup" || statement.kind === "OverlayDeclaration") {
    return [];
  }

  if (statement.kind === "Axis") {
    markPgfplotsAxisFeatures(statement, featureUsage);
    return evaluateAxisStatement(statement, context, {
      evaluateStatement: (nested) => evaluateStatement(nested, context, diagnostics, featureUsage, statementMacroAttribution),
      // Its options were read as plot options too; their diagnostics are the plots'.
      enterScope: (scope) => { evaluateStatement(scope, context, [], featureUsage, statementMacroAttribution, true); },
      diagnostics,
      markFeature: (id, status) => { markFeature(featureUsage, id, status); },
      featureUsage
    });
  }

  if (statement.kind === "GroupPlot") {
    for (const cell of statement.cells) markPgfplotsAxisFeatures(cell, featureUsage);
    return evaluateGroupPlotStatement(statement, context, {
      evaluateStatement: (nested) => evaluateStatement(nested, context, diagnostics, featureUsage, statementMacroAttribution),
      enterScope: (scope) => { evaluateStatement(scope, context, [], featureUsage, statementMacroAttribution, true); },
      diagnostics,
      markFeature: (id, status) => { markFeature(featureUsage, id, status); },
      featureUsage
    });
  }

  if (statement.kind === "PgfplotsTableRead") {
    markFeature(featureUsage, "pgfplots_addplot_table", "supported");
    recordPgfplotsTableRead(context, statement, readPgfplotsSettings(context));
    return [];
  }

  if (statement.kind === "PgfplotsSet") {
    markFeature(featureUsage, "pgfplots_pgfplotsset", "supported");
    const payload = statement.optionList.raw.replace(/^\[|\]$/gu, "");
    const previous = readContextStateBinding(context, PGFPLOTS_SETTINGS_BINDING);
    const value = previous !== undefined && previous.length > 0 ? `${previous}\u0000${payload}` : payload;
    writeContextStateBinding(context, PGFPLOTS_SETTINGS_BINDING, value);
    return [];
  }

  if (statement.kind === "PgfplotsLibrary") {
    markFeature(featureUsage, "pgfplots_pgfplotsset", "supported");
    return [];
  }

  if (statement.kind === "PgfLayer") {
    markFeature(featureUsage, "pgf_layers", "supported");
    if (statement.command === "declare") {
      for (const name of statement.names) declareLayer(context, name);
    } else {
      setLayerList(context, statement.names);
    }
    return [];
  }

  if (statement.environment) {
    markFeature(featureUsage, "unknown_statement", "unsupported");
    diagnostics.push({
      severity: "warning",
      code: "unsupported-environment",
      message: `Environment \`${statement.environment.name}\` is not supported.`,
      span: statement.environment.beginSpan
    });
    return [];
  }

  if (
    applyStandaloneCommandStatement(statement.raw, context, diagnostics, statement.span, featureUsage)
  ) {
    markFeature(featureUsage, "unknown_statement", "supported");
    return [];
  }

  // Length registers: pgfplots axis options read them (pgfplots/document-lengths.ts); nothing to draw.
  if (/^\\(?:newlength|setlength|addtolength)(?![A-Za-z@])/u.test(statement.raw)) {
    markFeature(featureUsage, "unknown_statement", "supported");
    return [];
  }

  // AD: a cell starts only directly in a `groupplot` body (TeX: `\foreach` around it stops, E28 `d-foreach-plain`).
  if (/^\\nextgroupplot(?![A-Za-z@])/u.test(statement.raw)) {
    diagnostics.push({ severity: "warning", code: "pgfplots-nextgroupplot-not-in-group", message: "`\\nextgroupplot` works only directly inside `groupplot`.", span: statement.span });
    return [];
  }

  const axisCommand = /^\\(addplot3?|addlegendentry|addlegendentryexpanded|addlegendimage|legend|pgfplotsextra)(?![A-Za-z@])/u.exec(statement.raw);
  if (axisCommand) {
    diagnostics.push({
      severity: "warning",
      code: "pgfplots-command-outside-axis",
      message: `\`\\${axisCommand[1] ?? "addplot"}\` is only allowed inside an axis.`,
      span: statement.span
    });
    return [];
  }

  markFeature(featureUsage, "unknown_statement", "unsupported");
  diagnostics.push({
    severity: "warning",
    code: "unsupported-statement",
    message: describeUnsupportedStatement(statement.raw),
    span: statement.span
  });
  return [];
}

function markPgfplotsAxisFeatures(axis: AxisStatement, featureUsage: FeatureUsage): void {
  for (const item of axis.body) {
    if (item.kind === "AddPlot" && item.dimension === 3) markFeature(featureUsage, "pgfplots_addplot3", "unsupported");
  }
}

function evaluatePicOperationInStatement(
  item: PicOperationItem,
  placement: WorldPoint,
  segment: PlacementSegment | null,
  context: ReturnType<typeof createSemanticContext>,
  diagnostics: Diagnostic[],
  featureUsage: FeatureUsage,
  statementMacroAttribution: WeakMap<Statement, MacroOriginFrame[]>
): { behindElements: SceneElement[]; frontElements: SceneElement[] } {
  const result: { behindElements: SceneElement[]; frontElements: SceneElement[] } = { behindElements: [], frontElements: [] };
  let elementIndexOffset = 0;
  for (const code of resolvePicCode(item, currentFrame(context).picDefinitions)) {
    const parts = evaluatePicCodeBody(
      item, placement, segment, context, diagnostics, featureUsage, statementMacroAttribution, code, elementIndexOffset
    );
    result.behindElements.push(...parts.behindElements);
    result.frontElements.push(...parts.frontElements);
    elementIndexOffset += parts.behindElements.length + parts.frontElements.length;
  }
  return result;
}

function evaluatePicCodeBody(
  item: PicOperationItem,
  placement: WorldPoint,
  segment: PlacementSegment | null,
  context: ReturnType<typeof createSemanticContext>,
  diagnostics: Diagnostic[],
  featureUsage: FeatureUsage,
  statementMacroAttribution: WeakMap<Statement, MacroOriginFrame[]>,
  resolvedCode: ResolvedPicCode,
  elementIndexOffset: number
): { behindElements: SceneElement[]; frontElements: SceneElement[] } {
  const parent = currentFrame(context);
  if (resolvedCode.kind === "not-found") {
    markFeature(featureUsage, "pic_operation", "unsupported");
    diagnostics.push({
      severity: "warning",
      code: "unsupported-pic-operation",
      message: resolvedCode.reason,
      span: item.typeSpan ?? item.span
    });
    return { behindElements: [], frontElements: [] };
  }

  if (resolvedCode.unresolvedParameters) {
    markFeature(featureUsage, "pic_operation", "unsupported");
    diagnostics.push({
      severity: "warning",
      code: "unsupported-parameterized-pic",
      message: "Parameterized pic definitions are not supported yet.",
      span: resolvedCode.codeSpan ?? item.typeSpan ?? item.span
    });
    return { behindElements: [], frontElements: [] };
  }

  const recursionKey = makePicRecursionKey(item, resolvedCode);
  if (context.picEvaluationStack.includes(recursionKey) || context.picEvaluationStack.length >= 32) {
    markFeature(featureUsage, "pic_operation", "unsupported");
    diagnostics.push({
      severity: "warning",
      code: "recursive-pic-operation",
      message: `Pic '${item.typeRaw.trim() || "unnamed"}' appears to expand recursively.`,
      span: item.typeSpan ?? item.span
    });
    return { behindElements: [], frontElements: [] };
  }

  const picSourceRef: StyleSourceRef = {
    sourceId: item.id,
    sourceSpan: item.optionsSpan ?? item.span,
    sourceKind: "pic-operation",
    label: "pic"
  };
  const expandedItemOptions = item.options
    ? expandOptionListMacros([item.options], parent.macroBindings, context.macroTraceCollector ?? undefined)
    : [];
  const picScopeStyleName = resolvedCode.codeLayer === "foreground" ? "every front pic" : "every behind pic";
  const picScopeLayers: StyleTraceLayerInput[] = resolvedCode.codeLayer === "normal"
    ? parent.everyPicStyles.map((layer): StyleTraceLayerInput => ({
      kind: "scope",
      sourceRef: layer.sourceRef,
      rawOptions: expandOptionListMacros([layer.options], parent.macroBindings, context.macroTraceCollector ?? undefined)
    }))
    : parent.customStyles.has(picScopeStyleName)
      ? [{ kind: "scope", sourceRef: picSourceRef, rawOptions: [requireDefined(parseStyleValueAsOptionList(picScopeStyleName), "Expected an internal evaluate value")] }]
      : [];
  const picStyleLayers: StyleTraceLayerInput[] = [
    ...(expandedItemOptions.length > 0
      ? [
          {
            kind: "command" as const,
            sourceRef: picSourceRef,
            rawOptions: expandedItemOptions
          }
        ]
      : []),
    ...picScopeLayers
  ];

  const noParentShapeTransform = resolvePicPlacementTransform(
    translationMatrix(placement.x, placement.y),
    item,
    segment,
    parent.styleChain
  );
  const picCustomStyles = cloneCustomStyleRegistry(parent.customStyles);
  const picDefinitions = clonePicDefinitionRegistry(parent.picDefinitions);
  applyPicDefinitionsFromOptionLists(
    picDefinitions,
    picStyleLayers.flatMap((layer) => layer.rawOptions),
    picSourceRef
  );
  let resolvedPicStyle = resolveContextDelta(
    parent.style,
    noParentShapeTransform,
    picStyleLayers,
    picCustomStyles,
    (raw, basis) => evaluateTransformCoordinate(raw, context, basis),
    parent.styleChain,
    (raw) => resolveContextColorAliasValue(context, raw), parent.axisBasis
  );
  let frameMeta = resolveFrameMeta(parent, resolvedPicStyle.expandedOptionLists, picSourceRef);

  if (frameMeta.transformShape) {
    resolvedPicStyle = resolveContextDelta(
      parent.style,
      resolvePicPlacementTransform(
        worldTransform(parent.transform.a, parent.transform.b, parent.transform.c, parent.transform.d, placement.x, placement.y),
        item,
        segment,
        parent.styleChain
      ),
      picStyleLayers,
      picCustomStyles,
      (raw, basis) => evaluateTransformCoordinate(raw, context, basis),
      parent.styleChain,
      (raw) => resolveContextColorAliasValue(context, raw), parent.axisBasis
    );
    frameMeta = resolveFrameMeta(parent, resolvedPicStyle.expandedOptionLists, picSourceRef);
  }
  if (resolvedCode.codeLayer === "background" && resolvedPicStyle.style.fill == null) {
    const inheritedFill = recoverInheritedFillColor(parent.styleChain);
    if (inheritedFill != null) {
      resolvedPicStyle = {
        ...resolvedPicStyle,
        style: {
          ...resolvedPicStyle.style,
          fill: inheritedFill
        }
      };
    }
  }

  pushStyleDiagnostics(diagnostics, resolvedPicStyle.diagnostics, "Pic option issue", item.optionsSpan ?? item.span);
  if (containsCmOption(resolvedPicStyle.expandedOptionLists)) {
    markFeature(featureUsage, "transform_cm", "supported");
  }

  const parsed = parseStatementsFromBodyWithMapping(
    resolvedCode.codeRaw,
    resolvedCode.codeSpan ?? { from: 0, to: resolvedCode.codeRaw.length }
  );
  for (const diagnostic of parsed.parseResult.diagnostics) {
    if (diagnostic.severity !== "error") {
      continue;
    }
    diagnostics.push({
      severity: "warning",
      code: diagnostic.code ?? "pic-code-parse-error",
      message: `Pic code parse issue: ${diagnostic.message}`,
      span: parsed.sourceMapper.mapSpan(diagnostic.span) ?? resolvedCode.codeSpan ?? item.span
    });
  }

  const picFrame = {
    ...parent,
    ...frameMeta,
    style: resolvedPicStyle.style,
    styleChain: resolvedPicStyle.chain,
    transform: resolvedPicStyle.transform,
    axisBasis: resolvedPicStyle.axisBasis,
    clipChain: parent.clipChain,
    customStyles: picCustomStyles,
    picDefinitions,
    colorAliases: parent.colorAliases.fork(),
    macroBindings: parent.macroBindings.fork(),
    namePrefix: item.name ? `${frameMeta.namePrefix}${item.name}` : frameMeta.namePrefix,
    nameSuffix: frameMeta.nameSuffix,
    treeLevelStyleLayers: frameMeta.treeLevelStyleLayers.map((entry) => ({
      level: entry.level,
      layers: [...entry.layers]
    }))
  };

  const handleStart = context.editHandles.length;
  const previousCurrentPoint = context.currentPoint;
  const previousPathStartPoint = context.pathStartPoint;
  const elements: SceneElement[] = [];
  const picOrigin = makePicOriginFrame(item, resolvedCode);
  context.picEvaluationStack.push(recursionKey);
  pushFrame(context, picFrame);
  applyPgfMathScopeToCurrentFrame(context, resolvedPicStyle.expandedOptionLists, diagnostics, item.span, featureUsage);
  try {
    context.currentPoint = placement;
    context.pathStartPoint = placement;
    for (const statement of parsed.parseResult.figure.body) {
      elements.push(
        ...withDependencySource(context, item.id, () =>
          withStatementPgfMath(
            context,
            diagnostics,
            item.span,
            () => evaluateStatement(statement, context, diagnostics, featureUsage, statementMacroAttribution)
          )
        )
      );
    }
  } finally {
    popFrame(context);
    context.picEvaluationStack.pop();
    context.currentPoint = previousCurrentPoint;
    context.pathStartPoint = previousPathStartPoint;
    context.editHandles.splice(handleStart);
  }

  const stamped = elements.map((element, index) =>
    stampPicElement(element, index + elementIndexOffset, item, picOrigin, parsed.sourceMapper, resolvedCode.codeSpan)
  );
  if (resolvedCode.codeLayer === "background" || (resolvedCode.codeLayer === "normal" && frameMeta.nodeLayerMode === "behind")) {
    return { behindElements: stamped, frontElements: [] };
  }
  void segment;
  return { behindElements: [], frontElements: stamped };
}

function resolvePicPlacementTransform(
  base: WorldTransform,
  item: PicOperationItem,
  segment: PlacementSegment | null,
  styleChain: readonly StyleChainEntry[]
): WorldTransform {
  if (!segment || !resolvePathAttachedNodeSloped(item.options, styleChain)) {
    return base;
  }

  const fraction = resolveNodePositionFraction(item.options) ?? 0.5;
  const tangent = tangentAtPlacementSegment(segment, fraction);
  if (!Number.isFinite(tangent.x) || !Number.isFinite(tangent.y) || Math.hypot(tangent.x, tangent.y) <= 1e-9) {
    return base;
  }
  return multiplyMatrix(base, rotationMatrix((Math.atan2(tangent.y, tangent.x) * 180) / Math.PI));
}

function recoverInheritedFillColor(styleChain: readonly StyleChainEntry[]): string | null {
  for (let index = styleChain.length - 1; index >= 0; index -= 1) {
    const entry = styleChain[index];
    if (entry?.after.fill != null) {
      return entry.after.fill;
    }
    if (entry?.before.fill != null) {
      return entry.before.fill;
    }
  }
  return null;
}

function makePicRecursionKey(item: PicOperationItem, resolvedCode: ResolvedPicCode & { kind: "found" }): string {
  return [
    item.typeRaw.trim(),
    resolvedCode.sourceRef.sourceId,
    resolvedCode.codeSpan?.from ?? "?",
    resolvedCode.codeSpan?.to ?? "?"
  ].join(":");
}

function makePicOriginFrame(item: PicOperationItem, resolvedCode: ResolvedPicCode & { kind: "found" }): PicOriginFrame {
  const optionalCodeSpan2 = resolvedCode.codeSpan ? { ...resolvedCode.codeSpan } : undefined;
  return {
    invocationId: item.id,
    invocationSpan: { ...item.span },
    picType: item.typeRaw.trim(),
    ...(optionalCodeSpan2 === undefined ? {} : { codeSpan: optionalCodeSpan2 }),
    codeSource: resolvedCode.source,
    parameterized: resolvedCode.parameterized
  };
}

function stampPicElement(
  element: SceneElement,
  index: number,
  item: PicOperationItem,
  picOrigin: PicOriginFrame,
  sourceMapper: { mapSpan: (span: { from: number; to: number }) => { from: number; to: number } | null },
  codeSpan: { from: number; to: number } | undefined
): SceneElement {
  const localTargetId = element.origin?.picTemplateLocalTargetId ?? element.identityRef?.sourceId ?? element.sourceRef.sourceId;
  const identitySpan = element.identityRef?.sourceSpan ?? element.sourceRef.sourceSpan;
  const mappedIdentitySpan = sourceMapper.mapSpan(identitySpan) ?? codeSpan ?? item.span;
  const sourceRef = {
    ...element.sourceRef,
    sourceId: item.id,
    sourceSpan: item.span
  };
  const origin = {
    foreachStack: element.origin?.foreachStack ?? [],
    ...(element.origin?.foreachTemplateLocalTargetId === undefined ? {} : { foreachTemplateLocalTargetId: element.origin.foreachTemplateLocalTargetId }),
    picStack: [...(element.origin?.picStack ?? []), picOrigin],
    picTemplateLocalTargetId: localTargetId,
    ...(element.origin?.macroStack === undefined ? {} : { macroStack: element.origin.macroStack })
  };
  const base = {
    ...element,
    id: `scene-pic:${item.id}:${index}:${element.id}`,
    runtimeId: `scene-pic:${item.id}:${index}:${element.runtimeId}`,
    sourceRef,
    identityRef: {
      sourceId: localTargetId,
      sourceSpan: mappedIdentitySpan,
      sourceKind: "pic-expanded-element"
    },
    origin
  };

  if (base.kind === "Text" && base.textSourceSpan) {
    return {
      ...base,
      textSourceSpan: sourceMapper.mapSpan(base.textSourceSpan) ?? base.textSourceSpan
    };
  }
  return base;
}

function applyPgfMathStatement(
  statement: PgfMathStatement,
  context: ReturnType<typeof createSemanticContext>,
  diagnostics: Diagnostic[],
  featureUsage: FeatureUsage
): void {
  markFeature(featureUsage, "pgfmath_expression", "supported");
  const frame = currentFrame(context);

  if (statement.commandRaw === "\\pgfmathsetseed") {
    markFeature(featureUsage, "pgfmath_seed_commands", "supported");
    const expressionRaw = statement.argsRaw[0] ?? "";
    const expressionSpan = statement.argsSpan[0] ?? statement.span;
    const optionalTrace3 = context.macroTraceCollector ?? undefined;
    const expanded = expandMacroBindings(expressionRaw, frame.macroBindings, {
      maxDepth: DEFAULT_MACRO_EXPANSION_MAX_DEPTH,
      ...(optionalTrace3 === undefined ? {} : { trace: optionalTrace3 })
    });
    if (containsPgfMathRandomToken(expanded)) {
      markFeature(featureUsage, "pgfmath_random_functions", "supported");
    }
    const evaluated = evaluatePgfMathExpression(expanded, { rng: context.mathRandom });
    if (evaluated.ok === false) {
      diagnostics.push({
        severity: "warning",
        code: `invalid-pgfmathsetseed:${evaluated.code}`,
        message: "\\pgfmathsetseed failed: " + evaluated.message,
        span: expressionSpan
      });
      return;
    }
    context.mathRandom.setSeed(Math.trunc(evaluated.quantity.value));
    return;
  }

  if (statement.commandRaw === "\\pgfmathparse") {
    const expressionRaw = statement.argsRaw[0] ?? "";
    const expressionSpan = statement.argsSpan[0] ?? statement.span;
    const optionalTrace4 = context.macroTraceCollector ?? undefined;
    const expanded = expandMacroBindings(expressionRaw, frame.macroBindings, {
      maxDepth: DEFAULT_MACRO_EXPANSION_MAX_DEPTH,
      ...(optionalTrace4 === undefined ? {} : { trace: optionalTrace4 })
    });
    if (containsPgfMathRandomToken(expanded)) {
      markFeature(featureUsage, "pgfmath_random_functions", "supported");
    }
    const evaluated = evaluatePgfMathText(expanded, { rng: context.mathRandom });
    if (evaluated.ok === false) {
      diagnostics.push({
        severity: "warning",
        code: `invalid-pgfmathparse:${evaluated.code}`,
        message: "\\pgfmathparse failed: " + evaluated.message,
        span: expressionSpan
      });
      return;
    }
    writeContextMacroBinding(context, "\\pgfmathresult", {
      kind: "text",
      value: evaluated.text,
      provenance: []
    });
    return;
  }

  const targetRaw = statement.argsRaw[0] ?? "";
  const targetSpan = statement.argsSpan[0] ?? statement.span;
  const target = normalizeMacroName(targetRaw);
  if (target == null) {
    diagnostics.push({
      severity: "warning",
      code: "invalid-pgfmathsetmacro-target",
      message: "\\pgfmathsetmacro requires a control-sequence macro target.",
      span: targetSpan
    });
    return;
  }

  const expressionRaw = statement.argsRaw[1] ?? "";
  const expressionSpan = statement.argsSpan[1] ?? statement.span;
  const optionalTrace5 = context.macroTraceCollector ?? undefined;
  const expanded = expandMacroBindings(expressionRaw, frame.macroBindings, {
    maxDepth: DEFAULT_MACRO_EXPANSION_MAX_DEPTH,
    ...(optionalTrace5 === undefined ? {} : { trace: optionalTrace5 })
  });
  if (containsPgfMathRandomToken(expanded)) {
    markFeature(featureUsage, "pgfmath_random_functions", "supported");
  }
  const evaluated = evaluatePgfMathText(expanded, { rng: context.mathRandom });
  if (evaluated.ok === false) {
    diagnostics.push({
      severity: "warning",
      code: `invalid-pgfmathsetmacro:${evaluated.code}`,
      message: "\\pgfmathsetmacro failed: " + evaluated.message,
      span: expressionSpan
    });
    return;
  }

  // `\pgfmathtruncatemacro` stores the result truncated towards zero (pgfmathcalc.code.tex: `\pgfmathsetcount`).
  const truncated = statement.commandRaw === "\\pgfmathtruncatemacro" ? String(Math.trunc(Number.parseFloat(evaluated.text))) : null;
  writeContextMacroBinding(context, target, {
    kind: "text",
    value: truncated !== null && truncated !== "NaN" ? truncated : evaluated.text,
    provenance: []
  });
}

const DOCUMENT_LENGTH_REGISTERS = new WeakMap<NonNullable<SemanticContext["documentLengths"]>, Readonly<Record<string, number>>>();

/**
 * The host's document lengths as dimension registers. \linewidth and
 * \columnwidth follow \textwidth unless the host gave them.
 */
function documentLengthRegisters(lengths: NonNullable<SemanticContext["documentLengths"]>): Readonly<Record<string, number>> {
  let registers = DOCUMENT_LENGTH_REGISTERS.get(lengths);
  if (!registers) {
    registers = Object.fromEntries(Object.entries(lengths).filter(([, value]) => typeof value === "number"));
    if (lengths.textwidth !== undefined) {
      registers = { linewidth: lengths.textwidth, columnwidth: lengths.textwidth, ...registers };
    }
    DOCUMENT_LENGTH_REGISTERS.set(lengths, registers);
  }
  return registers;
}

/** The pgfmath runtime of a picture: its RNG, the current frame's pgfmath scope, text measuring. */
function pgfMathRuntimeFor(context: SemanticContext, onWarning?: PgfMathRuntime["onWarning"]): PgfMathRuntime {
  const measureText = pgfMathTextMeasurer(context);
  return {
    rng: context.mathRandom,
    scope: () => readPgfMathScope(currentFrame(context).macroBindings),
    ...(measureText ? { measureText } : {}),
    ...(context.documentLengths ? { registers: documentLengthRegisters(context.documentLengths) } : {}),
    ...(onWarning ? { onWarning } : {})
  };
}

/**
 * Evaluates one statement with the picture's pgfmath runtime. A value past
 * TeX's dimension range (fixed mode) is computed and drawn; the statement
 * gets one warning naming the first such expression, since TeX stops there.
 */
function withStatementPgfMath<T>(context: SemanticContext, diagnostics: Diagnostic[], span: { from: number; to: number }, evaluate: () => T): T {
  const overflowExpressions: string[] = [];
  const result = withPgfMathRuntime(
    pgfMathRuntimeFor(context, (_warning, expression) => { if (overflowExpressions.length === 0) overflowExpressions.push(expression); }),
    evaluate
  );
  const [overflowExpression] = overflowExpressions;
  if (overflowExpression !== undefined) diagnostics.push(pgfMathDimensionTooLargeDiagnostic(overflowExpression, span));
  return result;
}

function pgfMathDimensionTooLargeDiagnostic(expression: string, span: { from: number; to: number }): Diagnostic {
  return {
    severity: "warning",
    code: "pgfmath-dimension-too-large",
    message: `\`${expression}\` exceeds the largest TeX dimension, ±16383.99998.`,
    span
  };
}

/** `width("...")` etc.: TeX boxes the text in the current font. */
function pgfMathTextMeasurer(context: SemanticContext): PgfMathTextMeasurer | undefined {
  const engine = context.textEngine;
  if (!engine) {
    return undefined;
  }
  return (text) => {
    const style = currentFrame(context).style;
    const metrics = engine.measure({
      text,
      textWidthPt: null,
      fontStyle: style.fontStyle,
      fontWeight: style.fontWeight,
      fontFamily: style.fontFamily,
      fontSizePt: style.fontSize,
      ...(context.documentFonts ? { documentFonts: context.documentFonts } : {})
    });
    if (!metrics) {
      return null;
    }
    // Node text metrics put the baseline at `baselineY` from the box centre.
    return {
      width: metrics.width,
      height: metrics.height / 2 - metrics.baselineY,
      depth: metrics.height / 2 + metrics.baselineY
    };
  };
}

/** Apply `declare function` and `trig format` from a frame's options to that frame. */
function applyPgfMathScopeToCurrentFrame(
  context: SemanticContext,
  optionLists: readonly OptionListAst[],
  diagnostics: Diagnostic[],
  span: { from: number; to: number },
  featureUsage: FeatureUsage | undefined
): void {
  if (optionLists.length === 0) {
    return;
  }
  const outcome = applyPgfMathScopeOptions(currentFrame(context).macroBindings, optionLists);
  if (outcome.applied && featureUsage) {
    markFeature(featureUsage, "pgfmath_declare_function", "supported");
  }
  for (const issue of outcome.diagnostics) {
    diagnostics.push({ severity: "warning", code: issue.code, message: issue.message, span });
  }
}

function describeUnsupportedStatement(raw: string): string {
  const command = parseLeadingCommandName(raw) ?? parseStandaloneCommandName(raw);
  if (command) {
    return `Unknown or unsupported command \`${command}\`; this editor will ignore the statement. Check for a typo or unsupported TikZ command.`;
  }
  return "Unsupported statement; this editor will ignore it. Check for a typo or unsupported TikZ syntax.";
}

function applyStandaloneCommandStatement(
  raw: string,
  context: ReturnType<typeof createSemanticContext>,
  _diagnostics: Diagnostic[],
  _span: { from: number; to: number },
  _featureUsage: FeatureUsage
): boolean {
  const command = parseStandaloneCommandName(raw);
  if (command) {
    const fontFactor = FONT_SIZE_COMMAND_FACTORS[command];
    if (fontFactor != null) {
      const frame = currentFrame(context);
      frame.style = {
        ...frame.style,
        fontSize: DEFAULT_TEXT_FONT_SIZE * fontFactor
      };
      return true;
    }
  }

  return false;
}

function applyTikzSetStatement(
  statement: TikzSetStatement,
  context: ReturnType<typeof createSemanticContext>,
  diagnostics: Diagnostic[],
  featureUsage: FeatureUsage
): void {
  const numberFormat = partitionPgfNumberFormatKeys(statement.optionList.entries.map(entry => entry.raw), "tikz");
  applyNumberFormatKeys(numberFormat.entries, context, diagnostics, statement.payloadSpan ?? statement.span, featureUsage);
  const optionList = numberFormat.entries.length === 0 && !numberFormat.consumed.includes(true)
    ? statement.optionList
    : { ...statement.optionList, entries: statement.optionList.entries.filter((_entry, index) => numberFormat.consumed[index] !== true) };
  applyOptionListsToCurrentFrame([optionList], context, diagnostics, statement.span, statement.commandRaw, statement.id, featureUsage);
}

function applyPgfkeysStatement(
  statement: PgfkeysStatement,
  context: ReturnType<typeof createSemanticContext>,
  diagnostics: Diagnostic[],
  featureUsage: FeatureUsage
): void {
  applyNumberFormatKeys(collectPgfNumberFormatKeys(statement.payloadRaw, "pgfkeys"), context, diagnostics, statement.payloadSpan ?? statement.span, featureUsage);
  const normalized = normalizePgfkeysOptionList(statement.optionList);
  applyOptionListsToCurrentFrame([normalized], context, diagnostics, statement.span, statement.commandRaw, statement.id, featureUsage);
}

/** Record `/pgf/number format/` keys in the scoped state `\pgfmathprintnumber` reads. */
function applyNumberFormatKeys(
  entries: string[],
  context: ReturnType<typeof createSemanticContext>,
  diagnostics: Diagnostic[],
  span: { from: number; to: number },
  featureUsage: FeatureUsage
): void {
  if (entries.length === 0) return;
  const problems = diagnosePgfNumberFormatKeys(entries);
  markFeature(featureUsage, "pgfmath_number_printing", problems.some(problem => problem.code === "unsupported-key") ? "unsupported" : "supported");
  for (const problem of problems) {
    diagnostics.push({ severity: "warning", code: `pgf-number-format-${problem.code}`, message: problem.message, span });
  }
  const frame = currentFrame(context);
  writeContextStateBinding(context, PGF_NUMBER_FORMAT_STATE_BINDING, pgfNumberFormatState(frame.macroBindings, entries));
}

function applyTikzStyleStatement(
  statement: TikzStyleStatement,
  context: ReturnType<typeof createSemanticContext>,
  diagnostics: Diagnostic[]
): void {
  const styleName = statement.styleNameRaw.trim();
  if (styleName.length === 0) {
    diagnostics.push({
      severity: "warning",
      code: "invalid-tikzstyle-name",
      message: "TikZ style statement is missing a style name.",
      span: statement.styleNameSpan ?? statement.span
    });
    return;
  }

  const frame = currentFrame(context);
  applyCustomStyleDefinition(frame.customStyles, styleName, statement.definitionKind, statement.optionList, {
    sourceId: statement.id,
    sourceSpan: statement.span,
    sourceKind: "legacy-tikzstyle",
    label: styleName
  });

  const legacyBucket = LEGACY_TIKZSTYLE_BUCKET_BY_NAME[styleName];
  const legacyShapeStyleName = parseLegacyEveryShapeNodeStyleName(styleName);
  if (legacyBucket || legacyShapeStyleName) {
    const parsedLayer = parseProvenanceStyleLayer(
      {
        kind: "kv",
        key: styleName,
        valueRaw: statement.optionList.raw,
        span: statement.optionList.span,
        keySpan: statement.styleNameSpan ?? statement.span,
        valueSpan: statement.optionList.span,
        raw: `${styleName}=${statement.optionList.raw}`
      },
      {
        sourceId: statement.id,
        sourceSpan: statement.span,
        sourceKind: "legacy-tikzstyle",
        label: styleName
      }
    );
    if (parsedLayer) {
      if (legacyBucket) {
        if (statement.definitionKind === "append") {
          frame[legacyBucket] = [...frame[legacyBucket], parsedLayer];
        } else {
          frame[legacyBucket] = [parsedLayer];
        }
      } else if (legacyShapeStyleName) {
        const existing = frame.everyShapeNodeStyles.get(legacyShapeStyleName) ?? [];
        frame.everyShapeNodeStyles.set(
          legacyShapeStyleName,
          statement.definitionKind === "append" ? [...existing, parsedLayer] : [parsedLayer]
        );
      }
    }
  }
  defineContextSymbol(context, {
    kind: "style",
    name: styleName,
    statementId: statement.id,
    span: statement.span
  });
}

function applyTikzLibraryStatement(
  statement: TikzLibraryStatement,
  context: ReturnType<typeof createSemanticContext>,
  diagnostics: Diagnostic[]
): void {
  if (statement.libraries.length > 0) {
    for (const library of statement.libraries) {
      const normalized = library.trim();
      if (normalized.length === 0) {
        continue;
      }
      if (normalized === "backgrounds") {
        loadBackgroundsLibraryLayers(context, true);
      }
      if (normalized === "arrows.meta") {
        const frame = currentFrame(context);
        if (frame.style.arrowShorthandEnd.defaultTo) {
          frame.style = { ...frame.style, arrowShorthandEnd: {
            ...makeDefaultArrowMarker("cm-rightarrow", frame.style.lineWidth), defaultTo: true } };
        }
      }
      defineContextSymbol(context, {
        kind: "library",
        name: normalized,
        statementId: statement.id,
        span: statement.span
      });
    }
    return;
  }
  diagnostics.push({
    severity: "warning",
    code: "invalid-tikzlibrary",
    message: "\\usetikzlibrary requires at least one library name.",
    span: statement.librariesSpan ?? statement.span
  });
}

function applyColorletStatement(
  statement: ColorletStatement,
  context: ReturnType<typeof createSemanticContext>,
  diagnostics: Diagnostic[]
): void {
  const name = normalizeColorAliasName(statement.nameRaw);
  if (!name) {
    diagnostics.push({
      severity: "warning",
      code: "invalid-colorlet-name",
      message: "\\colorlet requires a non-empty color name.",
      span: statement.nameSpan ?? statement.span
    });
    return;
  }
  const rawValue = statement.valueRaw.trim();
  if (rawValue.length === 0) {
    diagnostics.push({
      severity: "warning",
      code: "invalid-colorlet-value",
      message: "\\colorlet requires a non-empty color expression.",
      span: statement.valueSpan ?? statement.span
    });
    return;
  }

  const frame = currentFrame(context);
  const optionalTrace6 = context.macroTraceCollector ?? undefined;
  const expandedValue = expandMacroBindings(rawValue, frame.macroBindings, {
    maxDepth: DEFAULT_MACRO_EXPANSION_MAX_DEPTH,
    ...(optionalTrace6 === undefined ? {} : { trace: optionalTrace6 })
  });
  writeContextColorAlias(context, name, expandedValue, {
    statementId: statement.id,
    span: statement.span
  });

  const optionList = parseStyleValueAsOptionList(expandedValue);
  if (optionList) {
    applyCustomStyleDefinition(frame.customStyles, name, "style", optionList, {
      sourceId: statement.id,
      sourceSpan: statement.span,
      sourceKind: "colorlet",
      label: name
    });
  }
}

function applyDefineColorStatement(
  statement: DefineColorStatement,
  context: ReturnType<typeof createSemanticContext>,
  diagnostics: Diagnostic[]
): void {
  const name = normalizeColorAliasName(statement.nameRaw);
  if (!name) {
    diagnostics.push({
      severity: "warning",
      code: "invalid-definecolor-name",
      message: "\\definecolor requires a non-empty color name.",
      span: statement.nameSpan ?? statement.span
    });
    return;
  }
  const modelRaw = statement.modelRaw.trim();
  const specificationRaw = statement.specificationRaw.trim();
  if (modelRaw.length === 0 || specificationRaw.length === 0) {
    diagnostics.push({
      severity: "warning",
      code: "invalid-definecolor-args",
      message: "\\definecolor requires model and specification arguments.",
      span: statement.modelSpan ?? statement.specificationSpan ?? statement.span
    });
    return;
  }

  const frame = currentFrame(context);
  const optionalTrace7 = context.macroTraceCollector ?? undefined;
  const expandedModel = expandMacroBindings(modelRaw, frame.macroBindings, {
    maxDepth: DEFAULT_MACRO_EXPANSION_MAX_DEPTH,
    ...(optionalTrace7 === undefined ? {} : { trace: optionalTrace7 })
  });
  const optionalTrace8 = context.macroTraceCollector ?? undefined;
  const expandedSpecification = expandMacroBindings(specificationRaw, frame.macroBindings, {
    maxDepth: DEFAULT_MACRO_EXPANSION_MAX_DEPTH,
    ...(optionalTrace8 === undefined ? {} : { trace: optionalTrace8 })
  });
  const resolvedValue = resolveDefineColorModel(expandedModel, expandedSpecification);
  if (!resolvedValue) {
    diagnostics.push({
      severity: "warning",
      code: "invalid-definecolor-model",
      message: `Could not resolve \\definecolor model '${expandedModel}'.`,
      span: statement.modelSpan ?? statement.span
    });
    return;
  }

  writeContextColorAlias(context, name, resolvedValue, {
    statementId: statement.id,
    span: statement.span
  });
  const optionList = parseStyleValueAsOptionList(resolvedValue);
  if (optionList) {
    applyCustomStyleDefinition(frame.customStyles, name, "style", optionList, {
      sourceId: statement.id,
      sourceSpan: statement.span,
      sourceKind: "definecolor",
      label: name
    });
  }
}

function applyOptionListsToCurrentFrame(
  optionLists: OptionListAst[],
  context: ReturnType<typeof createSemanticContext>,
  diagnostics: Diagnostic[],
  span: { from: number; to: number },
  sourceLabel: string,
  sourceId = `standalone:${span.from}:${span.to}`,
  featureUsage?: FeatureUsage
): void {
  const frame = currentFrame(context);
  const expandedOptionLists = expandOptionListMacros(optionLists, frame.macroBindings, context.macroTraceCollector ?? undefined);
  const sourceRef: StyleSourceRef = {
    sourceId,
    sourceSpan: span,
    sourceKind: "standalone-command",
    label: sourceLabel
  };
  const resolved = resolveContextDelta(
    frame.style,
    frame.transform,
    [
      {
        kind: "scope",
        sourceRef,
        rawOptions: expandedOptionLists
      }
    ],
    frame.customStyles,
    (raw, basis) => evaluateTransformCoordinate(raw, context, basis),
    frame.styleChain,
    (raw) => resolveContextColorAliasValue(context, raw),
    frame.axisBasis
  );
  frame.style = resolved.style;
  frame.styleChain = resolved.chain;
  frame.transform = resolved.transform;
  frame.axisBasis = resolved.axisBasis;
  applyPicDefinitionsFromOptionLists(frame.picDefinitions, expandedOptionLists, sourceRef);
  if (featureUsage && collectBackgroundOptionEffects(context, resolved.expandedOptionLists, sourceRef)) {
    markFeature(featureUsage, "backgrounds_library", "supported");
  }

  const frameMeta = resolveFrameMeta(frame, resolved.expandedOptionLists, sourceRef);
  applyPgfMathScopeToCurrentFrame(context, resolved.expandedOptionLists, diagnostics, span, featureUsage);
  frame.namePrefix = frameMeta.namePrefix;
  frame.nameSuffix = frameMeta.nameSuffix;
  frame.nodeLayerMode = frameMeta.nodeLayerMode;
  frame.onGrid = frameMeta.onGrid;
  frame.nodeDistance = frameMeta.nodeDistance;
  frame.nodeQuotesMode = frameMeta.nodeQuotesMode;
  frame.labelPosition = frameMeta.labelPosition;
  frame.pinPosition = frameMeta.pinPosition;
  frame.labelDistancePt = frameMeta.labelDistancePt;
  frame.pinDistancePt = frameMeta.pinDistancePt;
  frame.pinEdgeRaw = frameMeta.pinEdgeRaw;
  frame.transformShape = frameMeta.transformShape;
  assignFrameStyleBuckets(frame, frameMeta);
  frame.treeLevel = frameMeta.treeLevel;
  frame.treeLevelDistancePt = frameMeta.treeLevelDistancePt;
  frame.treeSiblingDistancePt = frameMeta.treeSiblingDistancePt;
  frame.treeCurrentLevelSiblingDistancePt = frameMeta.treeCurrentLevelSiblingDistancePt;
  frame.treeGrowDirectionDegrees = frameMeta.treeGrowDirectionDegrees;
  frame.treeGrowReverse = frameMeta.treeGrowReverse;
  frame.treeGrowthParentAnchor = frameMeta.treeGrowthParentAnchor;
  frame.treeParentAnchor = frameMeta.treeParentAnchor;
  frame.treeChildAnchor = frameMeta.treeChildAnchor;
  frame.treeMissing = frameMeta.treeMissing;
  frame.treeEveryChildStyles = frameMeta.treeEveryChildStyles;
  frame.treeEveryChildNodeStyles = frameMeta.treeEveryChildNodeStyles;
  frame.treeLevelStyleTemplateLayers = frameMeta.treeLevelStyleTemplateLayers;
  frame.treeLevelStyleLayers = frameMeta.treeLevelStyleLayers.map((entry) => ({
    level: entry.level,
    layers: [...entry.layers]
  }));
  frame.treeDeferredGrowthFunction = frameMeta.treeDeferredGrowthFunction;
  frame.treeDeferredEdgeFromParentPath = frameMeta.treeDeferredEdgeFromParentPath;
  frame.treeDeferredEdgeFromParentMacro = frameMeta.treeDeferredEdgeFromParentMacro;

  pushStyleDiagnostics(diagnostics, resolved.diagnostics, `${sourceLabel} option issue`, span);
}

function applyMacroDefinitionStatement(
  statement: MacroDefinitionStatement,
  context: ReturnType<typeof createSemanticContext>
): void {
  const name = normalizeMacroName(statement.nameRaw);
  if (!name) {
    return;
  }

  writeContextMacroBinding(context, name, defBinding(statement, buildMacroOriginFrame(name, statement.id, statement.span, statement.commandRaw), currentFrame(context).macroBindings), {
    statementId: statement.id,
    span: statement.span
  });
}

function applyMacroAliasStatement(statement: MacroAliasStatement, context: ReturnType<typeof createSemanticContext>): void {
  const name = normalizeMacroName(statement.nameRaw);
  if (!name) {
    return;
  }

  const frame = currentFrame(context);
  const targetRaw = statement.targetRaw.trim();
  if (targetRaw.length === 0) {
    return;
  }

  const aliasOrigin = buildMacroOriginFrame(name, statement.id, statement.span, statement.commandRaw);
  const binding: MacroBinding = isControlSequenceToken(targetRaw) ? (() => {
    const targetBinding = readContextMacroBinding(context, targetRaw, statement.id);
    if (targetBinding) {
      const cloned = cloneMacroBinding(targetBinding);
      cloned.provenance.push(aliasOrigin);
      return cloned;
    }
    return {
      kind: "text",
      value: targetRaw,
      provenance: [aliasOrigin]
    };
  })() : {
      kind: "text",
      value: expandMacroBindings(targetRaw, frame.macroBindings, {
        maxDepth: DEFAULT_MACRO_EXPANSION_MAX_DEPTH
      }),
      provenance: [aliasOrigin]
    };

  writeContextMacroBinding(context, name, binding, {
    statementId: statement.id,
    span: statement.span
  });
}

function applyMacroCommandDefinitionStatement(
  statement: MacroCommandDefinitionStatement,
  context: ReturnType<typeof createSemanticContext>,
  diagnostics: Diagnostic[]
): void {
  const name = normalizeMacroName(statement.nameRaw);
  if (!name) {
    return;
  }
  if (statement.commandRaw === "\\providecommand" && readContextMacroBinding(context, name, statement.id) != null) {
    return;
  }

  const parameterCount = clampMacroParameterCount(statement.arity, diagnostics, statement);
  const optionalFirstArgDefault = resolveOptionalFirstArgDefault(statement, parameterCount, diagnostics);
  const origin = buildMacroOriginFrame(name, statement.id, statement.span, statement.commandRaw);
  const binding: MacroBinding =
    parameterCount === 0
      ? {
          kind: "text",
          value: statement.bodyRaw,
          provenance: [origin]
        }
      : {
          kind: "callable",
          parameterCount,
          ...(optionalFirstArgDefault === undefined ? {} : { optionalFirstArgDefault }),
          body: statement.bodyRaw,
          provenance: [origin]
        };
  writeContextMacroBinding(context, name, binding, {
    statementId: statement.id,
    span: statement.span
  });
}

function clampMacroParameterCount(arity: number, diagnostics: Diagnostic[], statement: MacroCommandDefinitionStatement): number {
  if (arity <= 9) {
    return Math.max(0, arity);
  }

  diagnostics.push({
    severity: "warning",
    code: "unsupported-macro-arity",
    message: `Only up to 9 macro parameters are supported; ${statement.commandRaw} ${statement.nameRaw} will use 9.`,
    span: statement.aritySpan ?? statement.span
  });
  return 9;
}

function cloneMacroBinding(binding: MacroBinding): MacroBinding {
  if (binding.kind === "text") {
    return {
      kind: "text",
      value: binding.value,
      provenance: cloneMacroOriginStack(binding.provenance)
    };
  }

  return {
    kind: "callable",
    parameterCount: binding.parameterCount,
    ...(binding.optionalFirstArgDefault === undefined ? {} : { optionalFirstArgDefault: binding.optionalFirstArgDefault }),
    body: binding.body,
    provenance: cloneMacroOriginStack(binding.provenance)
  };
}

function resolveOptionalFirstArgDefault(
  statement: MacroCommandDefinitionStatement,
  parameterCount: number,
  diagnostics: Diagnostic[]
): string | undefined {
  const defaultRaw = statement.optionalDefaultRaw;
  if (defaultRaw == null) {
    return undefined;
  }

  if (parameterCount <= 0) {
    diagnostics.push({
      severity: "warning",
      code: "invalid-macro-default-arg",
      message: `${statement.commandRaw} ${statement.nameRaw} declares a default argument but has no parameters.`,
      span: statement.optionalDefaultSpan ?? statement.span
    });
    return undefined;
  }

  return defaultRaw;
}

function buildMacroOriginFrame(
  macroName: string,
  definitionId: string,
  definitionSpan: { from: number; to: number },
  commandRaw: MacroOriginFrame["commandRaw"]
): MacroOriginFrame {
  return {
    macroName,
    definitionId,
    definitionSpan,
    commandRaw
  };
}

function extractStatementMacroOriginStack(trace: MacroExpansionTraceEvent[]): MacroOriginFrame[] {
  if (trace.length === 0) {
    return [];
  }

  const seen = new Set<string>();
  const ordered: MacroOriginFrame[] = [];
  for (const event of trace) {
    for (const origin of event.provenance) {
      const key = `${origin.definitionId}:${origin.macroName}:${origin.commandRaw}:${origin.definitionSpan.from}:${origin.definitionSpan.to}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      ordered.push({
        macroName: origin.macroName,
        definitionId: origin.definitionId,
        definitionSpan: {
          from: origin.definitionSpan.from,
          to: origin.definitionSpan.to
        },
        commandRaw: origin.commandRaw
      });
    }
  }
  return ordered;
}

function clipChainChanged(previous: readonly SceneClipPath[], next: readonly SceneClipPath[]): boolean {
  if (previous.length !== next.length) {
    return true;
  }
  for (let index = 0; index < previous.length; index += 1) {
    if (previous[index] !== next[index]) {
      return true;
    }
  }
  return false;
}

function cloneClipChain(clipChain: readonly SceneClipPath[]): SceneClipPath[] {
  return clipChain.map((clipPath) => ({
    ...clipPath,
    sourceRef: { ...clipPath.sourceRef },
    commands: clipPath.commands.map((command) => {
      if (command.kind === "Z") {
        return { kind: "Z" };
      }
      if (command.kind === "M" || command.kind === "L") {
        return { kind: command.kind, to: { ...command.to } };
      }
      if (command.kind === "C") {
        return {
          kind: "C",
          c1: { ...command.c1 },
          c2: { ...command.c2 },
          to: { ...command.to }
        };
      }
      return {
        kind: "A",
        rx: command.rx,
        ry: command.ry,
        xAxisRotation: command.xAxisRotation,
        largeArc: command.largeArc,
        sweep: command.sweep,
        to: { ...command.to }
      };
    })
  }));
}

function cloneMacroOriginStack(stack: MacroOriginFrame[]): MacroOriginFrame[] {
  return stack.map((origin) => ({
    macroName: origin.macroName,
    definitionId: origin.definitionId,
    definitionSpan: {
      from: origin.definitionSpan.from,
      to: origin.definitionSpan.to
    },
    commandRaw: origin.commandRaw
  }));
}

function normalizeMacroName(raw: string): string | null {
  const trimmed = raw.trim();
  if (!isControlSequenceToken(trimmed)) {
    return null;
  }
  return trimmed;
}

function parseStandaloneCommandName(raw: string): string | null {
  const stripped = stripOptionalTrailingSemicolon(raw.trim());
  if (!/^\\[A-Za-z@]+$/.test(stripped)) {
    return null;
  }
  return stripped;
}

function parseLeadingCommandName(raw: string): string | null {
  return raw.trim().match(/^(\\[A-Za-z@]+)/)?.[1] ?? null;
}

function normalizePgfkeysOptionList(list: OptionListAst): OptionListAst {
  let inTikzDirectory = false;
  const entries: OptionListAst["entries"] = [];
  for (const entry of list.entries) {
    if (entry.kind === "unknown") {
      const normalizedRaw = entry.raw.trim().toLowerCase();
      if (normalizedRaw === "/tikz/.cd" || normalizedRaw === ".cd") {
        inTikzDirectory = normalizedRaw === "/tikz/.cd" || inTikzDirectory;
      }
      continue;
    }

    if (entry.key === "/tikz/.cd" || entry.key === ".cd") {
      inTikzDirectory = entry.key === "/tikz/.cd" || inTikzDirectory;
      continue;
    }

    let normalizedKey: string | null = null;
    if (entry.key.startsWith("/tikz/")) {
      normalizedKey = entry.key.slice("/tikz/".length);
    } else if (inTikzDirectory && !entry.key.startsWith("/")) {
      normalizedKey = entry.key;
    }

    if (!normalizedKey || normalizedKey.length === 0) {
      continue;
    }

    if (entry.kind === "flag") {
      entries.push({ ...entry, key: normalizedKey });
      continue;
    }
    entries.push({ ...entry, key: normalizedKey });
  }

  return {
    ...list,
    entries
  };
}

function stripOptionalTrailingSemicolon(raw: string): string {
  return raw.endsWith(";") ? raw.slice(0, -1).trim() : raw;
}

function normalizeColorAliasName(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return trimmed.toLowerCase();
}

export function computeBounds(elements: SceneElement[]): WorldBounds | undefined {
  const points: WorldPoint[] = [];

  for (const element of elements) {
    const elementPoints: WorldPoint[] = [];
    if (element.kind === "Path") {
      elementPoints.push(
        ...pathBoundsPoints(element.commands).map((point) =>
          applyOptionalTransform(point, element.transform)
        )
      );
      pushElementPointsWithStrokeBounds(points, elementPoints, element);
      continue;
    }

    if (element.kind === "Circle") {
      const min = worldPoint(pt(element.center.x - element.radius), pt(element.center.y - element.radius));
      const max = worldPoint(pt(element.center.x + element.radius), pt(element.center.y + element.radius));
      pushRectCorners(elementPoints, min, max, element.transform);
      pushElementPointsWithStrokeBounds(points, elementPoints, element);
      continue;
    }

    if (element.kind === "Ellipse") {
      const rotation = ((element.rotation ?? 0) * Math.PI) / 180;
      const cos = Math.cos(rotation);
      const sin = Math.sin(rotation);
      const extentX = Math.sqrt(element.rx * element.rx * cos * cos + element.ry * element.ry * sin * sin);
      const extentY = Math.sqrt(element.rx * element.rx * sin * sin + element.ry * element.ry * cos * cos);
      const min = worldPoint(pt(element.center.x - extentX), pt(element.center.y - extentY));
      const max = worldPoint(pt(element.center.x + extentX), pt(element.center.y + extentY));
      pushRectCorners(elementPoints, min, max, element.transform);
      pushElementPointsWithStrokeBounds(points, elementPoints, element);
      continue;
    }

    const lineCount = Math.max(1, element.text.split("\n").length);
    const textHeight = element.textBlockHeight ?? lineCount * element.style.fontSize * 1.15;
    const textWidth = element.textBlockWidth ?? estimateTextWidth(element.text, element.style.fontSize);
    pushRotatedRectCorners(
      points,
      element.position,
      textWidth,
      textHeight,
      element.rotation ?? 0,
      element.transform
    );

    // PGF protocols the node shape's background path into the picture
    // bounding box even when that path is neither drawn nor filled. Text ink
    // alone is therefore insufficient: the node's inner separation and
    // minimum size must also contribute.
    if (element.nodeVisualWidth != null && element.nodeVisualHeight != null) {
      pushRotatedRectCorners(
        points,
        element.nodeVisualCenter ?? element.position,
        element.nodeVisualWidth,
        element.nodeVisualHeight,
        element.rotation ?? 0,
        element.transform
      );
    }
  }

  if (points.length === 0) {
    return undefined;
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }

  return worldBounds(pt(minX), pt(minY), pt(maxX), pt(maxY));
}

function pushElementPointsWithStrokeBounds(
  target: WorldPoint[],
  elementPoints: readonly WorldPoint[],
  element: Extract<SceneElement, { kind: "Path" | "Circle" | "Ellipse" }>
): void {
  target.push(...elementPoints);
  if (
    elementPoints.length === 0 ||
    element.style.stroke == null ||
    element.style.stroke === "none" ||
    element.style.lineWidth <= 0
  ) {
    return;
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const point of elementPoints) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  const halfLineWidth = element.style.lineWidth / 2;
  target.push(
    worldPoint(pt(minX - halfLineWidth), pt(minY - halfLineWidth)),
    worldPoint(pt(maxX + halfLineWidth), pt(maxY + halfLineWidth))
  );
}

function pushRotatedRectCorners(
  target: WorldPoint[],
  center: WorldPoint,
  width: number,
  height: number,
  rotationDegrees: number,
  transform: SceneElement["transform"]
): void {
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const rotation = rotationDegrees * (Math.PI / 180);
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const corners = [
    worldPoint(pt(-halfWidth), pt(-halfHeight)),
    worldPoint(pt(halfWidth), pt(-halfHeight)),
    worldPoint(pt(halfWidth), pt(halfHeight)),
    worldPoint(pt(-halfWidth), pt(halfHeight))
  ];
  for (const corner of corners) {
    const rotatedCorner = worldPoint(
      pt(center.x + corner.x * cos - corner.y * sin),
      pt(center.y + corner.x * sin + corner.y * cos)
    );
    target.push(applyOptionalTransform(rotatedCorner, transform));
  }
}

function applyOptionalTransform(
  point: WorldPoint,
  transform: SceneElement["transform"]
): WorldPoint {
  if (!transform) {
    return point;
  }
  const transformed = applyMatrix(transform, point);
  return worldPoint(pt(transformed.x), pt(transformed.y));
}

function pushRectCorners(
  points: WorldPoint[],
  min: WorldPoint,
  max: WorldPoint,
  transform: SceneElement["transform"]
): void {
  const corners = [
    worldPoint(pt(min.x), pt(min.y)),
    worldPoint(pt(max.x), pt(min.y)),
    worldPoint(pt(max.x), pt(max.y)),
    worldPoint(pt(min.x), pt(max.y))
  ];
  for (const corner of corners) {
    points.push(applyOptionalTransform(corner, transform));
  }
}

function estimateTextWidth(text: string, fontSize: number): number {
  const lines = text.split("\n");
  const maxChars = lines.reduce((max, line) => Math.max(max, line.length), 0);
  return maxChars * fontSize * 0.7;
}

function pathBoundsPoints(commands: ScenePathCommand[]): WorldPoint[] {
  const points: WorldPoint[] = [];
  let current: WorldPoint | null = null;
  let subpathStart: WorldPoint | null = null;

  for (const command of commands) {
    if (command.kind === "M") {
      current = command.to;
      subpathStart = command.to;
      points.push(command.to);
      continue;
    }

    if (command.kind === "L") {
      current = command.to;
      points.push(command.to);
      continue;
    }

    if (command.kind === "C") {
      points.push(command.to);
      if (current) {
        points.push(...cubicExtremaPoints(current, command.c1, command.c2, command.to));
      }
      current = command.to;
      continue;
    }

    if (command.kind === "A") {
      points.push(command.to);
      if (current) {
        points.push(...arcExtremaPoints(current, command));
      }
      current = command.to;
      continue;
    }

    if (subpathStart) {
      points.push(subpathStart);
      current = subpathStart;
    }
  }

  return points;
}

function cubicExtremaPoints(p0: WorldPoint, p1: WorldPoint, p2: WorldPoint, p3: WorldPoint): WorldPoint[] {
  const roots = new Set<number>();
  for (const axis of ["x", "y"] as const) {
    for (const root of cubicExtremaRoots(p0[axis], p1[axis], p2[axis], p3[axis])) {
      roots.add(root);
    }
  }
  return [...roots].map((t) => cubicPoint(p0, p1, p2, p3, t));
}

function cubicExtremaRoots(p0: number, p1: number, p2: number, p3: number): number[] {
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = 2 * (p0 - 2 * p1 + p2);
  const c = -p0 + p1;
  if (Math.abs(a) < 1e-9) {
    if (Math.abs(b) < 1e-9) {
      return [];
    }
    const t = -c / b;
    return t > 0 && t < 1 ? [t] : [];
  }
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) {
    return [];
  }
  const sqrt = Math.sqrt(discriminant);
  return [(-b + sqrt) / (2 * a), (-b - sqrt) / (2 * a)].filter((t) => t > 0 && t < 1);
}

function cubicPoint(p0: WorldPoint, p1: WorldPoint, p2: WorldPoint, p3: WorldPoint, t: number): WorldPoint {
  const u = 1 - t;
  return worldPoint(
    pt(u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x),
    pt(u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y)
  );
}

type ArcUnitVector = Readonly<{ x: number; y: number }>;
type ArcBoundsCommand = Extract<ScenePathCommand, { kind: "A" }>;

function arcUnitVector(x: number, y: number): ArcUnitVector {
  return { x, y };
}

function arcExtremaPoints(
  from: WorldPoint,
  arc: ArcBoundsCommand
): WorldPoint[] {
  const solution = solveArcCenter(from, arc);
  if (!solution) {
    return [];
  }

  const { center, rx, ry, phi, theta1, deltaTheta } = solution;
  const theta2 = theta1 + deltaTheta;
  const candidates = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];
  const points: WorldPoint[] = [];

  for (const candidate of candidates) {
    if (!angleOnArc(candidate, theta1, theta2, arc.sweep)) {
      continue;
    }
    points.push(pointOnEllipse(center, rx, ry, phi, candidate));
  }

  return points;
}

function solveArcCenter(
  from: WorldPoint,
  arc: ArcBoundsCommand
): {
  center: WorldPoint;
  rx: number;
  ry: number;
  phi: number;
  theta1: number;
  deltaTheta: number;
} | null {
  let rx = Math.abs(arc.rx);
  let ry = Math.abs(arc.ry);
  if (rx <= 1e-9 || ry <= 1e-9) {
    return null;
  }

  const phi = (arc.xAxisRotation * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  const dx2 = (from.x - arc.to.x) / 2;
  const dy2 = (from.y - arc.to.y) / 2;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const scale = Math.sqrt(lambda);
    rx *= scale;
    ry *= scale;
  }

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const x1p2 = x1p * x1p;
  const y1p2 = y1p * y1p;
  const denominator = rx2 * y1p2 + ry2 * x1p2;
  if (denominator <= 1e-12) {
    return null;
  }

  const sign = arc.largeArc === arc.sweep ? -1 : 1;
  const factorBase = Math.max(0, (rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2) / denominator);
  const factor = sign * Math.sqrt(factorBase);
  const cxp = factor * ((rx * y1p) / ry);
  const cyp = factor * (-(ry * x1p) / rx);

  const cx = cosPhi * cxp - sinPhi * cyp + (from.x + arc.to.x) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (from.y + arc.to.y) / 2;

  const startUnit = arcUnitVector((x1p - cxp) / rx, (y1p - cyp) / ry);
  const endUnit = arcUnitVector((-x1p - cxp) / rx, (-y1p - cyp) / ry);
  const theta1 = angleFromUnit(startUnit);
  let deltaTheta = angleBetweenUnits(startUnit, endUnit);

  if (!arc.sweep && deltaTheta > 0) {
    deltaTheta -= 2 * Math.PI;
  } else if (arc.sweep && deltaTheta < 0) {
    deltaTheta += 2 * Math.PI;
  }

  return {
    center: worldPoint(pt(cx), pt(cy)),
    rx,
    ry,
    phi,
    theta1,
    deltaTheta
  };
}

function pointOnEllipse(
  center: WorldPoint,
  rx: number,
  ry: number,
  phi: number,
  theta: number
): WorldPoint {
  const cosTheta = Math.cos(theta);
  const sinTheta = Math.sin(theta);
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  return worldPoint(
    pt(center.x + rx * cosTheta * cosPhi - ry * sinTheta * sinPhi),
    pt(center.y + rx * cosTheta * sinPhi + ry * sinTheta * cosPhi)
  );
}

function angleFromUnit(unit: ArcUnitVector): number {
  return Math.atan2(unit.y, unit.x);
}

function angleBetweenUnits(from: ArcUnitVector, to: ArcUnitVector): number {
  const cross = from.x * to.y - from.y * to.x;
  const dot = from.x * to.x + from.y * to.y;
  return Math.atan2(cross, dot);
}

function normalizeAngle(angle: number): number {
  const twoPi = 2 * Math.PI;
  let normalized = angle % twoPi;
  if (normalized < 0) {
    normalized += twoPi;
  }
  return normalized;
}

function angleOnArc(angle: number, start: number, end: number, sweep: boolean): boolean {
  const epsilon = 1e-9;
  const a = normalizeAngle(angle);
  const s = normalizeAngle(start);
  let e = normalizeAngle(end);

  if (sweep) {
    if (e < s) {
      e += 2 * Math.PI;
    }
    const aa = a < s ? a + 2 * Math.PI : a;
    return aa >= s - epsilon && aa <= e + epsilon;
  }

  if (e > s) {
    e -= 2 * Math.PI;
  }
  const aa = a > s ? a - 2 * Math.PI : a;
  return aa <= s + epsilon && aa >= e - epsilon;
}

function containsCmOption(optionLists: OptionListAst[]): boolean {
  for (const list of optionLists) {
    for (const entry of list.entries) {
      if (!isCmOptionEntry(entry)) {
        continue;
      }
      return true;
    }
  }
  return false;
}

function isCmOptionEntry(entry: OptionEntry): boolean {
  return entry.kind === "kv" && ["cm", "/tikz/cm", "xslant", "/tikz/xslant", "yslant", "/tikz/yslant"].includes(entry.key);
}

function markForeachFeaturesFromFigure(figure: TikzFigure, featureUsage: FeatureUsage): void {
  const walkPathItems = (items: PathItem[]): void => {
    for (const item of items) {
      if (item.kind === "PathForeach") {
        markFeature(featureUsage, "foreach_path_operation", "supported");
      } else if (item.kind === "Node" && item.foreachClauses && item.foreachClauses.length > 0) {
        markFeature(featureUsage, "foreach_node_operation", "supported");
      } else if (item.kind === "ChildOperation") {
        if (item.foreachClauses && item.foreachClauses.length > 0) {
          markFeature(featureUsage, "foreach_path_operation", "supported");
        }
        walkPathItems(item.body);
      }
    }
  };

  const walkStatement = (statement: Statement): void => {
    if (statement.kind === "Foreach") {
      markFeature(featureUsage, "foreach_statement", "supported");
      markPgfMathFeaturesFromOptionList(statement.options, featureUsage);
      if (containsPgfMathRandomToken(statement.headerRaw ?? "")) {
        markFeature(featureUsage, "pgfmath_random_functions", "supported");
      }
      if (statement.options?.entries.some((entry) => entry.kind === "kv" && entry.key === "evaluate")) {
        markFeature(featureUsage, "pgfmath_expression", "supported");
      }
      return;
    }

    if (statement.kind === "Scope") {
      for (const nested of statement.body) {
        walkStatement(nested);
      }
      return;
    }

    if (statement.kind === "PgfMath") {
      markFeature(featureUsage, "pgfmath_expression", "supported");
      if (statement.commandRaw === "\\pgfmathsetseed") {
        markFeature(featureUsage, "pgfmath_seed_commands", "supported");
      }
      if (statement.argsRaw.some((arg) => containsPgfMathRandomToken(arg))) {
        markFeature(featureUsage, "pgfmath_random_functions", "supported");
      }
      return;
    }

    if (statement.kind !== "Path") {
      return;
    }

    walkPathItems(statement.items);
  };

  for (const statement of figure.body) {
    walkStatement(statement);
  }
}

function markPgfMathFeaturesFromOptionList(optionList: OptionListAst | undefined, featureUsage: FeatureUsage): void {
  if (!optionList) {
    return;
  }

  for (const entry of optionList.entries) {
    if (entry.kind !== "kv") {
      continue;
    }
    if (entry.key !== "evaluate") {
      continue;
    }
    markFeature(featureUsage, "pgfmath_expression", "supported");
    if (containsPgfMathRandomToken(entry.valueRaw)) {
      markFeature(featureUsage, "pgfmath_random_functions", "supported");
    }
  }
}

function containsPgfMathRandomToken(input: string): boolean {
  const normalized = input.toLowerCase();
  return /\b(?:rnd|rand|random)\b/.test(normalized);
}

type FrameStyleBuckets = {
  everyPathStyles: ProvenanceOptionList[];
  everyNodeStyles: ProvenanceOptionList[];
  everyTextNodePartStyles: ProvenanceOptionList[];
  everyFitStyles: ProvenanceOptionList[];
  everyPicStyles: ProvenanceOptionList[];
  everyShapeNodeStyles: Map<string, ProvenanceOptionList[]>;
};

type FrameStyleListBucketKey = Exclude<keyof FrameStyleBuckets, "everyShapeNodeStyles">;

const FRAME_STYLE_LIST_BUCKET_KEYS = [
  "everyPathStyles",
  "everyNodeStyles",
  "everyTextNodePartStyles",
  "everyFitStyles",
  "everyPicStyles"
] as const satisfies readonly FrameStyleListBucketKey[];

const FRAME_STYLE_BUCKET_BY_STYLE_KEY: Record<string, FrameStyleListBucketKey> = {
  "every path/.style": "everyPathStyles",
  "every node/.style": "everyNodeStyles",
  "every text node part/.style": "everyTextNodePartStyles",
  "every fit/.style": "everyFitStyles",
  "every pic/.style": "everyPicStyles"
};

const FRAME_STYLE_BUCKET_BY_APPEND_KEY: Record<string, FrameStyleListBucketKey> = {
  "every path/.append style": "everyPathStyles",
  "every node/.append style": "everyNodeStyles",
  "every text node part/.append style": "everyTextNodePartStyles",
  "every fit/.append style": "everyFitStyles",
  "every pic/.append style": "everyPicStyles"
};

const LEGACY_TIKZSTYLE_BUCKET_BY_NAME: Record<string, FrameStyleListBucketKey> = {
  "every path": "everyPathStyles",
  "every node": "everyNodeStyles",
  "every text node part": "everyTextNodePartStyles",
  "every fit": "everyFitStyles",
  "every pic": "everyPicStyles"
};

const INHERITED_NODE_LAYOUT_KEYS = new Set([
  "inner sep",
  "inner xsep",
  "inner ysep",
  "outer sep",
  "outer xsep",
  "outer ysep",
  "minimum width",
  "minimum height",
  "minimum size"
]);

type TreeMetaBuckets = {
  treeEveryChildStyles: ProvenanceOptionList[];
  treeEveryChildNodeStyles: ProvenanceOptionList[];
  treeLevelStyleTemplateLayers: ProvenanceOptionList[];
  treeLevelStyleLayers: Array<{ level: number; layers: ProvenanceOptionList[] }>;
};

const TREE_STYLE_BUCKET_BY_STYLE_KEY: Record<string, keyof Omit<TreeMetaBuckets, "treeLevelStyleLayers">> = {
  "every child/.style": "treeEveryChildStyles",
  "every child node/.style": "treeEveryChildNodeStyles",
  "level/.style": "treeLevelStyleTemplateLayers"
};

const TREE_STYLE_BUCKET_BY_APPEND_KEY: Record<string, keyof Omit<TreeMetaBuckets, "treeLevelStyleLayers">> = {
  "every child/.append style": "treeEveryChildStyles",
  "every child node/.append style": "treeEveryChildNodeStyles",
  "level/.append style": "treeLevelStyleTemplateLayers"
};

function cloneFrameStyleBuckets(base: FrameStyleBuckets): FrameStyleBuckets {
  const buckets: FrameStyleBuckets = {
    everyPathStyles: [], everyNodeStyles: [], everyTextNodePartStyles: [], everyFitStyles: [], everyPicStyles: [],
    everyShapeNodeStyles: new Map(base.everyShapeNodeStyles)
  };
  for (const key of FRAME_STYLE_LIST_BUCKET_KEYS) {
    buckets[key] = [...base[key]];
  }
  return buckets;
}

function assignFrameStyleBuckets(target: FrameStyleBuckets, source: FrameStyleBuckets): void {
  for (const key of FRAME_STYLE_LIST_BUCKET_KEYS) {
    target[key] = source[key];
  }
  target.everyShapeNodeStyles = source.everyShapeNodeStyles;
}

function parseEveryShapeNodeStyleOptionKey(
  key: string,
  operation: ".style" | ".append style"
): string | null {
  const prefix = "every ";
  const suffix = ` node/${operation}`;
  if (!key.startsWith(prefix) || !key.endsWith(suffix)) {
    return null;
  }
  return normalizeEveryShapeNodeStyleName(key.slice(prefix.length, -suffix.length));
}

function parseLegacyEveryShapeNodeStyleName(styleName: string): string | null {
  const match = styleName.match(/^every\s+(.+?)\s+node$/i);
  return match ? normalizeEveryShapeNodeStyleName(match[1] ?? "") : null;
}

export function resolveFrameMeta(
  base: {
    namePrefix: string;
    nameSuffix: string;
    nodeLayerMode: "front" | "behind";
    onGrid: boolean;
    nodeDistance: NodeDistanceSpec;
    nodeQuotesMode: NodeQuotesMode;
    labelPosition: string;
    pinPosition: string;
    labelDistancePt: number;
    pinDistancePt: number;
    pinEdgeRaw: string | null;
    transformShape: boolean;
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
    treeDeferredGrowthFunction: boolean;
    treeDeferredEdgeFromParentPath: boolean;
    treeDeferredEdgeFromParentMacro: boolean;
  } & FrameStyleBuckets &
    TreeMetaBuckets,
  optionLists: OptionListAst[],
  sourceRef: StyleSourceRef
): {
  namePrefix: string;
  nameSuffix: string;
  nodeLayerMode: "front" | "behind";
  onGrid: boolean;
  nodeDistance: NodeDistanceSpec;
  nodeQuotesMode: NodeQuotesMode;
  labelPosition: string;
  pinPosition: string;
  labelDistancePt: number;
  pinDistancePt: number;
  pinEdgeRaw: string | null;
  transformShape: boolean;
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
  treeDeferredGrowthFunction: boolean;
  treeDeferredEdgeFromParentPath: boolean;
  treeDeferredEdgeFromParentMacro: boolean;
} & FrameStyleBuckets &
  TreeMetaBuckets {
  let namePrefix = base.namePrefix;
  let nameSuffix = base.nameSuffix;
  let nodeLayerMode = base.nodeLayerMode;
  let onGrid = base.onGrid;
  let nodeDistance = base.nodeDistance;
  let nodeQuotesMode = base.nodeQuotesMode;
  let labelPosition = base.labelPosition;
  let pinPosition = base.pinPosition;
  let labelDistancePt = base.labelDistancePt;
  let pinDistancePt = base.pinDistancePt;
  let pinEdgeRaw = base.pinEdgeRaw;
  let transformShape = base.transformShape;
  let treeLevel = base.treeLevel;
  let treeLevelDistancePt = base.treeLevelDistancePt;
  let treeSiblingDistancePt = base.treeSiblingDistancePt;
  let treeCurrentLevelSiblingDistancePt = base.treeCurrentLevelSiblingDistancePt;
  let treeGrowDirectionDegrees = base.treeGrowDirectionDegrees;
  let treeGrowReverse = base.treeGrowReverse;
  let treeGrowthParentAnchor = base.treeGrowthParentAnchor;
  let treeParentAnchor = base.treeParentAnchor;
  let treeChildAnchor = base.treeChildAnchor;
  let treeMissing = base.treeMissing;
  let treeDeferredGrowthFunction = base.treeDeferredGrowthFunction;
  let treeDeferredEdgeFromParentPath = base.treeDeferredEdgeFromParentPath;
  let treeDeferredEdgeFromParentMacro = base.treeDeferredEdgeFromParentMacro;

  const styleBuckets = cloneFrameStyleBuckets(base);
  const treeBuckets: TreeMetaBuckets = {
    treeEveryChildStyles: [...base.treeEveryChildStyles],
    treeEveryChildNodeStyles: [...base.treeEveryChildNodeStyles],
    treeLevelStyleTemplateLayers: [...base.treeLevelStyleTemplateLayers],
    treeLevelStyleLayers: base.treeLevelStyleLayers.map((entry) => ({
      level: entry.level,
      layers: [...entry.layers]
    }))
  };

  for (const list of optionLists) {
    for (const entry of list.entries) {
      if (entry.kind === "flag") {
        if (entry.key === "behind path") {
          nodeLayerMode = "behind";
        } else if (entry.key === "in front of path") {
          nodeLayerMode = "front";
        } else if (entry.key === "on grid") {
          onGrid = true;
        } else if (entry.key === "quotes mean pin") {
          nodeQuotesMode = "pin";
        } else if (entry.key === "quotes mean label") {
          nodeQuotesMode = "label";
        } else if (entry.key === "transform shape") {
          transformShape = true;
        } else if (entry.key === "missing") {
          treeMissing = true;
        } else if (entry.key === "grow'") {
          treeGrowReverse = true;
          treeCurrentLevelSiblingDistancePt = 0;
        } else if (entry.key === "growth function") {
          treeDeferredGrowthFunction = true;
        } else if (entry.key === "edge from parent path") {
          treeDeferredEdgeFromParentPath = true;
        } else if (entry.key === "edge from parent macro") {
          treeDeferredEdgeFromParentMacro = true;
        }
        continue;
      }

      if (entry.kind !== "kv") {
        continue;
      }

      if (entry.key === "name prefix") {
        namePrefix = stripWrappingBraces(entry.valueRaw);
        continue;
      }
      if (entry.key === "name suffix") {
        nameSuffix = stripWrappingBraces(entry.valueRaw);
        continue;
      }

      if (entry.key === "behind path") {
        const parsed = parseBoolish(entry.valueRaw);
        if (parsed != null) {
          nodeLayerMode = parsed ? "behind" : "front";
        }
        continue;
      }

      if (entry.key === "in front of path") {
        const parsed = parseBoolish(entry.valueRaw);
        if (parsed != null) {
          nodeLayerMode = parsed ? "front" : "behind";
        }
        continue;
      }

      if (entry.key === "on grid") {
        const parsed = parseBoolish(entry.valueRaw);
        if (parsed != null) {
          onGrid = parsed;
        }
        continue;
      }

      if (entry.key === "node distance") {
        const parsed = parseNodeDistance(entry.valueRaw);
        if (parsed) {
          nodeDistance = parsed;
        }
        continue;
      }

      if (entry.key === "label position") {
        const normalized = normalizeLabelPinPosition(entry.valueRaw);
        if (normalized.length > 0) {
          labelPosition = normalized;
        }
        continue;
      }

      if (entry.key === "pin position") {
        const normalized = normalizeLabelPinPosition(entry.valueRaw);
        if (normalized.length > 0) {
          pinPosition = normalized;
        }
        continue;
      }

      if (entry.key === "label distance") {
        const parsed = parseLength(entry.valueRaw, "pt");
        if (parsed != null && Number.isFinite(parsed)) {
          labelDistancePt = parsed;
        }
        continue;
      }

      if (entry.key === "pin distance") {
        const parsed = parseLength(entry.valueRaw, "pt");
        if (parsed != null && Number.isFinite(parsed)) {
          pinDistancePt = parsed;
        }
        continue;
      }

      if (entry.key === "pin edge") {
        pinEdgeRaw = entry.valueRaw;
        continue;
      }

      if (entry.key === "quotes mean pin") {
        const parsed = parseBoolish(entry.valueRaw);
        if (parsed == null || parsed) {
          nodeQuotesMode = "pin";
        } else {
          nodeQuotesMode = "label";
        }
        continue;
      }

      if (entry.key === "quotes mean label") {
        const parsed = parseBoolish(entry.valueRaw);
        if (parsed == null || parsed) {
          nodeQuotesMode = "label";
        } else {
          nodeQuotesMode = "pin";
        }
        continue;
      }

      if (entry.key === "transform shape") {
        const parsed = parseBoolish(entry.valueRaw);
        if (parsed != null) {
          transformShape = parsed;
        }
        continue;
      }

      if (entry.key === "nodes") {
        const parsedLayer = parseProvenanceStyleLayer(entry, sourceRef);
        if (parsedLayer) {
          styleBuckets.everyNodeStyles = [...styleBuckets.everyNodeStyles, parsedLayer];
        }
        continue;
      }

      if (INHERITED_NODE_LAYOUT_KEYS.has(entry.key)) {
        styleBuckets.everyNodeStyles = [
          ...styleBuckets.everyNodeStyles,
          parseProvenanceSingleOptionLayer(entry, sourceRef)
        ];
        continue;
      }

      if (entry.key === "level distance") {
        const parsed = parseLength(entry.valueRaw, "pt");
        if (parsed != null && Number.isFinite(parsed)) {
          treeLevelDistancePt = parsed;
        }
        continue;
      }

      if (entry.key === "sibling distance") {
        const parsed = parseLength(entry.valueRaw, "pt");
        if (parsed != null && Number.isFinite(parsed)) {
          treeSiblingDistancePt = parsed;
          treeCurrentLevelSiblingDistancePt = null;
        }
        continue;
      }

      if (entry.key === "grow") {
        const parsed = parseTreeGrowDirection(entry.valueRaw);
        if (parsed != null) {
          treeGrowDirectionDegrees = parsed;
        }
        treeCurrentLevelSiblingDistancePt = 0;
        continue;
      }

      if (entry.key === "grow'") {
        const parsed = parseTreeGrowDirection(entry.valueRaw);
        if (parsed != null) {
          treeGrowDirectionDegrees = parsed;
        }
        treeGrowReverse = true;
        treeCurrentLevelSiblingDistancePt = 0;
        continue;
      }

      if (entry.key === "growth parent anchor") {
        const normalized = normalizeTreeAnchor(entry.valueRaw);
        if (normalized.length > 0) {
          treeGrowthParentAnchor = normalized;
        }
        continue;
      }

      if (entry.key === "parent anchor") {
        const normalized = normalizeTreeAnchor(entry.valueRaw);
        if (normalized.length > 0) {
          treeParentAnchor = normalized;
        }
        continue;
      }

      if (entry.key === "child anchor") {
        const normalized = normalizeTreeAnchor(entry.valueRaw);
        if (normalized.length > 0) {
          treeChildAnchor = normalized;
        }
        continue;
      }

      if (entry.key === "missing") {
        const parsed = parseBoolish(entry.valueRaw);
        if (parsed != null) {
          treeMissing = parsed;
        }
        continue;
      }

      if (entry.key === "level") {
        const parsed = parseTreeLevel(entry.valueRaw);
        if (parsed != null) {
          treeLevel = parsed;
        }
        continue;
      }

      if (entry.key === "growth function") {
        const parsed = parseBoolish(entry.valueRaw);
        treeDeferredGrowthFunction = parsed ?? true;
        continue;
      }

      if (entry.key === "edge from parent path") {
        const parsed = parseBoolish(entry.valueRaw);
        treeDeferredEdgeFromParentPath = parsed ?? true;
        continue;
      }

      if (entry.key === "edge from parent macro") {
        const parsed = parseBoolish(entry.valueRaw);
        treeDeferredEdgeFromParentMacro = parsed ?? true;
        continue;
      }

      const replaceBucket = FRAME_STYLE_BUCKET_BY_STYLE_KEY[entry.key];
      if (replaceBucket) {
        const parsedLayer = parseProvenanceStyleLayer(entry, sourceRef);
        if (parsedLayer) {
          styleBuckets[replaceBucket] = [parsedLayer];
        } else if (replaceBucket === "everyPathStyles" && normalizeOptionValue(entry.valueRaw).length === 0) {
          styleBuckets.everyPathStyles = [];
        }
        continue;
      }

      const replaceShapeStyle = parseEveryShapeNodeStyleOptionKey(entry.key, ".style");
      if (replaceShapeStyle) {
        const parsedLayer = parseProvenanceStyleLayer(entry, sourceRef);
        if (parsedLayer) {
          styleBuckets.everyShapeNodeStyles.set(replaceShapeStyle, [parsedLayer]);
        }
        continue;
      }

      const treeReplaceBucket = TREE_STYLE_BUCKET_BY_STYLE_KEY[entry.key];
      if (treeReplaceBucket) {
        const parsedLayer = parseProvenanceStyleLayer(entry, sourceRef);
        if (parsedLayer) {
          treeBuckets[treeReplaceBucket] = [parsedLayer];
        }
        continue;
      }

      const parsedLevelStyle = parseTreeLevelStyleKey(entry.key);
      if (parsedLevelStyle) {
        const parsedLayer = parseProvenanceStyleLayer(entry, sourceRef);
        if (parsedLayer) {
          treeBuckets.treeLevelStyleLayers = updateTreeLevelStyleLayers(
            treeBuckets.treeLevelStyleLayers,
            parsedLevelStyle.level,
            parsedLayer,
            parsedLevelStyle.append
          );
        }
        continue;
      }

      const appendBucket = FRAME_STYLE_BUCKET_BY_APPEND_KEY[entry.key];
      if (appendBucket) {
        const parsedLayer = parseProvenanceStyleLayer(entry, sourceRef);
        if (parsedLayer) {
          styleBuckets[appendBucket] = [...styleBuckets[appendBucket], parsedLayer];
        }
        continue;
      }

      if (entry.key === "every path/.prefix style") {
        const parsedLayer = parseProvenanceStyleLayer(entry, sourceRef);
        if (parsedLayer) {
          styleBuckets.everyPathStyles = [parsedLayer, ...styleBuckets.everyPathStyles];
        }
        continue;
      }

      const appendShapeStyle = parseEveryShapeNodeStyleOptionKey(entry.key, ".append style");
      if (appendShapeStyle) {
        const parsedLayer = parseProvenanceStyleLayer(entry, sourceRef);
        if (parsedLayer) {
          const existing = styleBuckets.everyShapeNodeStyles.get(appendShapeStyle) ?? [];
          styleBuckets.everyShapeNodeStyles.set(appendShapeStyle, [...existing, parsedLayer]);
        }
        continue;
      }

      const treeAppendBucket = TREE_STYLE_BUCKET_BY_APPEND_KEY[entry.key];
      if (treeAppendBucket) {
        const parsedLayer = parseProvenanceStyleLayer(entry, sourceRef);
        if (parsedLayer) {
          treeBuckets[treeAppendBucket] = [...treeBuckets[treeAppendBucket], parsedLayer];
        }
      }
    }
  }

  return {
    namePrefix,
    nameSuffix,
    nodeLayerMode,
    onGrid,
    nodeDistance,
    nodeQuotesMode,
    labelPosition,
    pinPosition,
    labelDistancePt,
    pinDistancePt,
    pinEdgeRaw,
    transformShape,
    treeLevel,
    treeLevelDistancePt,
    treeSiblingDistancePt,
    treeCurrentLevelSiblingDistancePt,
    treeGrowDirectionDegrees,
    treeGrowReverse,
    treeGrowthParentAnchor,
    treeParentAnchor,
    treeChildAnchor,
    treeMissing,
    treeDeferredGrowthFunction,
    treeDeferredEdgeFromParentPath,
    treeDeferredEdgeFromParentMacro,
    ...styleBuckets,
    ...treeBuckets
  };
}

function parseTreeGrowDirection(raw: string): number | null {
  const normalized = stripWrappingBraces(raw).trim().toLowerCase();
  if (normalized.length === 0) {
    return null;
  }

  const canonical = normalized.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  const compact = canonical.replace(/\s+/g, "");

  switch (canonical) {
    case "right":
    case "east":
      return 0;
    case "up":
    case "north":
      return 90;
    case "left":
    case "west":
      return 180;
    case "down":
    case "south":
      return -90;
    case "north east":
      return 45;
    case "north west":
      return 135;
    case "south east":
      return -45;
    case "south west":
      return -135;
    default:
      break;
  }

  switch (compact) {
    case "northeast":
      return 45;
    case "northwest":
      return 135;
    case "southeast":
      return -45;
    case "southwest":
      return -135;
    default:
      break;
  }

  const parsed = Number(canonical);
  if (Number.isFinite(parsed)) {
    return parsed;
  }
  return null;
}

function parseTreeLevel(raw: string): number | null {
  const normalized = stripWrappingBraces(raw).trim();
  if (normalized.length === 0) {
    return null;
  }
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return Math.max(0, Math.trunc(parsed));
}

function normalizeTreeAnchor(raw: string): string {
  return stripWrappingBraces(raw).trim().toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ");
}

function parseTreeLevelStyleKey(key: string): { level: number; append: boolean } | null {
  const match = key.match(/^level\s+(\d+)\s*\/\.(style|append style)$/);
  if (!match) {
    return null;
  }

  const parsedLevel = Number(match[1]);
  if (!Number.isFinite(parsedLevel)) {
    return null;
  }

  return {
    level: Math.max(0, Math.trunc(parsedLevel)),
    append: match[2] === "append style"
  };
}

function updateTreeLevelStyleLayers(
  layers: Array<{ level: number; layers: ProvenanceOptionList[] }>,
  level: number,
  layer: ProvenanceOptionList,
  append: boolean
): Array<{ level: number; layers: ProvenanceOptionList[] }> {
  const next = layers.map((entry) => ({
    level: entry.level,
    layers: [...entry.layers]
  }));
  const index = next.findIndex((entry) => entry.level === level);
  if (index < 0) {
    next.push({ level, layers: [layer] });
    next.sort((left, right) => left.level - right.level);
    return next;
  }

  if (append) {
    next[index] = {
      level,
      layers: [...requireArrayValue(next, index).layers, layer]
    };
  } else {
    next[index] = {
      level,
      layers: [layer]
    };
  }

  return next;
}

function parseProvenanceStyleLayer(
  entry: Extract<OptionListAst["entries"][number], { kind: "kv" }>,
  sourceRef: StyleSourceRef
): ProvenanceOptionList | null {
  const valueOffset = resolveOptionValueStartOffset(entry);
  const parsed = parseStyleValueAsOptionList(entry.valueRaw, valueOffset);
  if (!parsed) {
    return null;
  }
  return {
    options: parsed,
    sourceRef: {
      sourceId: sourceRef.sourceId,
      sourceSpan: entry.span,
      sourceKind: sourceRef.sourceKind,
      label: entry.key
    }
  };
}

function parseProvenanceSingleOptionLayer(
  entry: Extract<OptionListAst["entries"][number], { kind: "kv" }>,
  sourceRef: StyleSourceRef
): ProvenanceOptionList {
  return {
    options: {
      span: entry.span,
      raw: `[${entry.raw}]`,
      entries: [entry]
    },
    sourceRef: {
      sourceId: sourceRef.sourceId,
      sourceSpan: entry.span,
      sourceKind: sourceRef.sourceKind,
      label: entry.key
    }
  };
}

function resolveOptionValueStartOffset(entry: Extract<OptionListAst["entries"][number], { kind: "kv" }>): number {
  if (entry.valueSpan) {
    return entry.valueSpan.from;
  }
  return entry.span.from;
}

function parseBoolish(raw: string): boolean | null {
  return parseBooleanishNormalized(raw);
}

function normalizeLabelPinPosition(raw: string): string {
  return stripWrappingBraces(raw).trim().toLowerCase().replace(/\s+/g, " ");
}

/** Local replay state stays out of serializable scene snapshots. */
const geometryCheckpoints = new WeakMap<EvaluateTikzResult, ReadonlyMap<number, SemanticContextSnapshot>>();
export function rememberGeometryCheckpoints(result: EvaluateTikzResult, checkpoints: ReadonlyMap<number, SemanticContextSnapshot>): void {
  geometryCheckpoints.set(result, checkpoints);
}
export function getGeometryCheckpoints(result: EvaluateTikzResult): ReadonlyMap<number, SemanticContextSnapshot> | undefined {
  return geometryCheckpoints.get(result);
}

function splitScopeSteps(
  body: readonly Statement[],
  steps: WeakMap<Statement, "enter" | "leave">,
  attribution: WeakMap<Statement, ForeachStatementAttribution>,
  sourceMaps: WeakMap<Statement, ExpansionSourceMap>
): Statement[] {
  return body.flatMap(statement => {
    // Expansion finalization owns the entire attributed subtree.
    const origin = attribution.get(statement);
    if (statement.kind !== "Scope" || (origin && (origin.foreachStack.length > 0 || origin.sourceId !== statement.id)) || sourceMaps.has(statement)) return [statement];
    const enter = { ...statement };
    const leave = { ...statement, id: `${statement.id}:leave`, body: [] };
    delete leave.options;
    steps.set(enter, "enter");
    steps.set(leave, "leave");
    return [enter, ...splitScopeSteps(statement.body, steps, attribution, sourceMaps), leave];
  });
}
