import { requireArrayValue } from "@tikz-editor/core/utils/collections";
import { getActiveDocument } from "./document-sessions";
import type {
  CanvasTransform,
  DocumentFileRef,
  DocumentSession,
  DocumentSessions,
  EditorState,
  ExternalChangeStatus,
  FileRevision,
  WorkspaceEphemeralState,
  WorkspacePersistedState
} from "./types";
import { makeEmptySnapshot } from "../compute";
import { detectDocumentKind, documentKindDependencySource, type DocumentKind } from "@tikz-editor/core/document/kind";
import { formatDocumentRootId, parseDocumentRootId } from "@tikz-editor/core/document/root-id";

export const DEFAULT_SOURCE = String.raw`\begin{tikzpicture}
\end{tikzpicture}`;

/**
 * Version 4 renames the per-document `activeFigureId` to `activeRootId`
 * (document roots: tikz figures and beamer frames share one namespace).
 * The stored id values are unchanged.
 */
export const WORKSPACE_VERSION = 4;

export const DEFAULT_CANVAS_TRANSFORM: CanvasTransform = {
  translateX: 0,
  translateY: 0,
  scale: 1
};

export type WorkspaceSeedDocument = {
  id: string;
  title: string;
  source: string;
  activeRootId?: string | null;
  savedSource?: string;
  fileRef?: DocumentFileRef | null;
  diskRevision?: FileRevision | null;
  lastKnownDiskSource?: string | null;
  externalChangeStatus?: ExternalChangeStatus;
  assistantSessionGeneration?: number;
  assistantThreadId?: string | null;
  assistantWorkspacePath?: string | null;
  assistantFigurePath?: string | null;
  assistantPreviewPath?: string | null;
};

export type WorkspaceSeed = {
  workspaceVersion: number;
  documents: WorkspaceSeedDocument[];
  tabOrder: string[];
  activeDocumentId: string;
  recentDocumentIds: string[];
};

/** Ordering is recoverable UI metadata; it must not hide valid documents. */
export function normalizeWorkspaceTabOrder(tabOrder: readonly string[], documentIds: Iterable<string>): string[] {
  const validIds = new Set(documentIds);
  return [...new Set([...tabOrder.filter((id) => validIds.has(id)), ...validIds])];
}

function createDocumentId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `doc-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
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

export function createDocumentSession(params: {
  source: string;
  title?: string;
  activeRootId?: string | null;
  fileRef?: DocumentFileRef | null;
  diskRevision?: FileRevision | null;
  lastKnownDiskSource?: string | null;
  externalChangeStatus?: ExternalChangeStatus;
  assistantSessionGeneration?: number;
  assistantThreadId?: string | null;
  assistantWorkspacePath?: string | null;
  assistantFigurePath?: string | null;
  assistantPreviewPath?: string | null;
}): DocumentSession {
  const trimmedTitle = params.title?.trim();
  const title = trimmedTitle === undefined || trimmedTitle.length === 0 ? "Untitled" : trimmedTitle;
  const ref = parseDocumentRootId(params.activeRootId ?? "");
  const layer = ref?.kind === "beamer-frame-tikz" && ref.layer ? ref : null;
  return {
    id: createDocumentId(),
    title,
    source: params.source,
    sourceRevision: 0,
    activeRootId: layer ? formatDocumentRootId({ kind: "beamer-frame", index: layer.frameIndex }) : params.activeRootId ?? null,
    drawingLayerRootId: layer ? params.activeRootId ?? null : null,
    hasInitializedRootSelection: false,
    snapshot: makeEmptySnapshot(params.source),
    pendingRequestId: null,
    lastEditChangedSourceIds: null,
    lastEditChangeToken: 0,
    lastEditPatches: null,
    lastEditPatchBaseRevision: null,
    lastEditWarningMessage: null,
    lastEditWarningToken: 0,
    history: [],
    historyIndex: -1,
    selectedElementIds: new Set(),
    focusedScopeId: null,
    activeHandleId: null,
    fileRef: params.fileRef ?? null,
    savedSource: params.source,
    dirty: false,
    diskRevision: params.diskRevision ?? null,
    lastKnownDiskSource: params.lastKnownDiskSource ?? null,
    externalChangeStatus: params.externalChangeStatus ?? "none",
    assistantSessionGeneration: params.assistantSessionGeneration ?? 0,
    assistantThreadId: params.assistantThreadId ?? null,
    assistantWorkspacePath: params.assistantWorkspacePath ?? null,
    assistantFigurePath: params.assistantFigurePath ?? null,
    assistantPreviewPath: params.assistantPreviewPath ?? null,
    assistantItems: [],
    assistantPendingApprovals: [],
    assistantTurnStatus: "idle",
    assistantCurrentTurnId: null,
    assistantLockReason: null,
    assistantLastSourceRevision: null,
    assistantError: null
  };
}

export function createUntitledDocumentSession(title = "Untitled 1"): DocumentSession {
  return createDocumentSession({ source: DEFAULT_SOURCE, title });
}

export function createInitialWorkspaceState(): WorkspacePersistedState {
  const first = createUntitledDocumentSession();
  return {
    workspaceVersion: WORKSPACE_VERSION,
    documents: { [first.id]: first },
    tabOrder: [first.id],
    activeDocumentId: first.id,
    recentDocumentIds: [first.id]
  };
}

export function hydrateWorkspaceStateFromSeed(seed: WorkspaceSeed): WorkspacePersistedState {
  const docs: DocumentSessions = {};
  for (const raw of seed.documents) {
    const doc = createDocumentSession({
      source: raw.source,
      title: raw.title,
      activeRootId: raw.activeRootId ?? null,
      fileRef: raw.fileRef ?? null,
      diskRevision: raw.diskRevision ?? null,
      lastKnownDiskSource: raw.lastKnownDiskSource ?? null,
      externalChangeStatus: raw.externalChangeStatus ?? "none",
      assistantSessionGeneration: raw.assistantSessionGeneration ?? 0,
      assistantThreadId: raw.assistantThreadId ?? null,
      assistantWorkspacePath: raw.assistantWorkspacePath ?? null,
      assistantFigurePath: raw.assistantFigurePath ?? null,
      assistantPreviewPath: raw.assistantPreviewPath ?? null
    });
    doc.id = raw.id;
    doc.savedSource = raw.savedSource ?? raw.source;
    doc.dirty = doc.source !== doc.savedSource;
    docs[doc.id] = doc;
  }

  const tabOrder = normalizeWorkspaceTabOrder(seed.tabOrder, Object.keys(docs));
  if (tabOrder.length === 0) {
    return createInitialWorkspaceState();
  }
  const activeDocumentId = hasDocument(docs, seed.activeDocumentId) ? seed.activeDocumentId : requireArrayValue(tabOrder, 0);
  const seededRecents = [...new Set(seed.recentDocumentIds.filter((id) => hasDocument(docs, id)))];
  const normalizedRecents = seededRecents.length > 0 ? seededRecents : [activeDocumentId];
  return {
    workspaceVersion: WORKSPACE_VERSION,
    documents: docs,
    tabOrder,
    activeDocumentId,
    recentDocumentIds: normalizedRecents
  };
}

function normalizeWorkspaceActiveDocument(workspace: WorkspacePersistedState): WorkspacePersistedState {
  if (hasDocument(workspace.documents, workspace.activeDocumentId)) {
    return workspace;
  }
  const documentIds = Object.keys(workspace.documents).filter((id) => workspace.documents[id] !== undefined);
  const tabOrder = normalizeWorkspaceTabOrder(workspace.tabOrder, documentIds);
  const fallbackId = tabOrder[0];
  if (fallbackId) {
    return {
      ...workspace,
      activeDocumentId: fallbackId,
      tabOrder
    };
  }
  const replacement = createUntitledDocumentSession();
  return {
    ...workspace,
    documents: { [replacement.id]: replacement },
    tabOrder: [replacement.id],
    activeDocumentId: replacement.id,
    recentDocumentIds: [replacement.id]
  };
}

/**
 * Mode follows the file: the document kind is derived from the source on
 * every projection. Complete leading literal declarations depend on their
 * lexical prefix; complex preambles retain the exact-source fallback.
 */
let documentKindCache: { source: string; kind: DocumentKind } | null = null;

export function documentKindForSource(source: string): DocumentKind {
  const dependencySource = documentKindDependencySource(source);
  if (documentKindCache?.source !== dependencySource) {
    documentKindCache = { source: dependencySource, kind: detectDocumentKind(dependencySource) };
  }
  return documentKindCache.kind;
}

export function projectState(workspace: WorkspacePersistedState, ui: WorkspaceEphemeralState): EditorState {
  const normalizedWorkspace = normalizeWorkspaceActiveDocument(workspace);
  const active = getActiveDocument(normalizedWorkspace);
  const documentKind = documentKindForSource(active.source);
  return {
    source: active.source,
    sourceRevision: active.sourceRevision,
    documentKind,
    activeRootId: active.activeRootId,
    snapshot: active.snapshot,
    pendingRequestId: active.pendingRequestId,
    lastEditChangedSourceIds: active.lastEditChangedSourceIds,
    lastEditChangeToken: active.lastEditChangeToken,
    lastEditPatches: active.lastEditPatches,
    lastEditPatchBaseRevision: active.lastEditPatchBaseRevision,
    lastEditWarningMessage: active.lastEditWarningMessage,
    lastEditWarningToken: active.lastEditWarningToken,
    history: active.history,
    historyIndex: active.historyIndex,
    selectedElementIds: active.selectedElementIds,
    focusedScopeId: active.focusedScopeId,
    activeHandleId: active.activeHandleId,
    activeDocumentId: normalizedWorkspace.activeDocumentId,
    tabOrder: normalizedWorkspace.tabOrder,
    documents: normalizedWorkspace.documents,
    workspaceVersion: normalizedWorkspace.workspaceVersion,
    recentDocumentIds: normalizedWorkspace.recentDocumentIds,
    toolMode: ui.toolMode,
    canvasTransform: ui.canvasTransform,
    hoveredElementId: ui.hoveredElementId,
    activeCanvasDragKind: ui.activeCanvasDragKind,
    activeSourceScrubSourceId: ui.activeSourceScrubSourceId,
    activeInspectorEditDocumentId: ui.activeInspectorEditDocumentId,
    activeCanvasTextEditSourceId: ui.activeCanvasTextEditSourceId,
    canvasTextEditMask: ui.canvasTextEditMask,
    canvasViewPreferences: ui.canvasViewPreferences,
    showGrid: ui.canvasViewPreferences[documentKind].showGrid,
    showTransparencyGrid: ui.showTransparencyGrid,
    snapModes: ui.snapModes,
    showRulers: ui.canvasViewPreferences[documentKind].showRulers,
    showGuides: ui.showGuides,
    showDocumentBounds: ui.showDocumentBounds,
    freehandSmoothingPx: ui.freehandSmoothingPx,
    bucketFillColor: ui.bucketFillColor,
    selectedAddShape: ui.selectedAddShape,
    selectedAddMatrixPreset: ui.selectedAddMatrixPreset,
    selectedAddMatrixRows: ui.selectedAddMatrixRows,
    selectedAddMatrixColumns: ui.selectedAddMatrixColumns,
    creationStrokeColor: ui.creationStrokeColor,
    creationFillColor: ui.creationFillColor,
    deckStepByRootKey: ui.deckStepByRootKey,
    deckObjectSelection: ui.deckObjectSelection,
    deckBuildSelection: ui.deckBuildSelection,
    sourceReveal: ui.sourceReveal,
    deckPlaceholderSelection: ui.deckPlaceholderSelection,
    fitToContentRequestToken: ui.fitToContentRequestToken,
    fitToContentModeActive: ui.fitToContentModeActive,
    canvasFitToContentScale: ui.canvasFitToContentScale,
    zoomRequestToken: ui.zoomRequestToken,
    zoomRequestDirection: ui.zoomRequestDirection,
    zoomScaleRequestToken: ui.zoomScaleRequestToken,
    zoomScaleRequestValue: ui.zoomScaleRequestValue,
    zoomRectRequestToken: ui.zoomRectRequestToken,
    zoomRectRequestValue: ui.zoomRectRequestValue,
    canvasStatusHint: ui.canvasStatusHint,
    showSourcePanel: ui.showSourcePanel,
    showInspectorPanel: ui.showInspectorPanel,
    showObjectsPanel: ui.showObjectsPanel,
    showStylesPanel: ui.showStylesPanel,
    showFiguresPanel: ui.showFiguresPanel,
    showBuildsPanel: ui.showBuildsPanel,
    showNotesPanel: ui.showNotesPanel,
    showAssistantPanel: ui.showAssistantPanel,
    rightSidebarTab: ui.rightSidebarTab,
    showDevPanel: ui.showDevPanel,
    developerLogs: ui.developerLogs,
    snapDebug: ui.snapDebug
  };
}

export function workspaceStateFromEditorState(state: EditorState): WorkspacePersistedState {
  return {
    workspaceVersion: state.workspaceVersion,
    documents: state.documents,
    tabOrder: state.tabOrder,
    activeDocumentId: state.activeDocumentId,
    recentDocumentIds: state.recentDocumentIds
  };
}

export function uiStateFromEditorState(state: EditorState): WorkspaceEphemeralState {
  return {
    canvasViewPreferences: state.canvasViewPreferences,
    toolMode: state.toolMode,
    canvasTransform: state.canvasTransform,
    hoveredElementId: state.hoveredElementId,
    activeCanvasDragKind: state.activeCanvasDragKind,
    activeSourceScrubSourceId: state.activeSourceScrubSourceId,
    activeInspectorEditDocumentId: state.activeInspectorEditDocumentId,
    activeCanvasTextEditSourceId: state.activeCanvasTextEditSourceId,
    canvasTextEditMask: state.canvasTextEditMask,
    showTransparencyGrid: state.showTransparencyGrid,
    snapModes: state.snapModes,
    showGuides: state.showGuides,
    showDocumentBounds: state.showDocumentBounds,
    freehandSmoothingPx: state.freehandSmoothingPx,
    bucketFillColor: state.bucketFillColor,
    selectedAddShape: state.selectedAddShape,
    selectedAddMatrixPreset: state.selectedAddMatrixPreset,
    selectedAddMatrixRows: state.selectedAddMatrixRows,
    selectedAddMatrixColumns: state.selectedAddMatrixColumns,
    creationStrokeColor: state.creationStrokeColor,
    creationFillColor: state.creationFillColor,
    deckStepByRootKey: state.deckStepByRootKey,
    deckObjectSelection: state.deckObjectSelection,
    deckBuildSelection: state.deckBuildSelection,
    sourceReveal: state.sourceReveal,
    deckPlaceholderSelection: state.deckPlaceholderSelection,
    fitToContentRequestToken: state.fitToContentRequestToken,
    fitToContentModeActive: state.fitToContentModeActive,
    canvasFitToContentScale: state.canvasFitToContentScale,
    zoomRequestToken: state.zoomRequestToken,
    zoomRequestDirection: state.zoomRequestDirection,
    zoomScaleRequestToken: state.zoomScaleRequestToken,
    zoomScaleRequestValue: state.zoomScaleRequestValue,
    zoomRectRequestToken: state.zoomRectRequestToken,
    zoomRectRequestValue: state.zoomRectRequestValue,
    canvasStatusHint: state.canvasStatusHint,
    showSourcePanel: state.showSourcePanel,
    showInspectorPanel: state.showInspectorPanel,
    showObjectsPanel: state.showObjectsPanel,
    showStylesPanel: state.showStylesPanel,
    showAssistantPanel: state.showAssistantPanel,
    showFiguresPanel: state.showFiguresPanel,
    showBuildsPanel: state.showBuildsPanel,
    showNotesPanel: state.showNotesPanel,
    rightSidebarTab: state.rightSidebarTab,
    showDevPanel: state.showDevPanel,
    developerLogs: state.developerLogs,
    snapDebug: state.snapDebug
  };
}
