import { GraphicsNoticeToast } from "./GraphicsNoticeToast";
import {
  useEffect,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject
} from "react";
import { CanvasValueEditor } from "./CanvasValueEditor";
import { CanvasSourceLens } from "./CanvasSourceLens";
import { ContextOutlineTag } from "./CanvasContextOutlineTag";
import type { AppMenuCommandId } from "../../app-menu";
import type { CanvasContextMenuDefinition } from "../../context-menu";
import type { EditorPlatform } from "../../platform/types";
import type { CanvasTransform, ToolMode } from "../../store/types";
import type { ResizeRole } from "@tikz-editor/core/edit/actions";
import type { EditHandle } from "@tikz-editor/core/semantic/types";
import { svgModelDefs, type SvgDiffHints, type SvgRenderModel } from "@tikz-editor/core/svg/index";
import type { SnapLine } from "@tikz-editor/core/edit/snapping";
import { CanvasSVGLayer } from "./CanvasSVGLayer";
import {
  CurveControlOverlay,
  HandleOverlay,
  HitRegionLayer,
  NodeAnchorOverlay,
  NodePositionLinkOverlay,
  SelectionDragLayer,
  SelectionOverlay,
  SnapOverlay,
  ToolPreviewOverlay,
  type ToolPreview
} from "./overlays";
import { deckStepStripItems } from "./deck-step-strip";
import type {
  AdornmentConnectorDisplay,
  AdornmentHighlightBox,
  CanvasContextMenuState,
  CanvasSnapshot,
  DragTooltipState,
  HandleDisplay,
  MagnifierState,
  NodeAnchorOverlayState,
  NodePositionLinkDisplay,
  SelectionBoxDisplay,
  TextSelectionOverlay,
  TextSelectionOverlayBox
} from "./types";
import type { SvgBounds, WorldPoint } from "../coords/types";
import { fmt, worldToSvgY, type RulerTick, type VisibleRanges } from "./geometry";
import { StepTags } from "./StepTags";
import type { StepTag } from "./step-tags";
import { CanvasContextMenu } from "../CanvasContextMenu";
import { RenderedTooltip } from "../RenderedTooltip";
import type { CommandBindings, CommandOrigin } from "../editor-command-runtime";
import type { GridLines } from "./useCanvasGuidesAndRulers";
import type { GuideOrientation } from "./types";
import type { HitRegion } from "./hit-regions";
import type { CurveControlLine } from "./curve-controls";
import { CanvasTextEditPopup, type CanvasTextEditViewModel } from "./CanvasTextEditPopup";
import css from "./CanvasPanel.module.css";
import type { BeamerLinkDestination, BeamerLinkRegion } from "@tikz-editor/core/beamer";

const MAGNIFIER_DIAMETER_PX = 300;
const GHOST_SLOT_TITLES = { index: "Add a root index", sup: "Add a superscript", sub: "Add a subscript", label: "Add a label" } as const;
const MAGNIFIER_SCALE = 2.25;
const TEXT_CARET_BLINK_PERIOD_MS = 1000;
const TEXT_CARET_BLINK_VISIBLE_MS = TEXT_CARET_BLINK_PERIOD_MS / 2;
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

type CanvasPanelViewProps = {
  beamerLinks: readonly BeamerLinkRegion[];
  onBeamerLinkActivate: (destination: BeamerLinkDestination) => void;
  prefersNonBlinkingTextInsertionIndicator: boolean;
  showRulers: boolean;
  viewportSize: { width: number; height: number };
  topRulerRef: RefObject<SVGSVGElement | null>;
  leftRulerRef: RefObject<SVGSVGElement | null>;
  onTopRulerPointerDown: (event: ReactPointerEvent<SVGSVGElement>) => void;
  onLeftRulerPointerDown: (event: ReactPointerEvent<SVGSVGElement>) => void;
  onCanvasContextMenu: (event: ReactMouseEvent<SVGElement | HTMLDivElement>) => void;
  rulers: { topTicks: RulerTick[]; leftTicks: RulerTick[] };
  LEFT_RULER_DRAG_SOURCE_WIDTH_PX: number;
  toolMode: ToolMode;
  viewportRef: RefObject<HTMLDivElement | null>;
  onViewportKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
  onViewportCopy: (event: ReactClipboardEvent<HTMLDivElement>) => void;
  onViewportCut: (event: ReactClipboardEvent<HTMLDivElement>) => void;
  onViewportPaste: (event: ReactClipboardEvent<HTMLDivElement>) => void;
  onViewportDragOver: (event: ReactDragEvent<HTMLDivElement>) => void;
  onViewportDrop: (event: ReactDragEvent<HTMLDivElement>) => void;
  onBackgroundClick: (event: ReactMouseEvent<HTMLDivElement | SVGSVGElement>) => void;
  onViewportPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onViewportPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => void;
  svgResult: CanvasSnapshot["svg"];
  noActiveFigure: boolean;
  /** The zoom the stage is laid out at (useSettledScale). */
  layoutScale: number;
  /** The world stage, which gestures transform directly (useLiveCanvasTransform). */
  stageRef: RefObject<HTMLDivElement | null>;
  assistantLockReason: string | null;
  snapshot: CanvasSnapshot;
  svgModel: SvgRenderModel | null;
  svgLayerHostRef: RefObject<HTMLDivElement | null>;
  canvasTransform: CanvasTransform;
  showTransparencyGrid: boolean;
  showDocumentBounds: boolean;
  svgDiffHints: SvgDiffHints | undefined;
  forceSvgReplaceAll: boolean;
  onSvgPatchFallback: (reason: "replaceDefs" | "replaceAll" | "patch-failure") => void;
  repeatPreviewModel: SvgRenderModel | null;
  interactionSvgRef: RefObject<SVGSVGElement | null>;
  onInteractionPointerDown: (event: ReactPointerEvent<SVGSVGElement>) => void;
  onInteractionPointerUp: (event: ReactPointerEvent<SVGSVGElement>) => void;
  onInteractionLostPointerCapture: (event: ReactPointerEvent<SVGSVGElement>) => void;
  onInteractionPointerMove: (event: ReactPointerEvent<SVGSVGElement>) => void;
  onInteractionPointerEnter: (event: ReactPointerEvent<SVGSVGElement>) => void;
  onInteractionPointerLeave: (event: ReactPointerEvent<SVGSVGElement>) => void;
  gridLines: GridLines | null;
  gridMinorStrokeWidth: number;
  gridMajorStrokeWidth: number;
  gridAxisStrokeWidth: number;
  visibleRanges: VisibleRanges | null;
  showGuides: boolean;
  renderedGuides: { vertical: number[]; horizontal: number[] };
  guideStrokeWidth: number;
  guideHitStrokeWidth: number;
  onGuidePointerDown: (event: ReactPointerEvent<SVGLineElement>, orientation: GuideOrientation, value: number) => void;
  snapLines: readonly SnapLine[];
  snapSourceNames: ReadonlyMap<string, string>;
  snapStrokeWidth: number;
  snapCrossSize: number;
  toolPreview: ToolPreview | null;
  handleStrokeWidth: number;
  previewArrowPoints: (x1: number, y1: number, x2: number, y2: number, size: number) => string;
  hitRegions: readonly HitRegion[];
  hoveredElementId: string | null;
  editableTextRegionKeys: ReadonlySet<string>;
  draggableSourceIds: ReadonlySet<string>;
  hitRegionCursorByTargetId?: ReadonlyMap<string, string>;
  onElementPointerDown: (event: ReactPointerEvent<SVGElement>, targetId: string, region?: HitRegion) => void;
  onElementContextMenu: (event: ReactMouseEvent<SVGElement>, sourceId: string, region?: HitRegion, handleId?: string | null) => void;
  onElementDoubleClick: (event: ReactMouseEvent<SVGElement>, targetId: string, region?: HitRegion) => void;
  onHoverChange: (id: string | null) => void;
  nodePositionLinks: readonly NodePositionLinkDisplay[];
  marqueeBounds: SvgBounds | null;
  selectionBoxes: readonly SelectionBoxDisplay[];
  /** Visible geometry for the selected build, in world coordinates. */
  deckBuildSelectionRects?: readonly { x: number; y: number; width: number; height: number }[];
  /** Step tags of the slide or picture shown: all of them, or the one the pointer rests on. */
  stepTags?: { tags: readonly StepTag[]; all: boolean; hover: boolean } | null;
  /** Selected deck object outline (object layer), in world coordinates. */
  deckResizeOverlay: ReactNode;
  /** Drawn above selection and handles, so it takes their pointer events (image crop in a figure). */
  topOverlay?: ReactNode;
  deckObjectSelectionBox: {
    objectId: string;
    kind: string;
    x: number;
    y: number;
    width: number;
    height: number;
  } | null;
  adornmentHighlightBoxes: readonly AdornmentHighlightBox[];
  selectedAdornmentConnectors: readonly AdornmentConnectorDisplay[];
  selectionStrokeWidth: number;
  textSelectionOverlay: TextSelectionOverlay | null;
  selectionDragStrokeWidth: number;
  matrixSelectionSourceIds: ReadonlySet<string>;
  curveControlLines: readonly CurveControlLine[];
  curveControlStrokeWidth: number;
  nodeAnchorOverlay: NodeAnchorOverlayState | null;
  onNodeAnchorPointerDown?: (event: ReactPointerEvent<SVGCircleElement>, targetId: string) => void;
  onNodeAnchorClick?: (event: ReactMouseEvent<SVGCircleElement>, targetId: string) => void;
  onNodeAnchorHoverChange?: (targetId: string | null) => void;
  nodePositionTargetTooltip: { content: string; anchor: { x: number; y: number } } | null;
  handleHalfSize: number;
  handleDisplays: readonly HandleDisplay[];
  onHandlePointerDown: (event: ReactPointerEvent<SVGElement>, handle: EditHandle) => void;
  onResizeHandlePointerDown: (event: ReactPointerEvent<SVGElement>, sourceId: string, role: ResizeRole, cursor: string) => void;
  onRotateHandlePointerDown: (
    event: ReactPointerEvent<SVGElement>,
    sourceId: string,
    centerWorld: WorldPoint,
    centerPivotWorld: WorldPoint,
    cursor: string
  ) => void;
  platform: EditorPlatform;
  contextMenuState: CanvasContextMenuState | null;
  commandRuntimeBindings: CommandBindings;
  contextMenuDefinition: CanvasContextMenuDefinition;
  onContextMenuClose: () => void;
  onContextMenuCommandRun: (commandId: AppMenuCommandId, origin: CommandOrigin) => void;
  dragTooltip: DragTooltipState | null;
  dragTooltipBoundary: { left: number; top: number; right: number; bottom: number } | null;
  warning: string | null;
  copyWarningToClipboard: () => void;
  onWarningBarKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
  canvasTextEdit: CanvasTextEditViewModel;
  selectionHint: string | null;
  /** Overlay-step scrubber for deck mode; null hides it. */
  deckStepper: {
    step: number;
    stepCount: number;
    onStepChange: (step: number) => void;
  } | null;
  /** "Slide N ▸ Figure M" bar while a nested figure is being edited. */
  nestedFigureBreadcrumb: {
    slideLabel: string;
    figureLabel: string;
    onExit: () => void;
  } | null;
  /** While a drawing layer is edited: its slide without it, an SVG of the page under the picture. */
  layerBackdropSvg: string | null;
  /** The theme gallery's preview of this slide under another theme, drawn over the page. */
  themePreviewUrl: string | null;
  RULER_SIZE: number;
  magnifierState: MagnifierState | null;
};

export function CanvasPanelView(props: CanvasPanelViewProps) {
  const {
    showRulers,
    viewportSize,
    topRulerRef,
    leftRulerRef,
    onTopRulerPointerDown,
    onLeftRulerPointerDown,
    onCanvasContextMenu,
    rulers,
    LEFT_RULER_DRAG_SOURCE_WIDTH_PX,
    toolMode,
    viewportRef,
    onViewportKeyDown,
    onViewportCopy,
    onViewportCut,
    onViewportPaste,
    onViewportDragOver,
    onViewportDrop,
    onBackgroundClick,
    onViewportPointerDown,
    beamerLinks,
    onBeamerLinkActivate,
    onViewportPointerUp,
    svgResult,
    noActiveFigure,
    assistantLockReason,
    snapshot,
    svgModel,
    svgLayerHostRef,
    canvasTransform,
    layoutScale,
    stageRef,
    showTransparencyGrid,
    showDocumentBounds,
    svgDiffHints,
    forceSvgReplaceAll,
    onSvgPatchFallback,
    repeatPreviewModel,
    interactionSvgRef,
    onInteractionPointerDown,
    onInteractionPointerUp,
    onInteractionLostPointerCapture,
    onInteractionPointerMove,
    onInteractionPointerEnter,
    onInteractionPointerLeave,
    gridLines,
    gridMinorStrokeWidth,
    gridMajorStrokeWidth,
    gridAxisStrokeWidth,
    visibleRanges,
    showGuides,
    renderedGuides,
    guideStrokeWidth,
    guideHitStrokeWidth,
    onGuidePointerDown,
    snapLines,
    snapSourceNames,
    snapStrokeWidth,
    snapCrossSize,
    toolPreview,
    handleStrokeWidth,
    previewArrowPoints,
    hitRegions,
    hoveredElementId,
    editableTextRegionKeys,
    draggableSourceIds,
    hitRegionCursorByTargetId,
    onElementPointerDown,
    onElementContextMenu,
    onElementDoubleClick,
    onHoverChange,
    nodePositionLinks,
    marqueeBounds,
    selectionBoxes,
    deckObjectSelectionBox,
    deckResizeOverlay,
    topOverlay,
    deckBuildSelectionRects,
    stepTags,
    adornmentHighlightBoxes,
    selectedAdornmentConnectors,
    selectionStrokeWidth,
    textSelectionOverlay,
    selectionDragStrokeWidth,
    matrixSelectionSourceIds,
    curveControlLines,
    curveControlStrokeWidth,
    nodeAnchorOverlay,
    onNodeAnchorPointerDown,
    onNodeAnchorClick,
    onNodeAnchorHoverChange,
    nodePositionTargetTooltip,
    handleHalfSize,
    handleDisplays,
    onHandlePointerDown,
    onResizeHandlePointerDown,
    onRotateHandlePointerDown,
    platform,
    contextMenuState,
    commandRuntimeBindings,
    contextMenuDefinition,
    onContextMenuClose,
    onContextMenuCommandRun,
    dragTooltip,
    dragTooltipBoundary,
    warning,
    copyWarningToClipboard,
    onWarningBarKeyDown,
    canvasTextEdit,
    selectionHint,
    deckStepper,
    nestedFigureBreadcrumb,
    layerBackdropSvg,
    themePreviewUrl,
    RULER_SIZE,
    magnifierState
  } = props;
  const pendingScale = canvasTransform.scale / layoutScale;

  const viewportCursorClass = toolMode === "magnify" ? css.viewportMagnify : toolMode === "select" ? "" : css.viewportTool;
  const interactionCursorClass = toolMode === "magnify" ? css.interactionLayerMagnify : toolMode === "select" ? "" : css.interactionLayerTool;
  const magnifierRadius = MAGNIFIER_DIAMETER_PX / 2;
  const magnifierVisible = toolMode === "magnify" && magnifierState != null && svgResult != null && viewportSize.width > 0 && viewportSize.height > 0;
  const magnifierLeft = magnifierVisible
    ? Math.max(0, Math.min(viewportSize.width - MAGNIFIER_DIAMETER_PX, magnifierState.center.x - magnifierRadius))
    : 0;
  const magnifierTop = magnifierVisible
    ? Math.max(0, Math.min(viewportSize.height - MAGNIFIER_DIAMETER_PX, magnifierState.center.y - magnifierRadius))
    : 0;
  const textEditingSession = canvasTextEdit.session;
  // Focus-surface indication only applies to scope (deck) sessions; node
  // sessions keep the canvas and popup carets blinking in unison.
  const canvasSurfaceInactive =
    textEditingSession?.isScopeSession === true && canvasTextEdit.focusSurface === "bar";
  const textCaretBlinkKey =
    textEditingSession && textEditingSession.selectionStart === textEditingSession.selectionEnd
      ? `${textEditingSession.sourceId}:${textEditingSession.selectionStart}:${textEditingSession.selectionEnd}:${textEditingSession.text}`
      : null;
  const [textCaretBlinkVisible, setTextCaretBlinkVisible] = useState(true);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const shouldBlinkTextCaret = !props.prefersNonBlinkingTextInsertionIndicator && !prefersReducedMotion;

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const query = window.matchMedia(REDUCED_MOTION_QUERY);
    const updatePreference = () => {
      setPrefersReducedMotion(query.matches);
    };
    updatePreference();
    if (typeof query.addEventListener === "function") {
      query.addEventListener("change", updatePreference);
      return () => {
        query.removeEventListener("change", updatePreference);
      };
    }
    query.addListener(updatePreference);
    return () => {
      query.removeListener(updatePreference);
    };
  }, []);

  useEffect(() => {
    setTextCaretBlinkVisible(true);
    if (!textCaretBlinkKey || !shouldBlinkTextCaret) {
      return;
    }

    let visible = true;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const scheduleNextBlink = () => {
      timeoutId = setTimeout(() => {
        visible = !visible;
        setTextCaretBlinkVisible(visible);
        scheduleNextBlink();
      }, TEXT_CARET_BLINK_VISIBLE_MS);
    };

    scheduleNextBlink();
    return () => {
      if (timeoutId != null) {
        clearTimeout(timeoutId);
      }
    };
  }, [shouldBlinkTextCaret, textCaretBlinkKey]);

  return (
    <div className={css.panel}>
      <div className={[css.canvasGrid, showRulers ? "" : css.canvasGridNoRulers].filter(Boolean).join(" ")}>
        {showRulers ? <div className={css.rulerCorner} data-select="chrome">cm</div> : null}

        {showRulers ? (
          <div className={css.topRulerSlot} data-select="chrome">
            <svg
              ref={topRulerRef}
              className={css.topRuler}
              data-testid="canvas-top-ruler"
              data-select="chrome"
              viewBox={`0 0 ${Math.max(1, viewportSize.width)} ${RULER_SIZE}`}
              preserveAspectRatio="none"
              onPointerDown={onTopRulerPointerDown}
              onContextMenu={onCanvasContextMenu}
            >
              <line x1={0} y1={RULER_SIZE - 0.5} x2={viewportSize.width} y2={RULER_SIZE - 0.5} className={css.rulerAxis} />
              {rulers.topTicks.map((tick, index) => (
                <g key={`top-${index}`} transform={`translate(${tick.viewportPos},0)`}>
                  <line
                    x1={0}
                    y1={RULER_SIZE}
                    x2={0}
                    y2={tick.major ? 5 : 11}
                    className={tick.major ? css.rulerTickMajor : css.rulerTickMinor}
                  />
                  {tick.label && (
                    <text className={css.rulerLabel} x={2} y={10}>
                      {tick.label}
                    </text>
                  )}
                </g>
              ))}
            </svg>
          </div>
        ) : null}

        {showRulers ? (
          <div className={css.leftRulerSlot} data-select="chrome">
            <svg
              ref={leftRulerRef}
              className={css.leftRuler}
              data-testid="canvas-left-ruler"
              data-select="chrome"
              viewBox={`0 0 ${RULER_SIZE} ${Math.max(1, viewportSize.height)}`}
              preserveAspectRatio="none"
              onPointerDown={onLeftRulerPointerDown}
              onContextMenu={onCanvasContextMenu}
            >
              <line x1={RULER_SIZE - 0.5} y1={0} x2={RULER_SIZE - 0.5} y2={viewportSize.height} className={css.rulerAxis} />
              {rulers.leftTicks.map((tick, index) => (
                <g key={`left-${index}`} transform={`translate(0,${tick.viewportPos})`}>
                  <line
                    x1={RULER_SIZE}
                    y1={0}
                    x2={tick.major ? 5 : 11}
                    y2={0}
                    className={tick.major ? css.rulerTickMajor : css.rulerTickMinor}
                  />
                  {tick.label && (
                    <text className={css.rulerLabel} x={1} y={-2}>
                      {tick.label}
                    </text>
                  )}
                </g>
              ))}
              <rect
                x={RULER_SIZE - LEFT_RULER_DRAG_SOURCE_WIDTH_PX}
                y={0}
                width={LEFT_RULER_DRAG_SOURCE_WIDTH_PX}
                height={Math.max(1, viewportSize.height)}
                className={css.leftRulerGuideStrip}
                fill="transparent"
              />
            </svg>
          </div>
        ) : null}

        <div
          className={[css.viewport, viewportCursorClass].filter(Boolean).join(" ")}
          ref={viewportRef}
          data-canvas-viewport="true"
          data-testid="canvas-viewport"
          tabIndex={0}
          onKeyDown={onViewportKeyDown}
          onCopy={onViewportCopy}
          onCut={onViewportCut}
          onPaste={onViewportPaste}
          onDragOver={onViewportDragOver}
          onDrop={onViewportDrop}
          onClick={onBackgroundClick}
          onPointerDown={onViewportPointerDown}
          onPointerUp={onViewportPointerUp}
          onContextMenu={(event) => {
            if (event.defaultPrevented) {
              return;
            }
            if (svgResult && event.target !== event.currentTarget) {
              return;
            }
            onCanvasContextMenu(event);
          }}
        >
          <GraphicsNoticeToast />
          {assistantLockReason ? <div className={css.lockOverlay} data-testid="canvas-lock-overlay" data-select="text">{assistantLockReason}</div> : null}
          {!svgResult ? (
            <div className={css.noSvg} data-testid="canvas-no-svg" data-select="text">
              {noActiveFigure ? "Select a figure to edit." : (snapshot.source ? "Computing…" : "No source")}
            </div>
          ) : (
            <div
              className={css.worldStage}
              data-testid="canvas-world-stage"
              data-canvas-translate-x={canvasTransform.translateX}
              data-canvas-translate-y={canvasTransform.translateY}
              data-canvas-scale={canvasTransform.scale}
              data-canvas-layout-scale={layoutScale}
              ref={stageRef}
              style={{
                width: svgResult.viewBox.width * layoutScale,
                height: svgResult.viewBox.height * layoutScale,
                // will-change follows the scale (useLiveCanvasTransform).
                transform: `translate(${canvasTransform.translateX}px, ${canvasTransform.translateY}px)${pendingScale === 1 ? "" : ` scale(${pendingScale})`}`
              }}
            >
              {layerBackdropSvg != null ? (
                <div
                  className={css.layerBackdrop}
                  data-testid="canvas-layer-backdrop"
                  dangerouslySetInnerHTML={{ __html: layerBackdropSvg }}
                />
              ) : null}
              <CanvasSVGLayer
                model={svgModel}
                {...(svgDiffHints !== undefined ? { diffHints: svgDiffHints } : {})}
                forceReplaceAll={forceSvgReplaceAll}
                overBackdrop={layerBackdropSvg != null}
                showTransparencyGrid={showTransparencyGrid}
                showDocumentBounds={showDocumentBounds}
                onFallback={onSvgPatchFallback}
                hostRef={svgLayerHostRef}
              />

              {themePreviewUrl ? (
                <img
                  className={css.themePreview}
                  data-testid="canvas-theme-preview"
                  src={themePreviewUrl}
                  alt=""
                  draggable={false}
                />
              ) : null}

              {repeatPreviewModel ? (
                <svg
                  className={css.repeatPreviewLayer}
                  data-testid="canvas-repeat-preview-layer"
                  viewBox={`${repeatPreviewModel.viewBox.x} ${repeatPreviewModel.viewBox.y} ${repeatPreviewModel.viewBox.width} ${repeatPreviewModel.viewBox.height}`}
                  aria-hidden="true"
                >
                  <defs dangerouslySetInnerHTML={{ __html: svgModelDefs(repeatPreviewModel).join("") }} />
                  <g
                    className={css.repeatPreviewContent}
                    dangerouslySetInnerHTML={{ __html: repeatPreviewModel.parts.map((part) => part.markup).join("") }}
                  />
                </svg>
              ) : null}

              <svg
                ref={interactionSvgRef}
                className={[css.interactionLayer, interactionCursorClass].filter(Boolean).join(" ")}
                data-testid="canvas-interaction-layer"
                viewBox={`${svgResult.viewBox.x} ${svgResult.viewBox.y} ${svgResult.viewBox.width} ${svgResult.viewBox.height}`}
                onClick={onBackgroundClick}
                onPointerDown={onInteractionPointerDown}
                onPointerUp={onInteractionPointerUp}
                onPointerCancel={onInteractionPointerUp}
                onLostPointerCapture={onInteractionLostPointerCapture}
                onPointerMove={onInteractionPointerMove}
                onPointerEnter={onInteractionPointerEnter}
                onPointerLeave={onInteractionPointerLeave}
                onContextMenu={onCanvasContextMenu}
              >
                {gridLines && (
                  <g className={css.gridOverlay}>
                    {gridLines.verticalMinor.map((x: number) => (
                      <line
                        key={`v-min-${x}`}
                        x1={x}
                        x2={x}
                        y1={gridLines.yMin}
                        y2={gridLines.yMax}
                        className={css.gridMinor}
                        strokeWidth={gridMinorStrokeWidth}
                      />
                    ))}
                    {gridLines.verticalMajor.map((x: number) => (
                      <line
                        key={`v-maj-${x}`}
                        x1={x}
                        x2={x}
                        y1={gridLines.yMin}
                        y2={gridLines.yMax}
                        className={css.gridMajor}
                        strokeWidth={gridMajorStrokeWidth}
                      />
                    ))}
                    {gridLines.horizontalMinor.map((y: number) => (
                      <line
                        key={`h-min-${y}`}
                        x1={visibleRanges?.worldMinX ?? svgResult.viewBox.x}
                        x2={visibleRanges?.worldMaxX ?? (svgResult.viewBox.x + svgResult.viewBox.width)}
                        y1={y}
                        y2={y}
                        className={css.gridMinor}
                        strokeWidth={gridMinorStrokeWidth}
                      />
                    ))}
                    {gridLines.horizontalMajor.map((y: number) => (
                      <line
                        key={`h-maj-${y}`}
                        x1={visibleRanges?.worldMinX ?? svgResult.viewBox.x}
                        x2={visibleRanges?.worldMaxX ?? (svgResult.viewBox.x + svgResult.viewBox.width)}
                        y1={y}
                        y2={y}
                        className={css.gridMajor}
                        strokeWidth={gridMajorStrokeWidth}
                      />
                    ))}
                    {gridLines.verticalAxisX != null && (
                      <line
                        key="v-axis-0"
                        x1={gridLines.verticalAxisX}
                        x2={gridLines.verticalAxisX}
                        y1={gridLines.yMin}
                        y2={gridLines.yMax}
                        className={css.gridAxis}
                        strokeWidth={gridAxisStrokeWidth}
                      />
                    )}
                    {gridLines.horizontalAxisY != null && (
                      <line
                        key="h-axis-0"
                        x1={visibleRanges?.worldMinX ?? svgResult.viewBox.x}
                        x2={visibleRanges?.worldMaxX ?? (svgResult.viewBox.x + svgResult.viewBox.width)}
                        y1={gridLines.horizontalAxisY}
                        y2={gridLines.horizontalAxisY}
                        className={css.gridAxis}
                        strokeWidth={gridAxisStrokeWidth}
                      />
                    )}
                  </g>
                )}

                {showGuides && (renderedGuides.vertical.length > 0 || renderedGuides.horizontal.length > 0) && (
                  <g className={css.guideOverlay}>
                    {renderedGuides.vertical.map((x: number) => (
                      <g key={`guide-v-${fmt(x)}`}>
                        <line
                          data-testid="canvas-guide-vertical"
                          x1={x}
                          x2={x}
                          y1={visibleRanges?.svgMinY ?? svgResult.viewBox.y}
                          y2={visibleRanges?.svgMaxY ?? (svgResult.viewBox.y + svgResult.viewBox.height)}
                          className={css.guideLine}
                          strokeWidth={guideStrokeWidth}
                        />
                        <line
                          x1={x}
                          x2={x}
                          y1={visibleRanges?.svgMinY ?? svgResult.viewBox.y}
                          y2={visibleRanges?.svgMaxY ?? (svgResult.viewBox.y + svgResult.viewBox.height)}
                          className={`${css.guideHitLine} ${css.guideLineVertical}`}
                          strokeWidth={guideHitStrokeWidth}
                          onPointerDown={(event) => { onGuidePointerDown(event, "vertical", x); }}
                        />
                      </g>
                    ))}
                    {renderedGuides.horizontal.map((worldY: number) => {
                      const y = worldToSvgY(worldY, svgResult.viewBox);
                      return (
                        <g key={`guide-h-${fmt(worldY)}`}>
                          <line
                            data-testid="canvas-guide-horizontal"
                            x1={visibleRanges?.worldMinX ?? svgResult.viewBox.x}
                            x2={visibleRanges?.worldMaxX ?? (svgResult.viewBox.x + svgResult.viewBox.width)}
                            y1={y}
                            y2={y}
                            className={css.guideLine}
                            strokeWidth={guideStrokeWidth}
                          />
                          <line
                            x1={visibleRanges?.worldMinX ?? svgResult.viewBox.x}
                            x2={visibleRanges?.worldMaxX ?? (svgResult.viewBox.x + svgResult.viewBox.width)}
                            y1={y}
                            y2={y}
                            className={`${css.guideHitLine} ${css.guideLineHorizontal}`}
                            strokeWidth={guideHitStrokeWidth}
                            onPointerDown={(event) => { onGuidePointerDown(event, "horizontal", worldY); }}
                          />
                        </g>
                      );
                    })}
                  </g>
                )}

                <SnapOverlay
                  snapLines={snapLines}
                  sourceNames={snapSourceNames}
                  viewBox={svgResult.viewBox}
                  scale={canvasTransform.scale}
                  snapStrokeWidth={snapStrokeWidth}
                  snapCrossSize={snapCrossSize}
                />

                <ToolPreviewOverlay
                  toolPreview={toolPreview}
                  scale={canvasTransform.scale}
                  handleStrokeWidth={handleStrokeWidth}
                  previewArrowPoints={previewArrowPoints}
                />

                <HitRegionLayer
                  hitRegions={hitRegions}
                  hoveredElementId={hoveredElementId}
                  toolMode={toolMode}
                  editableTextRegionKeys={editableTextRegionKeys}
                  draggableSourceIds={draggableSourceIds}
                  {...(hitRegionCursorByTargetId !== undefined ? { cursorByTargetId: hitRegionCursorByTargetId } : {})}
                  onElementPointerDown={onElementPointerDown}
                  onElementContextMenu={onElementContextMenu}
                  onElementDoubleClick={onElementDoubleClick}
                  onHoverChange={onHoverChange}
                />

                <g data-testid="beamer-link-overlay">
                  {beamerLinks.map((link) => (
                    <rect
                      key={`${link.label}:${link.bounds.x}:${link.bounds.y}`}
                      data-beamer-link={link.label}
                      {...link.bounds}
                      fill="transparent"
                      pointerEvents="all"
                      style={{ cursor: "pointer" }}
                      role="link"
                      tabIndex={0}
                      aria-label={link.label}
                      onPointerDown={(event) => { event.stopPropagation(); }}
                      onPointerUp={(event) => { event.stopPropagation(); }}
                      onClick={(event) => { event.preventDefault(); event.stopPropagation(); onBeamerLinkActivate(link.destination); }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          event.stopPropagation();
                          onBeamerLinkActivate(link.destination);
                        }
                      }}
                    ><title>{link.label}</title></rect>
                  ))}
                </g>

                <NodePositionLinkOverlay
                  links={nodePositionLinks}
                  viewBox={svgResult.viewBox}
                />

                <SelectionOverlay
                  marqueeBounds={marqueeBounds}
                  selectionBoxes={selectionBoxes}
                  adornmentHighlightBoxes={adornmentHighlightBoxes}
                  adornmentConnectors={selectedAdornmentConnectors}
                  selectionStrokeWidth={selectionStrokeWidth}
                />

                {deckObjectSelectionBox ? (
                  <g className={css.selectionOverlay} data-testid="deck-object-selection">
                    <rect
                      className={[css.selectionRect, css.selectionRectDashed].join(" ")}
                      x={deckObjectSelectionBox.x}
                      y={deckObjectSelectionBox.y}
                      width={Math.max(0.001, deckObjectSelectionBox.width)}
                      height={Math.max(0.001, deckObjectSelectionBox.height)}
                      strokeWidth={selectionStrokeWidth}
                      data-deck-object-id={deckObjectSelectionBox.objectId}
                      data-deck-object-kind={deckObjectSelectionBox.kind}
                    />
                  </g>
                ) : null}

                {deckResizeOverlay}

                {stepTags ? <StepTags tags={stepTags.tags} all={stepTags.all} hover={stepTags.hover} svgRef={interactionSvgRef} scale={canvasTransform.scale} /> : null}

                {deckBuildSelectionRects?.length ? (
                  <g className={css.selectionOverlay} data-testid="deck-build-selection" pointerEvents="none">
                    {deckBuildSelectionRects.map((rect, index) => <rect
                      key={`${index}:${rect.x}:${rect.y}`}
                      className={css.selectionRect}
                      x={rect.x - 1} y={rect.y - 1} width={rect.width + 2} height={rect.height + 2}
                      strokeWidth={selectionStrokeWidth}
                    />)}
                  </g>
                ) : null}

                <SelectionDragLayer
                  toolMode={toolMode}
                  selectionBoxes={selectionBoxes}
                  dragStrokeWidth={selectionDragStrokeWidth}
                  draggableSourceIds={matrixSelectionSourceIds}
                  onElementPointerDown={onElementPointerDown}
                  onElementContextMenu={onElementContextMenu}
                  onElementDoubleClick={onElementDoubleClick}
                />

                <CurveControlOverlay
                  lines={curveControlLines}
                  viewBox={svgResult.viewBox}
                  strokeWidth={curveControlStrokeWidth}
                />

                <NodeAnchorOverlay
                  anchorOverlay={nodeAnchorOverlay}
                  viewBox={svgResult.viewBox}
                  strokeWidth={handleStrokeWidth}
                  radius={handleHalfSize}
                  {...(onNodeAnchorPointerDown ? { onAnchorPointerDown: (event, anchor) => {
                          if (anchor.nodeSourceId) {
                            onNodeAnchorPointerDown(event, anchor.nodeSourceId);
                          }
                        } } : {})}
                  {...(onNodeAnchorClick ? { onAnchorClick: (event, anchor) => {
                          if (anchor.nodeSourceId) {
                            onNodeAnchorClick(event, anchor.nodeSourceId);
                          }
                        } } : {})}
                  {...(onNodeAnchorHoverChange ? { onAnchorHoverChange: (anchor) => { onNodeAnchorHoverChange(anchor?.nodeSourceId ?? null); } } : {})}
                />

                {toolMode === "select" && (
                  <HandleOverlay
                    handleDisplays={handleDisplays}
                    handleHalfSize={handleHalfSize}
                    handleStrokeWidth={handleStrokeWidth}
                    onHandlePointerDown={onHandlePointerDown}
                    onElementPointerDown={onElementPointerDown}
                    onElementContextMenu={onElementContextMenu}
                    onResizeHandlePointerDown={onResizeHandlePointerDown}
                    onRotateHandlePointerDown={onRotateHandlePointerDown}
                  />
                )}
                {topOverlay}
              </svg>
            </div>
          )}

          {canvasTextEdit.contextOutlines.map((outline) => (
            <div
              key={`${outline.role}:${outline.left}:${outline.top}:${outline.width}:${outline.height}`}
              className={outline.role === "focus" ? css.contextOutlineFocus : css.contextOutlineParent}
              aria-hidden={outline.role === "focus" && (outline.values || outline.tag) ? undefined : true}
              data-testid={`canvas-context-outline-${outline.role}`}
              style={{ left: outline.left, top: outline.top, width: outline.width, height: outline.height }}
            >
              {outline.role === "focus" && (outline.values || outline.tag) ? (
                <ContextOutlineTag
                  outline={outline}
                  onPick={(id) => { canvasTextEdit.onConstructMenu(outline, id); }}
                />
              ) : null}
            </div>
          ))}

          {canvasTextEdit.valueEditor ? (
            <CanvasValueEditor key={canvasTextEdit.valueEditor.key} model={canvasTextEdit.valueEditor} />
          ) : null}

          {canvasTextEdit.recoveryGhosts.map((ghost) => (
            <span
              key={`${ghost.at}:${ghost.text}:${ghost.left}`}
              className={css.recoveryGhost}
              style={{ left: ghost.left, top: ghost.top, height: ghost.height, fontSize: ghost.height * 0.8, lineHeight: `${ghost.height}px` }}
              data-testid="canvas-recovery-ghost"
              aria-hidden="true"
            >
              {ghost.glyph}
            </span>
          ))}

          {canvasTextEdit.recoveryFix ? (
            <button
              type="button"
              className={css.recoveryFix}
              style={{ left: canvasTextEdit.recoveryFix.left, top: canvasTextEdit.recoveryFix.top }}
              data-testid="canvas-recovery-fix"
              onPointerDown={(event) => { event.stopPropagation(); event.preventDefault(); }}
              onClick={canvasTextEdit.recoveryFix.onApply}
            >
              {canvasTextEdit.recoveryFix.label}
            </button>
          ) : null}

          {canvasTextEdit.slotPlaceholders.map((box) => (
            <span
              key={box.key}
              className={css.slotPlaceholder}
              style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
              data-testid="canvas-slot-placeholder"
              aria-hidden="true"
            />
          ))}

          {canvasTextEdit.ghostSlots.map((box) => (
            <span
              key={box.key}
              className={css.ghostSlot}
              style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
              data-testid="canvas-ghost-slot"
              data-ghost-kind={box.kind}
              title={GHOST_SLOT_TITLES[box.kind]}
              onPointerDown={(event) => {
                event.stopPropagation();
                event.preventDefault();
                box.onCreate();
              }}
            />
          ))}

          {canvasTextEdit.revealedCodes.map((chip) => (
            <button
              key={chip.key}
              type="button"
              className={chip.selected ? `${css.revealedCode} ${css.revealedCodeSelected}` : css.revealedCode}
              style={{ left: chip.left, top: chip.top, height: chip.height, fontSize: chip.height * 0.72 }}
              data-testid="canvas-revealed-code"
              onPointerDown={(event) => {
                event.stopPropagation();
                event.preventDefault();
                chip.onSelect();
              }}
            >
              {chip.label}
            </button>
          ))}

          {canvasTextEdit.hoverSource ? (
            <div
              className={css.hoverSource}
              style={{ left: canvasTextEdit.hoverSource.left, top: canvasTextEdit.hoverSource.top }}
              data-testid="canvas-hover-source"
              role="tooltip"
            >
              {canvasTextEdit.hoverSource.text}
            </div>
          ) : null}

          {canvasTextEdit.pendingCloser ? (
            <div
              className={css.pendingCloserHint}
              style={{ left: canvasTextEdit.pendingCloser.left, top: canvasTextEdit.pendingCloser.top }}
              data-testid="canvas-pending-closer-hint"
              aria-hidden="true"
            >
              <kbd>tab</kbd>
              <code>{canvasTextEdit.pendingCloser.closer}</code>
            </div>
          ) : null}

          {canvasTextEdit.sourceLens ? (
            <CanvasSourceLens key={canvasTextEdit.sourceLens.key} model={canvasTextEdit.sourceLens} />
          ) : null}

          {canvasTextEdit.commandChip ? (
            <div
              className={css.commandChip}
              style={{ left: canvasTextEdit.commandChip.left, top: canvasTextEdit.commandChip.top }}
              data-testid="canvas-command-chip"
              aria-live="polite"
            >
              <div className={css.commandChipName}>
                <span>\{canvasTextEdit.commandChip.name}</span>
                <span className={css.commandChipGhost}>{canvasTextEdit.commandChip.ghost}</span>
              </div>
              {canvasTextEdit.commandChip.candidates.length > 0 ? (
                <ul className={css.commandChipList} role="listbox" aria-label="Command completions">
                  {canvasTextEdit.commandChip.candidates.map((candidate, index) => (
                    <li
                      key={candidate.name}
                      role="option"
                      aria-selected={candidate.selected}
                      className={candidate.selected ? css.commandChipOptionSelected : css.commandChipOption}
                      // (On pointer down, so the canvas keeps the keyboard.)
                      onPointerDown={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        canvasTextEdit.commandChip?.onPick(index);
                      }}
                    >
                      <span>\{candidate.name}</span>
                      {candidate.preview ? (
                        <span
                          className={css.commandChipPreview}
                          style={{ width: `${candidate.preview.widthEm}em` }}
                          aria-hidden="true"
                          dangerouslySetInnerHTML={{ __html: candidate.preview.svg }}
                        />
                      ) : null}
                      <span className={css.commandChipDetail}>{candidate.detail}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          {canvasTextEdit.scopeEditBorder ? (
            <div
              className={[
                css.scopeEditBorder,
                canvasSurfaceInactive ? css.scopeEditBorderFaint : ""
              ]
                .filter(Boolean)
                .join(" ")}
              aria-hidden="true"
              data-testid="canvas-scope-edit-border"
              style={{
                left: canvasTextEdit.scopeEditBorder.left,
                top: canvasTextEdit.scopeEditBorder.top,
                width: canvasTextEdit.scopeEditBorder.width,
                height: canvasTextEdit.scopeEditBorder.height
              }}
            />
          ) : null}

          {textSelectionOverlay ? (
            <div className={css.textSelectionViewportOverlay} aria-hidden="true" data-testid="canvas-text-selection-overlay">
              {textSelectionOverlay.rects.map((rect: TextSelectionOverlayBox, index: number) => {
                const width = rect.bounds.maxX - rect.bounds.minX;
                const height = rect.bounds.maxY - rect.bounds.minY;
                const rotatedCenter = Number.isFinite(rect.rotationDeg) ? rect.center : null;
                const hasRotatedPlacement = rotatedCenter != null;
                return (
                  <div
                    key={`${textSelectionOverlay.sourceId}:rect:${index}:${rect.bounds.minX}:${rect.bounds.minY}:${rect.bounds.maxX}:${rect.bounds.maxY}:${rect.center?.x ?? ""}:${rect.center?.y ?? ""}:${rect.rotationDeg ?? ""}`}
                    className={[
                      css.textSelectionViewportRect,
                      canvasSurfaceInactive ? css.textSelectionViewportRectInactive : ""
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    data-testid="canvas-text-selection-rect"
                    style={{
                      left: rotatedCenter ? rotatedCenter.x : rect.bounds.minX,
                      top: rotatedCenter ? rotatedCenter.y : rect.bounds.minY,
                      width,
                      height,
                      ...(hasRotatedPlacement ? { transform: `translate(-50%, -50%) rotate(${rect.rotationDeg}deg)` } : {}),
                      transformOrigin: "center"
                    }}
                  />
                );
              })}
              {textSelectionOverlay.caret ? (
                (() => {
                  const caret = textSelectionOverlay.caret;
                  const rotatedCenter = Number.isFinite(caret.rotationDeg) ? caret.center : null;
                const hasRotatedPlacement = rotatedCenter != null;
                  const height = caret.bounds.maxY - caret.bounds.minY;
                  return (
                    <div
                      className={[
                        css.textSelectionViewportCaret,
                        canvasSurfaceInactive ? css.textSelectionViewportCaretInactive : "",
                        props.prefersNonBlinkingTextInsertionIndicator ? css.textCaretNoBlink : ""
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      data-testid="canvas-text-selection-caret"
                      style={{
                        left: rotatedCenter ? rotatedCenter.x : caret.bounds.minX,
                        top: rotatedCenter ? rotatedCenter.y : caret.bounds.minY,
                        height,
                        animation: "none",
                        // The unfocused surface holds a static, lower-contrast
                        // caret; only the focused surface blinks.
                        opacity: canvasSurfaceInactive ? 1 : textCaretBlinkVisible ? 1 : 0,
                        ...(hasRotatedPlacement ? { transform: `translate(-50%, -50%) rotate(${caret.rotationDeg}deg)` } : {}),
                        transformOrigin: "center"
                      }}
                    />
                  );
                })()
              ) : null}
            </div>
          ) : null}

          {canvasTextEdit.popup ? (
            <CanvasTextEditPopup
              model={canvasTextEdit.popup}
              prefersNonBlinkingTextInsertionIndicator={props.prefersNonBlinkingTextInsertionIndicator}
              caretBlinkVisible={textCaretBlinkVisible}
            />
          ) : null}

          {canvasTextEdit.canvasFocusInput ? (
            // The session hook owns synchronization so React cannot reset an IME preview.
            <textarea
              ref={canvasTextEdit.canvasFocusInput.inputRef}
              className={css.canvasFocusInput}
              defaultValue={canvasTextEdit.canvasFocusInput.value}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              tabIndex={-1}
              aria-hidden="true"
              style={
                canvasTextEdit.canvasFocusInput.position
                  ? {
                      left: canvasTextEdit.canvasFocusInput.position.left,
                      top: canvasTextEdit.canvasFocusInput.position.top
                    }
                  : undefined
              }
              onKeyDown={canvasTextEdit.canvasFocusInput.onKeyDown}
              onSelect={canvasTextEdit.canvasFocusInput.onSelect}
              onCopy={canvasTextEdit.canvasFocusInput.onCopy}
              onCut={canvasTextEdit.canvasFocusInput.onCut}
              onPaste={canvasTextEdit.canvasFocusInput.onPaste}
              onDrop={canvasTextEdit.canvasFocusInput.onDrop}
              data-testid="canvas-focus-input"
            />
          ) : null}

          {magnifierVisible ? (
            <div
              className={css.magnifierOverlay}
              data-testid="canvas-magnifier-shell"
              style={{
                left: magnifierLeft,
                top: magnifierTop,
                width: MAGNIFIER_DIAMETER_PX,
                height: MAGNIFIER_DIAMETER_PX
              }}
            >
              <div
                className={css.magnifierContent}
                style={{
                  width: viewportSize.width,
                  height: viewportSize.height,
                  transform: `translate(${magnifierRadius - magnifierState.center.x * MAGNIFIER_SCALE}px, ${magnifierRadius - magnifierState.center.y * MAGNIFIER_SCALE}px) scale(${MAGNIFIER_SCALE})`
                }}
              >
                <div
                  className={css.worldStage}
                  style={{
                    width: svgResult.viewBox.width * canvasTransform.scale,
                    height: svgResult.viewBox.height * canvasTransform.scale,
                    transform: `translate(${canvasTransform.translateX}px, ${canvasTransform.translateY}px)`
                  }}
                >
                  <CanvasSVGLayer
                    model={svgModel}
                    {...(svgDiffHints !== undefined ? { diffHints: svgDiffHints } : {})}
                    forceReplaceAll={forceSvgReplaceAll}
                    showTransparencyGrid={showTransparencyGrid}
                    showDocumentBounds={showDocumentBounds}
                    onFallback={onSvgPatchFallback}
                  />
                </div>
              </div>
            </div>
          ) : null}

          {platform.menu?.usesNativeContextMenus ? null : (
            <CanvasContextMenu
              open={contextMenuState != null}
              anchor={{
                x: contextMenuState?.anchor.x ?? 0,
                y: contextMenuState?.anchor.y ?? 0
              }}
              target={contextMenuState?.target ?? "canvas-empty"}
              bindings={commandRuntimeBindings}
              definition={contextMenuDefinition}
              containerRef={viewportRef}
              onClose={onContextMenuClose}
              onCommandRun={onContextMenuCommandRun}
            />
          )}

          {dragTooltip ? (
            <RenderedTooltip
              open
              anchor={dragTooltip.anchor}
              boundary={dragTooltipBoundary}
              content={
                <div
                  className={[
                    css.dragTooltipContent,
                    dragTooltip.rows.every((row) => row.label === "X" || row.label === "Y") ? css.dragTooltipContentCompact : ""
                  ].filter(Boolean).join(" ")}
                  data-testid="canvas-drag-tooltip"
                  data-drag-tooltip-kind={dragTooltip.kind}
                  data-select="text"
                >
                  {dragTooltip.rows.map((row) => (
                    <div
                      key={`${row.label}:${row.value}`}
                      className={css.dragTooltipRow}
                      data-testid="canvas-drag-tooltip-row"
                    >
                      <span className={css.dragTooltipLabel}>{row.label}:</span>
                      <span className={css.dragTooltipValue}>{row.value}</span>
                    </div>
                  ))}
                </div>
              }
              className={css.dragTooltip ?? ""}
              data-testid="canvas-drag-tooltip-shell"
            />
          ) : null}

          {nodePositionTargetTooltip ? (
            <RenderedTooltip
              content={nodePositionTargetTooltip.content}
              open
              anchor={nodePositionTargetTooltip.anchor}
              data-testid="node-position-target-tooltip"
            />
          ) : null}

          {warning && (
            <RenderedTooltip content="Click to copy message" block>
              <div
                className={css.warningBar}
                data-select="text"
                onClick={copyWarningToClipboard}
                onKeyDown={onWarningBarKeyDown}
                role="button"
                tabIndex={0}
                aria-label="Warning message. Click to copy."
                data-testid="canvas-warning-message"
              >
                {warning}
              </div>
            </RenderedTooltip>
          )}
          {selectionHint && !warning ? (
            <div className={css.selectionHint} data-testid="canvas-selection-hint" data-select="text">
              {selectionHint}
            </div>
          ) : null}
          {nestedFigureBreadcrumb ? (
            <div
              className={css.nestedFigureBreadcrumb}
              data-testid="nested-figure-breadcrumb"
              data-select="chrome"
            >
              <button
                type="button"
                className={css.nestedFigureBreadcrumbLink}
                onClick={nestedFigureBreadcrumb.onExit}
                aria-label={`Back to ${nestedFigureBreadcrumb.slideLabel}`}
                data-testid="nested-figure-breadcrumb-exit"
              >
                {nestedFigureBreadcrumb.slideLabel}
              </button>
              <span className={css.nestedFigureBreadcrumbSeparator} aria-hidden="true">▸</span>
              <span className={css.nestedFigureBreadcrumbCurrent}>
                {nestedFigureBreadcrumb.figureLabel}
              </span>
            </div>
          ) : null}
          {deckStepper ? (
            <div className={css.deckStepper} role="group" aria-label="Overlay steps" data-testid="deck-step-scrubber" data-select="chrome">
              <button
                type="button"
                className={css.deckStepperButton}
                disabled={deckStepper.step <= 1}
                onClick={() => { deckStepper.onStepChange(deckStepper.step - 1); }}
                aria-label="Previous overlay step"
                data-testid="deck-step-prev"
              >
                ◀
              </button>
              {deckStepStripItems(deckStepper.step, deckStepper.stepCount).map((item) => item.kind === "gap"
                ? <span key={item.key} className={css.deckStepperGap} aria-hidden="true">…</span>
                : <button
                    key={item.step}
                    type="button"
                    className={css.deckStepperStep}
                    aria-label={`Overlay step ${item.step} of ${deckStepper.stepCount}`}
                    aria-current={item.step === deckStepper.step ? "step" : undefined}
                    onClick={() => { if (item.step !== deckStepper.step) deckStepper.onStepChange(item.step); }}
                    data-testid={`deck-step-${item.step}`}
                  >
                    {item.step}
                  </button>)}
              <button
                type="button"
                className={css.deckStepperButton}
                disabled={deckStepper.step >= deckStepper.stepCount}
                onClick={() => { deckStepper.onStepChange(deckStepper.step + 1); }}
                aria-label="Next overlay step"
                data-testid="deck-step-next"
              >
                ▶
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
