import { isRecord } from "../validation";
import { isAppMenuCommandId } from "../app-menu";
import { requireArrayValue } from "@tikz-editor/core/utils/collections";
import { listDocumentSessions } from "../store/document-sessions";
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  APP_MENU_COMMAND_IDS,
  APP_MENU_DEFINITION,
  filterAppMenuDefinitionForTarget,
  appMenuForDocument,
  type AppMenuCommandId,
  type AppMenuPlatformTarget
} from "../app-menu";
import { flushPendingWorkspaceSave, useEditorStore } from "../store/store";
import { requestedDeckStep } from "../root-key";
import { useWorkspaceListStore } from "../store/workspace-list-store";
import { computeSnapshot, makeEmptySnapshot, deckPageCacheStats, type ComputeRequest, type ComputeResponse } from "../compute";
import { invalidateImageAssetPath } from "../image-asset-cache";
import { useActiveDocumentAssetWatches } from "./useActiveDocumentAssetWatches";
import { applyEditAction } from "@tikz-editor/core/edit/actions";
import { getRepeatSelectionEligibility } from "@tikz-editor/core/edit/actions/repeat";
import { collectSourceWorldBounds } from "@tikz-editor/core/edit/snapping";
import { PT_PER_CM } from "@tikz-editor/core/edit/format";
import { pt, worldPoint } from "@tikz-editor/core/coords";
import { emitSvgModel, type SvgRenderModel } from "@tikz-editor/core/svg";
import type { SceneFigure } from "@tikz-editor/core/semantic/types";
import { createMinimalTikzSourceArtifact } from "@tikz-editor/core/export/index";
import { installAppProfilingRecorder, readAppProfilingSnapshot, resetAppProfilingSession } from "../profiling";
import { AppMenuBar } from "./AppMenuBar";
import { WindowsTitleBar } from "./WindowsTitleBar";
import { Toolbar } from "./Toolbar";
import { DockLayout } from "./DockLayout";
import { IpadEditorShell } from "./IpadEditorShell";
import { StatusBar } from "./StatusBar";
import { Modal } from "./Modal";
import { isMacLikePlatform, isWindowsLikePlatform } from "./key-labels";
import { isCodeMirrorEventTarget } from "./editor-commands";
import { useEditorCommandRuntime } from "./editor-command-runtime";
import { toolModeFromShortcut } from "./tool-config";
import { createSingleFlightScheduler } from "./compute-scheduler";
import { yieldToBrowser } from "../yield-to-browser";
import { computeTrigger, isInteractiveEdit } from "./compute-trigger";
import { buildRepeatPreviewScene } from "./repeat-preview";
import { useSettingsStore } from "../settings/useSettingsStore";
import { getActiveEditorPlatform } from "../platform/current";
import css from "./App.module.css";
import "./variables.css";
import { TabStrip } from "./TabStrip";
import type { UnsavedChangesDecision } from "./UnsavedChangesModal";
import { collectDirtyDocumentIdsForIntent, type CloseIntent } from "./close-guard";
import { OPEN_EXAMPLE_CATALOG, type TikzOpenExample } from "./examples/open-example-catalog";
import type { EmitSvgResult } from "@tikz-editor/core/svg/index";
import type { AssistantEvent, UpdateInfo, UpdateInstallProgress } from "../platform/types";
import { rootAtSourceLine } from "../external-source-location";
import { sameDocumentFileRef, revisionForText } from "../linked-file-sync";
import { resolveOpenedFileForDocument, dataTransferHasFilePayload } from "./svg-import";
import type { AssistantComposerImageAttachment } from "./assistant-image-attachments";
import { useClosedDocumentAssistantCleanup } from "./useClosedDocumentAssistantCleanup";
import { formatEquationText, type EquationNodeTarget } from "./equation-utils";
import { useScheduledCompute } from "./hooks/useScheduledCompute";
import { useDeckNeighborPrewarm } from "./hooks/useDeckNeighborPrewarm";
import type { ComputeSchedulingInput } from "./compute-scheduling";
import { useDocumentFileOperations } from "./useDocumentFileOperations";
import type { DocumentFileRef } from "../store/types";
import { createArxivVirtualFileName, type ArxivPaperSession, type ArxivTikzCandidate } from "../arxiv-source";
import "./selection.css";
import { parseDocumentRootId } from "@tikz-editor/core/document/root-id";
import { PresentationWindow, PresentationDisplayIdentifier } from "../presentation/PresentationWindow";
import { PresentationOptionsModal } from "../presentation/PresentationOptionsModal";
import { presentationService } from "../presentation/service";
import { bindPresentationFocus } from "../presentation/focus";
import { useSinglePagePoster } from "../presentation/poster-mode";
import presentationCss from "../presentation/PresentationControls.module.css";

/** How long typing must pause before a deck with syntax errors is parsed afresh. */
const EXACT_PARSE_IDLE_MS = 500;
const SKIPPED_UPDATE_VERSION_KEY = "tikz-editor:skipped-update-version";

const DevPanel = lazy(async () => {
  const mod = await import("./DevPanel");
  return { default: mod.DevPanel };
});

const OpenExampleModal = lazy(async () => {
  const mod = await import("./OpenExampleModal");
  return { default: mod.OpenExampleModal };
});

const OpenFromArxivModal = lazy(async () => {
  const mod = await import("./OpenFromArxivModal");
  return { default: mod.OpenFromArxivModal };
});

const SettingsModal = lazy(async () => {
  const mod = await import("./SettingsModal");
  return { default: mod.SettingsModal };
});

const SvgExportModal = lazy(async () => {
  const mod = await import("./SvgExportModal");
  return { default: mod.SvgExportModal };
});

const PngExportModal = lazy(async () => {
  const mod = await import("./PngExportModal");
  return { default: mod.PngExportModal };
});

const TikzJaxModal = lazy(async () => {
  const mod = await import("./TikzJaxModal");
  return { default: mod.TikzJaxModal };
});

const CompiledSlideModal = lazy(async () => {
  const mod = await import("./CompiledSlideModal");
  return { default: mod.CompiledSlideModal };
});
const UnsavedChangesModal = lazy(async () => {
  const mod = await import("./UnsavedChangesModal");
  return { default: mod.UnsavedChangesModal };
});

const FileConflictModal = lazy(async () => {
  const mod = await import("./FileConflictModal");
  return { default: mod.FileConflictModal };
});

const EquationModal = lazy(async () => {
  const mod = await import("./EquationModal");
  return { default: mod.EquationModal };
});

const RepeatModal = lazy(async () => {
  const mod = await import("./RepeatModal");
  return { default: mod.RepeatModal };
});

const SaveWorkspaceModal = lazy(async () => {
  const mod = await import("./SaveWorkspaceModal");
  return { default: mod.SaveWorkspaceModal };
});

const ManageWorkspacesModal = lazy(async () => {
  const mod = await import("./ManageWorkspacesModal");
  return { default: mod.ManageWorkspacesModal };
});

const UpdateModal = lazy(async () => {
  const mod = await import("./UpdateModal");
  return { default: mod.UpdateModal };
});

const AboutModal = lazy(async () => {
  const mod = await import("./AboutModal");
  return { default: mod.AboutModal };
});

let startupUpdateCheckStarted = false;

function menuTargetFromPlatformId(platformId: string): AppMenuPlatformTarget {
  if (platformId.startsWith("desktop")) {
    if (isMacLikePlatform()) {
      return "desktop-macos";
    }
    if (isWindowsLikePlatform()) {
      return "desktop-windows";
    }
    return "desktop-linux";
  }
  return "web";
}

/** View › Panels order; keep in step with the accelerators in default-menu.ts. */
const PANEL_SHORTCUT_COMMANDS: Partial<Record<string, AppMenuCommandId>> = {
  Digit1: APP_MENU_COMMAND_IDS.TOGGLE_SOURCE_PANEL,
  Digit2: APP_MENU_COMMAND_IDS.TOGGLE_FIGURES_PANEL,
  Digit3: APP_MENU_COMMAND_IDS.TOGGLE_NOTES_PANEL,
  Digit4: APP_MENU_COMMAND_IDS.TOGGLE_INSPECTOR_PANEL,
  Digit5: APP_MENU_COMMAND_IDS.TOGGLE_OBJECTS_PANEL,
  Digit6: APP_MENU_COMMAND_IDS.TOGGLE_STYLES_PANEL,
  Digit7: APP_MENU_COMMAND_IDS.TOGGLE_BUILDS_PANEL,
  Digit8: APP_MENU_COMMAND_IDS.TOGGLE_ASSISTANT_PANEL,
};

function desktopOsFromPlatformId(platformId: string): "windows" | "macos" | "other" | null {
  if (!platformId.startsWith("desktop")) {
    return null;
  }
  if (isMacLikePlatform()) {
    return "macos";
  }
  if (isWindowsLikePlatform()) {
    return "windows";
  }
  return "other";
}

/** The OS whose look the window takes. A dev build on web previews Windows with ?desktop-os=windows. */
function lookOsFromPlatformId(platformId: string): "windows" | "macos" | "other" | null {
  const desktopOs = desktopOsFromPlatformId(platformId);
  if (desktopOs) return desktopOs;
  return import.meta.env.DEV && new URLSearchParams(window.location.search).get("desktop-os") === "windows" ? "windows" : null;
}

function isCanvasViewportFocused(): boolean {
  return (
    document.activeElement instanceof HTMLElement &&
    document.activeElement.closest("[data-canvas-viewport=\"true\"]") != null
  );
}

// Inputs that take no text (a checkbox, a slider) leave app shortcuts such as
// Undo working, as focused controls do in a native window.
const NON_TEXT_INPUT_TYPES = new Set(["checkbox", "radio", "range", "button", "submit", "reset", "color", "file", "image"]);

function isEditableShortcutTarget(target: EventTarget | null): target is HTMLElement {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target instanceof HTMLInputElement) {
    return !NON_TEXT_INPUT_TYPES.has(target.type);
  }
  return target.isContentEditable || target.tagName === "TEXTAREA";
}

function selectAllInEditableTarget(target: HTMLElement): boolean {
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
    target.select();
    return true;
  }
  if (target.isContentEditable) {
    const selection = window.getSelection();
    if (!selection) {
      return false;
    }
    const range = document.createRange();
    range.selectNodeContents(target);
    selection.removeAllRanges();
    selection.addRange(range);
    return true;
  }
  return false;
}

type RepeatModalState = {
  documentId: string;
  source: string;
  activeRootId: string | null;
  selectedSourceIds: string[];
  selectionWidthPt: number;
  selectionHeightPt: number;
  columns: number;
  rows: number;
  horizontalStepPt: number;
  verticalStepPt: number;
};

type UpdateModalPhase =
  | { status: "idle" }
  | { status: "installing"; downloadedBytes: number; contentLength?: number }
  | { status: "failed"; message: string };


function linkedFilePathKey(fileRef: DocumentFileRef | null | undefined): string | null {
  return (fileRef?.provider === "desktop-fs" || fileRef?.provider === "ios-files") &&
    typeof fileRef.path === "string" &&
    fileRef.path.trim().length > 0
    ? fileRef.path
    : null;
}

export function App() {
  const query = new URLSearchParams(window.location.search);
  const role = query.get("presentation"), sessionId = query.get("session");
  const identifier = query.get("identify-display");
  if (identifier && /^[1-9]\d{0,2}$/u.test(identifier)) return <PresentationDisplayIdentifier number={identifier} name={query.get("display-name") ?? "Display"} />;
  if ((role === "audience" || role === "presenter") && sessionId) return <PresentationWindow role={role} sessionId={sessionId} />;
  return <EditorApp />;
}

function EditorApp() {
  const presentation = useSyncExternalStore(presentationService.subscribe, presentationService.getState);
  const [showPresentationOptions, setShowPresentationOptions] = useState(false);
  const handlePresentationOptions = useCallback(() => { setShowPresentationOptions(true); }, []);
  const presentationDocument = useEditorStore(s => presentation.snapshot ? s.documents[presentation.snapshot.documentId] : null);
  const presentationAssets = useMemo(() => presentationDocument ? [{ source: presentationDocument.source, documentFileRef: presentationDocument.fileRef }] : [], [presentationDocument]);
  const {
    source,
    sourceRevision,
    snapshot,
    activeRootId,
    drawingLayerRootId,
    selectedElementIds,
    activeDocumentId,
    activeDocumentFileRef,
    linkedFileWatchSignature,
    toolMode,
    lastEditChangedSourceIds,
    lastEditPatches,
    lastEditPatchBaseRevision,
    activeCanvasDragKind,
    activeSourceScrubSourceId,
    activeInspectorEditDocumentId,
    activeDeckStep,
    textEditMaskSpan,
    sourceChangeOrigin,
    canvasTextEditActive,
    dispatch
  } = useEditorStore(useShallow((s) => ({
    source: s.source,
    sourceRevision: s.sourceRevision,
    sourceChangeOrigin: s.documents[s.activeDocumentId]?.lastSourceChangeOrigin ?? "edit-command",
    canvasTextEditActive: s.activeCanvasTextEditSourceId != null,
    snapshot: s.snapshot,
    activeRootId: s.activeRootId,
    drawingLayerRootId: s.documents[s.activeDocumentId]?.drawingLayerRootId ?? null,
    activeDeckStep:
      s.documentKind === "beamer"
        ? requestedDeckStep(s.deckStepByRootKey, s.activeDocumentId, s.activeRootId)
        : null,
    selectedElementIds: s.selectedElementIds,
    activeDocumentId: s.activeDocumentId,
    activeDocumentFileRef: s.documents[s.activeDocumentId]?.fileRef ?? null,
    linkedFileWatchSignature: listDocumentSessions(s.documents)
      .map((doc) => linkedFilePathKey(doc.fileRef))
      .filter((path): path is string => path != null)
      .sort()
      .join("\n"),
    toolMode: s.toolMode,
    lastEditChangedSourceIds: s.lastEditChangedSourceIds,
    lastEditPatches: s.lastEditPatches,
    lastEditPatchBaseRevision: s.lastEditPatchBaseRevision,
    activeCanvasDragKind: s.activeCanvasDragKind,
    activeSourceScrubSourceId: s.activeSourceScrubSourceId,
    activeInspectorEditDocumentId: s.activeInspectorEditDocumentId,
    textEditMaskSpan:
      s.canvasTextEditMask?.documentId === s.activeDocumentId &&
      s.canvasTextEditMask.sourceRevision === s.sourceRevision
        ? s.canvasTextEditMask.span
        : null,
    dispatch: s.dispatch
  })));
  const { uiFontSizePx, colorScheme, canvasInvert } = useSettingsStore(useShallow((s) => ({
    uiFontSizePx: s.settings.general.uiFontSizePx,
    colorScheme: s.settings.general.colorScheme,
    canvasInvert: s.settings.general.canvasInvert
  })));
  const platform = getActiveEditorPlatform();
  useClosedDocumentAssistantCleanup(platform.assistant);
  const menuTarget = menuTargetFromPlatformId(platform.id);
  const documentKind = useEditorStore(s => s.documentKind);
  const nestedDrawing = parseDocumentRootId(activeRootId ?? "")?.kind === "beamer-frame-tikz" || snapshot.overlayLayer != null;
  const presenting = !!presentation.snapshot;
  const menuFocus = platform.menu?.usesNativeMenuBar ? presentation.focus : "editor";
  const poster = useSinglePagePoster();
  const menuDefinition = useMemo(() => appMenuForDocument(filterAppMenuDefinitionForTarget(APP_MENU_DEFINITION, menuTarget), {
    kind: documentKind, nestedDrawing, presenting, focus: menuFocus, poster
  }), [menuTarget, documentKind, nestedDrawing, presenting, menuFocus, poster]);
  const [showOpenExampleModal, setShowOpenExampleModal] = useState(false);
  const [showOpenFromArxivModal, setShowOpenFromArxivModal] = useState(false);
  const [openFromArxivSession, setOpenFromArxivSession] = useState<ArxivPaperSession>({
    input: "",
    paper: null,
    selectedCandidateId: null
  });
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showSaveWorkspaceModal, setShowSaveWorkspaceModal] = useState(false);
  const [showManageWorkspacesModal, setShowManageWorkspacesModal] = useState(false);
  const [showAboutModal, setShowAboutModal] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<UpdateInfo | null>(null);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [updateDismissedForSession, setUpdateDismissedForSession] = useState(false);
  const [skippedUpdateVersion, setSkippedUpdateVersion] = useState<string | null>(() => {
    try {
      return platform.persistence.load(SKIPPED_UPDATE_VERSION_KEY);
    } catch {
      return null;
    }
  });
  const [updateCheckBusy, setUpdateCheckBusy] = useState(false);
  const [updateModalPhase, setUpdateModalPhase] = useState<UpdateModalPhase>({ status: "idle" });
  const userWorkspaces = useWorkspaceListStore((s) => s.userWorkspaces);
  const [isDragOver, setIsDragOver] = useState(false);
  const isDesktop = platform.id.startsWith("desktop");
  const isIpad = platform.id.startsWith("ipad");
  const [equationModalState, setEquationModalState] = useState<
    | { mode: "insert" }
    | { mode: "edit"; target: EquationNodeTarget }
    | null
  >(null);
  const [repeatModalState, setRepeatModalState] = useState<RepeatModalState | null>(null);
  const [repeatPreviewModel, setRepeatPreviewModel] = useState<SvgRenderModel | null>(null);
  const [insertEquationDraft, setInsertEquationDraft] = useState("");
  const [compiledPictureSource, setCompiledPictureSource] = useState<{
    source: string;
    activeRootId: string | null;
    fileRef: DocumentFileRef | null;
    overlayStep: number;
    documentLengths: typeof snapshot.pictureDocumentLengths;
    buildKey: string;
  } | null>(null);
  const [compiledSlide, setCompiledSlide] = useState<{
    source: string;
    frameIndex: number | null;
    step: number;
    fileRef: DocumentFileRef | null;
    buildKey: string;
  } | null>(null);
  const [svgExportSvgResult, setSvgExportSvgResult] = useState<EmitSvgResult | null>(null);
  const [pngExportSvgResult, setPngExportSvgResult] = useState<EmitSvgResult | null>(null);
  const [pendingAutoFit, setPendingAutoFit] = useState(false);
  const [pendingClose, setPendingClose] = useState<{
    intent: CloseIntent;
    dirtyDocumentIds: string[];
    documentTitles: string[];
  } | null>(null);
  const [dragRenderViewBox, setDragRenderViewBox] = useState<ComputeRequest["renderViewBox"]>(null);
  const requestCloseIntentRef = useRef<(intent: CloseIntent) => void>(() => {});
  const computeSchedulerRef = useRef<ReturnType<typeof createSingleFlightScheduler<ComputeRequest, ComputeResponse>> | null>(null);
  const [imageAssetRefreshToken, setImageAssetRefreshToken] = useState(0);
  const updateCheckPromiseRef = useRef<Promise<UpdateInfo | null> | null>(null);
  const sourceRef = useRef(source);
  const snapshotRef = useRef(snapshot);
  const activeDocumentIdRef = useRef(activeDocumentId);
  const linkedWatchTimersRef = useRef<Map<string, number>>(new Map());
  const pendingBackgroundLinkedPathsRef = useRef<Set<string>>(new Set());

  function executeCloseIntent(intent: CloseIntent): void {
    if (intent.kind === "close-document") {
      dispatch({ type: "CLOSE_DOCUMENT", documentId: intent.documentId });
      return;
    }
    if (intent.kind === "close-all") {
      dispatch({ type: "CLOSE_ALL_DOCUMENTS" });
      return;
    }
    flushPendingWorkspaceSave();
    void getActiveEditorPlatform().window?.close?.();
  }

  function requestCloseIntent(intent: CloseIntent): void {
    const { documents, tabOrder } = useEditorStore.getState();
    const dirtyDocumentIds = collectDirtyDocumentIdsForIntent(intent, documents, tabOrder);
    if (dirtyDocumentIds.length === 0) {
      executeCloseIntent(intent);
      return;
    }
    const titles = dirtyDocumentIds.map((id) => documents[id]?.title ?? "Untitled");
    const confirmNative = getActiveEditorPlatform().window?.confirmUnsavedChanges;
    if (confirmNative) {
      const message =
        titles.length === 1
          ? `The document "${titles[0]}" has unsaved changes.`
          : `${titles.length} documents have unsaved changes.`;
      void confirmNative(message, titles).then((decision) => {
        void handleUnsavedDecision(decision, { intent, dirtyDocumentIds });
      });
      return;
    }
    setPendingClose({ intent, dirtyDocumentIds, documentTitles: titles });
  }

  useLayoutEffect(() => {
    requestCloseIntentRef.current = requestCloseIntent;
  });

  const showNativeMessage = useCallback(async (
    title: string,
    message: string,
    kind: "info" | "warning" | "error" = "info"
  ): Promise<void> => {
    const showMessage = getActiveEditorPlatform().window?.showMessage;
    if (typeof showMessage === "function") {
      await showMessage({ title, message, kind });
      return;
    }
    const alertFn = (globalThis as { alert?: (message?: string) => void }).alert;
    if (typeof alertFn === "function") {
      alertFn(message);
    }
  }, []);

  const { applyLinkedReadDecision, saveDocument, pendingFileConflict } = useDocumentFileOperations({
    dispatch, showMessage: showNativeMessage
  });

  const runUpdateCheck = useCallback(async (): Promise<UpdateInfo | null> => {
    const updates = getActiveEditorPlatform().updates;
    if (!updates) {
      return null;
    }
    if (updateCheckPromiseRef.current) {
      return await updateCheckPromiseRef.current;
    }
    setUpdateCheckBusy(true);
    const promise = updates.checkForUpdate();
    updateCheckPromiseRef.current = promise;
    try {
      const update = await promise;
      setAvailableUpdate(update);
      if (update) {
        setUpdateDismissedForSession(false);
      }
      return update;
    } finally {
      updateCheckPromiseRef.current = null;
      setUpdateCheckBusy(false);
    }
  }, []);

  const handleManualUpdateCheck = useCallback(async (): Promise<void> => {
    try {
      const update = await runUpdateCheck();
      if (update) {
        setUpdateModalPhase({ status: "idle" });
        setShowUpdateModal(true);
        return;
      }
      await showNativeMessage("TikZ Editor", "You're up to date.", "info");
    } catch (error) {
      await showNativeMessage(
        "Update Check Failed",
        error instanceof Error ? error.message : String(error),
        "error"
      );
    }
  }, [runUpdateCheck, showNativeMessage]);

  const handleOpenExampleCommand = useCallback(() => {
    setShowOpenExampleModal(true);
  }, []);
  const handleOpenFromArxivCommand = useCallback(() => {
    setShowOpenFromArxivModal(true);
  }, []);
  const handleOpenSvgExportCommand = useCallback((svgResult: EmitSvgResult) => {
    setSvgExportSvgResult(svgResult);
  }, []);
  const handleOpenPngExportCommand = useCallback((svgResult: EmitSvgResult) => {
    setPngExportSvgResult(svgResult);
  }, []);
  const documentBuildKey = activeDocumentFileRef?.provider === "desktop-fs" && activeDocumentFileRef.path
    ? activeDocumentFileRef.path : activeDocumentId;
  const handleShowCompiledPictureCommand = useCallback(() => {
    setCompiledPictureSource({
      source,
      activeRootId,
      fileRef: activeDocumentFileRef,
      overlayStep: activeDeckStep ?? 1,
      documentLengths: snapshot.pictureDocumentLengths,
      buildKey: JSON.stringify([documentBuildKey, activeRootId])
    });
  }, [activeDeckStep, activeDocumentFileRef, activeRootId, documentBuildKey, snapshot.pictureDocumentLengths, source]);
  const handleShowCompiledSlideCommand = useCallback(() => {
    const root = parseDocumentRootId(activeRootId ?? "");
    setCompiledSlide({
      source,
      frameIndex: root?.kind === "beamer-frame" ? root.index : root?.kind === "beamer-frame-tikz" ? root.frameIndex : null,
      step: activeDeckStep ?? 1,
      fileRef: activeDocumentFileRef,
      buildKey: documentBuildKey
    });
  }, [activeDeckStep, activeDocumentFileRef, activeRootId, documentBuildKey, source]);
  const handleOpenSettingsCommand = useCallback(() => {
    setShowSettingsModal(true);
  }, []);
  const handleCheckForUpdatesCommand = useCallback(() => {
    void handleManualUpdateCheck();
  }, [handleManualUpdateCheck]);
  const handleOpenInsertEquationCommand = useCallback(() => {
    setEquationModalState({ mode: "insert" });
  }, []);
  const handleOpenEditEquationCommand = useCallback((target: EquationNodeTarget) => {
    setEquationModalState({ mode: "edit", target });
  }, []);
  const handleOpenRepeatCommand = useCallback(() => {
    const nextState = resolveRepeatModalState({
      source,
      activeRootId,
      selectedElementIds,
      scene: snapshot.scene,
      documentId: activeDocumentId
    });
    if (nextState) {
      setRepeatModalState(nextState);
    }
  }, [activeDocumentId, activeRootId, selectedElementIds, snapshot.scene, source]);
  const handleFocusAssistantCommand = useCallback(() => {
    dispatch({ type: "SET_RIGHT_SIDEBAR_TAB", tab: "assistant" });
  }, [dispatch]);
  const handleRequestCloseDocumentCommand = useCallback((documentId: string) => {
    requestCloseIntentRef.current({ kind: "close-document", documentId });
  }, []);
  const handleRequestCloseAllDocumentsCommand = useCallback(() => {
    requestCloseIntentRef.current({ kind: "close-all" });
  }, []);
  const handleRequestQuitAppCommand = useCallback(() => {
    requestCloseIntentRef.current({ kind: "window-close" });
  }, []);
  const handleRequestSaveDocumentCommand = useCallback((documentId: string, mode: "save" | "save-as") => {
    void saveDocument(documentId, mode);
  }, [saveDocument]);
  const handleOpenSaveWorkspaceCommand = useCallback(() => {
    setShowSaveWorkspaceModal(true);
  }, []);
  const handleOpenManageWorkspacesCommand = useCallback(() => {
    setShowManageWorkspacesModal(true);
  }, []);
  const handleShowAboutCommand = useCallback(() => {
    setShowAboutModal(true);
  }, []);

  const commandRuntime = useEditorCommandRuntime({
    onPresentationOptions: handlePresentationOptions,
    onOpenExample: handleOpenExampleCommand,
    onOpenFromArxiv: handleOpenFromArxivCommand,
    onOpenSvgExport: handleOpenSvgExportCommand,
    onOpenPngExport: handleOpenPngExportCommand,
    ...(platform.latex || platform.tikzJax !== false ? { onShowCompiledPicture: handleShowCompiledPictureCommand } : {}),
    ...(platform.latex ? { onShowCompiledSlide: handleShowCompiledSlideCommand } : {}),
    onOpenSettings: handleOpenSettingsCommand,
    onCheckForUpdates: handleCheckForUpdatesCommand,
    updateCheckBusy: updateCheckBusy || updateModalPhase.status === "installing",
    onOpenInsertEquation: handleOpenInsertEquationCommand,
    onOpenEditEquation: handleOpenEditEquationCommand,
    onOpenRepeat: handleOpenRepeatCommand,
    onFocusAssistant: handleFocusAssistantCommand,
    onRequestCloseDocument: handleRequestCloseDocumentCommand,
    onRequestCloseAllDocuments: handleRequestCloseAllDocumentsCommand,
    onRequestQuitApp: handleRequestQuitAppCommand,
    onRequestSaveDocument: handleRequestSaveDocumentCommand,
    onOpenSaveWorkspace: handleOpenSaveWorkspaceCommand,
    onOpenManageWorkspaces: handleOpenManageWorkspacesCommand,
    onShowAbout: handleShowAboutCommand
  });
  const commandRuntimeRef = useRef(commandRuntime);
  const toolModeRef = useRef(toolMode);
  useLayoutEffect(() => {
    commandRuntimeRef.current = commandRuntime;
    toolModeRef.current = toolMode;
  }, [commandRuntime, toolMode]);

  useEffect(() => {
    const apply = (dark: boolean) => {
      document.documentElement.dataset.colorScheme = dark ? "dark" : "light";
      if (dark && canvasInvert) {
        document.documentElement.dataset.canvasInvert = "true";
      } else {
        delete document.documentElement.dataset.canvasInvert;
      }
      void platform.window?.setTheme?.(colorScheme === "system" ? null : dark ? "dark" : "light");
    };
    if (colorScheme === "system") {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      apply(mq.matches);
      const handler = (e: MediaQueryListEvent) => { apply(e.matches); };
      mq.addEventListener("change", handler);
      return () => { mq.removeEventListener("change", handler); };
    } else {
      apply(colorScheme === "dark");
    }
  }, [canvasInvert, colorScheme, platform.window]);

  useEffect(() => {
    if (!platform.updates || startupUpdateCheckStarted) {
      return;
    }
    startupUpdateCheckStarted = true;
    const updates = platform.updates;
    void (async () => {
      const enabled = await updates.getAutomaticUpdateChecks?.() ?? true;
      if (enabled) await runUpdateCheck();
    })().catch((error: unknown) => {
      if (typeof console !== "undefined" && typeof console.info === "function") {
        console.info("[tikz-editor] Startup update check failed.", error);
      }
    });
  }, [platform.updates, runUpdateCheck]);

  useEffect(() => {
    const desktopOs = lookOsFromPlatformId(platform.id);
    if (desktopOs) {
      document.documentElement.dataset.desktopOs = desktopOs;
      return;
    }
    delete document.documentElement.dataset.desktopOs;
  }, [platform.id]);

  // macOS hides the traffic lights in full screen, so the toolbar drops their inset.
  // A full-screen window covers the screen; a zoomed one stops at the menu bar.
  useEffect(() => {
    if (desktopOsFromPlatformId(platform.id) !== "macos") return;
    const update = () => {
      document.documentElement.dataset.fullscreen = String(
        window.outerWidth >= window.screen.width && window.outerHeight >= window.screen.height
      );
    };
    update();
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("resize", update);
      delete document.documentElement.dataset.fullscreen;
    };
  }, [platform.id]);

  useEffect(() => {
    sourceRef.current = source;
    snapshotRef.current = snapshot;
    activeDocumentIdRef.current = activeDocumentId;
  }, [activeDocumentId, snapshot, source]);

  useEffect(() => {
    for (const doc of listDocumentSessions(useEditorStore.getState().documents)) {
      applyLinkedReadDecision(doc, "restore");
    }
  }, [applyLinkedReadDecision]);

  useEffect(() => {
    const checkActiveDocument = () => {
      const doc = useEditorStore.getState().documents[activeDocumentIdRef.current];
      if (doc) {
        applyLinkedReadDecision(doc, "focus");
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        checkActiveDocument();
      }
    };
    window.addEventListener("focus", checkActiveDocument);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("focus", checkActiveDocument);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [applyLinkedReadDecision]);

  useEffect(() => {
    const doc = useEditorStore.getState().documents[activeDocumentId];
    const pathKey = linkedFilePathKey(doc?.fileRef);
    if (pathKey) {
      pendingBackgroundLinkedPathsRef.current.delete(pathKey);
    }
    if (doc) {
      applyLinkedReadDecision(doc, "tab");
    }
  }, [activeDocumentId, applyLinkedReadDecision]);

  useEffect(() => {
    const sync = getActiveEditorPlatform().files?.syncLinkedFileWatches;
    if (typeof sync !== "function") {
      return;
    }
    const fileRefs = listDocumentSessions(useEditorStore.getState().documents)
      .map((doc) => doc.fileRef)
      .filter((fileRef): fileRef is DocumentFileRef => Boolean(fileRef && linkedFilePathKey(fileRef)));
    void sync(fileRefs);
    return () => {
      void sync([]);
    };
  }, [linkedFileWatchSignature]);

  useEffect(() => {
    const bind = getActiveEditorPlatform().files?.bindLinkedFileChange;
    if (typeof bind !== "function") {
      return;
    }
    const timers = linkedWatchTimersRef.current;
    const pendingBackgroundPaths = pendingBackgroundLinkedPathsRef.current;
    const unbind = bind((fileRef) => {
      const pathKey = linkedFilePathKey(fileRef);
      if (!pathKey) {
        return;
      }
      const existing = timers.get(pathKey);
      if (existing != null) {
        window.clearTimeout(existing);
      }
      const timer = window.setTimeout(() => {
        timers.delete(pathKey);
        const docsForPath = listDocumentSessions(useEditorStore.getState().documents).filter(
          (doc) => linkedFilePathKey(doc.fileRef) === pathKey
        );
        const activeDoc = docsForPath.find((doc) => doc.id === activeDocumentIdRef.current);
        if (activeDoc) {
          applyLinkedReadDecision(activeDoc, "focus");
          return;
        }
        if (docsForPath.length > 0) {
          pendingBackgroundPaths.add(pathKey);
        }
      }, 350);
      timers.set(pathKey, timer);
    });
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
      pendingBackgroundPaths.clear();
      if (typeof unbind === "function") {
        unbind();
      }
    };
  }, [applyLinkedReadDecision]);

  useActiveDocumentAssetWatches({ files: platform.files, source, documentFileRef: activeDocumentFileRef, additionalDocuments: presentationAssets });
  useEffect(() => { presentationService.refresh(); }, [imageAssetRefreshToken]);
  useEffect(() => {
    const unbindFocus = bindPresentationFocus(platform.presentation, presentationService.focusEditor);
    const close = () => { void presentationService.stop(); };
    window.addEventListener("pagehide", close);
    return () => { unbindFocus(); window.removeEventListener("pagehide", close); };
  }, [platform.presentation]);

  useEffect(() => {
    const bind = getActiveEditorPlatform().files?.bindLocalAssetChange;
    if (typeof bind !== "function") {
      return;
    }
    const timers = new Map<string, number>();
    const unbind = bind((path) => {
      const key = path.trim();
      if (!key) {
        return;
      }
      const existing = timers.get(key);
      if (existing != null) {
        window.clearTimeout(existing);
      }
      const timer = window.setTimeout(() => {
        timers.delete(key);
        invalidateImageAssetPath(key);
        setImageAssetRefreshToken((value) => value + 1);
      }, 120);
      timers.set(key, timer);
    });
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
      if (typeof unbind === "function") {
        unbind();
      }
    };
  }, []);

  useEffect(() => {
    if (!repeatModalState) {
      setRepeatPreviewModel(null);
      return;
    }
    if (repeatModalState.documentId !== activeDocumentId || repeatModalState.source !== source) {
      setRepeatModalState(null);
      setRepeatPreviewModel(null);
    }
  }, [activeDocumentId, repeatModalState, source]);

  useEffect(() => {
    if (!repeatModalState) {
      setRepeatPreviewModel(null);
      return;
    }
    if (!snapshot.svg?.viewBox) {
      setRepeatPreviewModel(null);
      return;
    }

    const action = {
      kind: "repeatElements" as const,
      elementIds: repeatModalState.selectedSourceIds,
      columns: repeatModalState.columns,
      rows: repeatModalState.rows,
      horizontalStep: repeatModalState.horizontalStepPt,
      verticalStep: repeatModalState.verticalStepPt
    };
    const result = applyEditAction(repeatModalState.source, [], action, {
      parseOptions: repeatModalState.activeRootId == null ? {} : { activeFigureId: repeatModalState.activeRootId }
    });
    if (result.kind !== "success" && result.kind !== "partial") {
      setRepeatPreviewModel(null);
      return;
    }
    const previewGroupSpan = result.patches[0]?.newSpan;
    if (!previewGroupSpan) {
      setRepeatPreviewModel(null);
      return;
    }

    const previewSvg = snapshot.svg;
    let cancelled = false;
    void computeSnapshot({
      id: crypto.randomUUID(),
      source: result.newSource,
      documentFileRef: activeDocumentFileRef,
      activeRootId: repeatModalState.activeRootId
    }).then((response) => {
      if (cancelled) {
        return;
      }
      const previewScene = buildRepeatPreviewScene(response.snapshot.scene, previewGroupSpan);
      if (!previewScene || previewScene.elements.length === 0) {
        setRepeatPreviewModel(null);
        return;
      }
      setRepeatPreviewModel(
        emitSvgModel(previewScene, {
          padding: 18,
          viewBox: previewSvg.viewBox
        })
      );
    }).catch(() => {
      if (!cancelled) {
        setRepeatPreviewModel(null);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [activeDocumentFileRef, repeatModalState, snapshot.svg]);

  useEffect(() => {
    const scheduler = createSingleFlightScheduler<ComputeRequest, ComputeResponse>({
      run: (request, signal) => computeSnapshot(request, { signal, yieldControl: yieldToBrowser }),
      onStart: (request) => {
        if ((request.kind ?? "render") === "prewarm") {
          return;
        }
        dispatch({ type: "COMPUTE_REQUESTED", requestId: request.id, ...(request.documentId === undefined ? {} : { documentId: request.documentId }) });
      },
      onSuccess: (_request, response) => {
        if ((_request.kind ?? "render") === "prewarm") {
          return;
        }
        dispatch({
          type: "SNAPSHOT_READY",
          requestId: response.id,
          snapshot: response.snapshot,
          ...(response.documentId === undefined ? {} : { documentId: response.documentId })
        });
      },
      onError: (request) => {
        if ((request.kind ?? "render") === "prewarm") {
          return;
        }
        dispatch({
          type: "SNAPSHOT_READY",
          requestId: request.id,
          snapshot: makeEmptySnapshot(request.source),
          ...(request.documentId === undefined ? {} : { documentId: request.documentId })
        });
      }
    });
    computeSchedulerRef.current = scheduler;
    return () => {
      scheduler.dispose();
      computeSchedulerRef.current = null;
    };
  }, [dispatch]);

  // ── Compute pipeline ─────────────────────────────────────────────────────────
  // Keep at most one in-flight compute; while in-flight, coalesce to the latest source.
  const changedSourceIds = useMemo(
    () => lastEditChangedSourceIds ?? (activeSourceScrubSourceId ? [activeSourceScrubSourceId] : null),
    [activeSourceScrubSourceId, lastEditChangedSourceIds]
  );
  const trigger = computeTrigger(activeCanvasDragKind, activeSourceScrubSourceId);
  const interactiveEdit = isInteractiveEdit({ activeCanvasDragKind, activeSourceScrubSourceId, activeInspectorEditDocumentId, activeDocumentId });
  useLayoutEffect(() => {
    if (!interactiveEdit) {
      setDragRenderViewBox(null);
      return;
    }
    setDragRenderViewBox((current) => current ?? snapshot.svg?.viewBox ?? null);
  }, [interactiveEdit, snapshot.svg?.viewBox]);
  const renderViewBox = interactiveEdit ? dragRenderViewBox ?? snapshot.svg?.viewBox ?? null : null;
  const publishedDeckSnapshot = snapshot.deck ? snapshot : null;
  // Typing reparses a deck from its previous tree, which, while the text has
  // errors, can recover from them unlike a fresh parse. Once typing pauses,
  // the shown revision is parsed afresh.
  const [exactParseRevision, setExactParseRevision] = useState<{ documentId: string; sourceRevision: number } | null>(null);
  const deckParseInexact = snapshot.deck?.exactParse === false && snapshot.source === source;
  useEffect(() => {
    if (!deckParseInexact || interactiveEdit) return;
    const timer = window.setTimeout(() => {
      setExactParseRevision({ documentId: activeDocumentId, sourceRevision });
    }, EXACT_PARSE_IDLE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [activeDocumentId, deckParseInexact, interactiveEdit, sourceRevision]);
  const exactParse = exactParseRevision?.documentId === activeDocumentId && exactParseRevision.sourceRevision === sourceRevision;
  const computeInput = useMemo<ComputeSchedulingInput>(() => ({
    request: {
      documentId: activeDocumentId,
      kind: "render",
      source,
      sourceRevision,
      documentFileRef: activeDocumentFileRef,
      activeRootId,
      deckStep: activeDeckStep,
      drawingLayerRootId,
      includeDrawingLayer: true,
      changedSourceIds,
      patches: lastEditPatches ? [...lastEditPatches] : null,
      patchBaseRevision: lastEditPatchBaseRevision,
      trigger,
      renderViewBox,
      textEditMaskSpan,
      exactParse
    },
    sourceChangeOrigin,
    dragKind: activeCanvasDragKind,
    sourceScrubActive: activeSourceScrubSourceId != null,
    inspectorEditActive: activeInspectorEditDocumentId === activeDocumentId,
    canvasTextEditActive,
    assetRefreshToken: imageAssetRefreshToken,
    publishedDeckSnapshot
  }), [activeCanvasDragKind, activeDeckStep, activeDocumentFileRef, activeDocumentId, activeInspectorEditDocumentId,
    activeRootId, drawingLayerRootId, activeSourceScrubSourceId, canvasTextEditActive, changedSourceIds, exactParse, imageAssetRefreshToken,
    lastEditPatchBaseRevision, lastEditPatches, renderViewBox, source, sourceChangeOrigin, sourceRevision, textEditMaskSpan, trigger, publishedDeckSnapshot]);
  useScheduledCompute(computeSchedulerRef, computeInput);
  useDeckNeighborPrewarm();

  useEffect(() => {
    let prewarmTimer: number | null = null;

    const clearPrewarmTimer = () => {
      if (prewarmTimer == null) {
        return;
      }
      window.clearTimeout(prewarmTimer);
      prewarmTimer = null;
    };

    const isPrewarmable = (state: ReturnType<typeof useEditorStore.getState>, hoveredElementId: string | null): hoveredElementId is string => (
      state.activeCanvasDragKind == null &&
      state.activeSourceScrubSourceId == null &&
      state.snapshot.deck == null &&
      state.pendingRequestId == null &&
      hoveredElementId != null &&
      state.snapshot.source === state.source
    );

    const scheduleFromState = (state: ReturnType<typeof useEditorStore.getState>) => {
      const hoveredElementId = state.hoveredElementId;
      clearPrewarmTimer();
      if (!isPrewarmable(state, hoveredElementId)) {
        return;
      }
      prewarmTimer = window.setTimeout(() => {
        prewarmTimer = null;
        const latest = useEditorStore.getState();
        if (latest.hoveredElementId !== hoveredElementId || !isPrewarmable(latest, hoveredElementId)) {
          return;
        }
        const scheduler = computeSchedulerRef.current;
        if (!scheduler) {
          return;
        }
        scheduler.schedule({
          id: crypto.randomUUID(),
          documentId: latest.activeDocumentId,
          kind: "prewarm",
          source: latest.source,
          documentFileRef: latest.documents[latest.activeDocumentId]?.fileRef ?? null,
          activeRootId: latest.activeRootId,
          changedSourceIds: [hoveredElementId],
          trigger: "drag-element"
        });
      }, 120);
    };

    scheduleFromState(useEditorStore.getState());
    const unsubscribe = useEditorStore.subscribe(scheduleFromState);
    return () => {
      clearPrewarmTimer();
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!platform.assistant?.bindEvents) {
      return;
    }
    const assistantApi = platform.assistant;
    const bindAssistantEvents = assistantApi.bindEvents;
    if (!bindAssistantEvents) return;

    async function respondToDynamicTool(event: Extract<AssistantEvent, { type: "dynamic-tool-call" }>): Promise<void> {
      const doc = useEditorStore.getState().documents[event.documentId];
      if (!doc) {
        return;
      }
      const sourceForDoc = event.documentId === activeDocumentIdRef.current ? sourceRef.current : doc.source;
      const snapshotForDoc = event.documentId === activeDocumentIdRef.current ? snapshotRef.current : doc.snapshot;
      const args = isRecord(event.arguments) ? event.arguments : {};

      const respond = async (success: boolean, text: string, imageUrl?: string) => {
        if (useEditorStore.getState().documents[event.documentId]?.assistantSessionGeneration !== (event.sessionGeneration ?? 0)) return;
        const contentItems: unknown[] = [{ type: "inputText", text }];
        if (imageUrl) contentItems.push({ type: "inputImage", imageUrl });
        await assistantApi.respondToDynamicToolCall?.({
          documentId: event.documentId,
          sessionGeneration: event.sessionGeneration ?? 0,
          requestId: event.requestId,
          result: { success, contentItems }
        });
      };

      // ── Resolve snapshot for figure_index (if provided) ─────────────
      // figure_index is 1-indexed; omit or 0 to use the active figure.
      const figureIndexArg = typeof args.figure_index === "number" ? args.figure_index : 0;
      let targetSnapshot = snapshotForDoc;
      let targetFigureId = snapshotForDoc.activeRootId;
      if (figureIndexArg > 0 && snapshotForDoc.figures.length > 1) {
        const idx = figureIndexArg - 1;
        if (idx < 0 || idx >= snapshotForDoc.figures.length) {
          await respond(false, `Invalid figure_index ${figureIndexArg}. Document has ${snapshotForDoc.figures.length} figure(s).`);
          return;
        }
        const requestedFigId = requireArrayValue(snapshotForDoc.figures, idx).id;
        if (requestedFigId !== snapshotForDoc.activeRootId) {
          try {
            const result = await computeSnapshot({
              id: crypto.randomUUID(),
              documentId: event.documentId,
              kind: "render",
              source: sourceForDoc,
              documentFileRef: doc.fileRef,
              activeRootId: requestedFigId,
              changedSourceIds: null,
              patches: null,
              trigger: "other"
            });
            targetSnapshot = result.snapshot;
            targetFigureId = requestedFigId;
          } catch {
            await respond(false, `Failed to compute snapshot for figure ${figureIndexArg}.`);
            return;
          }
        }
      }

      // ── get_diagnostics ───────────────────────────────────────────────
      if (event.tool === "get_diagnostics") {
        const { buildDiagnosticsText: buildDiag } = await import("./assistant-tool-handlers");
        const text = buildDiag(sourceForDoc, targetSnapshot);
        await respond(true, text === null || text.length === 0 ? "No diagnostics — source parses cleanly." : text);
        return;
      }

      // ── get_element_list ──────────────────────────────────────────────
      if (event.tool === "get_element_list") {
        const { buildElementList } = await import("./assistant-tool-handlers");
        await respond(true, buildElementList(sourceForDoc, targetSnapshot));
        return;
      }

      // ── get_node_anchors ──────────────────────────────────────────────
      if (event.tool === "get_node_anchors") {
        const { buildNodeAnchors } = await import("./assistant-tool-handlers");
        const nodeName = typeof args.node_name === "string" ? args.node_name : "";
        await respond(true, buildNodeAnchors(targetSnapshot, nodeName));
        return;
      }

      // ── get_bounds ────────────────────────────────────────────────────
      if (event.tool === "get_bounds") {
        const { buildBoundsText } = await import("./assistant-tool-handlers");
        await respond(true, buildBoundsText(targetSnapshot));
        return;
      }

      // ── get_latest_preview_png ────────────────────────────────────────
      const overlayCode = typeof args.overlay_code === "string" ? args.overlay_code : "";
      const hasOverlayCode = overlayCode.length > 0;
      let showGrid: { spacing?: number; color?: string } | undefined;
      if (args.show_grid != null) {
        const grid = args.show_grid;
        if (!isRecord(grid) || (grid.spacing !== undefined && (typeof grid.spacing !== "number" || !Number.isFinite(grid.spacing) || grid.spacing <= 0)) || (grid.color !== undefined && typeof grid.color !== "string")) {
          await respond(false, "Invalid coordinate grid options.");
          return;
        }
        showGrid = { ...(typeof grid.spacing === "number" ? { spacing: grid.spacing } : {}), ...(typeof grid.color === "string" ? { color: grid.color } : {}) };
      }
      let zoomRegion: { min_x: number; min_y: number; max_x: number; max_y: number } | undefined;
      if (args.zoom_region != null) {
        const zoom = args.zoom_region;
        if (!isRecord(zoom) || typeof zoom.min_x !== "number" || typeof zoom.min_y !== "number" || typeof zoom.max_x !== "number" || typeof zoom.max_y !== "number" || ![zoom.min_x, zoom.min_y, zoom.max_x, zoom.max_y].every(Number.isFinite) || zoom.min_x >= zoom.max_x || zoom.min_y >= zoom.max_y) {
          await respond(false, "Invalid preview zoom region.");
          return;
        }
        zoomRegion = { min_x: zoom.min_x, min_y: zoom.min_y, max_x: zoom.max_x, max_y: zoom.max_y };
      }

      let svgToRender = targetSnapshot.svg;
      let sourceMatches = targetSnapshot.source === sourceForDoc;

      // If overlay_code is requested, re-render with modified source
      if (hasOverlayCode && sourceMatches) {
        try {
          const { injectOverlayCode } = await import("./assistant-tool-handlers");
          const targetFig = targetSnapshot.figures.find((f) => f.id === targetFigureId);
          const modifiedSource = injectOverlayCode(sourceForDoc, overlayCode, targetFig?.span);
          const result = await computeSnapshot({
            id: crypto.randomUUID(),
            documentId: event.documentId,
            kind: "render",
            source: modifiedSource,
            documentFileRef: doc.fileRef,
            activeRootId: targetFigureId,
            changedSourceIds: null,
            patches: null,
            trigger: "other"
          });
          svgToRender = result.snapshot.svg;
          sourceMatches = true;
        } catch {
          await respond(false, "Failed to render with overlay code.");
          return;
        }
      }

      if (!svgToRender || !sourceMatches) {
        await respond(false, "Preview could not be rendered.");
        return;
      }

      try {
        const { applyPreviewEnhancements } = await import("./assistant-tool-handlers");
        const { renderPngExport } = await import("./export-commands");

        let enhancedSvg = svgToRender;
        if (showGrid || zoomRegion) {
          enhancedSvg = applyPreviewEnhancements(svgToRender, {
            ...(showGrid ? { showGrid } : {}),
            ...(zoomRegion ? { zoomRegion } : {})
          });
        }

        const rendered = await renderPngExport(enhancedSvg, { dpi: 144, transparentBackground: false });
        const pngBase64 = await blobToBase64(rendered.blob);
        const dataUrl = `data:${rendered.artifact.mimeType};base64,${pngBase64}`;

        let description = "Rendered an updated PNG preview";
        if (hasOverlayCode) description += " with overlay code";
        if (showGrid) description += " with coordinate grid";
        if (zoomRegion) {
          const z = zoomRegion;
          description += ` zoomed to (${z.min_x},${z.min_y})–(${z.max_x},${z.max_y})`;
        }
        description += ".";

        await respond(true, description, dataUrl);
      } catch (error) {
        await respond(false, error instanceof Error ? error.message : String(error));
      }
    }

    const unbind = bindAssistantEvents((event) => {
      if ("documentId" in event && event.documentId && useEditorStore.getState().documents[event.documentId]?.assistantSessionGeneration !== (event.sessionGeneration ?? 0)) return;
      switch (event.type) {
        case "thread-ready":
          dispatch({
            type: "ASSISTANT_THREAD_READY",
            documentId: event.documentId, sessionGeneration: event.sessionGeneration ?? 0,
            threadId: event.thread.threadId,
            workspacePath: event.thread.workspacePath,
            figurePath: event.thread.figurePath,
            previewPath: event.thread.previewPath
          });
          break;
        case "account-updated":
        case "login-completed":
        case "rate-limits-updated":
          break;
        case "thread-state":
          dispatch({ type: "ASSISTANT_THREAD_LOADED", documentId: event.documentId, sessionGeneration: event.sessionGeneration ?? 0, state: event.state });
          break;
        case "turn-status":
          dispatch({
            type: "ASSISTANT_TURN_STATUS",
            documentId: event.documentId, sessionGeneration: event.sessionGeneration ?? 0,
            status: event.status,
            turnId: event.turnId ?? null,
            error: event.error ?? null
          });
          break;
        case "item-started":
          dispatch({ type: "ASSISTANT_ITEM_STARTED", documentId: event.documentId, sessionGeneration: event.sessionGeneration ?? 0, item: event.item });
          break;
        case "item-updated":
          dispatch({ type: "ASSISTANT_ITEM_UPDATED", documentId: event.documentId, sessionGeneration: event.sessionGeneration ?? 0, item: event.item });
          break;
        case "item-completed":
          dispatch({ type: "ASSISTANT_ITEM_COMPLETED", documentId: event.documentId, sessionGeneration: event.sessionGeneration ?? 0, item: event.item });
          break;
        case "item-delta":
          dispatch({
            type: "ASSISTANT_ITEM_DELTA",
            documentId: event.documentId, sessionGeneration: event.sessionGeneration ?? 0,
            itemId: event.itemId,
            deltaType: event.deltaType,
            delta: event.delta
          });
          break;
        case "approval-requested":
          dispatch({ type: "ASSISTANT_APPROVAL_REQUESTED", documentId: event.documentId, sessionGeneration: event.sessionGeneration ?? 0, approval: event.approval });
          break;
        case "approval-cleared":
          dispatch({ type: "ASSISTANT_APPROVAL_CLEARED", documentId: event.documentId, sessionGeneration: event.sessionGeneration ?? 0, requestId: event.requestId });
          break;
        case "source-updated":
          dispatch({
            type: "ASSISTANT_SOURCE_UPDATED",
            documentId: event.documentId, sessionGeneration: event.sessionGeneration ?? 0,
            source: event.source,
            revisionToken: event.revisionToken,
            historyMergeKey: `assistant-turn:${event.documentId}`
          });
          break;
        case "dynamic-tool-call":
          void respondToDynamicTool(event);
          break;
        case "error": {
          const sessionGeneration = event.documentId ? event.sessionGeneration ?? 0 : useEditorStore.getState().documents[activeDocumentIdRef.current]?.assistantSessionGeneration;
          dispatch({ type: "ASSISTANT_SET_ERROR", ...(event.documentId === undefined ? {} : { documentId: event.documentId }), ...(sessionGeneration === undefined ? {} : { sessionGeneration }), message: event.message });
          break;
        }
      }
    });

    return typeof unbind === "function" ? unbind : undefined;
  }, [dispatch, platform.assistant]);

  const buildCurrentPreviewBase64 = useCallback(async (
    sourceForDoc: string,
    snapshotForDoc: ComputeResponse["snapshot"]
  ): Promise<string | null> => {
    if (!snapshotForDoc.svg || snapshotForDoc.source !== sourceForDoc) {
      return null;
    }
    const { renderPngExport } = await import("./export-commands");
    const rendered = await renderPngExport(snapshotForDoc.svg, { dpi: 144, transparentBackground: false });
    return await blobToBase64(rendered.blob);
  }, []);

  const handleAssistantPrompt = useCallback(async (
    prompt: string,
    model: string | null,
    attachments: AssistantComposerImageAttachment[]
  ): Promise<void> => {
    const documentId = activeDocumentIdRef.current;
    const currentDocument = useEditorStore.getState().documents[documentId];
    const sessionGeneration = currentDocument?.assistantSessionGeneration ?? 0;
    const ownsSession = () => useEditorStore.getState().documents[documentId]?.assistantSessionGeneration === sessionGeneration;
    const currentSource = currentDocument?.source ?? sourceRef.current;
    const currentSnapshot = currentDocument?.snapshot ?? snapshotRef.current;
    const { buildFigureContext: buildFigCtx, buildDiagnosticsText: buildDiag } = await import("./assistant-tool-handlers");
    const figureContext = buildFigCtx(currentSource, currentSnapshot);
    const diagnosticsText = buildDiag(currentSource, currentSnapshot);
    const pastedImages = await Promise.all(
      attachments.map(async (attachment) => ({
        base64: await blobToBase64(attachment.blob),
        mimeType: attachment.mimeType,
        fileName: attachment.fileName
      }))
    );
    if (!ownsSession()) return;
    const optimisticImageContent = pastedImages.map((image) => ({
      type: "image" as const,
      url: `data:${image.mimeType};base64,${image.base64}`
    }));
    dispatch({ type: "SET_RIGHT_SIDEBAR_TAB", tab: "assistant" });
    const isSteeringActiveTurn =
      currentDocument?.assistantTurnStatus === "starting" || currentDocument?.assistantTurnStatus === "inProgress";
    if (!isSteeringActiveTurn) {
      dispatch({ type: "ASSISTANT_TURN_STATUS", documentId, sessionGeneration, status: "starting", turnId: null });
    }
    dispatch({
      type: "ASSISTANT_ITEM_STARTED",
      documentId,
      sessionGeneration,
      item: {
        type: "userMessage",
        id: `optimistic-user-message:${documentId}:${Date.now()}`,
        content: [
          { type: "text", text: prompt },
          ...optimisticImageContent
        ]
      }
    });
    try {
      const assistant = getActiveEditorPlatform().assistant;
      if (isSteeringActiveTurn) {
        await assistant?.steerTurn?.({
          documentId,
          sessionGeneration,
          prompt,
          ...(pastedImages.length > 0 ? { pastedImages } : {})
        });
        return;
      }
      const thread = await assistant?.ensureDocumentThread?.({
        documentId,
        sessionGeneration,
        source: currentSource,
        threadId: currentDocument?.assistantThreadId ?? null,
        workspacePath: currentDocument?.assistantWorkspacePath ?? null,
        figurePath: currentDocument?.assistantFigurePath ?? null,
        previewPath: currentDocument?.assistantPreviewPath ?? null
      });
      if (!ownsSession()) return;
      if (thread) {
        dispatch({
          type: "ASSISTANT_THREAD_READY",
          documentId,
          sessionGeneration,
          threadId: thread.threadId,
          workspacePath: thread.workspacePath,
          figurePath: thread.figurePath,
          previewPath: thread.previewPath
        });
      }
      const pngBase64 = await buildCurrentPreviewBase64(currentSource, currentSnapshot);
      if (!ownsSession()) return;
      await assistant?.startTurn?.({
        documentId,
        sessionGeneration,
        prompt,
        source: currentSource,
        pngBase64,
        ...(pastedImages.length > 0 ? { pastedImages } : {}),
        threadId: thread?.threadId ?? currentDocument?.assistantThreadId ?? null,
        workspacePath: thread?.workspacePath ?? currentDocument?.assistantWorkspacePath ?? null,
        figurePath: thread?.figurePath ?? currentDocument?.assistantFigurePath ?? null,
        previewPath: thread?.previewPath ?? currentDocument?.assistantPreviewPath ?? null,
        model,
        figureContext,
        diagnosticsText
      });
    } catch (error) {
      if (!ownsSession()) return;
      if (!isSteeringActiveTurn) {
        dispatch({
          type: "ASSISTANT_TURN_STATUS",
          documentId,
          sessionGeneration,
          status: "failed",
          turnId: null,
          error: error instanceof Error ? error.message : String(error)
        });
      }
      dispatch({
        type: "ASSISTANT_SET_ERROR",
        documentId,
        sessionGeneration,
        message: error instanceof Error ? error.message : String(error)
      });
    }
  }, [buildCurrentPreviewBase64, dispatch]);

  const handleInterruptAssistantTurn = useCallback(async (): Promise<void> => {
    const documentId = activeDocumentIdRef.current;
    const sessionGeneration = useEditorStore.getState().documents[documentId]?.assistantSessionGeneration ?? 0;
    try {
      await getActiveEditorPlatform().assistant?.interruptTurn?.({ documentId, sessionGeneration });
    } catch (error) {
      dispatch({
        type: "ASSISTANT_SET_ERROR",
        documentId,
        sessionGeneration,
        message: error instanceof Error ? error.message : String(error)
      });
    }
  }, [dispatch]);

  const handleAssistantNewChat = useCallback((): void => {
    const documentId = activeDocumentIdRef.current;
    dispatch({ type: "ASSISTANT_NEW_CHAT", documentId });
    const sessionGeneration = useEditorStore.getState().documents[documentId]?.assistantSessionGeneration ?? 0;
    void getActiveEditorPlatform().assistant?.resetDocumentThread?.({ documentId, sessionGeneration }).catch((error: unknown) => {
      dispatch({ type: "ASSISTANT_SET_ERROR", documentId, sessionGeneration, message: error instanceof Error ? error.message : String(error) });
    });
  }, [dispatch]);

  useEffect(() => {
    const unbind = platform.menu?.bindCommandHandler?.((commandId) => {
      commandRuntimeRef.current.runCommand(commandId, "platform");
    });
    return typeof unbind === "function" ? unbind : undefined;
  }, [platform.menu]);

  useEffect(() => {
    if (import.meta.env.DEV) {
      installAppProfilingRecorder();
    }
    const globalLike = globalThis as typeof globalThis & {
      __TIKZ_EDITOR_APP_TEST_API__?: {
        setSource: (nextSource: string) => void;
        getSource: () => string;
        getSourceRevision: () => number;
        getSnapshotSource: () => string;
        getPendingRequestId: () => string | null;
        getMenuDefinition: () => typeof menuDefinition;
        getCommandState: (commandId: string) => { enabled: boolean; known: boolean };
        runCommand: (commandId: string) => boolean;
        selectFirstFigure: () => void;
        selectAllElements: () => void;
        selectSourceIds: (sourceIds: string[]) => void;
        clearSelection: () => void;
        getSelectedSourceIds: () => string[];
        getActiveHandleId: () => string | null;
        getSceneSourceIds: () => string[];
        getActiveFigureId: () => string | null;
        getFigureCount: () => number;
        getActiveCanvasDragKind: () => string | null;
        getCanvasTransform: () => { translateX: number; translateY: number; scale: number };
        setCanvasTransform: (transform: { translateX: number; translateY: number; scale: number }) => void;
        getSceneTextDebug: () => Array<{
          sourceId: string;
          sceneTextId: string;
          text: string;
          sourceStart: number;
          renderSourceText: string | null;
          paragraphId: string | null;
          layoutKind: string | null;
        }>;
        resetProfilingSession: (label?: string | null) => void;
        getProfilingSnapshot: () => ReturnType<typeof readAppProfilingSnapshot>;
        getDeckCacheStats: () => ReturnType<typeof deckPageCacheStats>;
      };
    };
    globalLike.__TIKZ_EDITOR_APP_TEST_API__ = {
      setSource: (nextSource) => {
        dispatch({ type: "CODE_EDITED", source: nextSource });
      },
      getSource: () => {
        return useEditorStore.getState().source;
      },
      getSourceRevision: () => {
        return useEditorStore.getState().sourceRevision;
      },
      getSnapshotSource: () => {
        return snapshotRef.current.source;
      },
      getPendingRequestId: () => {
        return useEditorStore.getState().pendingRequestId;
      },
      getMenuDefinition: () => {
        return menuDefinition;
      },
      getCommandState: (commandId) => {
        const binding = isAppMenuCommandId(commandId) ? commandRuntimeRef.current.bindings[commandId] : undefined;
        return {
          enabled: binding?.enabled ?? false,
          known: binding != null
        };
      },
      runCommand: (commandId) => {
        return isAppMenuCommandId(commandId) && commandRuntimeRef.current.runCommand(commandId, "platform");
      },
      selectFirstFigure: () => {
        const firstFigureId = snapshotRef.current.figures[0]?.id ?? null;
        dispatch({ type: "SET_ACTIVE_ROOT", rootId: firstFigureId });
      },
      selectAllElements: () => {
        const ids = Array.from(
          new Set(
            (snapshotRef.current.scene?.elements ?? []).map((element) => element.sourceRef.sourceId)
          )
        );
        dispatch({ type: "SELECT_RANGE", ids });
      },
      selectSourceIds: (sourceIds) => {
        dispatch({ type: "SELECT_RANGE", ids: sourceIds });
      },
      clearSelection: () => {
        dispatch({ type: "CLEAR_SELECTION" });
      },
      getSelectedSourceIds: () => {
        return [...useEditorStore.getState().selectedElementIds];
      },
      getActiveHandleId: () => useEditorStore.getState().activeHandleId,
      getSceneSourceIds: () => {
        const sourceIds = new Set<string>();
        for (const element of snapshotRef.current.scene?.elements ?? []) {
          sourceIds.add(element.sourceRef.sourceId);
          if (element.matrixCell) {
            sourceIds.add(element.matrixCell.matrixSourceId);
            sourceIds.add(element.matrixCell.cellSourceId);
          }
          if (element.treeChild) {
            sourceIds.add(element.treeChild.treeRootSourceId);
            sourceIds.add(element.treeChild.parentSourceId);
            sourceIds.add(element.treeChild.childSourceId);
          }
        }
        return [...sourceIds];
      },
      getActiveFigureId: () => {
        return useEditorStore.getState().activeRootId;
      },
      getFigureCount: () => {
        return useEditorStore.getState().snapshot.figures.length;
      },
      getActiveCanvasDragKind: () => {
        return useEditorStore.getState().activeCanvasDragKind;
      },
      getCanvasTransform: () => {
        const transform = useEditorStore.getState().canvasTransform;
        return {
          translateX: transform.translateX,
          translateY: transform.translateY,
          scale: transform.scale
        };
      },
      setCanvasTransform: (transform) => {
        dispatch({ type: "SET_FIT_TO_CONTENT_MODE", active: false });
        requestAnimationFrame(() => {
          dispatch({ type: "SET_CANVAS_TRANSFORM", transform });
        });
      },
      getSceneTextDebug: () => {
        const elements = snapshotRef.current.scene?.elements ?? [];
        return elements
          .filter((element): element is Extract<(typeof elements)[number], { kind: "Text" }> => element.kind === "Text")
          .map((element) => ({
            sourceId: element.sourceRef.sourceId,
            sceneTextId: element.id,
            text: element.text,
            sourceStart: element.textSourceSpan?.from ?? element.sourceRef.sourceSpan.from,
            renderSourceText: element.textRenderInfo?.mode === "tex" ? element.textRenderInfo.renderSourceText : null,
            paragraphId: element.textRenderInfo?.mode === "tex" ? element.textRenderInfo.paragraphId : null,
            layoutKind: element.textRenderInfo?.mode === "tex" ? element.textRenderInfo.layoutKind : null
          }));
      },
      resetProfilingSession: (label) => {
        resetAppProfilingSession(label ?? null);
      },
      getProfilingSnapshot: () => {
        return readAppProfilingSnapshot();
      },
      getDeckCacheStats: deckPageCacheStats
    };
    return () => {
      delete globalLike.__TIKZ_EDITOR_APP_TEST_API__;
    };
  }, [dispatch, menuDefinition]);

  useEffect(() => {
    const unbind = getActiveEditorPlatform().files?.bindOpenRequest?.((opened) => {
      void (async () => {
        const resolved = await resolveOpenedFileForDocument(opened);
        if (resolved.kind === "failure") {
          const alertFn = (globalThis as { alert?: (message?: string) => void }).alert;
          if (typeof alertFn === "function") {
            alertFn(resolved.message);
          }
          return;
        }
        const existing = resolved.fileRef
          ? Object.values(useEditorStore.getState().documents).find(doc => doc && sameDocumentFileRef(doc.fileRef, resolved.fileRef))
          : undefined;
        const rootId = rootAtSourceLine(resolved.source, opened.sourceLine);
        if (existing) {
          dispatch({ type: "SWITCH_DOCUMENT", documentId: existing.id });
          if (existing.dirty && existing.source !== resolved.source) {
            // Preserve in-progress visual edits when another app opens the same
            // file. Its line numbers may refer to a different disk revision.
            if (opened.sourceLine !== undefined) globalThis.alert("This file already has unsaved changes in TikZ Editor. Save or resolve those changes before selecting a figure from another editor.");
            return;
          }
          if (existing.source !== resolved.source) dispatch({ type: "REPLACE_DOCUMENT_SOURCE_FROM_DISK",
            documentId: existing.id, source: resolved.source, fileRef: resolved.fileRef,
            diskRevision: revisionForText(resolved.source) });
          if (rootId) dispatch({ type: "SET_ACTIVE_ROOT", documentId: existing.id, rootId });
        } else {
          dispatch({ type: "NEW_DOCUMENT", source: resolved.source, title: resolved.title, activeRootId: rootId });
          dispatch({ type: "MARK_DOCUMENT_SAVED", fileRef: resolved.fileRef });
        }
      })();
    });
    return typeof unbind === "function" ? unbind : undefined;
  }, [dispatch]);

  useEffect(() => {
    const unbind = getActiveEditorPlatform().window?.bindCloseRequest?.(() => {
      requestCloseIntentRef.current({ kind: "window-close" });
    });
    return typeof unbind === "function" ? unbind : undefined;
  }, []);

  useEffect(() => {
    getActiveEditorPlatform().window?.setDocumentState?.({
      title: platform.id.startsWith("desktop")
        ? "TikZ Editor"
        : platform.id.startsWith("ipad")
          ? "TikZ Editor for iPad"
          : "TikZ Editor Web",
      dirty: snapshot.source !== source
    });
  }, [platform.id, snapshot.source, source]);

  useEffect(() => {
    if (!pendingAutoFit) {
      return;
    }
    if (snapshot.source !== source) {
      return;
    }
    dispatch({ type: "REQUEST_FIT_TO_CONTENT" });
    setPendingAutoFit(false);
  }, [dispatch, pendingAutoFit, snapshot.source, source]);

  const nativeMenuCommandState = useMemo(() => {
    const entries = Object.entries(commandRuntime.bindings).map(([commandId, binding]) => {
      const state = { enabled: binding.enabled, checked: binding.checked };
      return [commandId, state] as const;
    });
    return {
      commandStates: Object.fromEntries(entries),
      signature: entries.map(([commandId, state]) =>
        `${commandId}:${state.enabled ? "1" : "0"}:${state.checked === true ? "1" : "0"}`
      ).join("|")
    };
  }, [commandRuntime]);
  const nativeMenuCommandStatesRef = useRef(nativeMenuCommandState.commandStates);
  useEffect(() => {
    nativeMenuCommandStatesRef.current = nativeMenuCommandState.commandStates;
  }, [nativeMenuCommandState.commandStates]);
  const workspaceSignature = useMemo(
    () => userWorkspaces.map((ws) => `${ws.id}:${ws.name}`).join("|"),
    [userWorkspaces]
  );

  useEffect(() => {
    const sync = platform.menu?.syncNativeMenu;
    if (typeof sync !== "function") {
      return;
    }
    void sync({
      definition: menuDefinition,
      commandStates: nativeMenuCommandStatesRef.current,
      workspaceSignature
    });
  }, [menuDefinition, nativeMenuCommandState.signature, platform.menu, workspaceSignature]);

  // ── Keyboard shortcuts ───────────────────────────────────────────────────────
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.defaultPrevented) {
        return;
      }

      const runtime = commandRuntimeRef.current;
      const currentToolMode = toolModeRef.current;
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.altKey && key === "enter") {
        if (runtime.runCommand(e.shiftKey ? APP_MENU_COMMAND_IDS.PRESENT_BEGINNING : APP_MENU_COMMAND_IDS.PRESENT_CURRENT, "shortcut")) e.preventDefault();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && key === "f") {
        if (runtime.runCommand(APP_MENU_COMMAND_IDS.FORMAT_TIKZ, "shortcut")) {
          e.preventDefault();
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && key === "a") {
        if (runtime.runCommand(APP_MENU_COMMAND_IDS.TOGGLE_ASSISTANT_PANEL, "shortcut")) {
          e.preventDefault();
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && key === "n") {
        runtime.runCommand(APP_MENU_COMMAND_IDS.NEW_DOCUMENT, "shortcut");
        e.preventDefault();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && key === "w") {
        runtime.runCommand(APP_MENU_COMMAND_IDS.CLOSE_DOCUMENT, "shortcut");
        e.preventDefault();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && key === "s") {
        runtime.runCommand(APP_MENU_COMMAND_IDS.SAVE_DOCUMENT, "shortcut");
        e.preventDefault();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && key === "o") {
        runtime.runCommand(APP_MENU_COMMAND_IDS.OPEN_DOCUMENT, "shortcut");
        e.preventDefault();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && key === "0") {
        if (runtime.runCommand(APP_MENU_COMMAND_IDS.FIT_TO_CONTENT, "shortcut")) {
          e.preventDefault();
        }
        return;
      }
      // Option+0 types º on a Mac keyboard: match the key's position.
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.altKey && e.code === "Digit0") {
        if (runtime.runCommand(APP_MENU_COMMAND_IDS.ZOOM_TO_COLUMN, "shortcut")) {
          e.preventDefault();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && key === ",") {
        if (runtime.runCommand(APP_MENU_COMMAND_IDS.OPEN_SETTINGS, "shortcut")) {
          e.preventDefault();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (key === "=" || key === "+")) {
        if (runtime.runCommand(APP_MENU_COMMAND_IDS.ZOOM_IN, "shortcut")) {
          e.preventDefault();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && key === "-") {
        if (runtime.runCommand(APP_MENU_COMMAND_IDS.ZOOM_OUT, "shortcut")) {
          e.preventDefault();
        }
        return;
      }

      // Option-Command-1…8 toggle panels (View menu order). On a Mac only: Ctrl+Alt elsewhere
      // is AltGr, which types characters. With a native menu bar the menu handles the key.
      if (e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey && !getActiveEditorPlatform().menu?.usesNativeMenuBar) {
        const panelCommand = PANEL_SHORTCUT_COMMANDS[e.code];
        if (panelCommand && runtime.runCommand(panelCommand, "shortcut")) {
          e.preventDefault();
          return;
        }
      }

      // Ctrl+Shift+D: toggle dev panel
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && key === "d") {
        runtime.runCommand(APP_MENU_COMMAND_IDS.TOGGLE_DEV_PANEL, "shortcut");
        e.preventDefault();
        return;
      }

      // Ctrl/Cmd+Shift+E: edit equation when possible, otherwise insert equation.
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && key === "e") {
        const edited = runtime.runCommand(APP_MENU_COMMAND_IDS.EDIT_EQUATION, "shortcut");
        if (!edited) {
          runtime.runCommand(APP_MENU_COMMAND_IDS.INSERT_EQUATION, "shortcut");
        }
        e.preventDefault();
        return;
      }

      const target = e.target;
      const activeElement = document.activeElement;
      const inCodeMirror = isCodeMirrorEventTarget(target) || isCodeMirrorEventTarget(activeElement);
      if (inCodeMirror) return;

      // Keep browser/field-native behavior for editable fields outside CM.
      const editableShortcutTarget = isEditableShortcutTarget(target)
        ? target
        : (isEditableShortcutTarget(activeElement) ? activeElement : null);
      if (editableShortcutTarget) {
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && key === "a") {
          if (selectAllInEditableTarget(editableShortcutTarget)) {
            e.preventDefault();
          }
        }
        return;
      }
      const canvasShortcutContext = isCanvasViewportFocused();

      if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && key === "escape" && currentToolMode !== "select") {
        dispatch({ type: "SET_TOOL_MODE", mode: "select" });
        e.preventDefault();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const hasTextSelection = Boolean(window.getSelection()?.toString().trim());

        if (!e.shiftKey && key === "a") {
          if (!canvasShortcutContext) {
            return;
          }
          const ids = Array.from(
            new Set(
              (snapshotRef.current.scene?.elements ?? []).map((element) => element.sourceRef.sourceId)
            )
          );
          dispatch({ type: "SELECT_RANGE", ids });
          e.preventDefault();
          return;
        }

        if (!e.shiftKey && key === "c") {
          // If canvas is focused, let the native copy event fire there.
          if (canvasShortcutContext) {
            return;
          }
          // If there's a text selection anywhere, let native copy work for it.
          if (hasTextSelection) {
            return;
          }
          // Otherwise, if canvas elements are selected, copy them directly.
          if (runtime.runCommand(APP_MENU_COMMAND_IDS.COPY, "shortcut")) {
            e.preventDefault();
          }
          return;
        }

        if (!e.shiftKey && key === "x") {
          // If canvas is focused, let the native cut event fire there.
          if (canvasShortcutContext) {
            return;
          }
          // If there's a text selection anywhere, let native cut work for it.
          if (hasTextSelection) {
            return;
          }
          // Otherwise, if canvas elements are selected, cut them directly.
          if (runtime.runCommand(APP_MENU_COMMAND_IDS.CUT, "shortcut")) {
            e.preventDefault();
          }
          return;
        }

        if (!e.shiftKey && key === "v") {
          // If canvas is focused, let the native paste event fire there (supports DataTransfer).
          if (canvasShortcutContext) {
            return;
          }
          // Otherwise, paste directly via async clipboard API.
          if (runtime.runCommand(APP_MENU_COMMAND_IDS.PASTE, "shortcut")) {
            e.preventDefault();
          }
          return;
        }

        if (!e.shiftKey && key === "d") {
          if (!canvasShortcutContext) {
            return;
          }
          runtime.runCommand(APP_MENU_COMMAND_IDS.DUPLICATE, "shortcut");
          e.preventDefault();
          return;
        }

        if (!e.shiftKey && key === "g") {
          if (!canvasShortcutContext) {
            return;
          }
          runtime.runCommand(APP_MENU_COMMAND_IDS.GROUP, "shortcut");
          e.preventDefault();
          return;
        }

        if (e.shiftKey && key === "g") {
          if (!canvasShortcutContext) {
            return;
          }
          runtime.runCommand(APP_MENU_COMMAND_IDS.UNGROUP, "shortcut");
          e.preventDefault();
          return;
        }
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        const shortcutMode = toolModeFromShortcut(key);
        if (shortcutMode) {
          // On a slide, a drawing tool opens the slide's drawing layer (the reducer's SET_TOOL_MODE).
          dispatch({ type: "SET_TOOL_MODE", mode: shortcutMode });
          e.preventDefault();
          return;
        }
      }

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && key === "z") {
        runtime.runCommand(APP_MENU_COMMAND_IDS.UNDO, "shortcut");
        e.preventDefault();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && ((e.shiftKey && key === "z") || (!e.shiftKey && key === "y"))) {
        runtime.runCommand(APP_MENU_COMMAND_IDS.REDO, "shortcut");
        e.preventDefault();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => { window.removeEventListener("keydown", onKeyDown); };
  }, [dispatch]);

  const appStyle: CSSProperties & { [key: `--${string}`]: string | number } = {
    "--app-ui-font-size": `${uiFontSizePx}px`,
    "--app-ui-scale": `${uiFontSizePx / 11}`
  };

  const loadExampleIntoEditor = (example: TikzOpenExample) => {
    dispatch({ type: "NEW_DOCUMENT", source: example.source, title: example.title });
    setShowOpenExampleModal(false);
    setPendingAutoFit(true);
  };

  const loadArxivCandidateIntoEditor = (candidate: ArxivTikzCandidate) => {
    const fileName = createArxivVirtualFileName(candidate);
    const minimalSource = createMinimalTikzSourceArtifact({
      source: candidate.contextualSource,
      activeFigureId: "figure:0"
    });
    dispatch({ type: "NEW_DOCUMENT", source: minimalSource.text, title: fileName });
    dispatch({
      type: "MARK_DOCUMENT_SAVED",
      fileRef: {
        kind: "virtual",
        name: fileName,
        provider: "download"
      }
    });
    setShowOpenFromArxivModal(false);
    setPendingAutoFit(true);
  };

  async function handleUnsavedDecision(
    decision: UnsavedChangesDecision,
    ctx?: { intent: CloseIntent; dirtyDocumentIds: string[] }
  ): Promise<void> {
    const closeCtx = ctx ?? pendingClose;
    if (!closeCtx) {
      return;
    }
    if (decision === "cancel") {
      setPendingClose(null);
      return;
    }
    if (decision === "discard") {
      setPendingClose(null);
      executeCloseIntent(closeCtx.intent);
      return;
    }

    for (const documentId of closeCtx.dirtyDocumentIds) {
      const doc = useEditorStore.getState().documents[documentId];
      if (!doc?.dirty) {
        continue;
      }
      const saved = await saveDocument(documentId, "save");
      if (saved) {
        continue;
      }
      setPendingClose(null);
      return;
    }
    setPendingClose(null);
    const { documents, tabOrder } = useEditorStore.getState();
    if (collectDirtyDocumentIdsForIntent(closeCtx.intent, documents, tabOrder).length > 0) {
      return;
    }
    executeCloseIntent(closeCtx.intent);
  }

  function handleUpdateLater(): void {
    setShowUpdateModal(false);
    setUpdateDismissedForSession(true);
    setUpdateModalPhase({ status: "idle" });
  }

  function handleSkipUpdate(): void {
    if (!availableUpdate) return;
    try {
      getActiveEditorPlatform().persistence.save(SKIPPED_UPDATE_VERSION_KEY, availableUpdate.version);
    } catch (error) {
      void showNativeMessage(
        "Could Not Skip Update",
        error instanceof Error ? error.message : String(error),
        "error"
      );
      return;
    }
    setSkippedUpdateVersion(availableUpdate.version);
    handleUpdateLater();
  }

  function handleUpdateModalClose(): void {
    setShowUpdateModal(false);
    setUpdateModalPhase({ status: "idle" });
  }

  async function handleInstallUpdate(): Promise<void> {
    const updates = getActiveEditorPlatform().updates;
    if (!updates || !availableUpdate) {
      return;
    }
    if (availableUpdate.downloadUrl) {
      try {
        const open = getActiveEditorPlatform().window?.openExternalUrl;
        if (!open) throw new Error("Could not open the update download.");
        if (!await open(availableUpdate.downloadUrl)) throw new Error("Could not open the update download.");
        handleUpdateLater();
      } catch (error) {
        setUpdateModalPhase({ status: "failed", message: error instanceof Error ? error.message : String(error) });
      }
      return;
    }
    setUpdateModalPhase({ status: "installing", downloadedBytes: 0 });
    let downloadedBytes = 0;
    try {
      await updates.installUpdate((progress: UpdateInstallProgress) => {
        if (progress.type === "started") {
          downloadedBytes = 0;
          setUpdateModalPhase({
            status: "installing",
            downloadedBytes,
            ...(progress.contentLength === undefined ? {} : { contentLength: progress.contentLength })
          });
          return;
        }
        if (progress.type === "progress") {
          downloadedBytes += progress.chunkLength;
          setUpdateModalPhase((current) => ({
            status: "installing",
            downloadedBytes,
            ...(current.status === "installing" && current.contentLength !== undefined ? { contentLength: current.contentLength } : {})
          }));
          return;
        }
        setUpdateModalPhase((current) => ({
          status: "installing",
          downloadedBytes,
          ...(current.status === "installing" && current.contentLength !== undefined ? { contentLength: current.contentLength } : {})
        }));
      });
      await updates.relaunch();
    } catch (error) {
      setUpdateModalPhase({
        status: "failed",
        message: error instanceof Error ? error.message : String(error)
      });
    }
  }

  function isDroppableFile(file: File): boolean {
    const name = file.name.toLowerCase();
    return name.endsWith(".tex") || name.endsWith(".tikz") || name.endsWith(".svg") || name.endsWith(".ipe");
  }

  function onAppDragOver(e: React.DragEvent<HTMLDivElement>) {
    if (!dataTransferHasFilePayload(e.dataTransfer)) {
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    if (!isDesktop) {
      setIsDragOver(true);
    }
  }

  function onAppDragLeave(e: React.DragEvent<HTMLDivElement>) {
    // Only clear when leaving the app root entirely
    if (e.currentTarget.contains(e.relatedTarget instanceof Node ? e.relatedTarget : null)) {
      return;
    }
    setIsDragOver(false);
  }

  async function onAppDrop(e: React.DragEvent<HTMLDivElement>) {
    setIsDragOver(false);
    const file = Array.from(e.dataTransfer.files).find(isDroppableFile);
    if (!file) {
      return;
    }
    e.preventDefault();
    const source = await file.text();
    const opened = { source, fileRef: { kind: "virtual" as const, name: file.name } };
    const resolved = await resolveOpenedFileForDocument(opened);
    if (resolved.kind === "failure") {
      return;
    }
    dispatch({ type: "NEW_DOCUMENT", source: resolved.source, title: resolved.title });
    dispatch({ type: "MARK_DOCUMENT_SAVED", fileRef: resolved.fileRef });
  }

  const updateChip =
    availableUpdate && availableUpdate.version !== skippedUpdateVersion && !showUpdateModal && !updateDismissedForSession
      ? {
          version: availableUpdate.version,
          onClick: () => {
            setUpdateModalPhase({ status: "idle" });
            setShowUpdateModal(true);
          }
        }
      : null;
  // The Windows look draws its own title bar with the document tabs in it,
  // and the menus share the toolbar row, as in a Fluent command bar.
  const windowsLook = lookOsFromPlatformId(platform.id) === "windows";
  const tabStrip = (
    <TabStrip
      onRequestCloseDocument={(documentId) => {
        requestCloseIntent({ kind: "close-document", documentId });
      }}
    />
  );
  const appMenuBar = (
    <AppMenuBar
      definition={menuDefinition}
      bindings={commandRuntime.bindings}
      recentFiles={platform.menu?.recentFiles}
      keyboardAccess={!isMacLikePlatform()}
    />
  );

  return (
    <div
      className={css.app}
      style={appStyle}
      onPointerDownCapture={presentationService.focusEditor}
      onDragOver={onAppDragOver}
      onDragLeave={onAppDragLeave}
      onDrop={(e) => { void onAppDrop(e); }}
    >
      {isIpad ? (
        <IpadEditorShell
          commandRuntime={commandRuntime}
          repeatPreviewModel={repeatPreviewModel}
          onRequestCloseDocument={(documentId) => {
            requestCloseIntent({ kind: "close-document", documentId });
          }}
          updateChip={updateChip}
        />
      ) : (
        <>
          {windowsLook ? <WindowsTitleBar frame={platform.window?.frame ?? null}>{tabStrip}</WindowsTitleBar> : null}
          {platform.menu?.usesNativeMenuBar || windowsLook ? null : appMenuBar}
          <Toolbar
            menuBar={windowsLook ? appMenuBar : null}
            onPresentationOptions={handlePresentationOptions}
            onRunCommand={(commandId) => { commandRuntimeRef.current.runCommand(commandId, "menu"); }}
            updateChip={updateChip}
          />
          {windowsLook ? null : tabStrip}
          {presentation.error ? <div className={presentationCss.feedback} role="alert"><span>{presentation.error}</span><Modal.SecondaryButton onClick={handlePresentationOptions}>Presentation Options…</Modal.SecondaryButton><Modal.SecondaryButton onClick={presentationService.clearError}>Dismiss</Modal.SecondaryButton></div> : null}
          {presentation.snapshot && !presentation.snapshot.outputAvailable ? <div className={presentationCss.feedback} role="status"><span>Audience output is closed.</span><Modal.SecondaryButton onClick={handlePresentationOptions}>Choose Audience Output…</Modal.SecondaryButton></div> : null}
          <div className={css.body}>
            <DockLayout
              repeatPreviewModel={repeatPreviewModel}
              onSubmitPrompt={handleAssistantPrompt}
              onInterruptTurn={handleInterruptAssistantTurn}
              onNewChat={handleAssistantNewChat}
            />
          </div>
          <StatusBar />
        </>
      )}
      {showPresentationOptions ? <PresentationOptionsModal active={presenting} onClose={() => { setShowPresentationOptions(false); }} /> : null}
      <Suspense fallback={null}>
        <DevPanel />
      </Suspense>
      {showOpenExampleModal ? (
        <Suspense fallback={null}>
          <OpenExampleModal
            examples={OPEN_EXAMPLE_CATALOG}
            onClose={() => { setShowOpenExampleModal(false); }}
            onSelectExample={loadExampleIntoEditor}
          />
        </Suspense>
      ) : null}
      {showOpenFromArxivModal ? (
        <Suspense fallback={null}>
          <OpenFromArxivModal
            session={openFromArxivSession}
            onSessionChange={setOpenFromArxivSession}
            onClose={() => { setShowOpenFromArxivModal(false); }}
            onOpenCandidate={loadArxivCandidateIntoEditor}
          />
        </Suspense>
      ) : null}
      {compiledPictureSource !== null ? (
        <Suspense fallback={null}>
          <TikzJaxModal
            source={compiledPictureSource.source}
            activeRootId={compiledPictureSource.activeRootId}
            documentFileRef={compiledPictureSource.fileRef}
            overlayStep={compiledPictureSource.overlayStep}
            documentLengths={compiledPictureSource.documentLengths}
            onClose={() => { setCompiledPictureSource(null); }}
            {...(platform.latex === undefined ? {} : { latex: platform.latex })}
            showOpenInNewTab={!platform.id.startsWith("desktop")}
            buildKey={compiledPictureSource.buildKey}
            allowFallback={platform.tikzJax !== false}
            {...(platform.files?.exportFile ? { exportFile: platform.files.exportFile } : {})}
          />
        </Suspense>
      ) : null}
      {compiledSlide !== null && platform.latex ? (
        <Suspense fallback={null}>
          <CompiledSlideModal
            source={compiledSlide.source}
            frameIndex={compiledSlide.frameIndex}
            step={compiledSlide.step}
            documentFileRef={compiledSlide.fileRef}
            buildKey={compiledSlide.buildKey}
            latex={platform.latex}
            {...(platform.files?.exportFile ? { exportFile: platform.files.exportFile } : {})}
            onClose={() => { setCompiledSlide(null); }}
          />
        </Suspense>
      ) : null}
      {showSettingsModal ? (
        <Suspense fallback={null}>
          <SettingsModal onClose={() => { setShowSettingsModal(false); }} />
        </Suspense>
      ) : null}
      {equationModalState ? (
        <Suspense fallback={null}>
          <EquationModal
            mode={equationModalState.mode}
            initialLatex={equationModalState.mode === "edit" ? equationModalState.target.latex : insertEquationDraft}
            onValueChange={(latex) => {
              if (equationModalState.mode === "insert") {
                setInsertEquationDraft(latex);
              }
            }}
            onClose={() => { setEquationModalState(null); }}
            onConfirm={(latex) => {
              if (equationModalState.mode === "insert") {
                const text = formatEquationText(latex, "inline-dollar");
                dispatch({
                  type: "APPLY_EDIT_ACTION",
	                  action: {
	                    kind: "addElement",
	                    template: {
	                      kind: "node",
	                      text
	                    },
	                    at: worldPoint(pt(0), pt(0))
	                  }
	                });
                setInsertEquationDraft("");
                setEquationModalState(null);
                return;
              }

              dispatch({
                type: "APPLY_EDIT_ACTION",
                action: {
                  kind: "updateNodeText",
                  elementId: equationModalState.target.sourceId,
                  text: formatEquationText(latex, equationModalState.target.delimiter)
                }
              });
              setEquationModalState(null);
            }}
          />
        </Suspense>
      ) : null}
      {repeatModalState ? (
        <Suspense fallback={null}>
          <RepeatModal
            columns={repeatModalState.columns}
            rows={repeatModalState.rows}
            horizontalStepCm={repeatModalState.horizontalStepPt / PT_PER_CM}
            verticalStepCm={repeatModalState.verticalStepPt / PT_PER_CM}
            horizontalGapCm={(repeatModalState.horizontalStepPt - repeatModalState.selectionWidthPt) / PT_PER_CM}
            verticalGapCm={(repeatModalState.verticalStepPt - repeatModalState.selectionHeightPt) / PT_PER_CM}
            selectionWidthCm={repeatModalState.selectionWidthPt / PT_PER_CM}
            selectionHeightCm={repeatModalState.selectionHeightPt / PT_PER_CM}
            onColumnsChange={(columns) => {
              setRepeatModalState((current) => current == null ? current : {
                ...current,
                columns: clampRepeatCount(columns)
              });
            }}
            onRowsChange={(rows) => {
              setRepeatModalState((current) => current == null ? current : {
                ...current,
                rows: clampRepeatCount(rows)
              });
            }}
            onHorizontalStepChange={(horizontalStepCm) => {
              setRepeatModalState((current) => current == null ? current : {
                ...current,
                horizontalStepPt: numericInputToPt(horizontalStepCm)
              });
            }}
            onVerticalStepChange={(verticalStepCm) => {
              setRepeatModalState((current) => current == null ? current : {
                ...current,
                verticalStepPt: numericInputToPt(verticalStepCm)
              });
            }}
            onClose={() => {
              setRepeatModalState(null);
              setRepeatPreviewModel(null);
            }}
            onConfirm={() => {
              const action = {
                kind: "repeatElements" as const,
                elementIds: repeatModalState.selectedSourceIds,
                columns: repeatModalState.columns,
                rows: repeatModalState.rows,
                horizontalStep: repeatModalState.horizontalStepPt,
                verticalStep: repeatModalState.verticalStepPt
              };
              const precomputedResult = applyEditAction(repeatModalState.source, [], action, {
                parseOptions: repeatModalState.activeRootId == null ? {} : { activeFigureId: repeatModalState.activeRootId }
              });
              if (precomputedResult.kind !== "success" && precomputedResult.kind !== "partial") {
                return;
              }
              dispatch({
                type: "APPLY_EDIT_ACTION",
                action,
                precomputedResult
              });
              setRepeatModalState(null);
              setRepeatPreviewModel(null);
            }}
          />
        </Suspense>
      ) : null}
      {svgExportSvgResult ? (
        <Suspense fallback={null}>
          <SvgExportModal
            svgResult={svgExportSvgResult}
            onClose={() => { setSvgExportSvgResult(null); }}
          />
        </Suspense>
      ) : null}
      {pngExportSvgResult ? (
        <Suspense fallback={null}>
          <PngExportModal
            svgResult={pngExportSvgResult}
            onClose={() => { setPngExportSvgResult(null); }}
          />
        </Suspense>
      ) : null}
      {pendingClose ? (
        <Suspense fallback={null}>
          <UnsavedChangesModal
            documentTitles={pendingClose.documentTitles}
            onChoose={(decision) => {
              void handleUnsavedDecision(decision);
            }}
          />
        </Suspense>
      ) : null}
      {pendingFileConflict ? (
        <Suspense fallback={null}>
          <FileConflictModal
            documentTitle={pendingFileConflict.title}
            onChoose={(decision) => {
              pendingFileConflict.resolve(decision);
            }}
          />
        </Suspense>
      ) : null}
      {showSaveWorkspaceModal ? (
        <Suspense fallback={null}>
          <SaveWorkspaceModal onClose={() => { setShowSaveWorkspaceModal(false); }} />
        </Suspense>
      ) : null}
      {showManageWorkspacesModal ? (
        <Suspense fallback={null}>
          <ManageWorkspacesModal onClose={() => { setShowManageWorkspacesModal(false); }} />
        </Suspense>
      ) : null}
      {showAboutModal ? (
        <Suspense fallback={null}>
          <AboutModal onClose={() => { setShowAboutModal(false); }} />
        </Suspense>
      ) : null}
      {showUpdateModal && availableUpdate ? (
        <Suspense fallback={null}>
          <UpdateModal
            update={availableUpdate}
            phase={updateModalPhase}
            isWindows={desktopOsFromPlatformId(platform.id) === "windows"}
            onInstall={() => {
              void handleInstallUpdate();
            }}
            onClose={handleUpdateModalClose}
            onLater={handleUpdateLater}
            onSkip={handleSkipUpdate}
          />
        </Suspense>
      ) : null}
      {isDragOver ? (
        <div className={css.dropOverlay}>Drop to open</div>
      ) : null}
    </div>
  );
}

function resolveRepeatModalState(input: {
  source: string;
  activeRootId: string | null;
  selectedElementIds: ReadonlySet<string>;
  scene: SceneFigure | null;
  documentId: string;
}): RepeatModalState | null {
  if (!input.scene) {
    return null;
  }
  const selectedSourceIds = [...input.selectedElementIds];
  const eligibility = getRepeatSelectionEligibility(
    input.source,
    selectedSourceIds,
    input.activeRootId == null ? {} : { activeFigureId: input.activeRootId }
  );
  if (eligibility.kind !== "eligible") {
    return null;
  }

  const boundsBySource = collectSourceWorldBounds(input.scene.elements);
  let selectionBounds: { minX: number; minY: number; maxX: number; maxY: number } | null = null;
  for (const ref of eligibility.refs) {
    const bounds = boundsBySource.get(ref.id);
    if (!bounds) {
      continue;
    }
    selectionBounds = selectionBounds == null
      ? { ...bounds }
      : {
          minX: Math.min(selectionBounds.minX, bounds.minX),
          minY: Math.min(selectionBounds.minY, bounds.minY),
          maxX: Math.max(selectionBounds.maxX, bounds.maxX),
          maxY: Math.max(selectionBounds.maxY, bounds.maxY)
        };
  }
  if (!selectionBounds) {
    return null;
  }

  const selectionWidthPt = Math.max(0, selectionBounds.maxX - selectionBounds.minX);
  const selectionHeightPt = Math.max(0, selectionBounds.maxY - selectionBounds.minY);
  return {
    documentId: input.documentId,
    source: input.source,
    activeRootId: input.activeRootId,
    selectedSourceIds: eligibility.refs.map((ref) => ref.id),
    selectionWidthPt,
    selectionHeightPt,
    columns: 2,
    rows: 1,
    horizontalStepPt: selectionWidthPt,
    verticalStepPt: selectionHeightPt
  };
}

function clampRepeatCount(value: number): number {
  if (!Number.isFinite(value)) {
    return 1;
  }
  return Math.max(1, Math.floor(value));
}

function numericInputToPt(valueCm: number): number {
  if (!Number.isFinite(valueCm)) {
    return 0;
  }
  return valueCm * PT_PER_CM;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const arrayBuffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}
