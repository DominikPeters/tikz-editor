import { pgfplotsTableFileNames } from "../pgfplots/table-files.js";
import { beamerInputFileCandidates, beamerPackageFileName, findBeamerInputUses, findBeamerPackageUses } from "./input-files.js";
import { applyBeamerModes } from "./modes.js";
import { scanBeamerDocument } from "./scan.js";
import { beamerFontspecFileRequests, scanBeamerFontspecDeclarations, type BeamerFontFileRequest } from "./theme/fontspec.js";
import type { BeamerDocumentModel, BeamerThemeKind } from "./types.js";

/**
 * Text files of the document's project that TeX would find next to it: local
 * theme files (`beamerthemegemini.sty`) and, later, packages and inputs.
 * Names are TeX file names; the host resolves them against the document's
 * folder. `cacheKey` changes whenever any file's contents change.
 */
export type BeamerProjectFiles = {
  readonly cacheKey: string;
  readText(name: string): string | null;
  /** The registered runtime font (runtime-registry.ts) for a font file name under fontspec's `Path=`, if the host loaded it. */
  fontId?(name: string, path?: string): `otf:${string}` | null;
};

const THEME_FILE_PREFIX: Readonly<Record<BeamerThemeKind, string>> = {
  "theme": "beamertheme",
  "color-theme": "beamercolortheme",
  "font-theme": "beamerfonttheme",
  "inner-theme": "beamerinnertheme",
  "outer-theme": "beameroutertheme",
};

/** The file `\usetheme{name}` and its siblings load. */
export function beamerThemeFileName(kind: BeamerThemeKind, name: string): string {
  return `${THEME_FILE_PREFIX[kind]}${name.trim()}.sty`;
}

const filesByDocument = new WeakMap<BeamerDocumentModel, BeamerProjectFiles>();

/** Attach project files to a scanned document; theme resolution reads them. */
export function withBeamerProjectFiles(document: BeamerDocumentModel, files: BeamerProjectFiles | undefined): BeamerDocumentModel {
  if (!files) return document;
  const attached = { ...document };
  filesByDocument.set(attached, files);
  return attached;
}

export function beamerProjectFiles(document: BeamerDocumentModel): BeamerProjectFiles | undefined {
  return filesByDocument.get(document);
}

/**
 * A theme file as a document whose preamble is the file's text, so the
 * preamble scanners (colors, fonts, theme uses) run on it unchanged. What
 * `\mode` skips in presentation mode is blanked, and a kept braced
 * `\mode<...>{...}` body is at top level, as TeX sees it (modes.ts). Offsets
 * in the result are those of `text` plus `offset`.
 */
export function scanBeamerThemeFileDocument(text: string): { document: BeamerDocumentModel; offset: number } {
  const prefix = "\\documentclass{beamer}\n";
  const source = `${prefix}${applyBeamerModes(text)}\n\\begin{document}\n\\end{document}\n`;
  return { document: scanBeamerDocument(source), offset: prefix.length };
}

const PROJECT_FILE_SEARCH_DEPTH = 4;

/**
 * Read the project files a document needs, following theme files that load
 * further themes, `\input`/`\include` files, which TeX finds with a `.tex`
 * extension by default, and local packages (`\usepackage{name}` reads
 * `name.sty`). `read` returns null for a file the project does not have (a
 * stock theme or package, for instance); names are relative to the
 * document's folder, as TeX reads them. Packages are looked for in Beamer
 * documents only.
 */
export async function collectBeamerProjectFiles(
  source: string,
  read: (name: string) => Promise<string | null>
): Promise<ReadonlyMap<string, string>> {
  const files = new Map<string, string>();
  const tried = new Set<string>();
  const packages = BEAMER_CLASS.test(source);
  const preambleEnd = source.search(/\\begin\s*\{document\}/u);
  const preamble = preambleEnd < 0 ? source : source.slice(0, preambleEnd);
  // pgfplots table files are data: read, never scanned for further files.
  const tables = new Set(pgfplotsTableFileNames(source));
  let pending: string[][] = [
    ...beamerThemeFileRequests(scanBeamerDocument(source)).map(name => [name]),
    ...beamerInputFileRequests(source),
    ...[...tables].map(name => [name]),
    ...(packages ? beamerPackageFileRequests(preamble) : []),
  ];
  for (let depth = 0; depth < PROJECT_FILE_SEARCH_DEPTH && pending.length > 0; depth += 1) {
    const next: string[][] = [];
    for (const alternatives of pending) {
      for (const name of alternatives) {
        if (tried.has(name)) { if (files.has(name)) break; continue; }
        tried.add(name);
        const text = await read(name);
        if (text === null) continue;
        files.set(name, text);
        if (tables.has(name)) break;
        for (const table of pgfplotsTableFileNames(text)) {
          if (!tables.has(table)) { tables.add(table); next.push([table]); }
        }
        if (/\\use(?:color|font|inner|outer)?theme(?![A-Za-z@])/u.test(text)) {
          next.push(...beamerThemeFileRequests(scanBeamerThemeFileDocument(text).document).map(theme => [theme]));
        }
        next.push(...beamerInputFileRequests(text));
        if (packages) next.push(...beamerPackageFileRequests(text));
        break;
      }
    }
    pending = next;
  }
  return files;
}

const BEAMER_CLASS = /\\documentclass\s*(?:\[[^\]]*\]\s*)?\{\s*[A-Za-z]*beamer\s*\}/u;

/** Whether `\usepackage` names in the source are looked up as project files. */
export function beamerDocumentLoadsLocalPackages(source: string): boolean {
  return BEAMER_CLASS.test(source) && /\\(?:usepackage|RequirePackage)(?![A-Za-z@])/u.test(source);
}

/** Each package the text loads, as the file name TeX reads (`name.sty`). */
export function beamerPackageFileRequests(text: string): string[][] {
  return findBeamerPackageUses(text).flatMap(use => use.names.map(name => [beamerPackageFileName(name)]));
}

/** Each `\input`/`\include` in the text, as the file names TeX would try, in order. */
export function beamerInputFileRequests(text: string): string[][] {
  return findBeamerInputUses(text).map(use => beamerInputFileCandidates(use.name)).filter(candidates => candidates.length > 0);
}

function beamerThemeFileRequests(document: BeamerDocumentModel): string[] {
  return document.preamble.themes.flatMap(use => use.name.value.split(",")
    .map(name => name.trim())
    .filter(name => /^[A-Za-z0-9_-]+$/u.test(name))
    .map(name => beamerThemeFileName(use.kind, name)));
}

export function createBeamerProjectFiles(files: ReadonlyMap<string, string>, cacheKey: string): BeamerProjectFiles {
  return { cacheKey, readText: name => files.get(name) ?? null };
}

/**
 * Font file names the document's fontspec declarations (in its preamble and
 * in the given theme files) may load, each with fontspec's `Path=` folder.
 * The host loads what it finds and answers `fontId` for those names.
 */
export function beamerFontFileRequests(source: string, themeFiles: ReadonlyMap<string, string> = new Map()): BeamerFontFileRequest[] {
  const documents = [scanBeamerDocument(source), ...[...themeFiles.values()].map(text => scanBeamerThemeFileDocument(text).document)];
  return documents.flatMap(document => beamerFontspecFileRequests(scanBeamerFontspecDeclarations(document)));
}

/** The rc files latexmk reads from the folder it runs in: the first that exists. */
export const LATEXMK_RC_FILE_NAMES = [".latexmkrc", "latexmkrc"] as const;

/** A folder of a TeX search path: relative to the document's folder ("" is that folder) or absolute; `recursive` for kpathsea's `dir//`. */
export type TexSearchFolder = { readonly path: string; readonly recursive: boolean };

/**
 * TEXINPUTS as a latexmk rc file sets it (`$ENV{'TEXINPUTS'} = './themes//:'
 * . ($ENV{'TEXINPUTS'} || '');` or `ensure_path('TEXINPUTS', './themes//')`),
 * starting from an unset variable, or null when no statement sets it in a
 * form read here: string literals, the variable itself and their
 * concatenation. Other statements are Perl this does not run, and are
 * ignored. The result is the kpathsea path's components, in order; an
 * empty one stands for the default path.
 */
export function latexmkTexInputs(text: string): string[] | null {
  let value: string | null = null;
  let set = false;
  for (const statement of perlStatements(text)) {
    const assignment = /^\$ENV\s*\{\s*(?:'TEXINPUTS'|"TEXINPUTS"|TEXINPUTS)\s*\}\s*(\.?=)\s*([\s\S]*)$/u.exec(statement);
    if (assignment) {
      const expression = perlStringExpression(assignment[2] ?? "", value);
      if (expression === null) continue;
      value = assignment[1] === ".=" ? `${value ?? ""}${expression}` : expression;
      set = true;
      continue;
    }
    const ensure = /^ensure_path\s*\(([\s\S]*)\)$/u.exec(statement);
    if (!ensure) continue;
    const args = perlStringList(ensure[1] ?? "");
    if (args?.[0] !== "TEXINPUTS") continue;
    // latexmk's ensure_path: each missing value is prepended in turn; an
    // unset variable becomes "value:", ending in the default path.
    for (const dir of args.slice(1)) {
      if (dir === "" || (value ?? "").split(":").includes(dir)) continue;
      value = value === null ? `${dir}:` : `${dir}:${value}`;
    }
    set = true;
  }
  if (!set || value === null) return null;
  return value.split(!value.includes(":") && value.includes(";") ? ";" : ":");
}

/**
 * The folders a kpathsea path searches for project files, in order. The
 * default path's place (an empty component) is the document's folder,
 * which TeX Live's default TEXINPUTS searches first; a path without one is
 * still followed by it. Components with variables, `~` or braces are not
 * expanded and are skipped.
 */
export function texSearchFolders(components: readonly string[] | null): TexSearchFolder[] {
  if (!components) return [{ path: "", recursive: false }];
  const folders: TexSearchFolder[] = [];
  const add = (folder: TexSearchFolder) => {
    if (!folders.some(existing => existing.path === folder.path && existing.recursive === folder.recursive)) folders.push(folder);
  };
  let hasDefault = false;
  for (const raw of components) {
    const component = raw.trim().replace(/^!!/u, "");
    if (component === "") { hasDefault = true; add({ path: "", recursive: false }); continue; }
    if (/[$~{}]/u.test(component)) continue;
    const recursive = /\/\/+$/u.test(component);
    let path = component.replace(/\/+$/u, "").replace(/^(?:\.\/)+/u, "");
    if (path === ".") path = "";
    add({ path: path === "" ? "" : `${path}/`, recursive });
  }
  if (!hasDefault) add({ path: "", recursive: false });
  return folders;
}

/** Statements of a Perl file, without comments; quoted text is kept whole. */
function perlStatements(text: string): string[] {
  const statements: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? "";
    if (quote) {
      current += char;
      if (char === "\\") { current += text[index + 1] ?? ""; index += 1; continue; }
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === "\"") { quote = char; current += char; continue; }
    if (char === "#") { const end = text.indexOf("\n", index); index = end < 0 ? text.length : end - 1; continue; }
    if (char === ";") { statements.push(current.trim()); current = ""; continue; }
    current += char;
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}

const ENV_TEXINPUTS = String.raw`\$ENV\s*\{\s*(?:'TEXINPUTS'|"TEXINPUTS"|TEXINPUTS)\s*\}`;

/** `'a' . $ENV{'TEXINPUTS'} . "b"`, with `($ENV{'TEXINPUTS'} || '')` for the variable; null for anything else. */
function perlStringExpression(expression: string, current: string | null): string | null {
  let rest = expression.trim();
  let result = "";
  for (;;) {
    const literal = perlStringLiteral(rest);
    if (literal) { result += literal.value; rest = literal.rest; }
    else {
      const variable = new RegExp(String.raw`^(?:${ENV_TEXINPUTS}|\(\s*${ENV_TEXINPUTS}\s*(?:\|\||\/\/)\s*(?:''|"")\s*\))`, "u").exec(rest);
      if (!variable) return null;
      result += current ?? "";
      rest = rest.slice(variable[0].length).trim();
    }
    if (rest === "") return result;
    if (!rest.startsWith(".")) return null;
    rest = rest.slice(1).trim();
  }
}

function perlStringList(text: string): string[] | null {
  const values: string[] = [];
  let rest = text.trim();
  while (rest !== "") {
    const literal = perlStringLiteral(rest);
    if (!literal) return null;
    values.push(literal.value);
    rest = literal.rest.replace(/^,\s*/u, "");
    if (rest === literal.rest && rest !== "") return null;
  }
  return values;
}

/** A single-quoted string, or a double-quoted one without interpolation or escapes other than `\\` and `\"`. */
function perlStringLiteral(text: string): { value: string; rest: string } | null {
  const quote = text[0];
  if (quote !== "'" && quote !== "\"") return null;
  let value = "";
  for (let index = 1; index < text.length; index += 1) {
    const char = text[index] ?? "";
    if (char === "\\") {
      const next = text[index + 1] ?? "";
      if (next === "\\" || next === quote) { value += next; index += 1; continue; }
      if (quote === "\"") return null;
      value += char;
      continue;
    }
    if (char === quote) return { value, rest: text.slice(index + 1).trim() };
    if (quote === "\"" && (char === "$" || char === "@")) return null;
    value += char;
  }
  return null;
}
