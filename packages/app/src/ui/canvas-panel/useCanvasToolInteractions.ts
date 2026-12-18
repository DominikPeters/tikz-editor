import { useCallback, useEffect, useMemo, type MouseEvent as ReactMouseEvent, type MutableRefObject, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { clientPoint as makeClientPoint, worldPoint, pt, px } from "@tikz-editor/core/coords/index";
import { buildSnapContext, pointerSnapLines, resolveSnapSettings, snapToolPointer, type SnapGuideInput, type SnapLine, type SnapSettingsPatch } from "@tikz-editor/core/edit/snapping";
import type { ScientificMatrixPreset } from "@tikz-editor/core/edit/scientific-matrix";
import type { NodeAnchorTarget } from "@tikz-editor/core/semantic/types";
import type { ClientPoint, WorldBounds, WorldPoint } from "../coords/types";
import { clientToViewport } from "../coords/convert";
import type { CanvasTransform, ToolMode } from "../../store/types";
import { resolveEndpointAnchorSnap } from "./endpoint-anchor-snap";
import { clientToWorldPoint, distanceSquared } from "./geometry";
import { createPathToolDraft, pathToolCloseRadiusWorld, pathToolCurrentPoint, pathToolShouldClose } from "./path-tool";
import { resolvePathEndpointSnap } from "./path-endpoint-snap";
import { createFreehandToolDraft } from "./freehand-tool";
import { isToolCreateMode } from "../tool-config";
import { formatTooltipCoordinateRows } from "./interaction-helpers";
import type { MatrixCellAnchorHint } from "./endpoint-anchor-snap";
import type {
  ApplyActionWithFeedbackFn,
  CanvasDispatch,
  CanvasEditParseOptions,
  CanvasSnapshot,
  DragState,
  DragTooltipState,
  FreehandToolDraft,
  MagnifierState,
  NodeAnchorOverlayState,
  PathToolDraft,
  PendingAddedSelection,
  PendingBezier,
  PendingTouchViewport,
  SnapDebugLogInput,
  StateSetter,
  ValueSetter
} from "./types";

/** A finger held still on empty canvas this long arms the marquee. */
const TOUCH_MARQUEE_HOLD_MS = 400;
export type UseCanvasToolInteractionsArgs = {
  viewportRef: RefObject<HTMLDivElement | null>;
  toolMode: ToolMode;
  closeTextEditingSession: () => void;
  startMarqueeSelection: (pointerId: number, clientPoint: ClientPoint, additiveSelection: boolean) => boolean;
  pendingTouchViewportRef: MutableRefObject<PendingTouchViewport | null>;
  suppressNextBackgroundClickRef: MutableRefObject<boolean>;
  svgResult: CanvasSnapshot["svg"];
  setDragState: ValueSetter<DragState | null>;
  canvasTransform: CanvasTransform;
  interactionSvgRef: RefObject<SVGSVGElement | null>;
  pendingBezier: PendingBezier | null;
  snapshot: CanvasSnapshot;
  source: string;
  setWarning: StateSetter<string | null>;
  setSnapLines: StateSetter<SnapLine[]>;
  setDragTooltip: StateSetter<DragTooltipState | null>;
  logSnapDebug: (input: SnapDebugLogInput) => void;
  snapGuideInput: SnapGuideInput;
  snapSettingsPatch: SnapSettingsPatch;
  viewportWorldBounds: WorldBounds | null;
  nodeAnchorTargets: readonly NodeAnchorTarget[];
  matrixCellAnchorHints: readonly MatrixCellAnchorHint[];
  toolCursorWorld: WorldPoint | null;
  setToolCursorWorld: StateSetter<WorldPoint | null>;
  setPathDraft: StateSetter<PathToolDraft | null>;
  setPathSegmentDraft: StateSetter<Extract<DragState, { kind: "tool-path-segment" }> | null>;
  setToolDraft: StateSetter<Extract<DragState, { kind: "tool-create" }> | null>;
  setBezierBendDraft: StateSetter<Extract<DragState, { kind: "tool-bezier-bend" }> | null>;
  setPendingBezier: StateSetter<PendingBezier | null>;
  setNodeAnchorOverlay: StateSetter<NodeAnchorOverlayState | null>;
  setFreehandDraft: StateSetter<FreehandToolDraft | null>;
  setMagnifierState: StateSetter<MagnifierState | null>;
  setDragCursorLock: StateSetter<string | null>;
  magnifierState: MagnifierState | null;
  pathDraftRef: MutableRefObject<PathToolDraft | null>;
  finalizePathDraft: (closed: boolean) => void;
  queueSelectionForAddedElement: (preferredWorld: WorldPoint, preferredSourceId?: string) => void;
  applyActionWithFeedback: ApplyActionWithFeedbackFn;
  pendingAddedSelectionRef: MutableRefObject<PendingAddedSelection | null>;
  dispatch: CanvasDispatch;
  selectedAddMatrixPreset: ScientificMatrixPreset | null;
  selectedAddMatrixRows: number;
  selectedAddMatrixColumns: number;
  creationStrokeColor: string;
  pathDraft: PathToolDraft | null;
  pathSegmentDraft: Extract<DragState, { kind: "tool-path-segment" }> | null;
  dragRef: MutableRefObject<DragState | null>;
  toolDraft: Extract<DragState, { kind: "tool-create" }> | null;
  bezierBendDraft: Extract<DragState, { kind: "tool-bezier-bend" }> | null;
  freehandDraft: FreehandToolDraft | null;
  parseOptions: CanvasEditParseOptions;
};

export function useCanvasToolInteractions(args: UseCanvasToolInteractionsArgs) {
  const {
    viewportRef,
    toolMode,
    closeTextEditingSession,
    startMarqueeSelection,
    pendingTouchViewportRef,
    suppressNextBackgroundClickRef,
    svgResult,
    setDragState,
    canvasTransform,
    interactionSvgRef,
    pendingBezier,
    snapshot,
    source,
    setWarning,
    setSnapLines,
    setDragTooltip,
    logSnapDebug,
    snapGuideInput,
    snapSettingsPatch,
    viewportWorldBounds,
    nodeAnchorTargets,
    matrixCellAnchorHints,
    toolCursorWorld,
    setToolCursorWorld,
    setPathDraft,
    setPathSegmentDraft,
    setToolDraft,
    setBezierBendDraft,
    setPendingBezier,
    setNodeAnchorOverlay,
    setFreehandDraft,
    setMagnifierState,
    setDragCursorLock,
    magnifierState,
    pathDraftRef,
    finalizePathDraft,
    queueSelectionForAddedElement,
    applyActionWithFeedback,
    pendingAddedSelectionRef,
    dispatch,
    selectedAddMatrixPreset,
    selectedAddMatrixRows,
    selectedAddMatrixColumns,
    creationStrokeColor,
    pathDraft,
    pathSegmentDraft,
    dragRef,
    toolDraft,
    bezierBendDraft,
    freehandDraft,
    parseOptions
  } = args;
  const finalizePendingTouchViewportTap = useCallback(
    (pointerId: number) => {
      const pending = pendingTouchViewportRef.current;
      if (pending?.pointerId !== pointerId) return false;
      clearTimeout(pending.timer);
      pendingTouchViewportRef.current = null;
      if (!pending.additiveSelection) {
        dispatch({ type: "CLEAR_SELECTION" });
      }
      return true;
    },
    [dispatch, pendingTouchViewportRef]
  );

  useEffect(() => {
    function onWorldPointerMove(event: PointerEvent) {
      const pending = pendingTouchViewportRef.current;
      if (pending?.pointerId !== event.pointerId) return;
      const clientPoint = makeClientPoint(px(event.clientX), px(event.clientY));
      const dx = clientPoint.x - pending.startClient.x;
      const dy = clientPoint.y - pending.startClient.y;
      if (dx * dx + dy * dy > 16) {
        clearTimeout(pending.timer);
        pendingTouchViewportRef.current = null;
        setDragState({
          kind: "pan",
          pointerId: pending.pointerId,
          startClient: pending.startClient,
          startTransform: pending.startTransform
        });
      }
    }

    function onWorldPointerUp(event: PointerEvent) {
      finalizePendingTouchViewportTap(event.pointerId);
    }

    window.addEventListener("pointermove", onWorldPointerMove);
    window.addEventListener("pointerup", onWorldPointerUp);
    window.addEventListener("pointercancel", onWorldPointerUp);
    return () => {
      window.removeEventListener("pointermove", onWorldPointerMove);
      window.removeEventListener("pointerup", onWorldPointerUp);
      window.removeEventListener("pointercancel", onWorldPointerUp);
      const pending = pendingTouchViewportRef.current;
      if (pending) {
        clearTimeout(pending.timer);
        pendingTouchViewportRef.current = null;
      }
    };
  }, [finalizePendingTouchViewportTap, pendingTouchViewportRef, setDragState]);

  const updateInitialPlacementTooltip = useCallback(
    (event: Pick<ReactPointerEvent<SVGSVGElement>, "clientX" | "clientY">, point: WorldPoint | null) => {
      const canShow =
        point != null &&
        !toolDraft &&
        !bezierBendDraft &&
        !pathSegmentDraft &&
        !pathDraft &&
        !pendingBezier &&
        !freehandDraft &&
        (toolMode === "addNode" ||
          toolMode === "addMatrix" ||
          (isToolCreateMode(toolMode) && toolMode !== "addFreehand"));

      if (!canShow) {
        setDragTooltip(null);
        return;
      }

      setDragTooltip({
        kind: "tool-create",
        anchor: makeClientPoint(px(event.clientX), px(event.clientY)),
        rows: formatTooltipCoordinateRows(point)
      });
    },
    [bezierBendDraft, freehandDraft, pathDraft, pathSegmentDraft, pendingBezier, setDragTooltip, toolDraft, toolMode]
  );

  const onBackgroundClick = useCallback(
    (event: ReactMouseEvent<HTMLDivElement | SVGSVGElement>) => {
      if (suppressNextBackgroundClickRef.current) {
        suppressNextBackgroundClickRef.current = false;
        return;
      }
      if (toolMode !== "select" || event.target !== event.currentTarget) {
        return;
      }
      if (event.shiftKey || event.ctrlKey || event.metaKey) {
        return;
      }
      dispatch({ type: "CLEAR_SELECTION" });
    },
    [dispatch, suppressNextBackgroundClickRef, toolMode]
  );

  const needsPointSnapContext = toolMode !== "select" && toolMode !== "magnify" && toolMode !== "addBucket" && toolMode !== "addFreehand";
  const pointSnapContext = useMemo(() => needsPointSnapContext && snapshot.scene ? buildSnapContext({
    sceneElements: snapshot.scene.elements,
    selectedSourceIds: [], guides: snapGuideInput,
    settings: { ...snapSettingsPatch, gaps: { enabled: false } },
    zoom: canvasTransform.scale, viewportWorld: viewportWorldBounds
  }) : null, [needsPointSnapContext, snapshot.scene, snapGuideInput, snapSettingsPatch, canvasTransform.scale, viewportWorldBounds]);

  const onInteractionPointerDown = useCallback(
    (event: ReactPointerEvent<SVGSVGElement | HTMLDivElement>) => {
      viewportRef.current?.focus({ preventScroll: true });
      closeTextEditingSession();
      const additiveSelection = event.shiftKey || event.ctrlKey || event.metaKey;

      if (!svgResult) return;

      if (toolMode === "magnify" && event.button === 0) {
        setNodeAnchorOverlay(null);
        setToolCursorWorld(null);
        setSnapLines([]);
        setDragTooltip(null);
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Ignore capture failures; magnifier still works while the pointer remains over the canvas.
        }
        const viewport = viewportRef.current;
        if (!viewport) {
          return;
        }
        const rect = viewport.getBoundingClientRect();
        const clientPoint = makeClientPoint(px(event.clientX), px(event.clientY));
        setMagnifierState({
          pointerId: event.pointerId,
          center: clientToViewport(clientPoint, rect)
        });
        setDragCursorLock("none");
        event.preventDefault();
        return;
      }

      const canPan = event.button === 1 || (event.button === 0 && event.altKey);
      if (canPan) {
        const clientPoint = makeClientPoint(px(event.clientX), px(event.clientY));
        setDragState({
          kind: "pan",
          pointerId: event.pointerId,
          startClient: clientPoint,
          startTransform: canvasTransform
        });
        event.preventDefault();
        return;
      }

      if (event.button === 0 && toolMode !== "select") {
        const clientPoint = makeClientPoint(px(event.clientX), px(event.clientY));
        const world = clientToWorldPoint(clientPoint, interactionSvgRef.current, svgResult.viewBox);
        if (!world) {
          return;
        }
        if (toolMode === "addBucket") {
          setToolCursorWorld(null);
          setNodeAnchorOverlay(null);
          setSnapLines([]);
          setDragTooltip(null);
          setWarning("Cannot fill the tikzpicture background.");
          event.preventDefault();
          return;
        }
        const drawDragKind: DragState["kind"] =
          toolMode === "addPath"
            ? "tool-path-segment"
            : toolMode === "addFreehand"
              ? "tool-freehand"
            : toolMode === "addBezier" && pendingBezier
              ? "tool-bezier-bend"
              : "tool-create";
        if (snapshot.source !== source) {
          setWarning("Wait for recompute to finish before starting a draw gesture.");
          setSnapLines([]);
          logSnapDebug({
            phase: "tool-start",
            note: "blocked: snapshot/source mismatch",
            snapshotMatchesSource: false,
            dragKind: drawDragKind,
            rawPoint: world,
            lines: []
          });
          return;
        }
        const shouldSnapToolStart = toolMode !== "addFreehand";
        const toolSnapContext = shouldSnapToolStart ? pointSnapContext : null;
        const startSnapResult = toolSnapContext && shouldSnapToolStart
          ? snapToolPointer({
              context: toolSnapContext,
              pointer: world,
              kind: toolMode === "addPath" ? "line-end" : "node",
              modifiers: { ctrlOrMeta: event.ctrlKey || event.metaKey }
            })
          : { snappedPoint: world, offset: undefined, lines: [] as SnapLine[] };
        const snappedStart = startSnapResult.snappedPoint ?? world;
        const lineToolStartAnchorSnap =
          toolMode === "addLine" || toolMode === "addArrow" || toolMode === "addPath"
            ? resolveEndpointAnchorSnap({
                bypass: event.ctrlKey || event.metaKey,
                pointerWorld: world,
                zoom: toolSnapContext?.zoom ?? canvasTransform.scale,
                nodeAnchorTargets,
                matrixCellAnchorHints
              })
            : null;
        const startEndpointAnchor = lineToolStartAnchorSnap?.snappedAnchor ?? null;
        const resolvedStart = startEndpointAnchor?.world ?? snappedStart;

        setToolCursorWorld(resolvedStart);
        event.preventDefault();

        if (toolMode === "addCoordinate") {
          event.stopPropagation();
          const result = applyActionWithFeedback({ kind: "addElement", template: { kind: "coordinate" }, at: resolvedStart });
          if (result.sourceChanged) {
            suppressNextBackgroundClickRef.current = true;
            dispatch({ type: "SET_TOOL_MODE", mode: "select" });
            setToolCursorWorld(null);
            setSnapLines([]);
            setDragTooltip(null);
          }
          return;
        }

        if (toolMode === "addFreehand") {
          const nextFreehandDraft = createFreehandToolDraft(resolvedStart, canvasTransform.scale);
          setPathDraft(null);
          setPathSegmentDraft(null);
          setToolDraft(null);
          setBezierBendDraft(null);
          setPendingBezier(null);
          setSnapLines([]);
          setNodeAnchorOverlay(null);
          setFreehandDraft(nextFreehandDraft);
          setDragTooltip(null);
          const nextFreehandDrag: Extract<DragState, { kind: "tool-freehand" }> = {
            kind: "tool-freehand",
            pointerId: event.pointerId,
            points: nextFreehandDraft.points,
            minSampleDistanceWorld: nextFreehandDraft.minSampleDistanceWorld
          };
          setDragState(nextFreehandDrag);
          logSnapDebug({
            phase: "tool-freehand-start",
            snapshotMatchesSource: true,
            dragKind: "tool-freehand",
            rawPoint: world,
            snappedPoint: resolvedStart,
            lines: []
          });
          return;
        }

        if (toolMode === "addPath") {
          const activeDraft = pathDraftRef.current;
          if (!activeDraft) {
            // Check if click is near an endpoint of an existing open path
            const endpointSnap = snapshot.editHandles.length > 0
              ? resolvePathEndpointSnap({
                  bypass: event.ctrlKey || event.metaKey,
                  pointerWorld: resolvedStart,
                  zoom: canvasTransform.scale,
                  editHandles: snapshot.editHandles,
                  source,
                  parseOptions
                })
              : null;
            const appendTarget = endpointSnap
              ? { elementId: endpointSnap.elementId, end: endpointSnap.end }
              : undefined;
            const draftStart = endpointSnap ? endpointSnap.world : resolvedStart;
            setPathDraft(
              createPathToolDraft(
                draftStart,
                appendTarget,
                endpointSnap || !startEndpointAnchor
                  ? undefined
                  : {
                      nodeName: startEndpointAnchor.nodeName,
                      ...(startEndpointAnchor.nodeSourceId !== undefined ? { nodeSourceId: startEndpointAnchor.nodeSourceId } : {}),
                      anchor: startEndpointAnchor.anchor
                    }
              )
            );
            setPathSegmentDraft(null);
            setToolDraft(null);
            setBezierBendDraft(null);
            const targets = "targets" in startSnapResult ? startSnapResult.targets : undefined;
            setSnapLines(toolSnapContext && targets ? pointerSnapLines(toolSnapContext, draftStart, targets) : []);
            logSnapDebug({
              phase: "tool-path-start",
              snapshotMatchesSource: true,
              dragKind: null,
              context: toolSnapContext,
              rawPoint: world,
              snappedPoint: draftStart,
              ...(startSnapResult.offset !== undefined ? { offset: startSnapResult.offset } : {}),
              lines: startSnapResult.lines
            });
            return;
          }

          const closeRadiusWorld = pathToolCloseRadiusWorld(canvasTransform.scale);
          if (!(event.ctrlKey || event.metaKey) && pathToolShouldClose(activeDraft, resolvedStart, closeRadiusWorld)) {
            finalizePathDraft(true);
            return;
          }

          if (event.detail >= 2) {
            finalizePathDraft(false);
            return;
          }

          const segmentStart = pathToolCurrentPoint(activeDraft);
          if (distanceSquared(segmentStart, resolvedStart) <= 1e-6) {
            const targets = "targets" in startSnapResult ? startSnapResult.targets : undefined;
            setSnapLines(toolSnapContext && targets ? pointerSnapLines(toolSnapContext, resolvedStart, targets) : []);
            return;
          }

          const midpoint = worldPoint(
            pt((segmentStart.x + resolvedStart.x) / 2),
            pt((segmentStart.y + resolvedStart.y) / 2)
          );
          const nextPathSegmentDraft: Extract<DragState, { kind: "tool-path-segment" }> = {
            kind: "tool-path-segment",
            pointerId: event.pointerId,
            startWorld: segmentStart,
            endWorld: resolvedStart,
            endEndpointAnchor: startEndpointAnchor,
            startPointerWorld: resolvedStart,
            rawBendWorld: midpoint,
            bendWorld: midpoint,
            isBending: false,
            snapContext: toolSnapContext
          };
          setNodeAnchorOverlay(null);
          setToolDraft(null);
          setBezierBendDraft(null);
          setPathSegmentDraft(nextPathSegmentDraft);
          setDragState(nextPathSegmentDraft);
          setSnapLines([]);
          logSnapDebug({
            phase: "tool-path-segment-start",
            snapshotMatchesSource: true,
            dragKind: "tool-path-segment",
            context: toolSnapContext,
            rawPoint: world,
            snappedPoint: resolvedStart,
            ...(startSnapResult.offset !== undefined ? { offset: startSnapResult.offset } : {}),
            lines: startSnapResult.lines
          });
          return;
        }

        if (toolMode === "addBezier" && pendingBezier) {
          const bendSnap = toolSnapContext
            ? snapToolPointer({
                context: toolSnapContext,
                pointer: world,
                kind: "line-end",
                modifiers: { ctrlOrMeta: event.ctrlKey || event.metaKey }
              })
            : { snappedPoint: world, offset: undefined, lines: [] as SnapLine[] };
          const bendStart = bendSnap.snappedPoint ?? world;
          setToolCursorWorld(bendStart);
          setSnapLines([]);
          const nextBendDraft: Extract<DragState, { kind: "tool-bezier-bend" }> = {
            kind: "tool-bezier-bend",
            pointerId: event.pointerId,
            startWorld: pendingBezier.startWorld,
            endWorld: pendingBezier.endWorld,
            rawCurrentWorld: bendStart,
            currentWorld: bendStart,
            snapContext: toolSnapContext
          };
          setDragState(nextBendDraft);
          setBezierBendDraft(nextBendDraft);
          logSnapDebug({
            phase: "tool-bezier-bend-start",
            snapshotMatchesSource: true,
            dragKind: "tool-bezier-bend",
            context: toolSnapContext,
            rawPoint: world,
            snappedPoint: bendStart,
            ...(bendSnap.offset !== undefined ? { offset: bendSnap.offset } : {}),
            lines: bendSnap.lines
          });
          return;
        }

        if (toolMode === "addNode" || toolMode === "addMatrix") {
          event.preventDefault();
          event.stopPropagation();
          setDragTooltip(null);
          const bypassSnap = event.ctrlKey || event.metaKey;
          const snapResult = toolSnapContext
              ? snapToolPointer({
                  context: toolSnapContext,
                  pointer: world,
                  kind: "node",
                  modifiers: { ctrlOrMeta: bypassSnap }
                })
              : { snappedPoint: world, offset: undefined, lines: [] as SnapLine[] };
          const snapSettings = resolveSnapSettings(snapSettingsPatch);
          const previewToleranceWorld = snapSettings.thresholdPx / Math.max(canvasTransform.scale, 1e-6);
          const previewMatchesClick =
            !bypassSnap &&
            toolCursorWorld != null &&
            distanceSquared(world, toolCursorWorld) <= previewToleranceWorld * previewToleranceWorld;
          const nodeAt = previewMatchesClick ? toolCursorWorld : snapResult.snappedPoint ?? world;
          const targets = "targets" in snapResult ? snapResult.targets : undefined;
          setSnapLines(toolSnapContext && targets ? pointerSnapLines(toolSnapContext, nodeAt, targets) : []);
          logSnapDebug({
            phase: "tool-add-node",
            snapshotMatchesSource: true,
            dragKind: null,
            context: toolSnapContext,
            rawPoint: world,
            snappedPoint: nodeAt,
            ...(snapResult.offset !== undefined ? { offset: snapResult.offset } : {}),
            lines: snapResult.lines
          });
          if (toolMode !== "addMatrix") {
            queueSelectionForAddedElement(nodeAt);
          }
          const ok = applyActionWithFeedback({
            kind: "addElement",
            template: toolMode === "addMatrix"
              ? {
                  kind: "matrix",
                  rows: selectedAddMatrixRows,
                  columns: selectedAddMatrixColumns,
                  matrixKind: "nodes",
                  ...(selectedAddMatrixPreset ? { preset: selectedAddMatrixPreset } : {})
                }
              : { kind: "node", strokeColor: creationStrokeColor },
            at: nodeAt
          });
          if (!ok.sourceChanged) {
            pendingAddedSelectionRef.current = null;
          }
          if (ok.sourceChanged) {
            suppressNextBackgroundClickRef.current = true;
            dispatch({ type: "SET_TOOL_MODE", mode: "select" });
            setToolDraft(null);
            setToolCursorWorld(null);
            setSnapLines([]);
          }
          return;
        }

        if (isToolCreateMode(toolMode)) {
          setDragTooltip(null);
          setSnapLines([]);
          const nextDraft: Extract<DragState, { kind: "tool-create" }> = {
            kind: "tool-create",
            pointerId: event.pointerId,
            toolMode,
            startWorld: resolvedStart,
            startEndpointAnchor,
            rawCurrentWorld: resolvedStart,
            currentWorld: resolvedStart,
            activeEndpointAnchor: null,
            snapContext: toolSnapContext
          };
          setNodeAnchorOverlay(
            lineToolStartAnchorSnap && lineToolStartAnchorSnap.visibleAnchors.length > 0
              ? lineToolStartAnchorSnap
              : null
          );
          setBezierBendDraft(null);
          setDragState(nextDraft);
          setToolDraft(nextDraft);
          logSnapDebug({
            phase: "tool-start",
            snapshotMatchesSource: true,
            dragKind: "tool-create",
            context: toolSnapContext,
            rawPoint: world,
            snappedPoint: resolvedStart,
            lines: []
          });
        }
        return;
      }

      if (toolMode === "select" && event.button === 0 && event.target === event.currentTarget) {
        if (event.pointerType === "touch") {
          const pending = pendingTouchViewportRef.current;
          if (!event.isPrimary || (pending && pending.pointerId !== event.pointerId)) {
            if (pending) {
              clearTimeout(pending.timer);
              pendingTouchViewportRef.current = null;
            }
            if (dragRef.current?.kind === "pan" || dragRef.current?.kind === "marquee") {
              setDragState(null);
            }
            event.preventDefault();
            return;
          }
          // On touch: moving immediately pans the canvas; marquee only opens after a hold.
          const touchWorldPointerId = event.pointerId;
          const touchClientPoint = makeClientPoint(px(event.clientX), px(event.clientY));
          const timer = setTimeout(() => {
            if (pendingTouchViewportRef.current?.pointerId === touchWorldPointerId) {
              pendingTouchViewportRef.current = null;
              startMarqueeSelection(touchWorldPointerId, touchClientPoint, additiveSelection);
            }
          }, TOUCH_MARQUEE_HOLD_MS);
          pendingTouchViewportRef.current = {
            pointerId: touchWorldPointerId,
            startClient: touchClientPoint,
            additiveSelection,
            startTransform: canvasTransform,
            timer
          };
          event.preventDefault();
        } else {
          const clientPoint = makeClientPoint(px(event.clientX), px(event.clientY));
          if (startMarqueeSelection(event.pointerId, clientPoint, additiveSelection)) {
            event.preventDefault();
          }
        }
      }
    },
    [
      applyActionWithFeedback,
      canvasTransform,
      dispatch,
      creationStrokeColor,
      finalizePathDraft,
      logSnapDebug,
      queueSelectionForAddedElement,
      setDragState,
      setNodeAnchorOverlay,
      selectedAddMatrixPreset,
      selectedAddMatrixRows,
      selectedAddMatrixColumns,
      snapshot.source,
      snapshot.editHandles,
      source,
      svgResult,
      startMarqueeSelection,
      nodeAnchorTargets,
      matrixCellAnchorHints,
      pendingBezier,
      toolMode,
      toolCursorWorld,
      snapSettingsPatch,
      pointSnapContext,
      interactionSvgRef,
      dragRef,
      pathDraftRef,
      setBezierBendDraft,
      setFreehandDraft,
      setMagnifierState,
      setDragCursorLock,
      setPathDraft,
      setPathSegmentDraft,
      setPendingBezier,
      setSnapLines,
      setDragTooltip,
      closeTextEditingSession,
      setToolCursorWorld,
      setToolDraft,
      setWarning,
      parseOptions,
      viewportRef,
      pendingAddedSelectionRef,
      suppressNextBackgroundClickRef,
      pendingTouchViewportRef
    ]
  );

  const onViewportPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      viewportRef.current?.focus({ preventScroll: true });
      if (event.button !== 0 || event.target !== event.currentTarget) {
        return;
      }
      if (event.pointerType === "pen" && toolMode === "select") {
        closeTextEditingSession();
        if (!svgResult) {
          return;
        }
        const clientPoint = makeClientPoint(px(event.clientX), px(event.clientY));
        const world = clientToWorldPoint(clientPoint, interactionSvgRef.current, svgResult.viewBox);
        if (!world) {
          return;
        }
        if (snapshot.source !== source) {
          setWarning("Wait for recompute to finish before starting a draw gesture.");
          event.preventDefault();
          return;
        }
        const nextFreehandDraft = createFreehandToolDraft(world, canvasTransform.scale);
        dispatch({ type: "SET_TOOL_MODE", mode: "addFreehand" });
        setPathDraft(null);
        setPathSegmentDraft(null);
        setToolDraft(null);
        setBezierBendDraft(null);
        setPendingBezier(null);
        setSnapLines([]);
        setNodeAnchorOverlay(null);
        setToolCursorWorld(world);
        setFreehandDraft(nextFreehandDraft);
        setDragTooltip(null);
        setDragState({
          kind: "tool-freehand",
          pointerId: event.pointerId,
          points: nextFreehandDraft.points,
          minSampleDistanceWorld: nextFreehandDraft.minSampleDistanceWorld
        });
        logSnapDebug({
          phase: "tool-freehand-start",
          snapshotMatchesSource: true,
          dragKind: "tool-freehand",
          rawPoint: world,
          snappedPoint: world,
          lines: []
        });
        event.preventDefault();
        return;
      }
      if (toolMode !== "select") {
        if (toolMode !== "magnify") {
          onInteractionPointerDown(event);
        }
        return;
      }
      // A finger on the margin acts as on the drawing: a drag pans, a hold
      // arms the marquee.
      if (event.pointerType === "touch") {
        onInteractionPointerDown(event);
        return;
      }
      closeTextEditingSession();
      const additiveSelection = event.shiftKey || event.ctrlKey || event.metaKey;
      const clientPoint = makeClientPoint(px(event.clientX), px(event.clientY));
      if (startMarqueeSelection(event.pointerId, clientPoint, additiveSelection)) {
        event.preventDefault();
      }
    },
    [
      canvasTransform.scale,
      closeTextEditingSession,
      dispatch,
      interactionSvgRef,
      logSnapDebug,
      onInteractionPointerDown,
      setBezierBendDraft,
      setDragState,
      setDragTooltip,
      setFreehandDraft,
      setNodeAnchorOverlay,
      setPathDraft,
      setPathSegmentDraft,
      setPendingBezier,
      setSnapLines,
      setToolCursorWorld,
      setToolDraft,
      setWarning,
      snapshot.source,
      source,
      startMarqueeSelection,
      svgResult,
      toolMode,
      viewportRef
    ]
  );

  const onInteractionPointerMove = useCallback(
    (event: ReactPointerEvent<SVGSVGElement>) => {
      // Active gestures own their overlays, including across DOM replacement
      // when the latest source finishes rendering.
      if (dragRef.current) return;
      if (!svgResult || toolMode === "select") {
        setNodeAnchorOverlay(null);
        setDragTooltip(null);
        return;
      }
      if (toolMode === "magnify") {
        const magnifier = magnifierState;
        if (magnifier?.pointerId !== event.pointerId) {
          setNodeAnchorOverlay(null);
          setToolCursorWorld(null);
          setSnapLines([]);
          setDragTooltip(null);
          return;
        }
        const viewport = viewportRef.current;
        if (!viewport) {
          return;
        }
        const rect = viewport.getBoundingClientRect();
        const clientPoint = makeClientPoint(px(event.clientX), px(event.clientY));
        setMagnifierState({
          pointerId: magnifier.pointerId,
          center: clientToViewport(clientPoint, rect)
        });
        event.preventDefault();
        return;
      }
      if (toolMode === "addBucket") {
        setToolCursorWorld(null);
        setNodeAnchorOverlay(null);
        setSnapLines([]);
        setDragTooltip(null);
        return;
      }
      if (pathSegmentDraft) {
        return;
      }

      const clientPoint = makeClientPoint(px(event.clientX), px(event.clientY));
      const world = clientToWorldPoint(clientPoint, interactionSvgRef.current, svgResult.viewBox);
      if (!world) {
        setNodeAnchorOverlay(null);
        setDragTooltip(null);
        return;
      }
      if (toolMode === "addFreehand") {
        setToolCursorWorld(world);
        setNodeAnchorOverlay(null);
        setSnapLines([]);
        setDragTooltip(null);
        logSnapDebug({
          phase: "tool-hover-move",
          snapshotMatchesSource: snapshot.source === source,
          dragKind: null,
          rawPoint: world,
          lines: []
        });
        return;
      }
      if (!snapshot.scene || snapshot.source !== source) {
        setToolCursorWorld(world);
        setNodeAnchorOverlay(null);
        setSnapLines([]);
        updateInitialPlacementTooltip(event, world);
        logSnapDebug({
          phase: "tool-hover-move",
          note: !snapshot.scene ? "no scene available" : "stale snapshot/source mismatch",
          snapshotMatchesSource: snapshot.source === source,
          dragKind: null,
          rawPoint: world,
          lines: []
        });
        return;
      }

      const snapContext = pointSnapContext;
      if (!snapContext) return;
      const snapped = snapToolPointer({
        context: snapContext,
        pointer: world,
        kind: toolMode === "addPath" ? "line-end" : "node",
        modifiers: { ctrlOrMeta: event.ctrlKey || event.metaKey }
      });
      const showNodeAnchors =
        !toolDraft &&
        !bezierBendDraft &&
        (toolMode === "addLine" || toolMode === "addArrow" || toolMode === "addPath");
      const hoverEndpointAnchorOverlay = showNodeAnchors
        ? resolveEndpointAnchorSnap({
            bypass: event.ctrlKey || event.metaKey,
            pointerWorld: world,
            zoom: snapContext.zoom,
            nodeAnchorTargets,
            matrixCellAnchorHints
          })
        : null;
      const hoverEndpointAnchor = hoverEndpointAnchorOverlay?.snappedAnchor ?? null;
      const hoverPathEndpoint =
        toolMode === "addPath" && !pathDraft
          ? resolvePathEndpointSnap({
              bypass: event.ctrlKey || event.metaKey,
              pointerWorld: snapped.snappedPoint ?? world,
              zoom: canvasTransform.scale,
              editHandles: snapshot.editHandles,
              source,
              parseOptions
            })
          : null;
      const combinedOverlay = mergePathEndpointIntoOverlay(hoverEndpointAnchorOverlay, hoverPathEndpoint);
      setNodeAnchorOverlay(
        combinedOverlay && combinedOverlay.visibleAnchors.length > 0
          ? combinedOverlay
          : null
      );
      const closeCandidateWorld =
        toolMode === "addPath" &&
        pathDraft &&
        !(event.ctrlKey || event.metaKey) &&
        pathToolShouldClose(
          pathDraft,
          snapped.snappedPoint ?? world,
          pathToolCloseRadiusWorld(canvasTransform.scale)
        )
          ? pathDraft.startWorld
          : null;
      const cursorWorld = closeCandidateWorld ?? hoverPathEndpoint?.world ?? hoverEndpointAnchor?.world ?? snapped.snappedPoint ?? world;
      setToolCursorWorld(cursorWorld);
      updateInitialPlacementTooltip(event, cursorWorld);
      if (!toolDraft && !bezierBendDraft) {
        setSnapLines(snapped.targets ? pointerSnapLines(snapContext, cursorWorld, snapped.targets) : []);
      }
      logSnapDebug({
        phase: "tool-hover-move",
        snapshotMatchesSource: true,
        dragKind: toolDraft ? "tool-create" : bezierBendDraft ? "tool-bezier-bend" : null,
        context: snapContext,
        rawPoint: world,
        snappedPoint: snapped.snappedPoint ?? world,
        offset: snapped.offset,
        lines: snapped.lines
      });
    },
    [
      canvasTransform.scale,
      logSnapDebug,
      nodeAnchorTargets,
      matrixCellAnchorHints,
      snapshot.scene,
      snapshot.source,
      snapshot.editHandles,
      source,
      setNodeAnchorOverlay,
      svgResult,
      bezierBendDraft,
      pathDraft,
      pathSegmentDraft,
      toolDraft,
      toolMode,
      pointSnapContext,
      interactionSvgRef,
      dragRef,
      setSnapLines,
      setToolCursorWorld,
      updateInitialPlacementTooltip,
      setDragTooltip,
      parseOptions,
      magnifierState,
      setMagnifierState,
      viewportRef
    ]
  );

  const onInteractionPointerLeave = useCallback(() => {
    if (toolMode === "magnify") {
      if (!magnifierState) {
        setNodeAnchorOverlay(null);
        setToolCursorWorld(null);
        setSnapLines([]);
      }
      return;
    }
    if (toolMode === "select" || toolDraft || bezierBendDraft || pathSegmentDraft || freehandDraft) {
      return;
    }
    setNodeAnchorOverlay(null);
    setToolCursorWorld(null);
    setSnapLines([]);
    setDragTooltip(null);
  }, [bezierBendDraft, freehandDraft, magnifierState, pathSegmentDraft, setDragTooltip, setNodeAnchorOverlay, setSnapLines, setToolCursorWorld, toolDraft, toolMode]);

  const onInteractionPointerEnter = useCallback(
    (event: ReactPointerEvent<SVGSVGElement>) => {
      if (dragRef.current) return;
      if (!svgResult || toolMode === "select") {
        setNodeAnchorOverlay(null);
        setDragTooltip(null);
        return;
      }
      if (toolMode === "magnify") {
        if (magnifierState?.pointerId !== event.pointerId) {
          setNodeAnchorOverlay(null);
          setToolCursorWorld(null);
          setSnapLines([]);
          setDragTooltip(null);
        }
        return;
      }
      if (toolMode === "addBucket") {
        setToolCursorWorld(null);
        setNodeAnchorOverlay(null);
        setSnapLines([]);
        setDragTooltip(null);
        return;
      }
      if (pathSegmentDraft) {
        return;
      }
      const clientPoint = makeClientPoint(px(event.clientX), px(event.clientY));
      const world = clientToWorldPoint(clientPoint, interactionSvgRef.current, svgResult.viewBox);
      if (!world) {
        setNodeAnchorOverlay(null);
        setDragTooltip(null);
        return;
      }
      if (toolMode === "addFreehand") {
        setToolCursorWorld(world);
        setNodeAnchorOverlay(null);
        setSnapLines([]);
        setDragTooltip(null);
        logSnapDebug({
          phase: "tool-hover-enter",
          snapshotMatchesSource: snapshot.source === source,
          dragKind: null,
          rawPoint: world,
          lines: []
        });
        return;
      }
      if (!snapshot.scene || snapshot.source !== source) {
        setToolCursorWorld(world);
        setNodeAnchorOverlay(null);
        setSnapLines([]);
        updateInitialPlacementTooltip(event, world);
        logSnapDebug({
          phase: "tool-hover-enter",
          note: !snapshot.scene ? "no scene available" : "stale snapshot/source mismatch",
          snapshotMatchesSource: snapshot.source === source,
          dragKind: null,
          rawPoint: world,
          lines: []
        });
        return;
      }

      const snapContext = pointSnapContext;
      if (!snapContext) return;
      const snapped = snapToolPointer({
        context: snapContext,
        pointer: world,
        kind: toolMode === "addPath" ? "line-end" : "node",
        modifiers: { ctrlOrMeta: event.ctrlKey || event.metaKey }
      });
      const showNodeAnchorsEnter =
        !toolDraft &&
        !bezierBendDraft &&
        (toolMode === "addLine" || toolMode === "addArrow" || toolMode === "addPath");
      const hoverEndpointAnchorOverlay = showNodeAnchorsEnter
        ? resolveEndpointAnchorSnap({
            bypass: event.ctrlKey || event.metaKey,
            pointerWorld: world,
            zoom: snapContext.zoom,
            nodeAnchorTargets,
            matrixCellAnchorHints
          })
        : null;
      const hoverEndpointAnchor = hoverEndpointAnchorOverlay?.snappedAnchor ?? null;
      const hoverPathEndpointEnter =
        toolMode === "addPath" && !pathDraft
          ? resolvePathEndpointSnap({
              bypass: event.ctrlKey || event.metaKey,
              pointerWorld: snapped.snappedPoint ?? world,
              zoom: canvasTransform.scale,
              editHandles: snapshot.editHandles,
              source,
              parseOptions
            })
          : null;
      const combinedOverlayEnter = mergePathEndpointIntoOverlay(hoverEndpointAnchorOverlay, hoverPathEndpointEnter);
      setNodeAnchorOverlay(
        combinedOverlayEnter && combinedOverlayEnter.visibleAnchors.length > 0
          ? combinedOverlayEnter
          : null
      );
      const closeCandidateWorld =
        toolMode === "addPath" &&
        pathDraft &&
        !(event.ctrlKey || event.metaKey) &&
        pathToolShouldClose(
          pathDraft,
          snapped.snappedPoint ?? world,
          pathToolCloseRadiusWorld(canvasTransform.scale)
        )
          ? pathDraft.startWorld
          : null;
      const cursorWorld = closeCandidateWorld ?? hoverPathEndpointEnter?.world ?? hoverEndpointAnchor?.world ?? snapped.snappedPoint ?? world;
      setToolCursorWorld(cursorWorld);
      updateInitialPlacementTooltip(event, cursorWorld);
      if (!toolDraft && !bezierBendDraft) {
        setSnapLines(snapped.targets ? pointerSnapLines(snapContext, cursorWorld, snapped.targets) : []);
      }
      logSnapDebug({
        phase: "tool-hover-enter",
        snapshotMatchesSource: true,
        dragKind: toolDraft ? "tool-create" : bezierBendDraft ? "tool-bezier-bend" : null,
        context: snapContext,
        rawPoint: world,
        snappedPoint: snapped.snappedPoint ?? world,
        offset: snapped.offset,
        lines: snapped.lines
      });
    },
    [
      canvasTransform.scale,
      logSnapDebug,
      nodeAnchorTargets,
      matrixCellAnchorHints,
      snapshot.scene,
      snapshot.source,
      snapshot.editHandles,
      source,
      setNodeAnchorOverlay,
      svgResult,
      bezierBendDraft,
      pathDraft,
      pathSegmentDraft,
      toolDraft,
      toolMode,
      pointSnapContext,
      interactionSvgRef,
      dragRef,
      setSnapLines,
      setToolCursorWorld,
      updateInitialPlacementTooltip,
      setDragTooltip,
      parseOptions,
      magnifierState
    ]
  );

  const onInteractionPointerUp = useCallback(
    (event: ReactPointerEvent<SVGSVGElement>) => {
      if (toolMode === "magnify") {
        const magnifier = magnifierState;
        if (magnifier?.pointerId === event.pointerId) {
          setNodeAnchorOverlay(null);
          setToolCursorWorld(null);
          setSnapLines([]);
          setMagnifierState(null);
          setDragCursorLock(null);
        }
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      }
      if (event.pointerType !== "touch") {
        return;
      }
      finalizePendingTouchViewportTap(event.pointerId);
    },
    [
      finalizePendingTouchViewportTap,
      magnifierState,
      setDragCursorLock,
      setMagnifierState,
      setNodeAnchorOverlay,
      setSnapLines,
      setToolCursorWorld,
      toolMode
    ]
  );

  const onInteractionLostPointerCapture = useCallback(
    (event: ReactPointerEvent<SVGSVGElement>) => {
      if (toolMode !== "magnify") {
        return;
      }
      const magnifier = magnifierState;
      if (magnifier?.pointerId !== event.pointerId) {
        return;
      }
      setNodeAnchorOverlay(null);
      setToolCursorWorld(null);
      setSnapLines([]);
      setMagnifierState(null);
      setDragCursorLock(null);
    },
    [magnifierState, setDragCursorLock, setMagnifierState, setNodeAnchorOverlay, setSnapLines, setToolCursorWorld, toolMode]
  );

  const onViewportPointerUp = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.pointerType !== "touch") {
        return;
      }
      finalizePendingTouchViewportTap(event.pointerId);
    },
    [finalizePendingTouchViewportTap]
  );

  return {
    onBackgroundClick,
    onViewportPointerDown,
    onViewportPointerUp,
    onInteractionPointerDown,
    onInteractionPointerUp,
    onInteractionLostPointerCapture,
    onInteractionPointerMove,
    onInteractionPointerLeave,
    onInteractionPointerEnter
  };
}

function mergePathEndpointIntoOverlay(
  nodeOverlay: { visibleAnchors: NodeAnchorTarget[]; snappedAnchor: NodeAnchorTarget | null } | null,
  pathEndpoint: { elementId: string; end: string; world: WorldPoint } | null
): { visibleAnchors: NodeAnchorTarget[]; snappedAnchor: NodeAnchorTarget | null } | null {
  if (!pathEndpoint && !nodeOverlay) return null;

  // Create a synthetic NodeAnchorTarget for the path endpoint
  const pathEndpointAnchor: NodeAnchorTarget | null = pathEndpoint
    ? {
        nodeName: `__path:${pathEndpoint.elementId}`,
        anchor: pathEndpoint.end,
        world: pathEndpoint.world,
        tier: "basic" as const
      }
    : null;

  const visibleAnchors = [
    ...(nodeOverlay?.visibleAnchors ?? []),
    ...(pathEndpointAnchor ? [pathEndpointAnchor] : [])
  ];

  // The snapped anchor: prefer path endpoint (it's the append target) over node anchors
  const snappedAnchor = pathEndpointAnchor ?? nodeOverlay?.snappedAnchor ?? null;

  return { visibleAnchors, snappedAnchor };
}
