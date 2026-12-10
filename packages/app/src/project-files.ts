import "./harfbuzz-loader";
import {
  LATEXMK_RC_FILE_NAMES, beamerDocumentLoadsLocalPackages, beamerFontFileRequests, beamerInputFileRequests, beamerPackageFileRequests, beamerThemeFileName,
  buildRuntimeTexFont, collectBeamerProjectFiles, createBeamerProjectFiles, latexmkTexInputs, loadRuntimeHarfBuzz, mayReadPgfplotsTableFiles, pgfplotsTableFileNames, registerRuntimeTexFont,
  registerRuntimeTexFontTransfer, scanBeamerDocument, texSearchFolders,
  type BeamerProjectFiles, type RuntimeTexFontData, type RuntimeTexFontTransfer,
} from "@tikz-editor/core/beamer";
import { runtimeTexFontFileId } from "@tikz-editor/core/text/tex/fonts/runtime-registry";
import { loadTexGlyphOutlines } from "@tikz-editor/core/text/tex/fonts/glyph-outlines";
import { computeSourceFingerprint } from "@tikz-editor/core/utils/source-fingerprint";
import type { LocalAssetReadResult } from "./platform/types";

/**
 * The project's text files a Beamer document loads from its folder, such as
 * local theme files, read before rendering as images are. Reads are cached
 * per path until the file watcher reports a change.
 */
export type PreparedProjectFiles = {
  readonly files: BeamerProjectFiles | undefined;
  /** File name and text, for worker transport. */
  readonly entries: readonly (readonly [string, string])[];
  /** Runtime fonts by registered id, for worker transport (metrics and file; workers draw outlines on demand), and fontspec file names to ids. */
  readonly fonts: readonly (readonly [string, RuntimeTexFontTransfer])[];
  /** fontspec requests (`projectFontNameKey`) to registered font ids. */
  readonly fontNames: readonly (readonly [string, string])[];
  /** Every path this preparation read or looked for, found or not, for the file watcher. */
  readonly dependencies: readonly string[];
};

const textCache = new Map<string, string | null>();
// Built fonts by path, kept while the file's revision is unchanged. Ids name
// the path and revision (runtimeTexFontFileId), so two documents' files of
// the same name, or two revisions of one file, never share registered metrics.
/** Where a font request was found (or that it was not), by the paths tried. */
const fontLookups = new Map<string, { readonly tried: readonly string[]; readonly found: { readonly path: string; readonly cacheKey: string } | null }>();
const fontCache = new Map<string, { readonly revision: string; readonly id: `otf:${string}`; readonly data: RuntimeTexFontData }>();
const THEME_USE = /\\use(?:color|font|inner|outer)?theme(?![A-Za-z@])/u;
const INPUT_USE = /\\(?:input|include)\s*\{/u;
const FONTSPEC = /\\(?:setmainfont|setsansfont|setmonofont|newfontfamily|renewfontfamily|setfontfamily)(?![A-Za-z@])/u;
const NONE: PreparedProjectFiles = { files: undefined, entries: [], fonts: [], fontNames: [], dependencies: [] };

/** Whether a document may load project files at all; callers skip the asynchronous step otherwise. */
export function documentUsesProjectFiles(source: string): boolean {
  return THEME_USE.test(source) || FONTSPEC.test(source) || INPUT_USE.test(source) || beamerDocumentLoadsLocalPackages(source) || mayReadPgfplotsTableFiles(source);
}

export const NO_PROJECT_FILES = NONE;

/** The document folder's search path: folder prefixes ("" is the folder itself) in TeX's order, and the rc files looked for. */
export type TexSearchPath = { readonly prefixes: readonly string[]; readonly dependencies: readonly string[] };

export const DOCUMENT_FOLDER_ONLY: TexSearchPath = { prefixes: [""], dependencies: [] };

// Expanded `dir//` folders by rc file path and text; the listing is not watched.
const searchPathCache = new Map<string, readonly string[]>();

/**
 * The folders TeX searches for the document's files when it is built with
 * latexmk (which Overleaf runs): TEXINPUTS from the `.latexmkrc` or
 * `latexmkrc` in the document's folder. kpathsea's `dir//` searches the
 * folder's subfolders too, as deep as `listDirectories` lists them.
 */
export async function prepareTexSearchPath(params: {
  readonly resolvePath: (name: string) => string | null;
  readonly readLocalAsset: ((path: string) => Promise<LocalAssetReadResult>) | undefined;
  readonly listDirectories?: ((directory: string) => Promise<readonly string[]>) | undefined;
}): Promise<TexSearchPath> {
  const { readLocalAsset } = params;
  if (!readLocalAsset) return DOCUMENT_FOLDER_ONLY;
  const dependencies: string[] = [];
  let rc: { path: string; text: string } | null = null;
  for (const name of LATEXMK_RC_FILE_NAMES) {
    const path = params.resolvePath(name);
    if (path === null) continue;
    dependencies.push(path);
    const text = await readCachedText(path, readLocalAsset);
    if (text !== null) { rc = { path, text }; break; }
  }
  const components = rc ? latexmkTexInputs(rc.text) : null;
  if (!rc || !components) return { prefixes: [""], dependencies };
  const key = `${rc.path}\u0000${rc.text}`;
  const cached = searchPathCache.get(key);
  if (cached) return { prefixes: cached, dependencies };
  const prefixes: string[] = [];
  for (const folder of texSearchFolders(components)) {
    prefixes.push(folder.path);
    if (!folder.recursive || !params.listDirectories) continue;
    const directory = params.resolvePath(folder.path === "" ? "." : folder.path);
    if (directory === null) continue;
    const below = await params.listDirectories(directory).catch(() => []);
    prefixes.push(...[...below].sort().map(sub => `${folder.path}${sub.replace(/[\\/]+$/u, "")}/`));
  }
  const unique = [...new Set(prefixes)];
  searchPathCache.set(key, unique);
  return { prefixes: unique, dependencies };
}

async function readCachedText(path: string, readLocalAsset: (path: string) => Promise<LocalAssetReadResult>): Promise<string | null> {
  if (textCache.has(path)) return textCache.get(path) ?? null;
  const result = await readLocalAsset(path);
  const text = result.status === "ok" ? decodeUtf8Base64(result.bytesBase64) : null;
  textCache.set(path, text);
  return text;
}

/** Names kpathsea does not search along the path: absolute ones and those starting with `./` or `../`. */
function searchesPath(name: string): boolean {
  return !/^(?:\/|[A-Za-z]:[\\/]|\.\.?[\\/])/u.test(name);
}

/** The file names to try for a TeX name, in the search path's order. */
function searchCandidates(name: string, prefixes: readonly string[]): string[] {
  return searchesPath(name) ? prefixes.map(prefix => `${prefix}${name}`) : [name];
}

export async function prepareBeamerProjectFiles(params: {
  readonly source: string;
  readonly resolvePath: (name: string) => string | null;
  readonly readLocalAsset: ((path: string) => Promise<LocalAssetReadResult>) | undefined;
  readonly findFont?: ((
    names: readonly string[],
    byFileName: boolean,
    query?: { readonly family?: string; readonly style?: "upright" | "italic" | "bold" | "boldItalic" }
  ) => Promise<string | null>) | undefined;
  /** Folder prefixes TeX searches, from `prepareTexSearchPath`; the document's folder alone by default. */
  readonly searchPrefixes?: readonly string[];
}): Promise<PreparedProjectFiles> {
  const { readLocalAsset } = params;
  if (!readLocalAsset || !documentUsesProjectFiles(params.source)) return NONE;
  const dependencies = new Set<string>();
  const prefixes = params.searchPrefixes ?? [""];
  const read = async (name: string): Promise<string | null> => {
    for (const candidate of searchCandidates(name, prefixes)) {
      const path = params.resolvePath(candidate);
      if (path === null) continue;
      dependencies.add(path);
      const text = await readCachedText(path, readLocalAsset);
      if (text !== null) return text;
    }
    return null;
  };
  const collected = THEME_USE.test(params.source) || INPUT_USE.test(params.source) || beamerDocumentLoadsLocalPackages(params.source) || mayReadPgfplotsTableFiles(params.source)
    ? await collectBeamerProjectFiles(params.source, read) : new Map<string, string>();
  const entries = [...collected].sort(([left], [right]) => left.localeCompare(right));
  const fonts = await loadProjectFonts(params, collected, readLocalAsset, dependencies);
  if (collected.size === 0 && fonts.names.size === 0) return dependencies.size === 0 ? NONE : { ...NONE, dependencies: [...dependencies] };
  const fontNames = [...fonts.names].sort(([left], [right]) => left.localeCompare(right));
  const key = beamerProjectFilesCacheKey([...entries, ...fontNames.map(([name, id]) => [name, `${id}@${fonts.revisions.get(id) ?? ""}`] as const)]);
  return {
    files: { ...createBeamerProjectFiles(collected, key), fontId: (name: string, path?: string) => fonts.names.get(projectFontNameKey(name, path)) ?? null },
    entries,
    fonts: [...fonts.data].map(([id, data]) => [id, { font: data.font, bytes: data.bytes, ...(data.faceIndex !== undefined ? { faceIndex: data.faceIndex } : {}) }] as const),
    fontNames,
    dependencies: [...dependencies],
  };
}

/** A fontspec face request: the file name, under the `Path=` it was asked for in. */
function projectFontNameKey(name: string, path: string | undefined): string {
  return path ? `${path}\u0000${name}` : name;
}

/**
 * fontspec faces: from the document's folder (and `Path=`) first, then where
 * the platform finds them (desktop: system fonts or TeX Live, in luaotfload's
 * order). Each font is built once per file revision and registered.
 */
async function loadProjectFonts(
  params: Parameters<typeof prepareBeamerProjectFiles>[0],
  themeFiles: ReadonlyMap<string, string>,
  readLocalAsset: (path: string) => Promise<LocalAssetReadResult>,
  dependencies: Set<string>
): Promise<{ names: Map<string, `otf:${string}`>; data: Map<string, RuntimeTexFontData>; revisions: Map<string, string> }> {
  const names = new Map<string, `otf:${string}`>();
  const data = new Map<string, RuntimeTexFontData>();
  const revisions = new Map<string, string>();
  const requests = FONTSPEC.test(params.source) || [...themeFiles.values()].some(text => FONTSPEC.test(text))
    ? beamerFontFileRequests(params.source, themeFiles) : [];
  for (const request of requests) {
    const key = (name: string) => projectFontNameKey(name, request.path);
    if (request.names.some(name => names.has(key(name)))) continue;
    const candidates = request.names.flatMap(name => {
      const path = request.path && /^(?:\/|[A-Za-z]:[\\/])/u.test(request.path)
        ? `${request.path.replace(/[\\/]?$/u, "/")}${name}`
        : params.resolvePath(`${request.path ?? ""}${name}`);
      return path === null ? [] : [{ name, path }];
    });
    // A face added to the folder later takes precedence; watch for it.
    for (const candidate of candidates) dependencies.add(candidate.path);
    const lookupKey = JSON.stringify([candidates, request.names, request.byFileName, request.family ?? null, request.style ?? null, params.findFont != null]);
    let lookup = fontLookups.get(lookupKey);
    let entry = lookup?.found ? fontCache.get(lookup.found.cacheKey) : undefined;
    if (!lookup || (lookup.found && !entry)) {
      // Read once: each read sends the whole font over the platform bridge.
      // A watched change to any path tried drops the lookup (invalidateProjectFilePath).
      let found: { name: string; faceIndex: number; read: Extract<LocalAssetReadResult, { status: "ok" }> } | null = null;
      for (const candidate of candidates) {
        const result = await readLocalAsset(candidate.path);
        if (result.status === "ok") { found = { name: candidate.name, faceIndex: 0, read: result }; break; }
      }
      if (!found && params.findFont) {
        const query = request.family ? { family: request.family, ...(request.style ? { style: request.style } : {}) } : undefined;
        const resolved = await params.findFont(request.names, request.byFileName, query);
        const parsed = resolved ? splitFontFacePath(resolved) : null;
        const result = parsed ? await readLocalAsset(parsed.path) : null;
        const name = parsed?.path.split(/[\\/]/u).at(-1);
        if (result?.status === "ok" && name && parsed) found = { name, faceIndex: parsed.faceIndex, read: result };
      }
      const cacheKey = found ? (found.faceIndex > 0 ? `${found.read.path}#${found.faceIndex}` : found.read.path) : "";
      lookup = { tried: candidates.map(candidate => candidate.path), found: found ? { path: found.read.path, cacheKey } : null };
      fontLookups.set(lookupKey, lookup);
      if (found) {
        const cached = fontCache.get(cacheKey);
        entry = cached?.revision === found.read.revision ? cached : undefined;
        if (!entry) {
          const hb = await loadRuntimeHarfBuzz();
          const font = buildRuntimeTexFont(hb, decodeBase64(found.read.bytesBase64), found.name, found.faceIndex);
          entry = { revision: found.read.revision, id: runtimeTexFontFileId(found.name, cacheKey, found.read.revision), data: font };
          fontCache.set(cacheKey, entry);
        }
      }
    }
    if (!lookup.found || !entry) continue;
    dependencies.add(lookup.found.path);
    registerRuntimeTexFont(entry.id, entry.data);
    data.set(entry.id, entry.data);
    revisions.set(entry.id, entry.revision);
    for (const name of request.names) if (!names.has(key(name))) names.set(key(name), entry.id);
  }
  return { names, data, revisions };
}

export function beamerProjectFilesCacheKey(entries: readonly (readonly [string, string])[]): string {
  return `project-files:${computeSourceFingerprint(JSON.stringify(entries))}`;
}

/**
 * Files the document names directly. What those files load in turn (nested
 * themes, `\input` files, fonts) is known once they are read, from the
 * preparation's `dependencies`.
 */
export function beamerProjectFileWatchPaths(source: string, resolvePath: (name: string) => string | null, searchPrefixes: readonly string[] = [""]): string[] {
  if (!documentUsesProjectFiles(source)) return [];
  const names = scanBeamerDocument(source).preamble.themes.flatMap(use => use.name.value.split(",")
    .map(name => name.trim()).filter(name => /^[A-Za-z0-9_-]+$/u.test(name))
    .map(name => beamerThemeFileName(use.kind, name)));
  names.push(...beamerInputFileRequests(source).flat(), ...pgfplotsTableFileNames(source));
  if (beamerDocumentLoadsLocalPackages(source)) {
    const end = source.search(/\\begin\s*\{document\}/u);
    names.push(...beamerPackageFileRequests(end < 0 ? source : source.slice(0, end)).flat());
  }
  return [...new Set([...new Set(names)].flatMap(name => searchCandidates(name, searchPrefixes).flatMap(candidate => resolvePath(candidate) ?? [])))];
}

export function invalidateProjectFilePath(path: string): void {
  textCache.delete(path);
  fontCache.delete(path);
  for (const key of fontCache.keys()) if (key.startsWith(`${path}#`)) fontCache.delete(key);
  for (const [key, lookup] of fontLookups) if (lookup.found?.path === path || lookup.tried.includes(path)) fontLookups.delete(key);
}

/** Splits `path#faceIndex` (from a `.ttc` collection lookup) into path and face index. */
function splitFontFacePath(resolved: string): { readonly path: string; readonly faceIndex: number } {
  const match = /^(.*)#(\d+)$/u.exec(resolved);
  return match ? { path: match[1] ?? resolved, faceIndex: Number(match[2]) } : { path: resolved, faceIndex: 0 };
}

function decodeBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function decodeUtf8Base64(base64: string): string {
  return new TextDecoder().decode(decodeBase64(base64));
}

/**
 * Project files and runtime fonts carried in a worker's graphics bundle. The
 * fonts are registered in the worker, which builds no metrics itself and
 * draws outlines from the font files only for the glyphs it paints.
 */
export function beamerProjectFilesFromBundle(bundle: {
  readonly cacheKey: string;
  readonly projectFiles?: readonly (readonly [string, string])[];
  readonly runtimeFonts?: readonly (readonly [string, RuntimeTexFontTransfer])[];
  readonly projectFontNames?: readonly (readonly [string, string])[];
} | null | undefined): BeamerProjectFiles | undefined {
  if (!bundle?.projectFiles?.length && !bundle?.runtimeFonts?.length) return undefined;
  for (const [id, transfer] of bundle.runtimeFonts ?? []) registerRuntimeTexFontTransfer(id, transfer);
  // Start drawing outlines (harfbuzz loads first) while the render waits in the queue.
  void loadTexGlyphOutlines((bundle.runtimeFonts ?? []).map(([id]) => id));
  const fontNames = new Map(bundle.projectFontNames ?? []);
  return {
    ...createBeamerProjectFiles(new Map(bundle.projectFiles ?? []), bundle.cacheKey),
    fontId: (name: string, path?: string) => {
      const id = fontNames.get(projectFontNameKey(name, path));
      return id !== undefined && isRuntimeFontId(id) ? id : null;
    },
  };
}

function isRuntimeFontId(id: string): id is `otf:${string}` {
  return id.startsWith("otf:");
}
