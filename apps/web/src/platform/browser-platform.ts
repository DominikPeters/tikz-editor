import type {
  EditorPlatform,
  MenuCommandHandler,
  PlatformTexFontFiles,
  PlatformUpdateApi
} from "@tikz-editor/app/platform/types";
import type { DocumentFileRef, FileRevision } from "@tikz-editor/app/store/types";
import { revisionForText, revisionsMatch, type LinkedTextReadResult, type LinkedTextWriteResult } from "@tikz-editor/app/linked-file-sync";
import { resolvePlatformStorage, type StorageLike } from "@tikz-editor/app/platform/storage";
import { createBrowserPresentationApi } from "@tikz-editor/app/presentation";
import { createWebTexFontFiles } from "./tex-font-files";

type ClipboardLike = {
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
  }) => Promise<void>;
};

type FsApiLike = {
  showOpenFilePicker?: (
    options?: unknown
  ) => Promise<Array<{ name?: string; getFile: () => Promise<{ text: () => Promise<string>; arrayBuffer: () => Promise<ArrayBuffer>; lastModified?: number; size?: number }> }>>;
  showSaveFilePicker?: (options?: unknown) => Promise<{ name?: string; createWritable: () => Promise<{ write: (text: string) => Promise<void>; close: () => Promise<void> }> }>;
};

type FsHandleStore = {
  load: (handleId: string) => Promise<unknown>;
  save: (handleId: string, handle: unknown) => Promise<void>;
};

function logBrowserPlatformDebug(message: string, error?: unknown): void {
  if (typeof console === "undefined" || typeof console.info !== "function") {
    return;
  }
  if (error != null) {
    console.info(`[tikz-editor] ${message}`, error);
    return;
  }
  console.info(`[tikz-editor] ${message}`);
}

export type BrowserPlatformEnvironment = {
  id?: string;
  storage?: StorageLike;
  clipboard?: ClipboardLike;
  fsApi?: FsApiLike;
  fsHandleStore?: FsHandleStore;
  updates?: PlatformUpdateApi;
  /** The TeX font files the site serves under `texmf/` by default; null for none. */
  texFontFiles?: PlatformTexFontFiles | null;
};

declare global {
  var __TIKZ_EDITOR_BROWSER_PLATFORM_ENV__: BrowserPlatformEnvironment | undefined;
  var showOpenFilePicker: FsApiLike["showOpenFilePicker"];
  var showSaveFilePicker: FsApiLike["showSaveFilePicker"];
}

function readInjectedTestEnvironment(): BrowserPlatformEnvironment {
  return globalThis.__TIKZ_EDITOR_BROWSER_PLATFORM_ENV__ ?? {};
}

function isCallable(value: unknown): value is (...args: unknown[]) => unknown {
  return typeof value === "function";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const BROWSER_FILE_PROVIDER = "browser-fsa";
const DOWNLOAD_PROVIDER = "download";
const HANDLE_INDEX_KEY = "tikz-editor:browser-file-handles";
const ACCEPT_TYPES = [
  {
    description: "TikZ, SVG, and Ipe files",
    accept: {
      "text/plain": [".tex", ".tikz", ".txt", ".ipe"],
      "image/svg+xml": [".svg"]
    }
  }
];

const ACCEPT_PPTX_TYPES = [
  {
    description: "PowerPoint files",
    accept: {
      "application/vnd.openxmlformats-officedocument.presentationml.presentation": [".pptx"]
    }
  }
];
const ACCEPT_GRAPHICS_TYPES = [{ description: "Images and PDF", accept: { "image/png": [".png"], "image/jpeg": [".jpg", ".jpeg"], "image/svg+xml": [".svg"], "application/pdf": [".pdf"] } }];

function createHandleId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `handle-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
}

function resolveClipboard(env: BrowserPlatformEnvironment): ClipboardLike | null {
  if (env.clipboard) {
    return env.clipboard;
  }
  const host: Partial<Pick<Navigator, "clipboard">> | undefined = typeof navigator === "undefined" ? undefined : navigator;
  if (host?.clipboard) return host.clipboard;
  return null;
}

function resolveFsApi(env: BrowserPlatformEnvironment): FsApiLike | null {
  if (env.fsApi) {
    return env.fsApi;
  }
  if (typeof globalThis.showOpenFilePicker === "function" && typeof globalThis.showSaveFilePicker === "function") {
    return { showOpenFilePicker: globalThis.showOpenFilePicker.bind(globalThis), showSaveFilePicker: globalThis.showSaveFilePicker.bind(globalThis) };
  }
  return null;
}

function createIndexedDbHandleStore(): FsHandleStore {
  const dbName = "tikz-editor-file-handles";
  const storeName = "handles";

  async function openDb(): Promise<IDBDatabase> {
    return await new Promise((resolve, reject) => {
      const request = indexedDB.open(dbName, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(storeName);
      };
      request.onerror = () => { reject(request.error ?? new Error("Failed to open IndexedDB.")); };
      request.onsuccess = () => { resolve(request.result); };
    });
  }

  async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await openDb();
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const request = run(store);
        tx.oncomplete = () => { resolve(request.result); };
        tx.onabort = () => { reject(tx.error ?? new Error("IndexedDB transaction was aborted.")); };
        tx.onerror = () => { reject(tx.error ?? new Error("IndexedDB transaction failed.")); };
        request.onerror = () => { reject(request.error ?? new Error("IndexedDB request failed.")); };
      });
    } finally {
      db.close();
    }
  }

  return {
    load: async (handleId) => {
      try {
        const result: unknown = await withStore("readonly", (store) => store.get(handleId));
        return result ?? null;
      } catch (error) {
        logBrowserPlatformDebug("IndexedDB file handle load failed; falling back to Save As.", error);
        return null;
      }
    },
    save: async (handleId, handle) => {
      await withStore("readwrite", (store) => store.put(handle, handleId));
    }
  };
}

function resolveFsHandleStore(env: BrowserPlatformEnvironment): FsHandleStore | null {
  if (env.fsHandleStore) {
    return env.fsHandleStore;
  }
  if (typeof indexedDB === "undefined") {
    return null;
  }
  return createIndexedDbHandleStore();
}

function loadKnownHandleIds(storage: StorageLike | null): string[] {
  if (!storage) {
    return [];
  }
  try {
    const raw = storage.getItem(HANDLE_INDEX_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((entry): entry is string => typeof entry === "string");
  } catch (error) {
    logBrowserPlatformDebug("Failed to load browser file handle index.", error);
    return [];
  }
}

function saveKnownHandleIds(storage: StorageLike | null, ids: Set<string>): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(HANDLE_INDEX_KEY, JSON.stringify([...ids]));
  } catch (error) {
    logBrowserPlatformDebug("Failed to save browser file handle index.", error);
  }
}

function openFileWithInput<T extends object>(
  accept: string,
  read: (file: File) => Promise<T>
): Promise<(T & { fileRef: DocumentFileRef }) | null> {
  return new Promise((resolve) => {
    if (typeof document === "undefined" || !document.querySelector("body, frameset")) {
      resolve(null);
      return;
    }
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.style.display = "none";
    let completed = false;
    const cleanup = () => {
      input.removeEventListener("change", onChange);
      input.removeEventListener("cancel", onCancel);
      input.remove();
    };
    const onCancel = () => {
      if (completed) return;
      completed = true;
      cleanup();
      resolve(null);
    };
    const onChange = () => {
      if (completed) return;
      completed = true;
      const file = input.files?.[0];
      cleanup();
      if (!file) {
        resolve(null);
        return;
      }
      void (async () => {
        try {
          const result = await read(file);
          resolve({
            ...result,
            fileRef: { kind: "file", name: file.name, provider: DOWNLOAD_PROVIDER }
          });
        } catch (error) {
          logBrowserPlatformDebug("Browser file input read failed.", error);
          resolve(null);
        }
      })();
    };
    input.addEventListener("change", onChange);
    input.addEventListener("cancel", onCancel);
    document.body.appendChild(input);
    try {
      input.click();
    } catch (error) {
      logBrowserPlatformDebug("Browser file input open failed.", error);
      onCancel();
    }
  });
}

function openTextFileWithInput(): Promise<{ source: string; fileRef: DocumentFileRef } | null> {
  return openFileWithInput(".tex,.tikz,.txt,.svg,.ipe,text/plain,image/svg+xml", async (file) => ({ source: await file.text() }));
}

function openBinaryFileWithInput(graphics = false): Promise<{ bytes: ArrayBuffer; fileRef: DocumentFileRef } | null> {
  return openFileWithInput(graphics ? ".png,.jpg,.jpeg,.svg,.pdf,image/png,image/jpeg,image/svg+xml,application/pdf" : ".pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation", async (file) => ({ bytes: await file.arrayBuffer() }));
}

function downloadTextFile(text: string, fileName: string): boolean {
  if (
    typeof document === "undefined" ||
    typeof Blob === "undefined" ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function" ||
    typeof URL.revokeObjectURL !== "function" ||
    !document.querySelector("body, frameset")
  ) {
    return false;
  }
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = fileName;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    return true;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function requestHandlePermission(handle: unknown, mode: "read" | "readwrite"): Promise<boolean> {
  if (!isRecord(handle) || !isCallable(handle.queryPermission) || !isCallable(handle.requestPermission)) {
    return true;
  }
  try {
    const queried: unknown = await handle.queryPermission({ mode });
    if (queried === "granted") {
      return true;
    }
    const requested: unknown = await handle.requestPermission({ mode });
    return requested === "granted";
  } catch (error) {
    logBrowserPlatformDebug("Browser file handle permission request failed.", error);
    return false;
  }
}

export function createBrowserPlatformAdapter(env: BrowserPlatformEnvironment = {}): EditorPlatform {
  const mergedEnv = { ...readInjectedTestEnvironment(), ...env };
  const storage = resolvePlatformStorage(mergedEnv.storage);
  const clipboard = resolveClipboard(mergedEnv);
  const readClipboardText = clipboard?.readText?.bind(clipboard);
  const writeClipboardText = clipboard?.writeText?.bind(clipboard);
  const readClipboardCustomText = clipboard?.readCustomText?.bind(clipboard);
  const readClipboardCustomBytes = clipboard?.readCustomBytes?.bind(clipboard);
  const writeClipboardBundle = clipboard?.writeBundle?.bind(clipboard);
  const fsApi = resolveFsApi(mergedEnv);
  const fsHandleStore = resolveFsHandleStore(mergedEnv);
  const knownHandleIds = new Set(loadKnownHandleIds(storage));
  let menuHandler: MenuCommandHandler | null = null;

  async function persistHandle(handle: unknown): Promise<{ handleId: string; handle: unknown }> {
    const handleId = createHandleId();
    if (fsHandleStore) {
      await fsHandleStore.save(handleId, handle);
    }
    knownHandleIds.add(handleId);
    saveKnownHandleIds(storage, knownHandleIds);
    return { handleId, handle };
  }

  async function resolvePersistedHandle(fileRef: DocumentFileRef | null | undefined): Promise<unknown> {
    if (fileRef?.kind !== "browser-file" || !fileRef.handleId || !fsHandleStore) {
      return null;
    }
    if (!knownHandleIds.has(fileRef.handleId)) {
      return null;
    }
    return await fsHandleStore.load(fileRef.handleId);
  }

  async function openViaFsApi(): Promise<{ source: string; fileRef: DocumentFileRef } | null | undefined> {
    if (!fsApi?.showOpenFilePicker) {
      return undefined;
    }
    try {
      const handles = await fsApi.showOpenFilePicker({
        multiple: false,
        types: ACCEPT_TYPES
      });
      const handle = handles[0];
      if (!handle) {
        return null;
      }
      const file = await handle.getFile();
      const text = await file.text();
      const { handleId } = await persistHandle(handle);
      return {
        source: text,
        fileRef: {
          kind: "browser-file",
          name: handle.name ?? "document.tex",
          handleId,
          provider: BROWSER_FILE_PROVIDER
        }
      };
    } catch (error) {
      if (typeof error === "object" && error !== null && "name" in error && error.name === "AbortError") {
        return null;
      }
      logBrowserPlatformDebug("Browser file picker open failed; trying file input.", error);
      return undefined;
    }
  }

  async function openBinaryViaFsApi(graphics = false): Promise<{ bytes: ArrayBuffer; fileRef: DocumentFileRef } | null | undefined> {
    if (!fsApi?.showOpenFilePicker) {
      return undefined;
    }
    try {
      const handles = await fsApi.showOpenFilePicker({
        multiple: false,
        types: graphics ? ACCEPT_GRAPHICS_TYPES : ACCEPT_PPTX_TYPES
      });
      const handle = handles[0];
      if (!handle) {
        return null;
      }
      const file = await handle.getFile();
      const bytes = await file.arrayBuffer();
      return {
        bytes,
        fileRef: {
          kind: "file",
          name: handle.name ?? "imported.pptx",
          provider: DOWNLOAD_PROVIDER
        }
      };
    } catch (error) {
      if (typeof error === "object" && error !== null && "name" in error && error.name === "AbortError") {
        return null;
      }
      logBrowserPlatformDebug("Browser binary file picker open failed; trying file input.", error);
      return undefined;
    }
  }

  async function saveWithHandle(text: string, handle: unknown): Promise<boolean> {
    const canWrite = await requestHandlePermission(handle, "readwrite");
    if (!canWrite) {
      return false;
    }
    return await writeWithHandle(text, handle);
  }

  async function writeWithHandle(text: string, handle: unknown): Promise<boolean> {
    if (!isRecord(handle) || !isCallable(handle.createWritable)) {
      return false;
    }
    try {
      const writable: unknown = await handle.createWritable();
      if (!isRecord(writable) || !isCallable(writable.write) || !isCallable(writable.close)) {
        return false;
      }
      await writable.write(text);
      await writable.close();
      return true;
    } catch (error) {
      logBrowserPlatformDebug("Browser file handle save failed.", error);
      return false;
    }
  }

  async function readLinkedText(fileRef: DocumentFileRef): Promise<LinkedTextReadResult> {
    const handle = await resolvePersistedHandle(fileRef);
    return await readLinkedTextFromHandle(fileRef, handle);
  }

  async function readLinkedTextFromHandle(fileRef: DocumentFileRef, handle: unknown): Promise<LinkedTextReadResult> {
    if (!handle) {
      return { status: "permission-needed" };
    }
    if (!isRecord(handle) || !isCallable(handle.getFile)) {
      return { status: "failed", reason: "Stored browser file handle is unavailable." };
    }
    const canRead = await requestHandlePermission(handle, "read");
    if (!canRead) {
      return { status: "permission-needed" };
    }
    try {
      const file: unknown = await handle.getFile();
      if (!isRecord(file) || !isCallable(file.text)) {
        return { status: "failed", reason: "Stored browser file is unavailable." };
      }
      const source: unknown = await file.text();
      if (typeof source !== "string") {
        return { status: "failed", reason: "Stored browser file did not contain text." };
      }
      return {
        status: "ok",
        source,
        revision: revisionForText(source, { ...(typeof file.lastModified === "number" ? { mtimeMs: file.lastModified } : {}), ...(typeof file.size === "number" ? { size: file.size } : {}) }),
        fileRef: {
          ...fileRef,
          name: typeof handle.name === "string" ? handle.name : fileRef.name
        }
      };
    } catch (error) {
      logBrowserPlatformDebug("Browser linked file read failed.", error);
      return { status: "failed", reason: "Could not read the linked file." };
    }
  }

  async function writeLinkedText(
    fileRef: DocumentFileRef,
    text: string,
    expectedRevision: FileRevision | null
  ): Promise<LinkedTextWriteResult> {
    const handle = await resolvePersistedHandle(fileRef);
    async function checkDiskRevision(): Promise<LinkedTextReadResult | Extract<LinkedTextWriteResult, { status: "changed-on-disk" }>> {
      const current = await readLinkedTextFromHandle(fileRef, handle);
      if (current.status === "ok" && expectedRevision && !revisionsMatch(current.revision, expectedRevision)) {
        return { ...current, status: "changed-on-disk" };
      }
      return current;
    }
    const initial = await checkDiskRevision();
    if (initial.status !== "ok") {
      return initial;
    }
    if (!(await requestHandlePermission(handle, "readwrite"))) {
      return { status: "permission-needed" };
    }
    // Permission prompts can stay open while another editor changes the file.
    // Validate again after the prompt, without another permission wait before writing.
    const beforeWrite = await checkDiskRevision();
    if (beforeWrite.status !== "ok") {
      return beforeWrite;
    }
    if (!(await writeWithHandle(text, handle))) {
      return { status: "failed", reason: "Could not write the linked file." };
    }
    const saved = await readLinkedTextFromHandle(fileRef, handle);
    if (saved.status === "ok") {
      // Never authorize the next write with a revision for somebody else's
      // contents: an external editor may have written just after we did.
      if (saved.source !== text) return { ...saved, status: "changed-on-disk" };
      return {
        status: "saved",
        revision: saved.revision,
        fileRef: saved.fileRef
      };
    }
    return {
      status: "saved",
      revision: revisionForText(text),
      fileRef
    };
  }

  async function saveAsViaFsApi(
    text: string,
    suggestedName: string
  ): Promise<
    | { status: "saved"; fileRef: DocumentFileRef | null }
    | { status: "cancelled"; fileRef: DocumentFileRef | null }
    | { status: "failed"; fileRef: DocumentFileRef | null; reason?: string }
  > {
    if (!fsApi?.showSaveFilePicker) {
      return { status: "failed", fileRef: null };
    }
    try {
      const handle = await fsApi.showSaveFilePicker({
        suggestedName,
        types: ACCEPT_TYPES
      });
      const written = await saveWithHandle(text, handle);
      if (!written) {
        return { status: "failed", fileRef: null };
      }
      const { handleId } = await persistHandle(handle);
      return {
        status: "saved",
        fileRef: {
          kind: "browser-file",
          name: handle.name ?? suggestedName,
          handleId,
          provider: BROWSER_FILE_PROVIDER
        }
      };
    } catch (error) {
      if (
        error instanceof DOMException &&
        (error.name === "AbortError" || error.name === "NotAllowedError")
      ) {
        logBrowserPlatformDebug("Browser Save As was cancelled or denied.", error);
        return { status: "cancelled", fileRef: null };
      }
      logBrowserPlatformDebug("Browser Save As failed.", error);
      return { status: "failed", fileRef: null };
    }
  }

  // The web build serves apps/web/texmf at texmf/ next to the app (vite.config.ts).
  const texFontFiles = mergedEnv.texFontFiles === undefined
    ? createWebTexFontFiles({ baseUrl: `${import.meta.env.BASE_URL}texmf/` })
    : mergedEnv.texFontFiles;
  return {
    id: mergedEnv.id ?? "web",
    presentation: createBrowserPresentationApi(),
    ...(texFontFiles ? { texFontFiles } : {}),
    persistence: {
      load: (key) => storage.getItem(key) ?? null,
      save: (key, value) => {
        storage.setItem(key, value);
      }
    },
    clipboard: {
      ...(readClipboardText === undefined ? {} : { readText: async () => readClipboardText() }),
      ...(writeClipboardText === undefined ? {} : { writeText: async (text) => writeClipboardText(text) }),
      ...(readClipboardCustomText === undefined ? {} : { readCustomText: async (formats) => readClipboardCustomText(formats) }),
      ...(readClipboardCustomBytes === undefined ? {} : { readCustomBytes: async (formats) => readClipboardCustomBytes(formats) }),
      ...(writeClipboardBundle === undefined ? {} : { writeBundle: async (payload) => writeClipboardBundle(payload) })
    },
    menu: {
      usesNativeMenuBar: false,
      usesNativeContextMenus: false,
      bindCommandHandler: (handler) => {
        menuHandler = handler;
        return () => {
          if (menuHandler === handler) {
            menuHandler = null;
          }
        };
      },
      dispatchCommand: (commandId, origin = "platform") => {
        menuHandler?.(commandId, origin);
      },
      syncNativeMenu: () => {},
      showNativeContextMenu: () => {}
    },
    window: {
      setDocumentState: ({ title, dirty }) => {
        if (typeof document === "undefined") {
          return;
        }
        const baseTitle = title ?? "TikZ Editor Web";
        document.title = dirty ? `• ${baseTitle}` : baseTitle;
      },
      openExternalUrl: (url) => {
        if (typeof window === "undefined" || typeof window.open !== "function") {
          return false;
        }
        const opened = window.open(url, "_blank", "noopener,noreferrer");
        return opened != null;
      }
    },
    files: {
      openText: async () => {
        const fsResult = await openViaFsApi();
        if (fsResult !== undefined) {
          return fsResult;
        }
        return await openTextFileWithInput();
      },
      openBinary: async (options) => {
        const fsResult = await openBinaryViaFsApi(options?.kind === "graphics" || options?.kind === "graphics-import");
        if (fsResult !== undefined) {
          return fsResult;
        }
        return await openBinaryFileWithInput(options?.kind === "graphics" || options?.kind === "graphics-import");
      },
      ...(fsHandleStore ? { storeGraphicAsset: async ({ path, bytes }: { path: string; bytes: ArrayBuffer }) => {
        await fsHandleStore.save(`graphic:${path}`, new Uint8Array(bytes));
      } } : {}),
      readLocalAsset: async path => {
        const asset = path.startsWith("__tikz_assets__/") ? await fsHandleStore?.load(`graphic:${path}`) : null;
        if (!(asset instanceof Uint8Array)) return { status: "missing", path };
        let binary = "";
        for (const byte of asset) binary += String.fromCharCode(byte);
        return { status: "ok", path, bytesBase64: btoa(binary), size: asset.byteLength, revision: path };
      },
      saveText: async (text, options) => {
        const mode = options?.mode ?? "save";
        const suggestedName = options?.suggestedName ?? options?.fileRef?.name ?? "tikz-document.tex";
        const currentRef = options?.fileRef ?? null;

        if (mode === "save" && currentRef?.kind === "browser-file") {
          const handle = await resolvePersistedHandle(currentRef);
          if (handle && (await saveWithHandle(text, handle))) {
            return { status: "saved", fileRef: currentRef };
          }
        }

        const fsResult = await saveAsViaFsApi(text, suggestedName);
        if (fsResult.status === "saved" || fsResult.status === "cancelled") {
          return fsResult;
        }

        const downloaded = downloadTextFile(text, suggestedName);
        return {
          status: downloaded ? "saved" : "failed",
          fileRef: downloaded
            ? {
              kind: "file",
              name: suggestedName,
              provider: DOWNLOAD_PROVIDER
            }
            : currentRef
        };
      },
      readLinkedText: async (fileRef) => {
        if (fileRef.kind !== "browser-file" || fileRef.provider !== BROWSER_FILE_PROVIDER) {
          return { status: "failed", reason: "File is not linked through the browser File System Access API." };
        }
        return await readLinkedText(fileRef);
      },
      writeLinkedText: async (fileRef, text, expectedRevision) => {
        if (fileRef.kind !== "browser-file" || fileRef.provider !== BROWSER_FILE_PROVIDER) {
          return { status: "failed", reason: "File is not linked through the browser File System Access API." };
        }
        return await writeLinkedText(fileRef, text, expectedRevision);
      },
      exportFile: (content, options) => {
        if (
          typeof document === "undefined" ||
          typeof Blob === "undefined" ||
          typeof URL === "undefined" ||
          typeof URL.createObjectURL !== "function" ||
          typeof URL.revokeObjectURL !== "function" ||
          !document.querySelector("body, frameset")
        ) {
          return Promise.resolve(false);
        }
        const blob = new Blob(content, { type: options.mimeType });
        const objectUrl = URL.createObjectURL(blob);
        try {
          const anchor = document.createElement("a");
          anchor.href = objectUrl;
          anchor.download = options.fileName;
          anchor.style.display = "none";
          document.body.appendChild(anchor);
          anchor.click();
          anchor.remove();
          return Promise.resolve(true);
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      }
    },
    ...(mergedEnv.updates === undefined ? {} : { updates: mergedEnv.updates })
  };
}
