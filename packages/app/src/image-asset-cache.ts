import type {
  DocumentGraphicsPreviewBundle,
  DocumentGraphicsPreviewResolution,
  DocumentGraphicsResolution,
  DocumentGraphicsResolveRequest,
  DocumentGraphicsResolver,
  DocumentTextFileResolution,
} from "@tikz-editor/core/graphics";
import { documentGraphicsPreviewRequestKey, texGraphicsPathPrefixes } from "@tikz-editor/core/graphics";
import {
  analyzeSimpleTexResources,
  type SimpleTexGraphicsOptions,
} from "@tikz-editor/core/text/tex/index.js";
import { computeSourceFingerprint } from "@tikz-editor/core/utils/source-fingerprint";
import { rasterizePdfAsset } from "./pdf-asset-rasterizer";
import { getActiveEditorPlatform } from "./platform/current";
import type { LocalAssetReadResult } from "./platform/types";
import type { DocumentFileRef } from "./store/types";
import { isImportedGraphicPath, readImportedGraphic } from "./imported-graphics.js";
import { BoundedLru } from "./bounded-lru";
import {
  beamerProjectFileWatchPaths, documentUsesProjectFiles, DOCUMENT_FOLDER_ONLY, invalidateProjectFilePath, NO_PROJECT_FILES, prepareBeamerProjectFiles,
  prepareTexSearchPath, type TexSearchPath,
} from "./project-files";
import type { BeamerProjectFiles } from "@tikz-editor/core/beamer";

type ResolvedImageMimeType = "image/png" | "image/jpeg" | "image/svg+xml";
type RawAssetMimeType = ResolvedImageMimeType | "application/pdf";

type ImageIncludeCandidate = {
  readonly filename: string;
  readonly options: SimpleTexGraphicsOptions;
};

type PreparedAssetEntry = {
  readonly filename: string;
  readonly options: SimpleTexGraphicsOptions;
  readonly resolution: DocumentGraphicsResolution;
};

type PathCacheEntry = {
  readonly path: string;
  readonly resolution: DocumentGraphicsResolution;
  readonly signature: string;
  readonly watchedPaths: readonly string[];
};

const SUPPORTED_EXTENSIONS = [".png", ".jpg", ".jpeg", ".svg", ".pdf"] as const;
// pdftex.def's \Gin@extensions, restricted to the formats the preview reads,
// in LaTeX's order; SVG is the preview's own addition and comes last.
const LOOKUP_EXTENSIONS = [".pdf", ".png", ".jpg", ".jpeg", ".PDF", ".PNG", ".JPG", ".JPEG", ".svg"] as const;
// Image formats LaTeX names by extension that the preview cannot draw.
const UNSUPPORTED_IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([".eps", ".ps", ".mps", ".gif", ".tif", ".tiff", ".bmp", ".webp", ".jbig2", ".jb2", ".heic"]);
const TEX_PT_PER_BP = 72.27 / 72;
// epstopdf-base's output name for `name.eps`: `name` + `-\SourceExt-converted-to` + `.pdf`.
const EPS_CONVERTED_SUFFIX = "-eps-converted-to.pdf";
const MAX_PREVIEW_BUNDLES = 8;
// Documents can be closed without reloading the app. Keep reusable image data
// within a fixed budget instead of retaining every file/page ever opened.
// Retain a single oversize current image so edits do not reread/rasterize it.
const pathCache = new BoundedLru<string, PathCacheEntry>(256, 64 * 1024 * 1024, true);
const pendingPathReads = new Map<string, {
  readonly token: symbol;
  readonly promise: Promise<PathCacheEntry>;
}>();
// The newest bundle must remain available to the thumbnail worker, even when a
// single document exceeds the history budget.
const previewBundles = new BoundedLru<string, DocumentGraphicsPreviewBundle>(MAX_PREVIEW_BUNDLES, 48 * 1024 * 1024, true);
let cacheGeneration = 0;
// Graphics found in project files, by file text: these files change rarely,
// and scanning them on every edit would displace the main document's
// incremental resource parse.
const projectFileGraphics = new BoundedLru<string, readonly ImageIncludeCandidate[]>(64, 4 * 1024 * 1024);
// What each document's last preparation found it depends on beyond its own
// source (nested themes, `\input` files and their images, fonts), by
// document. The active watcher reads these and listens for changes.
const MAX_DISCOVERED_DOCUMENTS = 32;
const discoveredWatchPaths = new Map<string, readonly string[]>();
const discoveredWatchListeners = new Set<() => void>();

/** Synchronous freshness fence for completed page caches. */
export function getImageAssetCacheGeneration(): number { return cacheGeneration; }

export type PreparedDocumentGraphicsContext = {
  readonly resolver: DocumentGraphicsResolver;
  readonly previewBundle: DocumentGraphicsPreviewBundle;
  /** Local theme files and the like; their contents are part of the cache key. */
  readonly projectFiles?: BeamerProjectFiles;
};

export async function prepareDocumentGraphicsContext(params: {
  readonly source: string;
  readonly documentFileRef?: DocumentFileRef | null;
}): Promise<PreparedDocumentGraphicsContext> {
  const platform = getActiveEditorPlatform();
  const readLocalAsset = async (path: string): Promise<LocalAssetReadResult> => readImportedGraphic(platform.persistence, path) ?? await platform.files?.readLocalAsset?.(path) ?? { status: "missing", path };
  const baseDirectory = documentDirectory(params.documentFileRef);
  const graphicsIncludes = collectIncludeGraphicsCandidates(params.source);
  const usesProjectFiles = documentUsesProjectFiles(params.source);
  // TEXINPUTS from latexmk's rc file adds folders to every lookup below.
  // It is read with the project files, so that documents without any keep
  // their image reads starting at once.
  const listGraphicsFiles = platform.files?.listGraphicsFiles;
  const search = baseDirectory === null || !usesProjectFiles ? DOCUMENT_FOLDER_ONLY : await prepareTexSearchPath({
    resolvePath: name => resolveLocalImagePath(name, baseDirectory),
    readLocalAsset: platform.files?.readLocalAsset,
    ...(listGraphicsFiles ? { listDirectories: async (directory: string) => (await listGraphicsFiles(directory)).directories } : {}),
  });
  rememberTexSearchPath(baseDirectory, search);
  const prefixes = graphicsSearchPrefixes(texGraphicsPathPrefixes(params.source), search.prefixes);
  // Project files first: `\input` files bring their own images. Documents
  // without any skip the asynchronous step, so their image reads start at once.
  const project = !usesProjectFiles ? NO_PROJECT_FILES : await prepareBeamerProjectFiles({
    source: params.source,
    resolvePath: name => resolveLocalImagePath(name, baseDirectory),
    readLocalAsset: platform.files?.readLocalAsset,
    findFont: platform.files?.findFont,
    searchPrefixes: search.prefixes,
  });
  // Theme files' templates and `\input` files draw images too. TeX looks
  // them up from the main document's folder and \graphicspath, wherever the
  // file that names them lives.
  const projectGraphics = project.entries.flatMap(([, text]) => projectFileGraphicsCandidates(text));
  const includeCandidates = [...graphicsIncludes, ...projectGraphics];
  recordDiscoveredWatchPaths(params.documentFileRef, [
    ...project.dependencies,
    ...projectGraphics.flatMap(include => includeGraphicsWatchCandidates(include.filename, baseDirectory, prefixes)),
  ]);
  const entries = new Map<string, PreparedAssetEntry>();

  for (const include of includeCandidates) {
    const requestKey = includeGraphicsRequestKey({
      filename: include.filename,
      options: include.options,
      baseDirectory,
      prefixes,
    });
    if (entries.has(requestKey)) {
      continue;
    }
    const resolution = await resolveIncludeGraphicsAsset({
      filename: include.filename,
      options: include.options,
      baseDirectory,
      prefixes,
      readLocalAsset,
    });
    entries.set(requestKey, {
      filename: include.filename,
      options: include.options,
      resolution,
    });
  }

  const graphicsKey = imageAssetResolverCacheKey({
    baseDirectory,
    entries: [...entries.values()],
  });
  const cacheKey = project.files ? `${graphicsKey}|${project.files.cacheKey}` : graphicsKey;
  // Text files (pgfplots tables) are read with the project files; without a
  // readable document folder the resolver has no reader, and the plot says why.
  const projectFiles = project.files;
  const canReadFolder = Boolean(platform.files?.readLocalAsset) && baseDirectory !== null;
  const resolver: DocumentGraphicsResolver = {
    cacheKey,
    ...(canReadFolder ? {
      readTextFile(filename: string): DocumentTextFileResolution {
        const text = projectFiles?.readText(filename) ?? null;
        return text === null ? { status: "missing" } : { status: "resolved", text };
      },
    } : {}),
    resolve(request: DocumentGraphicsResolveRequest): DocumentGraphicsResolution {
      const requestKey = includeGraphicsRequestKey({
        filename: request.filename,
        options: request.options,
        baseDirectory,
        prefixes,
      });
      const prepared = entries.get(requestKey);
      if (prepared) {
        return prepared.resolution;
      }
      return placeholderResolutionForUnpreparedRequest(
        request.filename,
        baseDirectory,
        prefixes
      );
    },
  };
  const previewBundle: DocumentGraphicsPreviewBundle = {
    version: 1,
    cacheKey,
    entries: [...entries.values()].map((entry) => ({
      requestKey: documentGraphicsPreviewRequestKey({
        filename: entry.filename,
        options: entry.options,
      }),
      resolution: graphicsPreviewResolution(entry.resolution),
    })),
  };
  const bundle: DocumentGraphicsPreviewBundle = project.entries.length > 0 || project.fonts.length > 0
    ? {
        ...previewBundle,
        ...(project.entries.length > 0 ? { projectFiles: project.entries } : {}),
        ...(project.fonts.length > 0 ? { runtimeFonts: project.fonts, projectFontNames: project.fontNames } : {}),
      }
    : previewBundle;
  rememberPreviewBundle(bundle);

  return { resolver, previewBundle: bundle, ...(project.files ? { projectFiles: project.files } : {}) };
}

/** Active editor subscriptions are independent of asynchronous preview preparation. */
export function documentGraphicsWatchPaths(params: {
  readonly source: string;
  readonly documentFileRef?: DocumentFileRef | null;
}): string[] {
  const baseDirectory = documentDirectory(params.documentFileRef);
  const search = texSearchPaths.get(baseDirectory ?? "") ?? DOCUMENT_FOLDER_ONLY;
  const prefixes = graphicsSearchPrefixes(texGraphicsPathPrefixes(params.source), search.prefixes);
  const paths = collectIncludeGraphicsCandidates(params.source).flatMap(include => includeGraphicsWatchCandidates(include.filename, baseDirectory, prefixes));
  paths.push(...beamerProjectFileWatchPaths(params.source, name => resolveLocalImagePath(name, baseDirectory), search.prefixes));
  if (documentUsesProjectFiles(params.source)) paths.push(...discoveredWatchPaths.get(discoveredWatchKey(params.documentFileRef)) ?? []);
  // The rc file that sets TEXINPUTS, for documents that read project files.
  if (documentUsesProjectFiles(params.source)) paths.push(...search.dependencies);
  return [...new Set(paths)].sort();
}

// The last search path found for each document folder, for the synchronous watch paths.
const texSearchPaths = new Map<string, TexSearchPath>();

function rememberTexSearchPath(baseDirectory: string | null, search: TexSearchPath): void {
  const key = baseDirectory ?? "";
  const previous = texSearchPaths.get(key);
  const same = (left: readonly string[], right: readonly string[]) => left.length === right.length && left.every((value, index) => value === right[index]);
  if (previous && same(previous.prefixes, search.prefixes) && same(previous.dependencies, search.dependencies)) return;
  if (!previous && search.dependencies.length === 0) return;
  texSearchPaths.delete(key);
  texSearchPaths.set(key, search);
  while (texSearchPaths.size > MAX_DISCOVERED_DOCUMENTS) {
    const oldest = texSearchPaths.keys().next().value;
    if (oldest === undefined) break;
    texSearchPaths.delete(oldest);
  }
  for (const listener of discoveredWatchListeners) listener();
}

/**
 * The prefixes graphics.sty tries, each found through TeX's search path:
 * the name as written (""), then each `\graphicspath` entry, every one
 * searched in each search-path folder in turn.
 */
function graphicsSearchPrefixes(graphicsPath: readonly string[], folders: readonly string[]): string[] {
  return [...new Set(["", ...graphicsPath].flatMap(prefix => folders.map(folder => `${folder}${prefix}`)))];
}

/**
 * Called when a preparation discovers dependencies a document's watch paths
 * did not include before (or no longer has), so the active watcher can
 * follow files found only by reading other files. Preparations that find
 * the same paths again do not notify.
 */
export function subscribeDocumentGraphicsWatchPaths(listener: () => void): () => void {
  discoveredWatchListeners.add(listener);
  return () => { discoveredWatchListeners.delete(listener); };
}

function discoveredWatchKey(fileRef: DocumentFileRef | null | undefined): string {
  return fileRef ? `${fileRef.provider ?? ""}\u0000${fileRef.path ?? fileRef.name}` : "";
}

function recordDiscoveredWatchPaths(fileRef: DocumentFileRef | null | undefined, found: readonly string[]): void {
  const key = discoveredWatchKey(fileRef);
  const paths = [...new Set(found)].sort();
  const previous = discoveredWatchPaths.get(key);
  if (previous?.length === paths.length && previous.every((path, index) => path === paths[index])) return;
  if (!previous && paths.length === 0) return;
  discoveredWatchPaths.delete(key);
  if (paths.length > 0) discoveredWatchPaths.set(key, paths);
  while (discoveredWatchPaths.size > MAX_DISCOVERED_DOCUMENTS) {
    const oldest = discoveredWatchPaths.keys().next().value;
    if (oldest === undefined) break;
    discoveredWatchPaths.delete(oldest);
  }
  for (const listener of discoveredWatchListeners) listener();
}

export async function prepareDocumentGraphicsResolver(params: {
  readonly source: string;
  readonly documentFileRef?: DocumentFileRef | null;
}): Promise<DocumentGraphicsResolver> {
  return (await prepareDocumentGraphicsContext(params)).resolver;
}

export function getDocumentGraphicsPreviewBundle(
  cacheKey: string
): DocumentGraphicsPreviewBundle | null {
  return previewBundles.get(cacheKey) ?? null;
}

export function invalidateImageAssetPath(path: string): void {
  invalidateProjectFilePath(path);
  const comparablePath = comparableLocalPath(path);
  for (const key of pathCache.keys()) {
    const entry = pathCache.peek(key);
    if (!entry) continue;
    if (comparableLocalPath(entry.path) === comparablePath) {
      pathCache.delete(key);
      continue;
    }
    if (entry.watchedPaths.some((watchedPath) => comparableLocalPath(watchedPath) === comparablePath)) {
      pathCache.delete(key);
    }
  }
  // A pending native read has not revealed its canonical path yet (symlinks
  // may differ from the requested spelling). Retire all pending tokens.
  pendingPathReads.clear();
  cacheGeneration += 1;
}

async function resolveIncludeGraphicsAsset(params: {
  readonly filename: string;
  readonly options: SimpleTexGraphicsOptions;
  readonly baseDirectory: string | null;
  readonly prefixes: readonly string[];
  readonly readLocalAsset: ((path: string) => Promise<LocalAssetReadResult>) | undefined;
}): Promise<DocumentGraphicsResolution> {
  const descriptor = includeGraphicsPathDescriptor(params.filename, params.baseDirectory, params.prefixes);
  if (!descriptor) {
    return {
      status: "missing",
      revision: "unresolved-base",
      watchedPaths: [],
    };
  }

  if (descriptor.kind === "unsupported") {
    const unsupported: DocumentGraphicsResolution = {
      status: "unsupported",
      reason: `Unsupported image extension '${descriptor.extension}'.`,
      resolvedPath: descriptor.path,
      revision: `unsupported:${descriptor.path}`,
      watchedPaths: [descriptor.path, ...descriptor.converted],
    };
    // An `.eps` file through epstopdf's rule: the PDF it has written before.
    if (descriptor.converted.length === 0 || !params.readLocalAsset) return unsupported;
    const converted = await resolveIncludeGraphicsCandidates(
      { kind: "explicit", candidates: descriptor.converted }, [descriptor.path, ...descriptor.converted], params.options, params.readLocalAsset);
    return converted?.status === "resolved" ? converted : unsupported;
  }

  if (!params.readLocalAsset) {
    return {
      status: "missing",
      revision: "local-assets-unavailable",
      watchedPaths: descriptor.candidates,
    };
  }

  return await resolveIncludeGraphicsCandidates(descriptor, descriptor.candidates, params.options, params.readLocalAsset) ?? {
    status: "missing",
    revision: `missing:${descriptor.candidates.join("|")}`,
    watchedPaths: descriptor.candidates,
  };
}

/** The first candidate that resolves; an explicit name stops at a file that exists but does not draw. */
async function resolveIncludeGraphicsCandidates(
  descriptor: { readonly kind: "explicit" | "extensionless"; readonly candidates: readonly string[] },
  watchedPaths: readonly string[],
  options: SimpleTexGraphicsOptions,
  readLocalAsset: (path: string) => Promise<LocalAssetReadResult>
): Promise<DocumentGraphicsResolution | null> {
  const params = { options, readLocalAsset };
  for (const candidate of descriptor.candidates) {
    const cacheKey = assetCacheKeyForCandidate(candidate, params.options);
    const cached = pathCache.get(cacheKey);
    if (cached) {
      if (cached.resolution.status === "resolved") {
        return cached.resolution;
      }
      if (descriptor.kind === "explicit" && (descriptor.candidates.length === 1 || cached.resolution.status !== "missing")) {
        return cached.resolution;
      }
      continue;
    }

    let pending = pendingPathReads.get(cacheKey);
    if (!pending) {
      const readLocalAsset = params.readLocalAsset;
      const token = Symbol("asset read generation");
      const ownedRead = {
        token,
        promise: (async () => {
          const read = await readLocalAsset(candidate);
          const entry = await pathCacheEntryFromRead(candidate, watchedPaths, read, params.options);
          // Invalidation retires this token, including during PDF rasterization.
          if (pendingPathReads.get(cacheKey)?.token === token) {
            pathCache.set(cacheKey, entry, pathCacheEntryBytes(cacheKey, entry));
          }
          return entry;
        })()
      };
      pendingPathReads.set(cacheKey, ownedRead);
      pending = ownedRead;
    }
    let entry: PathCacheEntry;
    try {
      entry = await pending.promise;
    } finally {
      if (pendingPathReads.get(cacheKey) === pending) pendingPathReads.delete(cacheKey);
    }
    if (entry.resolution.status === "resolved") {
      return entry.resolution;
    }
    if (descriptor.kind === "explicit" && (descriptor.candidates.length === 1 || entry.resolution.status !== "missing")) {
      return entry.resolution;
    }
  }
  return null;
}

function pathCacheEntryFromRead(
  candidate: string,
  watchedPaths: readonly string[],
  read: LocalAssetReadResult,
  options: SimpleTexGraphicsOptions
): Promise<PathCacheEntry> {
  if (read.status !== "ok") {
    const missingPath = read.path ?? candidate;
    const revision = read.status === "missing"
      ? `missing:${missingPath}`
      : `failed:${missingPath}:${read.reason ?? ""}`;
    return Promise.resolve({
      path: missingPath,
      watchedPaths,
      signature: revision,
      resolution: {
        status: "missing",
        resolvedPath: missingPath,
        revision,
        watchedPaths,
      },
    });
  }

  const rawMimeType = rawAssetMimeTypeForPath(read.path);
  if (!rawMimeType) {
    return Promise.resolve({
      path: read.path,
      watchedPaths,
      signature: `unsupported:${read.path}:${read.revision}`,
      resolution: {
        status: "unsupported",
        resolvedPath: read.path,
        revision: read.revision,
        watchedPaths,
        reason: "Unsupported image extension.",
      },
    });
  }

  if (rawMimeType === "application/pdf") {
    return pdfPathCacheEntryFromRead(read, watchedPaths, options);
  }

  const bytes = bytesFromBase64(read.bytesBase64);
  const naturalSize = naturalSizeForImage(bytes, rawMimeType);
  if (!naturalSize) {
    return Promise.resolve({
      path: read.path,
      watchedPaths,
      signature: `unsupported:${read.path}:${read.revision}:unreadable-size`,
      resolution: {
        status: "unsupported",
        resolvedPath: read.path,
        revision: read.revision,
        watchedPaths,
        reason: "Could not determine image dimensions.",
      },
    });
  }

  const signature = `${read.path}:${read.revision}:${naturalSize.widthPt}x${naturalSize.heightPt}`;
  return Promise.resolve({
    path: read.path,
    watchedPaths,
    signature,
    resolution: {
      status: "resolved",
      resolvedPath: read.path,
      revision: read.revision,
      watchedPaths,
      mimeType: rawMimeType,
      dataBase64: read.bytesBase64,
      naturalWidthPt: naturalSize.widthPt,
      naturalHeightPt: naturalSize.heightPt,
    },
  });
}

async function pdfPathCacheEntryFromRead(
  read: Extract<LocalAssetReadResult, { status: "ok" }>,
  watchedPaths: readonly string[],
  options: SimpleTexGraphicsOptions
): Promise<PathCacheEntry> {
  const page = resolvePdfPageOption(options);
  if (page.status === "invalid") {
    const signature = `unsupported:${read.path}:${read.revision}:pdf:${page.reason}`;
    return {
      path: read.path,
      watchedPaths,
      signature,
      resolution: {
        status: "unsupported",
        resolvedPath: read.path,
        revision: signature,
        watchedPaths,
        reason: page.reason,
      },
    };
  }

  try {
    const rendered = await rasterizePdfAsset({
      bytes: bytesFromBase64(read.bytesBase64),
      pageNumber: page.pageNumber,
    });
    const signature = `${read.path}:${read.revision}:pdf:${rendered.signature}`;
    return {
      path: read.path,
      watchedPaths,
      signature,
      resolution: {
        status: "resolved",
        resolvedPath: read.path,
        revision: signature,
        watchedPaths,
        mimeType: rendered.mimeType,
        dataBase64: rendered.dataBase64,
        naturalWidthPt: rendered.naturalWidthPt,
        naturalHeightPt: rendered.naturalHeightPt,
      },
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const signature = `${read.path}:${read.revision}:pdf:render-failed:${page.pageNumber}:${reason}`;
    return {
      path: read.path,
      watchedPaths,
      signature,
      resolution: {
        status: "unsupported",
        resolvedPath: read.path,
        revision: signature,
        watchedPaths,
        reason,
      },
    };
  }
}

function placeholderResolutionForUnpreparedRequest(
  filename: string,
  baseDirectory: string | null,
  prefixes: readonly string[]
): DocumentGraphicsResolution {
  const descriptor = includeGraphicsPathDescriptor(filename, baseDirectory, prefixes);
  if (descriptor?.kind === "unsupported") {
    return {
      status: "unsupported",
      reason: `Unsupported image extension '${descriptor.extension}'.`,
      resolvedPath: descriptor.path,
      revision: `unsupported:${descriptor.path}`,
      watchedPaths: [descriptor.path],
    };
  }
  return {
    status: "missing",
    revision: "unprepared",
    watchedPaths: descriptor?.candidates ?? [],
  };
}

function imageAssetResolverCacheKey(params: {
  readonly baseDirectory: string | null;
  readonly entries: readonly PreparedAssetEntry[];
}): string {
  const signatures = params.entries
    .map((entry) => {
      const resolution = entry.resolution;
      return {
        filename: entry.filename,
        rawOptions: entry.options.raw,
        status: resolution.status,
        revision: resolution.revision ?? null,
        path: resolution.resolvedPath ?? null,
        size: resolution.status === "resolved"
          ? `${formatDimension(resolution.naturalWidthPt)}x${formatDimension(resolution.naturalHeightPt)}`
          : null,
      };
    })
    .sort((left, right) =>
      left.filename.localeCompare(right.filename) || left.rawOptions.localeCompare(right.rawOptions)
    );
  return `image-assets:${computeSourceFingerprint(
    JSON.stringify({
      generation: cacheGeneration,
      baseDirectory: params.baseDirectory,
      signatures,
    })
  )}`;
}

function graphicsPreviewResolution(
  resolution: DocumentGraphicsResolution
): DocumentGraphicsPreviewResolution {
  switch (resolution.status) {
    case "resolved":
      return {
        status: "resolved",
        mimeType: resolution.mimeType,
        dataBase64: resolution.dataBase64,
        naturalWidthPt: resolution.naturalWidthPt,
        naturalHeightPt: resolution.naturalHeightPt,
        revision: graphicsPreviewRevision(resolution.revision),
      };
    case "missing":
      return {
        status: "missing",
        ...(resolution.revision
          ? { revision: graphicsPreviewRevision(resolution.revision) }
          : {}),
      };
    case "unsupported":
      return {
        status: "unsupported",
        ...(resolution.reason ? { reason: resolution.reason } : {}),
        ...(resolution.revision
          ? { revision: graphicsPreviewRevision(resolution.revision) }
          : {}),
      };
  }
}

function graphicsPreviewRevision(revision: string): string {
  return `graphics-preview:${computeSourceFingerprint(revision)}`;
}

function rememberPreviewBundle(bundle: DocumentGraphicsPreviewBundle): void {
  previewBundles.set(bundle.cacheKey, bundle, documentGraphicsPreviewBundleBytes(bundle));
}

/** Conservative UTF-16 payload estimate, also used for worker registrations. */
export function documentGraphicsPreviewBundleBytes(bundle: DocumentGraphicsPreviewBundle): number {
  return 128 + bundle.cacheKey.length * 2 + bundle.entries.reduce((bytes, entry) => bytes +
    256 + entry.requestKey.length * 2 + (entry.resolution.status === "resolved" ? entry.resolution.dataBase64.length * 2 : 0), 0);
}

function pathCacheEntryBytes(key: string, entry: PathCacheEntry): number {
  return 512 + (key.length + entry.path.length + entry.signature.length +
    entry.watchedPaths.reduce((length, path) => length + path.length, 0) +
    (entry.resolution.status === "resolved" ? entry.resolution.dataBase64.length : 0)) * 2;
}

function includeGraphicsWatchCandidates(filename: string, baseDirectory: string | null, prefixes: readonly string[]): readonly string[] {
  const descriptor = includeGraphicsPathDescriptor(filename, baseDirectory, prefixes);
  return descriptor?.kind === "unsupported" ? [descriptor.path, ...descriptor.converted] : descriptor?.candidates ?? [];
}

/**
 * `\includegraphics` in a project file. Names that are macro parameters or
 * macros (`\includegraphics{#1}` in a theme's definitions) are left to the
 * renderer, which asks for the expanded name.
 */
function projectFileGraphicsCandidates(text: string): readonly ImageIncludeCandidate[] {
  const cached = projectFileGraphics.get(text);
  if (cached) return cached;
  const found = collectIncludeGraphicsCandidates(text).filter(include => !/[#\\]/u.test(include.filename));
  projectFileGraphics.set(text, found, text.length * 2 + 256);
  return found;
}

function collectIncludeGraphicsCandidates(source: string): ImageIncludeCandidate[] {
  return analyzeSimpleTexResources(source).graphics.map((resource) => ({
    filename: resource.filename,
    options: resource.options,
  }));
}

function includeGraphicsRequestKey(params: {
  readonly filename: string;
  readonly options: SimpleTexGraphicsOptions;
  readonly baseDirectory: string | null;
  readonly prefixes: readonly string[];
}): string {
  const normalizedFilename = params.filename.trim();
  const descriptor = includeGraphicsPathDescriptor(normalizedFilename, params.baseDirectory, params.prefixes);
  const needsOptions = descriptor?.kind === "extensionless" || (descriptor?.kind === "unsupported" && descriptor.converted.length > 0) ||
    (descriptor?.kind === "explicit" && extensionForPath(descriptor.candidates[0] ?? "") === ".pdf");
  return [
    params.baseDirectory ?? "",
    params.prefixes.join("\u0000"),
    normalizedFilename,
    needsOptions ? pdfPageCacheDiscriminator(params.options) : "",
  ].join("\n");
}

function pdfPageCacheDiscriminator(options: SimpleTexGraphicsOptions): string {
  const page = resolvePdfPageOption(options);
  return page.status === "ok"
    ? `page=${page.pageNumber}`
    : `invalid-page=${page.raw.trim()}`;
}

function resolvePdfPageOption(options: SimpleTexGraphicsOptions):
  | { readonly status: "ok"; readonly pageNumber: number }
  | { readonly status: "invalid"; readonly raw: string; readonly reason: string } {
  if (options.page?.status === "invalid") {
    return {
      status: "invalid",
      raw: options.page.raw,
      reason: options.page.reason,
    };
  }
  return {
    status: "ok",
    pageNumber: options.page?.status === "valid" ? options.page.pageNumber : 1,
  };
}

/**
 * graphics.sty's lookup (\Ginclude@graphics): the name as written, then
 * each \graphicspath prefix (`prefixes`, from graphicsSearchPrefixes, starts
 * with "" for the name as written and has each search-path folder's). A name without a recognised extension tries
 * \Gin@extensions in order, each across every prefix, so `plot.v2` finds
 * `plot.v2.pdf` and a `.pdf` wins over a `.png` of the same name.
 *
 * `.eps` comes last in \Gin@extensions (TeX Live's pdftex.def and luatex.def
 * load epstopdf-base). Its rule draws `name-eps-converted-to.pdf`, which
 * epstopdf writes next to the EPS file; without shell escape TeX uses an
 * existing one as it is. The preview cannot convert, so it draws that PDF
 * when the project has it, for `name` and `name.eps` alike. It does not
 * check that the EPS file is still there.
 */
function includeGraphicsPathDescriptor(
  filename: string,
  baseDirectory: string | null,
  prefixes: readonly string[] = [""]
):
  | { readonly kind: "explicit"; readonly candidates: readonly string[] }
  | { readonly kind: "extensionless"; readonly candidates: readonly string[] }
  | { readonly kind: "unsupported"; readonly path: string; readonly extension: string; readonly converted: readonly string[] }
  | null {
  const trimmed = filename.trim();
  if (!trimmed || isRemoteUrl(trimmed)) {
    return null;
  }
  const names = isAbsoluteLocalPath(trimmed) || isImportedGraphicPath(trimmed)
    ? [trimmed]
    : [...new Set(prefixes.map((prefix) => `${prefix}${trimmed}`))];
  const bases = [...new Set(names.flatMap((name) => {
    const path = resolveLocalImagePath(name, baseDirectory);
    return path ? [path] : [];
  }))];
  const path = bases[0];
  if (!path) {
    return null;
  }
  const extension = extensionForPath(path);
  if (extension && new Set<string>(SUPPORTED_EXTENSIONS).has(extension)) {
    return { kind: "explicit", candidates: bases };
  }
  if (extension && UNSUPPORTED_IMAGE_EXTENSIONS.has(extension)) {
    // epstopdf's rule is declared for `.eps` as written.
    const converted = path.endsWith(".eps") ? bases.map(base => `${base.slice(0, -".eps".length)}${EPS_CONVERTED_SUFFIX}`) : [];
    return { kind: "unsupported", path, extension, converted };
  }
  return {
    kind: "extensionless",
    candidates: [
      ...LOOKUP_EXTENSIONS.flatMap((lookupExtension) => bases.map((base) => `${base}${lookupExtension}`)),
      ...bases.map(base => `${base}${EPS_CONVERTED_SUFFIX}`),
    ],
  };
}

function documentDirectory(fileRef: DocumentFileRef | null | undefined): string | null {
  if (fileRef?.provider !== "desktop-fs" || typeof fileRef.path !== "string") {
    return null;
  }
  const normalized = fileRef.path.trim();
  if (!normalized) {
    return null;
  }
  const slashIndex = Math.max(normalized.lastIndexOf("/"), normalized.lastIndexOf("\\"));
  return slashIndex >= 0 ? normalized.slice(0, slashIndex) : null;
}

function resolveLocalImagePath(filename: string, baseDirectory: string | null): string | null {
  if (baseDirectory === null && isImportedGraphicPath(filename)) return filename;
  if (isAbsoluteLocalPath(filename)) {
    return normalizeLocalPath(filename);
  }
  if (!baseDirectory) {
    return null;
  }
  const separator = baseDirectory.includes("\\") && !baseDirectory.includes("/") ? "\\" : "/";
  return normalizeLocalPath(`${baseDirectory}${baseDirectory.endsWith("/") || baseDirectory.endsWith("\\") ? "" : separator}${filename}`);
}

function normalizeLocalPath(path: string): string {
  const usesBackslash = path.includes("\\") && !path.includes("/");
  const separator = usesBackslash ? "\\" : "/";
  const root = localPathRoot(path, separator);
  const rest = root ? path.slice(root.length) : path;
  const parts: string[] = [];
  for (const part of rest.split(/[\\/]+/)) {
    if (!part || part === ".") {
      continue;
    }
    if (part === "..") {
      if (parts.length > 0 && parts[parts.length - 1] !== "..") {
        parts.pop();
      } else if (!root) {
        parts.push(part);
      }
      continue;
    }
    parts.push(part);
  }
  return `${root}${parts.join(separator)}`;
}

function localPathRoot(path: string, separator: string): string {
  if (path.startsWith("\\\\")) {
    return "\\\\";
  }
  if (path.startsWith("/")) {
    return "/";
  }
  if (/^[A-Za-z]:[\\/]/.test(path)) {
    return `${path.slice(0, 2)}${separator}`;
  }
  return "";
}

function comparableLocalPath(path: string): string {
  return normalizeLocalPath(path).replaceAll("\\", "/");
}

function assetCacheKeyForCandidate(path: string, options: SimpleTexGraphicsOptions): string {
  const comparablePath = comparableLocalPath(path);
  return extensionForPath(path) === ".pdf"
    ? `${comparablePath}\npdf:${pdfPageCacheDiscriminator(options)}`
    : comparablePath;
}

function isAbsoluteLocalPath(path: string): boolean {
  return path.startsWith("/") || path.startsWith("\\\\") || /^[A-Za-z]:[\\/]/.test(path);
}

function isRemoteUrl(path: string): boolean {
  return /^[A-Za-z][A-Za-z0-9+.-]*:/.test(path) && !/^[A-Za-z]:[\\/]/.test(path);
}

function extensionForPath(path: string): string | null {
  const basename = path.split(/[\\/]/).pop() ?? path;
  const dotIndex = basename.lastIndexOf(".");
  if (dotIndex <= 0 || dotIndex === basename.length - 1) {
    return null;
  }
  return basename.slice(dotIndex).toLowerCase();
}

function rawAssetMimeTypeForPath(path: string): RawAssetMimeType | null {
  const extension = extensionForPath(path);
  if (extension === ".png") {
    return "image/png";
  }
  if (extension === ".jpg" || extension === ".jpeg") {
    return "image/jpeg";
  }
  if (extension === ".svg") {
    return "image/svg+xml";
  }
  if (extension === ".pdf") {
    return "application/pdf";
  }
  return null;
}

function naturalSizeForImage(
  bytes: Uint8Array,
  mimeType: ResolvedImageMimeType
): { readonly widthPt: number; readonly heightPt: number } | null {
  if (mimeType === "image/png") {
    return naturalPngSize(bytes);
  }
  if (mimeType === "image/jpeg") {
    return naturalJpegSize(bytes);
  }
  return naturalSvgSize(bytes);
}

function naturalPngSize(bytes: Uint8Array): { readonly widthPt: number; readonly heightPt: number } | null {
  if (
    bytes.length < 24 ||
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47
  ) {
    return null;
  }
  const width = readUint32BE(bytes, 16);
  const height = readUint32BE(bytes, 20);
  return positivePixelSizeToPt(width, height);
}

function naturalJpegSize(bytes: Uint8Array): { readonly widthPt: number; readonly heightPt: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return null;
  }
  let index = 2;
  while (index + 9 < bytes.length) {
    if (bytes[index] !== 0xff) {
      index += 1;
      continue;
    }
    while (bytes[index] === 0xff) {
      index += 1;
    }
    const marker = bytes[index];
    if (marker === undefined) break;
    index += 1;
    if (marker === 0xd9 || marker === 0xda) {
      break;
    }
    if (index + 2 > bytes.length) {
      break;
    }
    const length = readUint16BE(bytes, index);
    if (length < 2 || index + length > bytes.length) {
      break;
    }
    if (isJpegStartOfFrameMarker(marker) && length >= 7) {
      const height = readUint16BE(bytes, index + 3);
      const width = readUint16BE(bytes, index + 5);
      return positivePixelSizeToPt(width, height);
    }
    index += length;
  }
  return null;
}

function naturalSvgSize(bytes: Uint8Array): { readonly widthPt: number; readonly heightPt: number } | null {
  const text = decodeUtf8(bytes);
  const svgTag = text.match(/<svg\b[^>]*>/i)?.[0];
  if (!svgTag) {
    return null;
  }
  const width = parseSvgLength(attributeValue(svgTag, "width"));
  const height = parseSvgLength(attributeValue(svgTag, "height"));
  if (width !== null && height !== null && width > 0 && height > 0) {
    return { widthPt: width, heightPt: height };
  }
  const viewBox = attributeValue(svgTag, "viewBox");
  if (!viewBox) {
    return null;
  }
  const parts = viewBox
    .trim()
    .split(/[\s,]+/)
    .map((part) => Number(part))
    .filter((part) => Number.isFinite(part));
  const widthPart = parts[2];
  const heightPart = parts[3];
  if (parts.length !== 4 || widthPart === undefined || heightPart === undefined || widthPart <= 0 || heightPart <= 0) {
    return null;
  }
  return positivePixelSizeToPt(widthPart, heightPart);
}

function parseSvgLength(raw: string | null): number | null {
  if (!raw) {
    return null;
  }
  const match = raw.trim().match(/^([+-]?(?:\d+\.?\d*|\.\d+))(pt|bp|px|in|cm|mm|pc)?$/i);
  if (!match) {
    return null;
  }
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }
  const unit = (match[2] ?? "px").toLowerCase();
  switch (unit) {
    case "pt":
      return value;
    case "bp":
    case "px":
      return value * TEX_PT_PER_BP;
    case "in":
      return value * 72.27;
    case "cm":
      return (value * 72.27) / 2.54;
    case "mm":
      return (value * 72.27) / 25.4;
    case "pc":
      return value * 12;
    default:
      return null;
  }
}

function attributeValue(tag: string, name: string): string | null {
  const pattern = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const match = tag.match(pattern);
  return match?.[1] ?? match?.[2] ?? null;
}

function positivePixelSizeToPt(
  width: number,
  height: number
): { readonly widthPt: number; readonly heightPt: number } | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }
  return {
    widthPt: width * TEX_PT_PER_BP,
    heightPt: height * TEX_PT_PER_BP,
  };
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset, false);
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(offset, false);
}

function isJpegStartOfFrameMarker(marker: number): boolean {
  return (
    (marker >= 0xc0 && marker <= 0xc3) ||
    (marker >= 0xc5 && marker <= 0xc7) ||
    (marker >= 0xc9 && marker <= 0xcb) ||
    (marker >= 0xcd && marker <= 0xcf)
  );
}

function bytesFromBase64(base64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(base64, "base64"));
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== "undefined") {
    return new TextDecoder("utf-8").decode(bytes);
  }
  let text = "";
  for (const byte of bytes) {
    text += String.fromCharCode(byte);
  }
  return decodeURIComponent(escape(text));
}

function formatDimension(value: number): string {
  return Number(value.toFixed(6)).toString();
}
