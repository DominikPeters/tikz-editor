import { requireArrayValue } from "@tikz-editor/core/utils/collections";
import { pointerTolerancePtForScale } from "../ui/canvas-zoom";
import { editingIdentityRootId, reconcileEditingIdentities, updateDocumentIdentities, withEditingHandleIdentities } from "../editing-identities";
import { executeDocumentEdit } from "../edit-execution";
import type { EditActionResult } from "@tikz-editor/core/edit/actions";
import { editBeamerSlides, isDeckDocumentEditAction, isDeckEditAction } from "@tikz-editor/core/beamer/index";
import type {
  DocumentSession,
  DocumentSessions,
  EditorAction,
  EditorState,
  HistoryEntry,
  WorkspaceEphemeralState,
  WorkspacePersistedState
} from "./types";
import type { AssistantItem } from "../platform/types";
import { deriveSingleSourcePatch } from "./source-patch-diff";
import { applySourcePatches, patchesMatchSourceTransition } from "@tikz-editor/core/edit/source-patches";
import { formatDocumentRootId, parseDocumentRootId } from "@tikz-editor/core/document/root-id";
import { deckDrawingLayerRootId } from "../drawing-layer";
import {
  createDocumentSession,
  createInitialWorkspaceState,
  createUntitledDocumentSession,
  DEFAULT_CANVAS_TRANSFORM,
  DEFAULT_SOURCE,
  documentKindForSource,
  hydrateWorkspaceStateFromSeed,
  projectState,
  uiStateFromEditorState,
  workspaceStateFromEditorState,
  type WorkspaceSeed
} from "./workspace-state";
import { reconcileActiveRootSelection, snapshotRoots } from "../root-inventory";
import { deckFrameRootId, deckStepRootKey, rootKey, requestedDeckStep } from "../root-key";
import { DEFAULT_CANVAS_VIEW_PREFERENCES, type CanvasViewPreferences } from "./canvas-view-preferences";
export { DEFAULT_SOURCE, WORKSPACE_VERSION } from "./workspace-state";
const FREEHAND_SMOOTHING_MIN_PX = 4;
const FREEHAND_SMOOTHING_MAX_PX = 32;
const DEFAULT_FREEHAND_SMOOTHING_PX = 16;
const DEFAULT_BUCKET_FILL_COLOR = "blue!60";
const DEFAULT_ADD_SHAPE_PRESET = "rectangle";
const DEFAULT_ADD_MATRIX_ROWS = 2;
const DEFAULT_ADD_MATRIX_COLUMNS = 2;
const DEFAULT_CREATION_STROKE_COLOR = "black";
const DEFAULT_CREATION_FILL_COLOR = "none";
const MAX_DEVELOPER_LOGS = 80;
const MAX_DEVELOPER_LOG_MESSAGE_CHARS = 500;
const MAX_DEVELOPER_LOG_STRING_CHARS = 1_000;
const MAX_DEVELOPER_LOG_ARRAY_ITEMS = 20;
const MAX_DEVELOPER_LOG_OBJECT_KEYS = 24;
const MAX_DEVELOPER_LOG_DEPTH = 4;

function initialUiState(canvasViewPreferences: CanvasViewPreferences): WorkspaceEphemeralState {
  return {
    canvasViewPreferences,
    toolMode: "select",
    canvasTransform: DEFAULT_CANVAS_TRANSFORM,
    hoveredElementId: null,
    activeCanvasDragKind: null,
    activeSourceScrubSourceId: null,
    activeInspectorEditDocumentId: null,
    activeCanvasTextEditSourceId: null,
    canvasTextEditMask: null,
    showTransparencyGrid: false,
    snapModes: {
      grid: true,
      guides: true,
      points: true,
      gaps: true
    },
    showGuides: true,
    showDocumentBounds: true,
    freehandSmoothingPx: DEFAULT_FREEHAND_SMOOTHING_PX,
    bucketFillColor: DEFAULT_BUCKET_FILL_COLOR,
    selectedAddShape: DEFAULT_ADD_SHAPE_PRESET,
    selectedAddMatrixPreset: null,
    selectedAddMatrixRows: DEFAULT_ADD_MATRIX_ROWS,
    selectedAddMatrixColumns: DEFAULT_ADD_MATRIX_COLUMNS,
    creationStrokeColor: DEFAULT_CREATION_STROKE_COLOR,
    creationFillColor: DEFAULT_CREATION_FILL_COLOR,
    deckStepByRootKey: {},
    deckObjectSelection: null,
    deckBuildSelection: null,
    sourceReveal: null,
    deckPlaceholderSelection: null,
    fitToContentRequestToken: 0,
    fitToContentModeActive: true,
    canvasFitToContentScale: null,
    zoomRequestToken: 0,
    zoomRequestDirection: null,
    zoomScaleRequestToken: 0,
    zoomScaleRequestValue: null,
    zoomRectRequestToken: 0,
    zoomRectRequestValue: null,
    canvasStatusHint: null,
    showSourcePanel: true,
    showInspectorPanel: true,
    showObjectsPanel: true,
    showStylesPanel: true,
    showFiguresPanel: false,
    showBuildsPanel: false,
    showNotesPanel: false,
    showAssistantPanel: false,
    rightSidebarTab: "inspector",
    showDevPanel: false,
    developerLogs: [],
    snapDebug: null
  };
}

function actionLabel(kind: HistoryEntry["kind"]): string {
  switch (kind) {
    case "move": return "Moved element";
    case "move-handle": return "Edited handle";
    case "path-edit": return "Edited path";
    case "set-property": return "Changed property";
    case "add-element": return "Added element";
    case "delete": return "Deleted element";
    case "resize": return "Resized element";
    case "reorder": return "Reordered elements";
    case "align": return "Aligned elements";
    case "distribute": return "Distributed elements";
    case "flatten-foreach": return "Flattened foreach";
    case "text-edit": return "Edited text";
  }
}

function prependDeveloperLog(
  logs: WorkspaceEphemeralState["developerLogs"],
  entry: WorkspaceEphemeralState["developerLogs"][number]
): WorkspaceEphemeralState["developerLogs"] {
  return [compactDeveloperLogEntry(entry), ...logs].slice(0, MAX_DEVELOPER_LOGS);
}

function compactDeveloperLogEntry(
  entry: WorkspaceEphemeralState["developerLogs"][number]
): WorkspaceEphemeralState["developerLogs"][number] {
  return {
    ...entry,
    message: truncateDeveloperLogString(entry.message, MAX_DEVELOPER_LOG_MESSAGE_CHARS),
    data: entry.data === undefined ? undefined : compactDeveloperLogData(entry.data, 0)
  };
}

function compactDeveloperLogData(value: unknown, depth: number): unknown {
  if (value == null || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string") {
    return truncateDeveloperLogString(value, MAX_DEVELOPER_LOG_STRING_CHARS);
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (typeof value === "function" || typeof value === "symbol") {
    return `[${typeof value}]`;
  }
  if (depth >= MAX_DEVELOPER_LOG_DEPTH) {
    return "[truncated]";
  }
  if (Array.isArray(value)) {
    const compacted = value
      .slice(0, MAX_DEVELOPER_LOG_ARRAY_ITEMS)
      .map((item) => compactDeveloperLogData(item, depth + 1));
    if (value.length > MAX_DEVELOPER_LOG_ARRAY_ITEMS) {
      compacted.push(`[${value.length - MAX_DEVELOPER_LOG_ARRAY_ITEMS} more]`);
    }
    return compacted;
  }
  if (value instanceof Map) {
    return compactDeveloperLogData(Object.fromEntries([...value.entries()].slice(0, MAX_DEVELOPER_LOG_OBJECT_KEYS)), depth + 1);
  }
  if (value instanceof Set) {
    return compactDeveloperLogData([...value].slice(0, MAX_DEVELOPER_LOG_ARRAY_ITEMS), depth + 1);
  }
  const output: Record<string, unknown> = {};
  const entries = Object.entries(value);
  for (const [key, nested] of entries.slice(0, MAX_DEVELOPER_LOG_OBJECT_KEYS)) {
    output[key] = compactDeveloperLogData(nested, depth + 1);
  }
  if (entries.length > MAX_DEVELOPER_LOG_OBJECT_KEYS) {
    output.__truncatedKeys = entries.length - MAX_DEVELOPER_LOG_OBJECT_KEYS;
  }
  return output;
}

function truncateDeveloperLogString(value: string, maxChars: number): string {
  return value.length > maxChars ? `${value.slice(0, maxChars - 3)}...` : value;
}

function applyEditWarningToDocument(doc: DocumentSession, message: string | null): DocumentSession {
  const shouldEmit = message != null;
  const shouldClear = message == null && doc.lastEditWarningMessage != null;
  if (!shouldEmit && !shouldClear) {
    return doc;
  }
  return {
    ...doc,
    lastEditWarningMessage: message,
    lastEditWarningToken: doc.lastEditWarningToken + 1
  };
}

function readDocument(
  documents: DocumentSessions,
  documentId: string
): DocumentSession | undefined {
  return documents[documentId];
}

function hasDocument(documents: DocumentSessions, documentId: string): boolean {
  return readDocument(documents, documentId) !== undefined;
}

// Each undo step keeps its full source (consecutive steps share strings), so a
// long session on a large document is bounded by the oldest steps' bytes.
const MAX_HISTORY_ENTRIES = 1000;
const MAX_HISTORY_SOURCE_BYTES = 64 * 1024 * 1024;

function boundHistory(doc: DocumentSession): DocumentSession {
  let bytes = 0;
  let keepFrom = doc.history.length;
  while (keepFrom > 0 && doc.history.length - keepFrom < MAX_HISTORY_ENTRIES) {
    bytes += requireArrayValue(doc.history, keepFrom - 1).sourceAfter.length * 2;
    if (bytes > MAX_HISTORY_SOURCE_BYTES && keepFrom < doc.history.length) break;
    keepFrom -= 1;
  }
  // Only undoable steps go: redo steps after the current one stay replayable.
  keepFrom = Math.min(keepFrom, doc.historyIndex + 1);
  if (keepFrom <= 0) return doc;
  return { ...doc, history: doc.history.slice(keepFrom), historyIndex: doc.historyIndex - keepFrom };
}

function updateDocument(
  workspace: WorkspacePersistedState,
  documentId: string,
  updater: (doc: DocumentSession) => DocumentSession
): WorkspacePersistedState {
  const current = readDocument(workspace.documents, documentId);
  if (!current) {
    return workspace;
  }
  const updated = updateDocumentIdentities(current, updater(current));
  if (updated === current) {
    return workspace;
  }
  const next = updated.history === current.history ? updated : boundHistory(updated);
  return {
    ...workspace,
    documents: {
      ...workspace.documents,
      [documentId]: next
    }
  };
}

function rememberRecentDocument(workspace: WorkspacePersistedState, documentId: string): WorkspacePersistedState {
  if (!hasDocument(workspace.documents, documentId)) {
    return workspace;
  }
  const nextRecents = [
    documentId,
    ...workspace.recentDocumentIds.filter((id) => id !== documentId && hasDocument(workspace.documents, id))
  ].slice(0, 24);
  return {
    ...workspace,
    recentDocumentIds: nextRecents
  };
}

function activeDocumentIdFromAction(state: EditorState, documentId?: string): string {
  return documentId ?? state.activeDocumentId;
}

function mergeAssistantItem(items: AssistantItem[], nextItem: AssistantItem): AssistantItem[] {
  const index = items.findIndex((item) => item.id === nextItem.id);
  if (index < 0) {
    return [...items, nextItem];
  }
  const merged = [...items];
  merged[index] = { ...merged[index], ...nextItem };
  return merged;
}

function appendAssistantDelta(item: AssistantItem, deltaType: string, delta: string): AssistantItem {
  if (item.type === "agentMessage" && deltaType === "item/agentMessage/delta") {
    return { ...item, text: `${readAssistantText(item.text)}${delta}` };
  }
  if (item.type === "plan" && deltaType === "item/plan/delta") {
    return { ...item, text: `${readAssistantText(item.text)}${delta}` };
  }
  if (item.type === "reasoning") {
    if (deltaType === "item/reasoning/summaryTextDelta") {
      return { ...item, summary: `${readAssistantText(item.summary)}${delta}` };
    }
    if (deltaType === "item/reasoning/textDelta") {
      return { ...item, content: `${readAssistantText(item.content)}${delta}` };
    }
  }
  if (item.type === "commandExecution" && deltaType === "item/commandExecution/outputDelta") {
    return { ...item, aggregatedOutput: `${readAssistantText(item.aggregatedOutput)}${delta}` };
  }
  return item;
}

function readAssistantText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function makeInitialState(seed?: WorkspaceSeed, canvasViewPreferences = DEFAULT_CANVAS_VIEW_PREFERENCES): EditorState {
  const workspace = seed ? hydrateWorkspaceStateFromSeed(seed) : createInitialWorkspaceState();
  return projectState(workspace, initialUiState(canvasViewPreferences));
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  const previousWorkspace = workspaceStateFromEditorState(state);
  const previousUi = uiStateFromEditorState(state);
  if (action.type === "ASSISTANT_THREAD_READY" || action.type === "ASSISTANT_THREAD_LOADED" || action.type === "ASSISTANT_TURN_STATUS" || action.type === "ASSISTANT_ITEM_STARTED" || action.type === "ASSISTANT_ITEM_UPDATED" || action.type === "ASSISTANT_ITEM_COMPLETED" || action.type === "ASSISTANT_ITEM_DELTA" || action.type === "ASSISTANT_APPROVAL_REQUESTED" || action.type === "ASSISTANT_APPROVAL_CLEARED" || action.type === "ASSISTANT_SOURCE_UPDATED" || action.type === "ASSISTANT_SET_ERROR") {
    const assistantAction = action;
    const documentId = assistantAction.documentId ?? state.activeDocumentId;
    const generation = "sessionGeneration" in assistantAction ? assistantAction.sessionGeneration ?? 0 : 0;
    if (readDocument(state.documents, documentId)?.assistantSessionGeneration !== generation) return state;
  }
  let workspace = previousWorkspace;
  let ui = previousUi;
  const activeId = state.activeDocumentId;

  const projectedActive = readDocument(workspace.documents, activeId);
  if (
    projectedActive &&
    (
      projectedActive.source !== state.source ||
      projectedActive.sourceRevision !== state.sourceRevision ||
      projectedActive.activeRootId !== state.activeRootId ||
      projectedActive.snapshot !== state.snapshot ||
      projectedActive.pendingRequestId !== state.pendingRequestId ||
      projectedActive.lastEditChangedSourceIds !== state.lastEditChangedSourceIds ||
      projectedActive.lastEditChangeToken !== state.lastEditChangeToken ||
      projectedActive.lastEditPatches !== state.lastEditPatches ||
      projectedActive.lastEditPatchBaseRevision !== state.lastEditPatchBaseRevision ||
      projectedActive.lastEditWarningMessage !== state.lastEditWarningMessage ||
      projectedActive.lastEditWarningToken !== state.lastEditWarningToken ||
      projectedActive.history !== state.history ||
      projectedActive.historyIndex !== state.historyIndex ||
      projectedActive.selectedElementIds !== state.selectedElementIds ||
      projectedActive.focusedScopeId !== state.focusedScopeId ||
      projectedActive.activeHandleId !== state.activeHandleId
    )
  ) {
    workspace = updateDocument(workspace, activeId, (doc) => ({
      ...doc,
      source: state.source,
      sourceRevision: state.sourceRevision,
      activeRootId: state.activeRootId,
      snapshot: state.snapshot,
      pendingRequestId: state.pendingRequestId,
      lastEditChangedSourceIds: state.lastEditChangedSourceIds,
      lastEditChangeToken: state.lastEditChangeToken,
      lastEditPatches: state.lastEditPatches,
      lastEditPatchBaseRevision: state.lastEditPatchBaseRevision,
      lastEditWarningMessage: state.lastEditWarningMessage,
      lastEditWarningToken: state.lastEditWarningToken,
      history: state.history,
      historyIndex: state.historyIndex,
      selectedElementIds: state.selectedElementIds,
      focusedScopeId: state.focusedScopeId,
      activeHandleId: state.activeHandleId
    }));
  }

  switch (action.type) {
    case "NEW_DOCUMENT": {
      const untitledCount = Object.values(workspace.documents).filter((doc) => doc != null && doc.fileRef == null).length + 1;
      const next = createDocumentSession({
        source: action.source ?? DEFAULT_SOURCE,
        title: action.title ?? `Untitled ${untitledCount}`,
        activeRootId: action.activeRootId ?? null
      });
      workspace = {
        ...workspace,
        documents: { ...workspace.documents, [next.id]: next },
        tabOrder: [...workspace.tabOrder, next.id],
        activeDocumentId: next.id
      };
      workspace = rememberRecentDocument(workspace, next.id);
      break;
    }

    case "SWITCH_DOCUMENT": {
      if (!hasDocument(workspace.documents, action.documentId)) {
        return state;
      }
      workspace = {
        ...workspace,
        activeDocumentId: action.documentId
      };
      workspace = rememberRecentDocument(workspace, action.documentId);
      break;
    }

    case "SET_ACTIVE_ROOT": {
      const documentId = activeDocumentIdFromAction(state, action.documentId);
      const ref = parseDocumentRootId(action.rootId ?? "");
      const layer = ref?.kind === "beamer-frame-tikz" && ref.layer ? ref : null;
      const rootId = layer ? formatDocumentRootId({ kind: "beamer-frame", index: layer.frameIndex }) : action.rootId;
      workspace = updateDocument(workspace, documentId, (doc) =>
        doc.activeRootId === rootId && (!layer || doc.drawingLayerRootId === action.rootId)
          ? doc
          : {
              ...withoutDeckSlideSelection(doc),
              activeRootId: rootId,
              drawingLayerRootId: layer ? action.rootId : null,
              selectedElementIds: new Set(),
              hasInitializedRootSelection: true
            }
      );
      break;
    }

    case "SET_DRAWING_LAYER": {
      workspace = updateDocument(workspace, activeId, doc => ({ ...doc, drawingLayerRootId: action.rootId,
        selectedElementIds: new Set(), focusedScopeId: null }));
      break;
    }

    case "REORDER_TABS": {
      const fromIndex = workspace.tabOrder.indexOf(action.fromId);
      const toIndex = workspace.tabOrder.indexOf(action.toId);
      if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) break;
      const next = [...workspace.tabOrder];
      next.splice(fromIndex, 1);
      next.splice(toIndex, 0, action.fromId);
      workspace = { ...workspace, tabOrder: next };
      break;
    }

    case "CLOSE_DOCUMENT": {
      const closeId = action.documentId ?? workspace.activeDocumentId;
      if (!hasDocument(workspace.documents, closeId)) {
        return state;
      }
      const stepPrefix = `${closeId}::`;
      ui = {
        ...ui,
        deckStepByRootKey: Object.fromEntries(
          Object.entries(ui.deckStepByRootKey).filter(([key]) => !key.startsWith(stepPrefix))
        )
      };
      const nextOrder = workspace.tabOrder.filter((id) => id !== closeId);
      const nextDocs = { ...workspace.documents };
      delete nextDocs[closeId];
      if (nextOrder.length === 0) {
        const replacement = createUntitledDocumentSession();
        workspace = {
          ...workspace,
          documents: { [replacement.id]: replacement },
          tabOrder: [replacement.id],
          activeDocumentId: replacement.id,
          recentDocumentIds: [replacement.id]
        };
        break;
      }
      const nextActiveId =
        workspace.activeDocumentId === closeId
          ? nextOrder[Math.max(0, workspace.tabOrder.indexOf(closeId) - 1)] ?? requireArrayValue(nextOrder, 0)
          : workspace.activeDocumentId;
      workspace = {
        ...workspace,
        documents: nextDocs,
        tabOrder: nextOrder,
        activeDocumentId: nextActiveId,
        recentDocumentIds: workspace.recentDocumentIds.filter((id) => id !== closeId && hasDocument(nextDocs, id))
      };
      workspace = rememberRecentDocument(workspace, nextActiveId);
      break;
    }

    case "CLOSE_ALL_DOCUMENTS": {
      const replacement = createUntitledDocumentSession();
      ui = { ...ui, deckStepByRootKey: {} };
      workspace = {
        ...workspace,
        documents: { [replacement.id]: replacement },
        tabOrder: [replacement.id],
        activeDocumentId: replacement.id,
        recentDocumentIds: [replacement.id]
      };
      break;
    }

    case "MARK_DOCUMENT_SAVED": {
      const documentId = activeDocumentIdFromAction(state, action.documentId);
      workspace = updateDocument(workspace, documentId, (doc) => ({
        ...doc,
        savedSource: action.savedSource ?? doc.source,
        dirty: doc.source !== (action.savedSource ?? doc.source),
        fileRef: action.fileRef ?? doc.fileRef,
        title: (action.fileRef ?? doc.fileRef)?.name ?? doc.title,
        diskRevision: action.diskRevision !== undefined ? action.diskRevision : doc.diskRevision,
        lastKnownDiskSource: action.lastKnownDiskSource !== undefined ? action.lastKnownDiskSource : doc.lastKnownDiskSource,
        externalChangeStatus: "none"
      }));
      break;
    }

    case "REPLACE_DOCUMENT_SOURCE_FROM_DISK": {
      const documentId = activeDocumentIdFromAction(state, action.documentId);
      workspace = updateDocument(workspace, documentId, (doc) => ({
        ...doc,
        source: action.source,
        sourceRevision: doc.source === action.source ? doc.sourceRevision : doc.sourceRevision + 1,
        lastSourceChangeOrigin: "disk",
        savedSource: action.source,
        dirty: false,
        fileRef: action.fileRef ?? doc.fileRef,
        title: (action.fileRef ?? doc.fileRef)?.name ?? doc.title,
        diskRevision: action.diskRevision,
        lastKnownDiskSource: action.source,
        externalChangeStatus: "none",
        history: [],
        historyIndex: -1,
        lastEditChangedSourceIds: null,
        lastEditChangeToken: doc.lastEditChangeToken + 1,
        lastEditPatches: null,
        lastEditPatchBaseRevision: null,
        activeHandleId: null
      }));
      break;
    }

    case "SET_DOCUMENT_LINKED_FILE_STATUS": {
      const documentId = activeDocumentIdFromAction(state, action.documentId);
      workspace = updateDocument(workspace, documentId, (doc) => ({
        ...doc,
        externalChangeStatus: action.externalChangeStatus,
        diskRevision: action.diskRevision !== undefined ? action.diskRevision : doc.diskRevision,
        lastKnownDiskSource:
          action.lastKnownDiskSource !== undefined ? action.lastKnownDiskSource : doc.lastKnownDiskSource
      }));
      break;
    }

    case "CODE_EDITED": {
      const documentId = activeId;
      workspace = updateDocument(workspace, documentId, (doc) => {
        if (doc.assistantLockReason) {
          return doc;
        }
        if (action.source === doc.source) {
          return doc;
        }
        const scrubChangedSourceIds = ui.activeSourceScrubSourceId ? [ui.activeSourceScrubSourceId] : null;
        const scrubPatches = ui.activeSourceScrubSourceId
          ? deriveSingleSourcePatch(doc.source, action.source)
          : null;
        return {
          ...doc,
          source: action.source,
          sourceRevision: doc.sourceRevision + 1,
          lastSourceChangeOrigin: "source-editor",
          activeRootId: doc.activeRootId,
          lastEditChangedSourceIds: scrubChangedSourceIds,
          lastEditChangeToken: doc.lastEditChangeToken + 1,
          lastEditPatches: scrubPatches,
          lastEditPatchBaseRevision: scrubPatches ? doc.sourceRevision : null,
          lastEditWarningMessage: null,
          lastEditWarningToken:
            doc.lastEditWarningMessage != null
              ? doc.lastEditWarningToken + 1
              : doc.lastEditWarningToken,
          history: [],
          historyIndex: -1,
          activeHandleId: null,
          dirty: action.source !== doc.savedSource,
          externalChangeStatus: doc.externalChangeStatus === "none" ? "none" : doc.externalChangeStatus
        };
      });
      break;
    }

    case "COMPUTE_REQUESTED": {
      const documentId = activeDocumentIdFromAction(state, action.documentId);
      workspace = updateDocument(workspace, documentId, (doc) => ({ ...doc, pendingRequestId: action.requestId }));
      break;
    }

    case "SNAPSHOT_READY": {
      const documentId = activeDocumentIdFromAction(state, action.documentId);
      workspace = updateDocument(workspace, documentId, (doc) => {
        const isCurrentPendingRequest = action.requestId === doc.pendingRequestId;
        const canApplyIntermediateDragSnapshot =
          !isCurrentPendingRequest &&
          ui.activeCanvasDragKind != null &&
          action.snapshot.source !== doc.snapshot.source;
        if (!isCurrentPendingRequest && !canApplyIntermediateDragSnapshot) {
          return doc;
        }
        if (action.snapshot.overlayLayer?.pageCoordinates &&
          (doc.drawingLayerRootId ?? null) !== (action.snapshot.overlayLayer.requestedRootId ?? null)) return doc;
        const page = action.snapshot.deck?.activeFrame;
        if (page) {
          const expected = action.snapshot.deck?.frames.find(frame => frame.id === doc.activeRootId);
          const step = Math.min(Math.max(1, requestedDeckStep(ui.deckStepByRootKey, documentId, doc.activeRootId)), Math.max(1, page.stepCount));
          if (action.snapshot.source !== doc.source || page.layout.frameId !== page.frameId || page.layout.step !== page.step ||
            (expected && (page.frameId !== expected.id || page.step !== step))) return doc;
        }
        // A nested-figure snapshot (beamer document, tikz-shaped result)
        // publishes the parsed picture as its only root; the store's
        // nested root id is deliberately absent from that inventory, so
        // reconciliation must not drop it. When the picture disappears,
        // compute falls back to a deck snapshot and reconciliation then
        // recovers to a frame root as usual.
        const keepsNestedFigureRoot =
          action.snapshot.deck == null &&
          parseDocumentRootId(doc.activeRootId ?? "")?.kind === "beamer-frame-tikz" &&
          documentKindForSource(action.snapshot.source) === "beamer";
        const rootSelection = keepsNestedFigureRoot
          ? {
              activeRootId: doc.activeRootId,
              hasInitializedRootSelection: doc.hasInitializedRootSelection
            }
          : reconcileActiveRootSelection({
              activeRootId: doc.activeRootId,
              hasInitializedRootSelection: doc.hasInitializedRootSelection,
              previousRootCount: snapshotRoots(doc.snapshot).length,
              roots: snapshotRoots(action.snapshot)
            });
        const matchesCurrent = action.snapshot.source === doc.source;
        const identities = matchesCurrent ? reconcileEditingIdentities(doc.editingIdentityRoots?.[editingIdentityRootId(action.snapshot) ?? ""] ?? doc.editingIdentities, action.snapshot, doc.id, doc.nextEditingIdentityId) : undefined;
        const byIdentity = new Map(identities?.entries.map(entry => [entry.id, entry.sourceId]));
        const roots = identities ? { ...doc.editingIdentityRoots, [identities.rootId ?? ""]: { ...identities, selection: null } } : doc.editingIdentityRoots;
        const history = [...doc.history];
        if (identities) {
          const currentEntry = history.at(doc.historyIndex < 0 ? history.length : doc.historyIndex);
          if (currentEntry?.sourceAfter === doc.source) history[doc.historyIndex] = { ...currentEntry, identitiesAfter: identities, ...(roots !== undefined ? { identityRootsAfter: roots } : {}) };
          const undoneEntry = history.at(doc.historyIndex + 1);
          if (undoneEntry?.sourceBefore === doc.source) history[doc.historyIndex + 1] = { ...undoneEntry, identitiesBefore: identities, ...(roots !== undefined ? { identityRootsBefore: roots } : {}) };
        }
        // Parts of a pgfplots axis (plots, labels, legend) keep their ids across edits of the axis; keep them selected.
        const keptAxisParts = [...doc.selectedElementIds].filter(id => /^axis:\d+:/u.test(id) &&
          action.snapshot.scene?.elements.some(element => element.sourceRef.sourceId === id));
        const identitySelection = identities?.selection?.flatMap(id => byIdentity.get(id) ?? []);
        const recoveredSelection = identitySelection && keptAxisParts.length > 0
          ? [...new Set([...identitySelection, ...keptAxisParts])] : identitySelection;
        const selectedElementIds = recoveredSelection && (recoveredSelection.length !== doc.selectedElementIds.size ||
          recoveredSelection.some(id => !doc.selectedElementIds.has(id)))
          ? new Set(recoveredSelection) : doc.selectedElementIds;
        const nextEditingIdentityId = identities?.nextId ?? doc.nextEditingIdentityId;
        const editingIdentities = identities ? { ...identities, selection: null } : doc.editingIdentities;
        const drawingLayerRootId = action.snapshot.overlayLayer?.pageCoordinates ? action.snapshot.overlayLayer.rootId : doc.drawingLayerRootId;
        return {
          ...doc,
          history: identities ? history : doc.history,
          ...(roots !== undefined ? { editingIdentityRoots: roots } : {}),
          ...(nextEditingIdentityId !== undefined ? { nextEditingIdentityId } : {}),
          ...(matchesCurrent ? { editingTargetsStale: false } : {}),
          ...(editingIdentities !== undefined ? { editingIdentities } : {}),
          selectedElementIds,
          focusedScopeId: identities && doc.editingIdentities?.focused
            ? byIdentity.get(doc.editingIdentities.focused) ?? null : doc.focusedScopeId,
          snapshot: identities ? withEditingHandleIdentities(action.snapshot, identities) : action.snapshot,
          activeRootId: rootSelection.activeRootId,
          ...(drawingLayerRootId !== undefined ? { drawingLayerRootId } : {}),
          hasInitializedRootSelection: rootSelection.hasInitializedRootSelection,
          pendingRequestId: isCurrentPendingRequest ? null : doc.pendingRequestId,
          activeHandleId:
            doc.activeHandleId && action.snapshot.editHandles.some((handle) => handle.id === doc.activeHandleId)
              ? doc.activeHandleId
              : null
        };
      });
      break;
    }

    case "SET_RIGHT_SIDEBAR_TAB":
      if (ui.rightSidebarTab === action.tab) {
        return state;
      }
      ui = { ...ui, rightSidebarTab: action.tab, showInspectorPanel: true };
      break;

    case "ASSISTANT_THREAD_READY": {
      const documentId = activeDocumentIdFromAction(state, action.documentId);
      workspace = updateDocument(workspace, documentId, (doc) => ({
        ...doc,
        assistantThreadId: action.threadId,
        assistantWorkspacePath: action.workspacePath,
        assistantFigurePath: action.figurePath,
        assistantPreviewPath: action.previewPath,
        assistantError: null
      }));
      break;
    }

    case "ASSISTANT_THREAD_LOADED": {
      const documentId = activeDocumentIdFromAction(state, action.documentId);
      workspace = updateDocument(workspace, documentId, (doc) => ({
        ...doc,
        assistantThreadId: action.state.threadId,
        assistantWorkspacePath: action.state.workspacePath,
        assistantFigurePath: action.state.figurePath,
        assistantPreviewPath: action.state.previewPath,
        assistantItems: action.state.items,
        assistantError: null
      }));
      break;
    }

    case "ASSISTANT_NEW_CHAT": {
      const documentId = activeDocumentIdFromAction(state, action.documentId);
      workspace = updateDocument(workspace, documentId, (doc) => ({
        ...doc,
        assistantSessionGeneration: doc.assistantSessionGeneration + 1,
        assistantThreadId: null,
        assistantWorkspacePath: null,
        assistantFigurePath: null,
        assistantPreviewPath: null,
        assistantItems: [],
        assistantPendingApprovals: [],
        assistantTurnStatus: "idle",
        assistantCurrentTurnId: null,
        assistantLockReason: null,
        assistantLastSourceRevision: null,
        assistantError: null
      }));
      break;
    }

    case "ASSISTANT_TURN_STATUS": {
      const documentId = activeDocumentIdFromAction(state, action.documentId);
      workspace = updateDocument(workspace, documentId, (doc) => ({
        ...doc,
        assistantTurnStatus: action.status,
        assistantCurrentTurnId: action.turnId ?? (action.status === "idle" ? null : doc.assistantCurrentTurnId),
        assistantLockReason:
          action.status === "starting" || action.status === "inProgress"
            ? "Assistant is editing this figure."
            : null,
        assistantError: action.error ?? (action.status === "failed" ? doc.assistantError : doc.assistantError)
      }));
      break;
    }

    case "ASSISTANT_ITEM_STARTED":
    case "ASSISTANT_ITEM_UPDATED":
    case "ASSISTANT_ITEM_COMPLETED": {
      const documentId = activeDocumentIdFromAction(state, action.documentId);
      const item = action.item;
      workspace = updateDocument(workspace, documentId, (doc) => ({
        ...doc,
        assistantItems: mergeAssistantItem(
          item.type === "userMessage"
            ? doc.assistantItems.filter((entry) => !entry.id.startsWith("optimistic-user-message:"))
            : doc.assistantItems,
          item
        )
      }));
      break;
    }

    case "ASSISTANT_ITEM_DELTA": {
      const documentId = activeDocumentIdFromAction(state, action.documentId);
      workspace = updateDocument(workspace, documentId, (doc) => {
        const index = doc.assistantItems.findIndex((item) => item.id === action.itemId);
        if (index < 0) {
          return doc;
        }
        const nextItems = [...doc.assistantItems];
        nextItems[index] = appendAssistantDelta(requireArrayValue(nextItems, index), action.deltaType, action.delta);
        return {
          ...doc,
          assistantItems: nextItems
        };
      });
      break;
    }

    case "ASSISTANT_APPROVAL_REQUESTED": {
      const documentId = activeDocumentIdFromAction(state, action.documentId);
      workspace = updateDocument(workspace, documentId, (doc) => ({
        ...doc,
        assistantPendingApprovals: [
          ...doc.assistantPendingApprovals.filter((approval) => approval.requestId !== action.approval.requestId),
          action.approval
        ]
      }));
      break;
    }

    case "ASSISTANT_APPROVAL_CLEARED": {
      const documentId = activeDocumentIdFromAction(state, action.documentId);
      workspace = updateDocument(workspace, documentId, (doc) => ({
        ...doc,
        assistantPendingApprovals: doc.assistantPendingApprovals.filter((approval) => approval.requestId !== action.requestId)
      }));
      break;
    }

    case "ASSISTANT_SOURCE_UPDATED": {
      const documentId = activeDocumentIdFromAction(state, action.documentId);
      workspace = updateDocument(workspace, documentId, (doc) => {
        if (doc.assistantLastSourceRevision === action.revisionToken || doc.source === action.source) {
          return {
            ...doc,
            assistantLastSourceRevision: action.revisionToken
          };
        }
        const truncated = doc.history.slice(0, doc.historyIndex + 1);
        const mergeKey = action.historyMergeKey ?? "assistant-turn";
        const lastIndex = truncated.length - 1;
        const lastEntry = truncated.at(lastIndex);
        const nextEntry: HistoryEntry = {
          kind: "set-property",
          label: "AI assistant edit",
          mergeKey,
          forward: [],
          sourceBefore: lastEntry?.mergeKey === mergeKey ? lastEntry.sourceBefore : doc.source,
          sourceAfter: action.source
        };
        const nextHistory =
          lastEntry?.mergeKey === mergeKey
            ? [...truncated.slice(0, -1), nextEntry]
            : [...truncated, nextEntry];
        return {
          ...doc,
          source: action.source,
          sourceRevision: doc.sourceRevision + 1,
          lastSourceChangeOrigin: "assistant",
          lastEditChangedSourceIds: null,
          lastEditChangeToken: doc.lastEditChangeToken + 1,
          lastEditPatches: null,
          lastEditPatchBaseRevision: null,
          lastEditWarningMessage: null,
          lastEditWarningToken:
            doc.lastEditWarningMessage != null
              ? doc.lastEditWarningToken + 1
              : doc.lastEditWarningToken,
          history: nextHistory,
          historyIndex: nextHistory.length - 1,
          activeHandleId: null,
          dirty: action.source !== doc.savedSource,
          assistantLastSourceRevision: action.revisionToken,
          assistantError: null
        };
      });
      break;
    }

    case "ASSISTANT_SET_ERROR": {
      const documentId = activeDocumentIdFromAction(state, action.documentId);
      workspace = updateDocument(workspace, documentId, (doc) => ({
        ...doc,
        assistantError: action.message
      }));
      break;
    }

    case "APPLY_EDIT_ACTION": {
      const documentId = action.documentId ?? activeId;
      const activeDoc = readDocument(workspace.documents, documentId);
      if (!activeDoc) {
        return state;
      }
      if (action.expectedDocumentRevision && (
        action.expectedDocumentRevision.documentId !== documentId ||
        action.expectedDocumentRevision.sourceRevision !== activeDoc.sourceRevision ||
        action.precomputedSource !== activeDoc.source
      )) return state;
      const resultOwnsGesture = documentId === state.activeDocumentId && state.activeCanvasDragKind != null && action.precomputedSource === activeDoc.source &&
        action.precomputedResult?.geometryBaseSource != null && action.precomputedResult.identityMoves != null;
      if (activeDoc.editingTargetsStale && activeDoc.snapshot.source !== activeDoc.source && !resultOwnsGesture && !isDeckDocumentEditAction(action.action)) {
        workspace = updateDocument(workspace, documentId, doc => applyEditWarningToDocument(doc, "The figure is still catching up with the source edit."));
        break;
      }
      if (activeDoc.assistantLockReason) {
        return state;
      }
      const isBeamerDocument = documentKindForSource(activeDoc.source) === "beamer";
      // Mode is a function of (document kind, active root): a beamer
      // document with a nested tikzpicture root active behaves as a tikz
      // editor over the masked snapshot, not as a deck.
      const nestedTikzRootActive =
        isBeamerDocument &&
        parseDocumentRootId(activeDoc.activeRootId ?? "")?.kind === "beamer-frame-tikz";
      const isDeckMode = isBeamerDocument && !nestedTikzRootActive;
      if (isDeckMode && !isDeckEditAction(action.action) && !activeDoc.snapshot.overlayLayer) {
        // Tikz edit actions would corrupt the deck source; decks accept only
        // the deck action family.
        workspace = updateDocument(workspace, documentId, (doc) =>
          applyEditWarningToDocument(doc, "Slide editing is not available yet — edit the source panel instead."));
        break;
      }
      if (!isDeckMode && isDeckEditAction(action.action)) {
        return state;
      }
      let result: EditActionResult;
      if (
        action.precomputedResult != null &&
        (action.precomputedSource == null || action.precomputedSource === activeDoc.source)
      ) {
        result = action.precomputedResult;
      } else {
        const pointerTolerancePt = pointerTolerancePtForScale(state.canvasTransform.scale);
        result = executeDocumentEdit({ ...activeDoc, documentId }, action.action, {
          parseOptions: { ...action.parseOptions,
            propertyWriteMode: action.parseOptions?.propertyWriteMode ?? (action.recordInHistory === false ? "preview" : "commit") },
          ...(pointerTolerancePt === undefined ? {} : { pointerTolerancePt })
        });
      }

      if (result.kind !== "success" && result.kind !== "partial") {
        const message =
          result.kind === "unsupported"
            ? `Edit action skipped: ${result.reason}`
            : `Edit action failed: ${result.message}`;
        workspace = updateDocument(workspace, documentId, (doc) => applyEditWarningToDocument(doc, message));
        break;
      }

      const editingTargetsStale = ![
        "moveElement", "moveElements", "moveHandle", "resizeElement", "rotateElement", "setProperty", "setProperties",
        "alignElements", "distributeElements", "updateNodeText", "movePathAttachedNode"
      ].includes(action.action.kind);
      const actionWarning = result.kind === "partial" ? result.reason : null;
      const incrementalChangedSourceIds =
        isDeckEditAction(action.action)
            // Deck edits reconcile immediately (like session text edits):
            // an empty list skips the typing debounce without claiming an
            // incremental hint.
            ? (result.changedSourceIds ?? [])
            : (result.changedSourceIds ?? null);
      const incrementalPatches = result.patches;

      if (result.newSource === activeDoc.source) {
        if (actionWarning) {
          workspace = updateDocument(workspace, documentId, (doc) => applyEditWarningToDocument(doc, actionWarning));
          break;
        }
        return state;
      }

      if (
        action.action.kind === "deckDeleteObject" &&
        ui.deckObjectSelection?.objectId === action.action.objectId &&
        ui.deckObjectSelection.documentId === documentId
      ) {
        ui = { ...ui, deckObjectSelection: null };
      }

      if (action.canvasTextEditMask) {
        ui = {
          ...ui,
          canvasTextEditMask: {
            documentId,
            elementId: action.canvasTextEditMask.elementId,
            span: action.canvasTextEditMask.span,
            sourceRevision: activeDoc.sourceRevision + 1
          }
        };
      }

      const nextSelection: ReadonlySet<string> = result.selectedSourceIds
        ? new Set<string>(result.selectedSourceIds)
        : activeDoc.selectedElementIds;
      const nextFocusedScopeId =
        result.selectedSourceIds?.length === 0 &&
        (action.action.kind === "deleteElement" ||
          action.action.kind === "deleteElements" ||
          action.action.kind === "deleteAdornment")
          ? null
          : activeDoc.focusedScopeId;
      const recordInHistory = action.recordInHistory ?? true;

      if (!recordInHistory) {
        workspace = updateDocument(workspace, documentId, (doc) => ({
          ...withoutPendingIdentityMoves(doc),
          source: result.newSource,
          ...(result.identityMoves !== undefined ? { pendingIdentityMoves: result.identityMoves } : {}),
          editingTargetsStale,
          sourceRevision: doc.sourceRevision + 1,
          lastSourceChangeOrigin: "edit-command",
          lastEditChangedSourceIds: incrementalChangedSourceIds,
          lastEditChangeToken: doc.lastEditChangeToken + 1,
          lastEditPatches: incrementalPatches,
          lastEditPatchBaseRevision: incrementalPatches.length > 0 ? doc.sourceRevision : null,
          lastEditWarningMessage: actionWarning,
          lastEditWarningToken:
            actionWarning != null || doc.lastEditWarningMessage != null
              ? doc.lastEditWarningToken + 1
              : doc.lastEditWarningToken,
          selectedElementIds: nextSelection,
          focusedScopeId: nextFocusedScopeId,
          activeHandleId: null,
          dirty: result.newSource !== doc.savedSource
        }));
        break;
      }

      const historyKind: HistoryEntry["kind"] =
        action.action.kind === "deckDeleteObject" ? "delete" :
        action.action.kind === "deckDuplicateObject" ? "add-element" :
        isDeckEditAction(action.action) ? "set-property" :
        action.action.kind === "moveElement" || action.action.kind === "moveElements" ? "move" :
        action.action.kind === "moveHandle" || action.action.kind === "connectHandle" || action.action.kind === "moveAdornment" ? "move-handle" :
        action.action.kind === "splitPath" || action.action.kind === "joinPaths" || action.action.kind === "toggleClosedPath" ||
        action.action.kind === "deletePathPoint" || action.action.kind === "setPathPointKind" ? "path-edit" :
        action.action.kind === "setProperty" || action.action.kind === "setProperties" || action.action.kind === "rotateElement" || action.action.kind === "updateNodeText" ||
        action.action.kind === "positionNodeRelativeTo" || action.action.kind === "convertNodePositionToAbsolute" ? "set-property" :
        action.action.kind === "alignElements" ? "align" :
        action.action.kind === "distributeElements" ? "distribute" :
        action.action.kind === "reorderElements" ? "reorder" :
        action.action.kind === "flattenForeach" ? "flatten-foreach" :
        action.action.kind === "groupElements" ? "add-element" :
        action.action.kind === "ungroupElements" ? "delete" :
        action.action.kind === "addElement" || action.action.kind === "addNodeAdornment" ? "add-element" :
        action.action.kind === "duplicateElements" || action.action.kind === "pasteStatements" || action.action.kind === "duplicateAdornment" ? "add-element" :
        action.action.kind === "deleteElement" || action.action.kind === "deleteElements" || action.action.kind === "deleteAdornment" ? "delete" :
        "resize";

      const truncated = activeDoc.history.slice(0, activeDoc.historyIndex + 1);
      const properties = action.action.kind === "setProperty" ? [action.action]
        : action.action.kind === "setProperties" ? action.action.actions : undefined;
      const mergeKey = action.historyMergeKey ?? (properties ? `property:${documentId}:${activeDoc.sourceRevision + 1}` : undefined);
      const lastIndex = truncated.length - 1;
      const lastEntry = truncated.at(lastIndex);

      if (
        mergeKey &&
        lastEntry?.mergeKey === mergeKey &&
        lastEntry.kind === historyKind
      ) {
        const nextHistory = [...truncated];
        nextHistory[lastIndex] = {
          ...lastEntry,
          label: lastEntry.label,
          forward: result.patches,
          sourceAfter: result.newSource,
          selectedElementIdsAfter: [...nextSelection]
        };
        workspace = updateDocument(workspace, documentId, (doc) => ({
          ...withoutPendingIdentityMoves(doc),
          source: result.newSource,
          ...(result.identityMoves !== undefined ? { pendingIdentityMoves: result.identityMoves } : {}),
          editingTargetsStale,
          sourceRevision: doc.sourceRevision + 1,
          lastSourceChangeOrigin: "edit-command",
          lastEditChangedSourceIds: incrementalChangedSourceIds,
          lastEditChangeToken: doc.lastEditChangeToken + 1,
          lastEditPatches: incrementalPatches,
          lastEditPatchBaseRevision: incrementalPatches.length > 0 ? doc.sourceRevision : null,
          lastEditWarningMessage: actionWarning,
          lastEditWarningToken:
            actionWarning != null || doc.lastEditWarningMessage != null
              ? doc.lastEditWarningToken + 1
              : doc.lastEditWarningToken,
          selectedElementIds: nextSelection,
          focusedScopeId: nextFocusedScopeId,
          activeHandleId: null,
          history: nextHistory,
          historyIndex: lastIndex,
          dirty: result.newSource !== doc.savedSource
        }));
        break;
      }

      const entry: HistoryEntry = {
        kind: historyKind,
        label: actionLabel(historyKind),
        ...(mergeKey !== undefined ? { mergeKey } : {}),
        forward: result.patches,
        sourceBefore: activeDoc.source,
        sourceAfter: result.newSource,
        selectedElementIdsBefore: [...activeDoc.selectedElementIds],
        selectedElementIdsAfter: [...nextSelection]
      };

      workspace = updateDocument(workspace, documentId, (doc) => ({
        ...withoutPendingIdentityMoves(doc),
        source: result.newSource,
        ...(result.identityMoves !== undefined ? { pendingIdentityMoves: result.identityMoves } : {}),
        editingTargetsStale,
        sourceRevision: doc.sourceRevision + 1,
        lastSourceChangeOrigin: "edit-command",
        lastEditChangedSourceIds: incrementalChangedSourceIds,
        lastEditChangeToken: doc.lastEditChangeToken + 1,
        lastEditPatches: incrementalPatches,
        lastEditPatchBaseRevision: incrementalPatches.length > 0 ? doc.sourceRevision : null,
        lastEditWarningMessage: actionWarning,
        lastEditWarningToken:
          actionWarning != null || doc.lastEditWarningMessage != null
            ? doc.lastEditWarningToken + 1
            : doc.lastEditWarningToken,
        selectedElementIds: nextSelection,
        focusedScopeId: nextFocusedScopeId,
        activeHandleId: null,
        history: [...truncated, entry],
        historyIndex: truncated.length,
        dirty: result.newSource !== doc.savedSource
      }));
      break;
    }

    case "SELECT_DECK_SLIDES": {
      workspace = updateDocument(workspace, action.documentId, doc => doc.sourceRevision !== action.baseRevision ? doc : ({
        ...doc,
        deckSlideSelection: { source: doc.source, frameIds: action.frameIds, anchorId: action.anchorId },
        activeRootId: action.activeFrameId ?? doc.activeRootId,
        hasInitializedRootSelection: true,
      }));
      break;
    }

    case "EDIT_DECK_SLIDES": {
      const doc = readDocument(workspace.documents, action.documentId);
      if (doc?.sourceRevision !== action.baseRevision || doc.assistantLockReason ||
        ui.activeCanvasTextEditSourceId || ui.activeInspectorEditDocumentId || action.documentId !== activeId) return state;
      const result = editBeamerSlides(doc.source, action.edit, { ...(action.allowWarnings !== undefined ? { allowWarnings: action.allowWarnings } : {}) });
      if (!result) return state;
      const prefix = `${doc.id}::`;
      const stepsBefore = Object.fromEntries(Object.entries(ui.deckStepByRootKey).filter(([key]) => key.startsWith(prefix)));
      const previousSteps = new Map(Object.entries(stepsBefore));
      const stepsAfter: Record<string, number> = {};
      for (const [oldId, newId] of Object.entries(result.frameIds)) {
        const step = previousSteps.get(rootKey(doc.id, oldId));
        if (step != null && newId != null) stepsAfter[rootKey(doc.id, newId)] = step;
      }
      const activeRoot = parseDocumentRootId(doc.activeRootId ?? "");
      const activeFrameId = activeRoot?.kind === "beamer-frame-tikz" ? formatDocumentRootId({ kind: "beamer-frame", index: activeRoot.frameIndex }) : doc.activeRootId;
      const before = {
        selection: doc.deckSlideSelection?.source === doc.source ? doc.deckSlideSelection :
          { source: doc.source, frameIds: activeFrameId ? [activeFrameId] : [], anchorId: activeFrameId },
        activeRootId: doc.activeRootId, steps: stepsBefore,
      };
      const after = {
        selection: { source: result.source, frameIds: result.selectedFrameIds, anchorId: result.selectedFrameIds.at(0) ?? null },
        activeRootId: (action.edit.kind === "move" || action.edit.kind === "delete") && activeFrameId ?
          result.frameIds[activeFrameId] ?? result.selectedFrameIds.at(0) ?? null : result.selectedFrameIds.at(0) ?? null,
        steps: stepsAfter,
      };
      const kind = action.edit.kind;
      const entry: HistoryEntry = {
        kind: kind === "move" ? "reorder" : kind === "delete" ? "delete" : "add-element",
        label: kind === "move" ? "Move slides" : kind === "duplicate" ? "Duplicate slides" : kind === "paste" ? "Paste slides" : kind === "delete" ? "Delete slides" : "New slide",
        sourceBefore: doc.source, sourceAfter: result.source, forward: result.patches,
        deckSlidesBefore: before, deckSlidesAfter: after,
      };
      const history = [...doc.history.slice(0, doc.historyIndex + 1), entry];
      workspace = updateDocument(workspace, doc.id, current => ({
        ...current, source: result.source, sourceRevision: current.sourceRevision + 1,
        lastSourceChangeOrigin: "edit-command",
        activeRootId: after.activeRootId, hasInitializedRootSelection: true, deckSlideSelection: after.selection,
        lastEditPatches: result.patches, lastEditPatchBaseRevision: current.sourceRevision,
        lastEditChangedSourceIds: [], lastEditChangeToken: current.lastEditChangeToken + 1,
        lastEditWarningMessage: null, history, historyIndex: history.length - 1,
        selectedElementIds: new Set(), activeHandleId: null, dirty: result.source !== current.savedSource,
      }));
      ui = { ...ui, deckObjectSelection: null, deckBuildSelection: null,
        deckPlaceholderSelection: result.placeholder ? { documentId: doc.id, sourceRevision: doc.sourceRevision + 1, span: result.placeholder } : null,
        deckStepByRootKey: { ...Object.fromEntries(Object.entries(ui.deckStepByRootKey).filter(([key]) => !key.startsWith(prefix))), ...stepsAfter } };
      break;
    }

    case "APPLY_SOURCE_PATCHES": {
      const documentId = activeDocumentIdFromAction(state, action.documentId);
      const activeDoc = readDocument(workspace.documents, documentId);
      if (!activeDoc || activeDoc.assistantLockReason) {
        return state;
      }
      if (action.baseRevision !== activeDoc.sourceRevision) {
        workspace = updateDocument(workspace, documentId, (doc) =>
          applyEditWarningToDocument(
            doc,
            "Text edit skipped because the source changed."
          ));
        break;
      }
      const applied = applySourcePatches(activeDoc.source, action.patches);
      if (applied.kind !== "success") {
        workspace = updateDocument(workspace, documentId, (doc) =>
          applyEditWarningToDocument(
            doc,
            `Text edit failed: ${applied.reason}.`
          ));
        break;
      }
      if (applied.source === activeDoc.source) {
        return state;
      }

      if (action.canvasTextEditMask) {
        ui = {
          ...ui,
          canvasTextEditMask: {
            documentId,
            elementId: action.canvasTextEditMask.elementId,
            span: action.canvasTextEditMask.span,
            sourceRevision: activeDoc.sourceRevision + 1
          }
        };
      }

      const truncated = activeDoc.history.slice(0, activeDoc.historyIndex + 1);
      const lastIndex = truncated.length - 1;
      const lastEntry = truncated.at(lastIndex);
      let history: HistoryEntry[];
      let historyIndex: number;
      if (
        action.historyMergeKey &&
        lastEntry?.mergeKey === action.historyMergeKey &&
        lastEntry.kind === "text-edit"
      ) {
        history = [...truncated];
        history[lastIndex] = {
          ...lastEntry,
          label: actionLabel("text-edit"),
          forward: action.patches,
          sourceAfter: applied.source,
          selectedElementIdsAfter: [...activeDoc.selectedElementIds]
        };
        historyIndex = lastIndex;
      } else {
        history = [
          ...truncated,
          {
            kind: "text-edit",
            label: actionLabel("text-edit"),
            ...(action.historyMergeKey !== undefined ? { mergeKey: action.historyMergeKey } : {}),
            forward: action.patches,
            sourceBefore: activeDoc.source,
            sourceAfter: applied.source,
            selectedElementIdsBefore: [...activeDoc.selectedElementIds],
            selectedElementIdsAfter: [...activeDoc.selectedElementIds]
          }
        ];
        historyIndex = truncated.length;
      }

      workspace = updateDocument(workspace, documentId, (doc) => ({
        ...doc,
        source: applied.source,
        sourceRevision: doc.sourceRevision + 1,
        lastSourceChangeOrigin: "edit-command",
        lastEditChangedSourceIds: [...action.changedSourceIds],
        lastEditChangeToken: doc.lastEditChangeToken + 1,
        lastEditPatches: action.patches,
        lastEditPatchBaseRevision:
          action.patches.length > 0 ? doc.sourceRevision : null,
        lastEditWarningMessage: null,
        lastEditWarningToken:
          doc.lastEditWarningMessage != null
            ? doc.lastEditWarningToken + 1
            : doc.lastEditWarningToken,
        activeHandleId: null,
        history,
        historyIndex,
        dirty: applied.source !== doc.savedSource
      }));
      break;
    }

    case "SET_SOURCE_TRANSIENT": {
      const documentId = activeDocumentIdFromAction(state, action.documentId);
      workspace = updateDocument(workspace, documentId, (doc) => {
        if (doc.assistantLockReason ||
          (action.expectedSourceRevision != null && doc.sourceRevision !== action.expectedSourceRevision) ||
          (action.expectedSource != null && doc.source !== action.expectedSource)) {
          return doc;
        }
        if (action.source === doc.source) {
          return doc;
        }
        if ((action.patches || action.identityMoves) && (
          !action.patches || action.expectedSource == null || action.expectedSourceRevision == null ||
          !patchesMatchSourceTransition(doc.source, action.source, action.patches)
        )) return doc;
        const patches = action.patches ?? deriveSingleSourcePatch(doc.source, action.source);
        return {
          ...withoutPendingIdentityMoves(doc),
          source: action.source,
          ...(action.identityMoves !== undefined ? { pendingIdentityMoves: action.identityMoves } : {}),
          sourceRevision: doc.sourceRevision + 1,
          lastSourceChangeOrigin: "edit-command",
          lastEditChangedSourceIds: action.changedSourceIds ?? null,
          lastEditChangeToken: doc.lastEditChangeToken + 1,
          lastEditPatches: patches,
          lastEditPatchBaseRevision: patches?.length ? doc.sourceRevision : null,
          lastEditWarningMessage: null,
          lastEditWarningToken:
            doc.lastEditWarningMessage != null
              ? doc.lastEditWarningToken + 1
              : doc.lastEditWarningToken,
          activeHandleId: null,
          dirty: action.source !== doc.savedSource
        };
      });
      break;
    }

    case "UNDO": {
      const doc = readDocument(workspace.documents, activeId);
      if (!doc || doc.historyIndex < 0) {
        return state;
      }
      const entry = doc.history.at(doc.historyIndex);
      if (!entry) {
        return state;
      }
      workspace = updateDocument(workspace, activeId, (current) => ({
        ...withoutEditingIdentities(current),
        source: entry.sourceBefore,
        ...(entry.deckSlidesBefore ? { activeRootId: entry.deckSlidesBefore.activeRootId, deckSlideSelection: entry.deckSlidesBefore.selection } : {}),
        ...(entry.identityRootsBefore !== undefined ? { editingIdentityRoots: entry.identityRootsBefore } : {}),
        ...(entry.identitiesBefore ? { editingIdentities: { ...entry.identitiesBefore, nextId: Math.max(entry.identitiesBefore.nextId, current.editingIdentities?.nextId ?? 0) } } : {}),
        sourceRevision: current.sourceRevision + 1,
        lastSourceChangeOrigin: "history",
        lastEditChangedSourceIds: null,
        lastEditChangeToken: current.lastEditChangeToken + 1,
        lastEditPatches: null,
        lastEditPatchBaseRevision: null,
        lastEditWarningMessage: null,
        lastEditWarningToken:
          current.lastEditWarningMessage != null
            ? current.lastEditWarningToken + 1
            : current.lastEditWarningToken,
        historyIndex: current.historyIndex - 1,
        selectedElementIds: entry.selectedElementIdsBefore
          ? new Set(entry.selectedElementIdsBefore)
          : current.selectedElementIds,
        activeHandleId: null,
        dirty: entry.sourceBefore !== current.savedSource
      }));
      if (entry.deckSlidesBefore) ui = { ...ui, deckObjectSelection: null, deckBuildSelection: null,
        deckStepByRootKey: { ...Object.fromEntries(Object.entries(ui.deckStepByRootKey).filter(([key]) => !key.startsWith(`${activeId}::`))), ...entry.deckSlidesBefore.steps } };
      break;
    }

    case "REDO": {
      const doc = readDocument(workspace.documents, activeId);
      if (!doc || doc.historyIndex >= doc.history.length - 1) {
        return state;
      }
      const entry = doc.history.at(doc.historyIndex + 1);
      if (!entry) {
        return state;
      }
      workspace = updateDocument(workspace, activeId, (current) => ({
        ...withoutEditingIdentities(current),
        source: entry.sourceAfter,
        ...(entry.deckSlidesAfter ? { activeRootId: entry.deckSlidesAfter.activeRootId, deckSlideSelection: entry.deckSlidesAfter.selection } : {}),
        ...(entry.identityRootsAfter !== undefined ? { editingIdentityRoots: entry.identityRootsAfter } : {}),
        ...(entry.identitiesAfter ? { editingIdentities: { ...entry.identitiesAfter, nextId: Math.max(entry.identitiesAfter.nextId, current.editingIdentities?.nextId ?? 0) } } : {}),
        sourceRevision: current.sourceRevision + 1,
        lastSourceChangeOrigin: "history",
        lastEditChangedSourceIds: null,
        lastEditChangeToken: current.lastEditChangeToken + 1,
        lastEditPatches: null,
        lastEditPatchBaseRevision: null,
        lastEditWarningMessage: null,
        lastEditWarningToken:
          current.lastEditWarningMessage != null
            ? current.lastEditWarningToken + 1
            : current.lastEditWarningToken,
        historyIndex: current.historyIndex + 1,
        selectedElementIds: entry.selectedElementIdsAfter
          ? new Set(entry.selectedElementIdsAfter)
          : current.selectedElementIds,
        activeHandleId: null,
        dirty: entry.sourceAfter !== current.savedSource
      }));
      if (entry.deckSlidesAfter) ui = { ...ui, deckObjectSelection: null, deckBuildSelection: null,
        deckStepByRootKey: { ...Object.fromEntries(Object.entries(ui.deckStepByRootKey).filter(([key]) => !key.startsWith(`${activeId}::`))), ...entry.deckSlidesAfter.steps } };
      break;
    }

    case "SELECT": {
      workspace = updateDocument(workspace, activeId, (doc) => {
        if (action.additive) {
          const next = new Set(doc.selectedElementIds);
          if (next.has(action.id)) {
            next.delete(action.id);
          } else {
            next.add(action.id);
          }
          return { ...doc, selectedElementIds: next, activeHandleId: null };
        }
        if (doc.selectedElementIds.size === 1 && doc.selectedElementIds.has(action.id)) {
          return doc;
        }
        return { ...doc, selectedElementIds: new Set([action.id]), activeHandleId: null };
      });
      break;
    }

    case "SELECT_RANGE": {
      workspace = updateDocument(workspace, activeId, (doc) => ({
        ...doc,
        selectedElementIds: new Set(action.ids),
        activeHandleId: null
      }));
      break;
    }

    case "CLEAR_SELECTION": {
      workspace = updateDocument(workspace, activeId, (doc) => {
        if (
          doc.selectedElementIds.size === 0 &&
          doc.activeHandleId == null &&
          (action.preserveFocusedScope || doc.focusedScopeId == null)
        ) {
          return doc;
        }
        return {
          ...doc,
          selectedElementIds: new Set(),
          activeHandleId: null,
          focusedScopeId: action.preserveFocusedScope ? doc.focusedScopeId : null
        };
      });
      break;
    }

    case "SET_FOCUSED_SCOPE": {
      workspace = updateDocument(workspace, activeId, (doc) =>
        doc.focusedScopeId === action.scopeId ? doc : { ...doc, focusedScopeId: action.scopeId }
      );
      break;
    }

    case "SET_ACTIVE_HANDLE": {
      workspace = updateDocument(workspace, activeId, (doc) =>
        doc.activeHandleId === action.handleId ? doc : { ...doc, activeHandleId: action.handleId }
      );
      break;
    }

    case "SET_TOOL_MODE": {
      const doc = readDocument(workspace.documents, activeId);
      if (doc?.assistantLockReason) return state;
      // A drawing tool on a slide opens the slide's drawing layer.
      const layerRootId = doc && action.mode !== "select" && action.mode !== "magnify" && documentKindForSource(doc.source) === "beamer"
        ? deckDrawingLayerRootId(doc.activeRootId, doc.snapshot, doc.source)
        : null;
      if (ui.toolMode === action.mode && !layerRootId) return state;
      ui = { ...ui, toolMode: action.mode };
      if (layerRootId) {
        workspace = updateDocument(workspace, activeId, (current) => ({
          ...withoutDeckSlideSelection(current), drawingLayerRootId: layerRootId
        }));
      } else if (doc?.snapshot.overlayLayer?.insertion) {
        // Putting the tool down drops a layer still to come.
        workspace = updateDocument(workspace, activeId, (current) => ({ ...current, drawingLayerRootId: null }));
      }
      break;
    }

    case "SET_CANVAS_TRANSFORM":
      ui = { ...ui, canvasTransform: action.transform };
      break;

    case "SET_HOVERED_ELEMENT":
      if (ui.hoveredElementId === action.id) return state;
      ui = { ...ui, hoveredElementId: action.id };
      break;

    case "SET_ACTIVE_CANVAS_DRAG":
      if (ui.activeCanvasDragKind === action.kind) return state;
      ui = { ...ui, activeCanvasDragKind: action.kind };
      break;

    case "SET_FREEHAND_SMOOTHING": {
      const nextValue = Math.max(
        FREEHAND_SMOOTHING_MIN_PX,
        Math.min(FREEHAND_SMOOTHING_MAX_PX, Math.round(action.value))
      );
      if (ui.freehandSmoothingPx === nextValue) return state;
      ui = { ...ui, freehandSmoothingPx: nextValue };
      break;
    }

    case "SET_BUCKET_FILL_COLOR": {
      const nextValue = action.value.trim().toLowerCase();
      if (nextValue.length === 0 || ui.bucketFillColor === nextValue) return state;
      ui = { ...ui, bucketFillColor: nextValue };
      break;
    }

    case "SET_ADD_SHAPE_PRESET":
      if (ui.selectedAddShape === action.value) return state;
      ui = { ...ui, selectedAddShape: action.value };
      break;

    case "SET_ADD_MATRIX_PRESET": {
      const rows = Math.max(1, Math.floor(action.rows));
      const columns = Math.max(1, Math.floor(action.columns));
      const preset = action.preset ?? null;
      if (ui.selectedAddMatrixRows === rows && ui.selectedAddMatrixColumns === columns && ui.selectedAddMatrixPreset === preset) {
        return state;
      }
      ui = {
        ...ui,
        selectedAddMatrixPreset: preset,
        selectedAddMatrixRows: rows,
        selectedAddMatrixColumns: columns
      };
      break;
    }

    case "SET_CREATION_STROKE_COLOR": {
      const nextValue = action.value.trim().toLowerCase();
      if (nextValue.length === 0 || ui.creationStrokeColor === nextValue) return state;
      ui = { ...ui, creationStrokeColor: nextValue };
      break;
    }

    case "SET_CREATION_FILL_COLOR": {
      const nextValue = action.value.trim().toLowerCase();
      if (ui.creationFillColor === nextValue) return state;
      ui = { ...ui, creationFillColor: nextValue };
      break;
    }

    case "SET_ACTIVE_INSPECTOR_EDIT":
      if (ui.activeInspectorEditDocumentId === action.documentId) return state;
      ui = { ...ui, activeInspectorEditDocumentId: action.documentId };
      break;

    case "SET_ACTIVE_SOURCE_SCRUB":
      if (ui.activeSourceScrubSourceId === action.sourceId) return state;
      ui = { ...ui, activeSourceScrubSourceId: action.sourceId };
      break;

    case "REVEAL_SOURCE": {
      const doc = workspace.documents[workspace.activeDocumentId];
      if (action.documentId !== doc?.id || action.sourceRevision !== doc.sourceRevision ||
        action.span.from < 0 || action.span.to > doc.source.length || action.span.from > action.span.to) return state;
      ui = { ...ui, sourceReveal: { documentId: action.documentId, sourceRevision: action.sourceRevision, span: action.span }, deckBuildSelection: null };
      break;
    }

    case "SET_DECK_BUILD_SELECTION": {
      const doc = workspace.documents[workspace.activeDocumentId];
      if (action.selection && (
        !doc || action.selection.documentId !== workspace.activeDocumentId ||
        // A picture edited on its own is on its slide.
        action.selection.frameId !== (deckFrameRootId(doc.activeRootId) ?? doc.activeRootId) ||
        action.selection.sourceRevision !== doc.sourceRevision
      )) return state;
      if (!action.selection && !ui.deckBuildSelection) return state;
      ui = { ...ui, deckBuildSelection: action.selection,
        deckObjectSelection: action.selection ? null : ui.deckObjectSelection };
      break;
    }

    case "SET_DECK_STEP": {
      const key = deckStepRootKey(workspace.activeDocumentId, action.rootId);
      const step = Math.max(1, Math.round(action.step));
      if (ui.deckStepByRootKey[key] === step) return state;
      ui = {
        ...ui,
        deckStepByRootKey: { ...ui.deckStepByRootKey, [key]: step }
      };
      break;
    }

    case "SET_ACTIVE_CANVAS_TEXT_EDIT":
      if (ui.activeCanvasTextEditSourceId === action.sourceId) return state;
      // The structural mask is scoped to one session; starting or ending a
      // session drops it (the next session keystroke reinstalls it). A text
      // session and a deck object selection are mutually exclusive.
      ui = {
        ...ui,
        activeCanvasTextEditSourceId: action.sourceId,
        deckBuildSelection: action.sourceId != null ? null : ui.deckBuildSelection,
        canvasTextEditMask: null,
        deckObjectSelection:
          action.sourceId != null ? null : ui.deckObjectSelection
      };
      break;

    case "SET_DECK_OBJECT_SELECTION": {
      const selection =
        action.objectId == null
          ? null
          : {
              documentId: workspace.activeDocumentId,
              frameId: action.frameId,
              objectId: action.objectId
            };
      if (
        ui.deckBuildSelection == null && ((ui.deckObjectSelection == null && selection == null) ||
        (ui.deckObjectSelection != null &&
          ui.deckObjectSelection.documentId === selection?.documentId &&
          ui.deckObjectSelection.frameId === selection.frameId &&
          ui.deckObjectSelection.objectId === selection.objectId))
      ) {
        return state;
      }
      ui = { ...ui, deckObjectSelection: selection, deckBuildSelection: null };
      break;
    }

    case "TOGGLE_CANVAS_AID":
      if (action.aid === "grid" || action.aid === "rulers") {
        const kind = state.documentKind;
        const field = action.aid === "grid" ? "showGrid" : "showRulers";
        ui = { ...ui, canvasViewPreferences: {
          ...ui.canvasViewPreferences,
          [kind]: { ...ui.canvasViewPreferences[kind], [field]: !state[field] },
        } };
      } else if (action.aid === "guides") {
        ui = { ...ui, showGuides: !ui.showGuides };
      } else if (action.aid === "transparencyGrid") {
        ui = { ...ui, showTransparencyGrid: !ui.showTransparencyGrid };
      } else {
        ui = { ...ui, showDocumentBounds: !ui.showDocumentBounds };
      }
      break;

    case "TOGGLE_SNAP_MODE":
      ui = {
        ...ui,
        snapModes: {
          ...ui.snapModes,
          [action.mode]: !ui.snapModes[action.mode]
        }
      };
      break;

    case "REQUEST_FIT_TO_CONTENT":
      ui = { ...ui, fitToContentRequestToken: ui.fitToContentRequestToken + 1 };
      break;

    case "SET_FIT_TO_CONTENT_MODE":
      if (ui.fitToContentModeActive === action.active) return state;
      ui = { ...ui, fitToContentModeActive: action.active };
      break;

    case "SET_CANVAS_FIT_TO_CONTENT_SCALE": {
      const nextScale = action.scale != null && Number.isFinite(action.scale) && action.scale > 0
        ? action.scale
        : null;
      if (ui.canvasFitToContentScale === nextScale) return state;
      ui = { ...ui, canvasFitToContentScale: nextScale };
      break;
    }

    case "REQUEST_ZOOM":
      ui = {
        ...ui,
        zoomRequestToken: ui.zoomRequestToken + 1,
        zoomRequestDirection: action.direction
      };
      break;

    case "REQUEST_ZOOM_SCALE":
      if (!Number.isFinite(action.scale) || action.scale <= 0) return state;
      ui = {
        ...ui,
        zoomScaleRequestToken: ui.zoomScaleRequestToken + 1,
        zoomScaleRequestValue: action.scale
      };
      break;

    case "REQUEST_ZOOM_TO_RECT": {
      const { x, y, width, height } = action.rect;
      if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height < 0) return state;
      ui = { ...ui, zoomRectRequestToken: ui.zoomRectRequestToken + 1, zoomRectRequestValue: action.rect };
      break;
    }

    case "SET_CANVAS_STATUS_HINT":
      if (ui.canvasStatusHint === action.hint) return state;
      ui = { ...ui, canvasStatusHint: action.hint };
      break;

    case "SYNC_LAYOUT_STATE":
      ui = {
        ...ui,
        showSourcePanel: action.sourceVisible,
        showInspectorPanel: action.inspectorVisible,
        showObjectsPanel: action.objectsVisible,
        showStylesPanel: action.stylesVisible,
        showFiguresPanel: action.figuresVisible,
        showBuildsPanel: action.buildsVisible ?? ui.showBuildsPanel,
        showNotesPanel: action.notesVisible ?? ui.showNotesPanel,
        showAssistantPanel: action.assistantVisible,
        rightSidebarTab: action.activeRightTab,
      };
      break;

    case "TOGGLE_PANEL":
      ui = action.panel === "source"
        ? { ...ui, showSourcePanel: !ui.showSourcePanel }
        : { ...ui, showInspectorPanel: !ui.showInspectorPanel };
      break;

    case "TOGGLE_DEV_PANEL":
      ui = {
        ...ui,
        showDevPanel: !ui.showDevPanel,
        snapDebug: ui.showDevPanel ? null : ui.snapDebug
      };
      break;

    case "SET_SNAP_DEBUG":
      ui = {
        ...ui,
        snapDebug: action.snapDebug,
        developerLogs: action.log ? prependDeveloperLog(ui.developerLogs, action.log) : ui.developerLogs
      };
      break;

    case "PUSH_DEVELOPER_LOG":
      ui = { ...ui, developerLogs: prependDeveloperLog(ui.developerLogs, action.log) };
      break;

    case "CLEAR_DEVELOPER_LOGS":
      ui = { ...ui, developerLogs: [] };
      break;
  }

  if (workspace === previousWorkspace && ui === previousUi) {
    return state;
  }
  return projectState(workspace, ui);
}

function withoutPendingIdentityMoves(doc: DocumentSession): DocumentSession {
  const next = { ...doc };
  delete next.pendingIdentityMoves;
  return next;
}

function withoutEditingIdentities(doc: DocumentSession): DocumentSession {
  const next = { ...doc };
  delete next.editingIdentityRoots;
  delete next.editingIdentities;
  return next;
}

function withoutDeckSlideSelection(doc: DocumentSession): DocumentSession {
  const next = { ...doc };
  delete next.deckSlideSelection;
  return next;
}
