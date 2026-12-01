import type { LinkedTextReadResult, LinkedTextWriteResult } from "../linked-file-sync.js";
import type { DocumentFileRef, FileRevision } from "../store/types.js";
import type { AppMenuCommandId, AppMenuDefinition, AppMenuItem } from "../app-menu/index.js";
import type { PlatformPresentationApi } from "../presentation/types.js";

export type MenuCommandOrigin = "menu" | "shortcut" | "context-menu" | "platform";

export type MenuCommandHandler = (commandId: AppMenuCommandId, origin: MenuCommandOrigin) => void;

export type PlatformPersistence = {
  load: (key: string) => string | null;
  save: (key: string, value: string) => void;
};

export type PlatformClipboard = {
  readText?: () => Promise<string>;
  writeText?: (text: string) => Promise<void>;
  readCustomText?: (
    formats: readonly string[]
  ) => Promise<{ format: string; text: string } | null>;
  readCustomBytes?: (
    formats: readonly string[]
  ) => Promise<{ format: string; bytesBase64: string } | null>;
  writeBundle?: (payload: {
    plainText: string;
    tikzJson?: string | null;
    svgText?: string | null;
    pngBase64?: string | null;
  }) => Promise<void>;
};

export type PlatformFileApi = {
  openText?: (options?: { addToRecent?: boolean }) => Promise<{ source: string; fileRef: DocumentFileRef | null } | null>;
  openBinary?: (options?: { addToRecent?: boolean; kind?: "graphics" | "graphics-import" }) => Promise<{ bytes: ArrayBuffer; fileRef: DocumentFileRef | null } | null>;
  fetchArxivSource?: (idOrUrl: string) => Promise<ArxivSourcePayload>;
  bindOpenRequest?: (
    handler: (opened: { source: string; fileRef: DocumentFileRef | null; sourceLine?: number }) => void
  ) => (() => void) | void;
  saveText?: (
    text: string,
    options?: { suggestedName?: string; fileRef?: DocumentFileRef | null; mode?: "save" | "save-as" }
  ) => Promise<
    | { status: "saved"; fileRef: DocumentFileRef | null }
    | { status: "cancelled"; fileRef: DocumentFileRef | null }
    | { status: "failed"; fileRef: DocumentFileRef | null; reason?: string }
  >;
  readLinkedText?: (fileRef: DocumentFileRef) => Promise<LinkedTextReadResult>;
  readLocalAsset?: (path: string) => Promise<LocalAssetReadResult>;
  /**
   * The installed font file for one fontspec face, from its candidate file
   * names: system fonts first for a family name, the TeX tree first for a
   * file name (`byFileName`), as luaotfload looks them up. Desktop only.
   */
  findFont?: (names: readonly string[], byFileName: boolean) => Promise<string | null>;
  /** Persist a selected browser asset without embedding bytes in TeX source. */
  storeGraphicAsset?: (asset: { path: string; bytes: ArrayBuffer }) => Promise<void>;
  /** Image files and folders up to two levels below `directory`, relative to it. */
  listGraphicsFiles?: (directory: string) => Promise<GraphicsFileListing>;
  /** Write a new image file, creating its folders; never replaces a file. */
  writeGraphicsFile?: (path: string, bytes: ArrayBuffer) => Promise<GraphicsFileWriteResult>;
  /** Move an image file, creating folders; never replaces a file. */
  moveGraphicsFile?: (from: string, to: string) => Promise<GraphicsFileWriteResult>;
  /** Remove a written image (if it still has `expectedSize`), then those folders while empty. */
  removeGraphicsFile?: (path: string, expectedSize: number, directories: readonly string[]) => Promise<void>;
  /** The system save panel for an image's new place; null when cancelled. */
  chooseGraphicsLocation?: (directory: string, name: string, extension: string) => Promise<string | null>;
  writeLinkedText?: (
    fileRef: DocumentFileRef,
    text: string,
    expectedRevision: FileRevision | null
  ) => Promise<LinkedTextWriteResult>;
  syncLinkedFileWatches?: (fileRefs: readonly DocumentFileRef[]) => Promise<void> | void;
  bindLinkedFileChange?: (handler: (fileRef: DocumentFileRef) => void) => (() => void) | void;
  syncLocalAssetWatches?: (paths: readonly string[]) => Promise<void> | void;
  bindLocalAssetChange?: (handler: (path: string) => void) => (() => void) | void;
  exportFile?: (content: BlobPart[], options: { fileName: string; mimeType: string }) => Promise<boolean>;
  clearRecentFiles?: () => Promise<void>;
};

export type GraphicsFileListing = {
  files: { path: string; size: number }[];
  directories: string[];
};

export type GraphicsFileWriteResult =
  | { status: "written"; createdDirectories: string[] }
  | { status: "exists" };

export type LocalAssetReadResult =
  | {
      status: "ok";
      path: string;
      bytesBase64: string;
      size: number;
      revision: string;
      mtimeMs?: number;
    }
  | { status: "missing"; path?: string }
  | { status: "failed"; reason?: string; path?: string };

export type ArxivSourceFile = {
  path: string;
  source: string;
  size: number;
};

export type ArxivSourcePayload = {
  id: string;
  files: ArxivSourceFile[];
};

export type PlatformMenu = {
  usesNativeMenuBar?: boolean;
  usesNativeContextMenus?: boolean;
  bindCommandHandler?: (handler: MenuCommandHandler) => (() => void) | void;
  dispatchCommand?: (commandId: AppMenuCommandId, origin?: MenuCommandOrigin) => void;
  syncNativeMenu?: (payload: {
    definition: AppMenuDefinition;
    commandStates: Partial<Record<AppMenuCommandId, { enabled: boolean; checked?: boolean }>>;
    workspaceSignature?: string;
  }) => Promise<void> | void;
  showNativeContextMenu?: (payload: {
    items: readonly AppMenuItem[];
    commandStates: Partial<Record<AppMenuCommandId, { enabled: boolean; checked?: boolean }>>;
    onCommandRun?: MenuCommandHandler;
  }) => Promise<void> | void;
  /** File › Open Recent for the in-app menu bar; a native menu builds its own. */
  recentFiles?: {
    list: () => Promise<readonly string[]>;
    open: (path: string) => void;
    clear: () => Promise<void>;
  };
};

export type DesktopContextMenuItem =
  | { kind: "separator" }
  | {
      kind: "command";
      commandId: AppMenuCommandId;
      label: string;
      enabled: boolean;
      checked?: boolean;
      accelerator?: string;
    }
  | {
      kind: "submenu";
      label: string;
      items: DesktopContextMenuItem[];
    };

export type DesktopContextMenuPayload = {
  requestId: string;
  items: DesktopContextMenuItem[];
};

export type PlatformWindowApi = {
  setDocumentState?: (state: { title?: string; dirty?: boolean }) => void;
  bindCloseRequest?: (handler: () => void) => (() => void) | void;
  close?: () => Promise<void> | void;
  confirmUnsavedChanges?: (message: string, documentTitles: string[]) => Promise<"save" | "discard" | "cancel">;
  showMessage?: (options: { title: string; message: string; kind?: "info" | "warning" | "error" }) => Promise<void> | void;
  openExternalUrl?: (url: string) => Promise<boolean> | boolean;
  /** Shows a file in the system file manager (Finder). */
  revealPath?: (path: string) => Promise<void>;
  setTheme?: (theme: "light" | "dark" | null) => Promise<void>;
  /** Present when the app draws the title bar itself (Windows). */
  frame?: PlatformWindowFrame;
};

/** What the caption buttons of a self-drawn title bar do. */
export type PlatformWindowFrame = {
  minimize: () => Promise<void>;
  toggleMaximize: () => Promise<void>;
  /** Asks to close, as the system close button would: unsaved changes are checked. */
  close: () => Promise<void>;
  isMaximized: () => Promise<boolean>;
  onMaximizedChange: (listener: (maximized: boolean) => void) => () => void;
  /** Where the maximise button is, in CSS pixels, so that Windows can offer
   *  Snap Layouts over it; null removes it. */
  setMaximizeButtonBounds?: (bounds: { x: number; y: number; width: number; height: number } | null) => void;
  /** The pointer over the maximise button, which the system now handles. */
  onMaximizeButtonHover?: (listener: (hovered: boolean) => void) => () => void;
  /** The system accent's shades as `#rrggbb`: light 3 to dark 3. */
  accentPalette?: () => Promise<readonly string[] | null>;
};

export type PlatformHaptics = {
  performSnapFeedback?: () => Promise<void>;
};

export type PlatformAccessibility = {
  prefersNonBlinkingTextInsertionIndicator?: () => Promise<boolean>;
  bindPrefersNonBlinkingTextInsertionIndicatorChange?: (
    handler: (prefersNonBlinkingTextInsertionIndicator: boolean) => void
  ) => Promise<(() => void) | void> | (() => void) | void;
};

export type AssistantChatContent =
  | { type: "text"; text: string }
  | { type: "image"; url: string }
  | { type: "localImage"; path: string };

export type AssistantPastedImage = {
  base64: string;
  mimeType: string;
  fileName: string;
};

export type AssistantItem =
  | { type: "userMessage"; id: string; content: AssistantChatContent[] }
  | { type: "agentMessage"; id: string; text: string; phase?: string }
  | { type: "plan"; id: string; text: string }
  | { type: "reasoning"; id: string; summary?: string; content?: string }
  | {
      type: "commandExecution";
      id: string;
      command?: string | string[];
      cwd?: string;
      status?: string;
      aggregatedOutput?: string;
      exitCode?: number;
      durationMs?: number;
    }
  | { type: "fileChange"; id: string; status?: string; changes?: Array<{ path: string; kind?: string; diff?: string }> }
  | { type: "mcpToolCall"; id: string; server?: string; tool?: string; status?: string; arguments?: unknown; result?: unknown; error?: unknown }
  | { type: "dynamicToolCall"; id: string; tool?: string; arguments?: unknown; status?: string; contentItems?: unknown[]; success?: boolean; durationMs?: number }
  | { type: "webSearch"; id: string; query?: string; action?: unknown }
  | { type: "imageView"; id: string; path: string }
  | { type: "enteredReviewMode"; id: string; review?: string }
  | { type: "exitedReviewMode"; id: string; review?: string }
  | { type: "contextCompaction"; id: string }
  | { type: string; id: string; [key: string]: unknown };

export type AssistantPendingApproval =
  | {
      kind: "command";
      requestId: string;
      itemId: string;
      threadId: string;
      turnId: string;
      reason?: string;
      command?: string | string[];
      cwd?: string;
      availableDecisions?: unknown[];
    }
  | {
      kind: "fileChange";
      requestId: string;
      itemId: string;
      threadId: string;
      turnId: string;
      reason?: string;
      grantRoot?: string;
    }
  | {
      kind: "toolInput";
      requestId: string;
      threadId: string;
      turnId?: string;
      payload: unknown;
    };

export type AssistantTurnStatus = "idle" | "starting" | "inProgress" | "completed" | "failed" | "interrupted";

export type AssistantThreadSummary = {
  threadId: string;
  workspacePath: string;
  figurePath: string;
  previewPath: string;
};

export type AssistantThreadState = AssistantThreadSummary & {
  items: AssistantItem[];
};

export type AssistantModelOption = {
  id: string;
  label: string;
};

export type AssistantAccountSnapshot = {
  account: unknown;
  rateLimits: unknown;
};

export type AssistantDynamicToolResult = {
  success?: boolean;
  contentItems?: unknown[];
};

export type AssistantEvent = { sessionGeneration?: number } & (
  | { type: "thread-ready"; documentId: string; thread: AssistantThreadSummary }
  | { type: "thread-state"; documentId: string; state: AssistantThreadState }
  | { type: "turn-status"; documentId: string; turnId?: string; status: AssistantTurnStatus; error?: string | null }
  | { type: "item-started"; documentId: string; item: AssistantItem }
  | { type: "item-updated"; documentId: string; item: AssistantItem }
  | { type: "item-completed"; documentId: string; item: AssistantItem }
  | { type: "item-delta"; documentId: string; itemId: string; deltaType: string; delta: string }
  | { type: "approval-requested"; documentId: string; approval: AssistantPendingApproval }
  | { type: "approval-cleared"; documentId: string; requestId: string }
  | { type: "source-updated"; documentId: string; source: string; revisionToken: string }
  | { type: "account-updated"; authMode: string | null }
  | { type: "login-completed"; loginId: string | null; success: boolean; error?: string | null }
  | { type: "rate-limits-updated"; rateLimits: unknown }
  | { type: "dynamic-tool-call"; documentId: string; requestId: string; itemId?: string; tool: string; arguments?: unknown }
  | { type: "error"; documentId?: string; message: string });

export type CodexStatus = {
  installed: boolean;
  hasNpm: boolean;
  hasBrew: boolean;
  hasWsl: boolean;
};

export type UpdateInfo = {
  version: string;
  currentVersion: string;
  date?: string;
  body?: string;
  /** Manual update package, used by portable distributions. */
  downloadUrl?: string;
};

export type UpdateInstallProgress =
  | { type: "started"; contentLength?: number }
  | { type: "progress"; chunkLength: number }
  | { type: "finished" };

export type PlatformUpdateApi = {
  getAutomaticUpdateChecks?: () => Promise<boolean>;
  setAutomaticUpdateChecks?: (enabled: boolean) => Promise<void>;
  resetAutomaticUpdateChecks?: () => Promise<boolean>;
  checkForUpdate: () => Promise<UpdateInfo | null>;
  installUpdate: (onProgress: (progress: UpdateInstallProgress) => void) => Promise<void>;
  relaunch: () => Promise<void>;
};

export type AssistantApi = {
  checkCodexStatus?: () => Promise<CodexStatus>;
  installCodex?: (method: "npm" | "brew" | "wsl") => Promise<string>;
  ensureDocumentThread?: (params: {
    documentId: string;
    sessionGeneration?: number;
    source: string;
    threadId?: string | null;
    workspacePath?: string | null;
    figurePath?: string | null;
    previewPath?: string | null;
  }) => Promise<AssistantThreadSummary>;
  resetDocumentThread?: (params: { documentId: string; sessionGeneration: number }) => Promise<void>;
  startTurn?: (params: {
    documentId: string;
    sessionGeneration?: number;
    prompt: string;
    source: string;
    pngBase64?: string | null;
    pastedImages?: AssistantPastedImage[];
    threadId?: string | null;
    workspacePath?: string | null;
    figurePath?: string | null;
    previewPath?: string | null;
    model?: string | null;
    figureContext?: string | null;
    diagnosticsText?: string | null;
  }) => Promise<{ turnId: string | null }>;
  steerTurn?: (params: {
    documentId: string;
    sessionGeneration?: number;
    prompt: string;
    pastedImages?: AssistantPastedImage[];
  }) => Promise<{ turnId: string | null }>;
  interruptTurn?: (params: { sessionGeneration?: number; documentId: string }) => Promise<void>;
  syncSource?: (params: { sessionGeneration?: number; documentId: string; source: string }) => Promise<void>;
  respondToApproval?: (params: { sessionGeneration?: number; documentId: string; requestId: string; decision: string }) => Promise<void>;
  respondToDynamicToolCall?: (params: { sessionGeneration?: number; documentId: string; requestId: string; result: AssistantDynamicToolResult }) => Promise<void>;
  loadThreadState?: (params: { sessionGeneration?: number; documentId: string }) => Promise<AssistantThreadState | null>;
  warmUp?: () => Promise<void>;
  listModels?: () => Promise<AssistantModelOption[]>;
  readAccountSnapshot?: () => Promise<AssistantAccountSnapshot | null>;
  readAccount?: () => Promise<unknown>;
  readRateLimits?: () => Promise<unknown>;
  loginStart?: (params: { loginType: string; apiKey?: string }) => Promise<unknown>;
  loginCancel?: (params: { loginId: string }) => Promise<void>;
  logout?: () => Promise<void>;
  bindEvents?: (handler: (event: AssistantEvent) => void) => (() => void) | void;
};

export type EditorPlatform = {
  id: string;
  persistence: PlatformPersistence;
  clipboard?: PlatformClipboard;
  files?: PlatformFileApi;
  menu?: PlatformMenu;
  window?: PlatformWindowApi;
  haptics?: PlatformHaptics;
  accessibility?: PlatformAccessibility;
  assistant?: AssistantApi;
  updates?: PlatformUpdateApi;
  latex?: PlatformLatex;
  /**
   * False where TikZJax must not run: it executes a TeX engine fetched from a
   * CDN, which App Store review does not allow. Without native LaTeX, Show
   * Compiled Picture is then unavailable.
   */
  tikzJax?: boolean;
  presentation?: PlatformPresentationApi;
  /**
   * TeX font files (the desktop's local TeX installation; on the web, the
   * fixed set the site serves), registered as the renderer's TeX font file
   * source while this platform is active.
   */
  texFontFiles?: PlatformTexFontFiles;
};

export type PlatformTexFontFiles = {
  /**
   * The bytes of each file, named as kpsewhich takes them (`ptmr8t.tfm`,
   * `utmr8a.pfb`, `8r.enc`, `pdftex.map`), in order; null when not found.
   * At most `maxNamesPerRead` names per call.
   */
  read: (names: readonly string[]) => Promise<(Uint8Array | null)[]>;
  maxNamesPerRead: number;
  /** Where the files come from, as diagnostics name it after "not found in" (default: the TeX installation). */
  label?: string;
};

export type PlatformLatex = {
  checkAvailable: () => Promise<{ available: boolean; details: string }>;
  compileTikzToSvg: (latexDocument: string, options?: { sourceDirectory?: string | null }) => Promise<string>;
  readLastCompileLog?: () => Promise<string>;
  /**
   * Compiles a whole document to PDF, keeping its auxiliary files per
   * `buildKey` so that one compile's frame numbers, navigation and
   * references feed the next. `marks` is the job's `.marks` file.
   */
  compileToPdf?: (latexDocument: string, options: LatexPdfCompileOptions) => Promise<LatexPdfCompileResult>;
};

export type LatexPdfCompileOptions = {
  engine: "pdflatex" | "xelatex" | "lualatex";
  sourceDirectory?: string | null;
  buildKey: string;
};

export type LatexPdfCompileResult = {
  pdf: Uint8Array;
  marks: string;
  log: string;
  /** TeX reported errors; the PDF holds what it typeset regardless. */
  hadErrors: boolean;
};
