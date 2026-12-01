import type { Span } from "../ast/types.js";
import type { Diagnostic } from "../diagnostics/types.js";
import { readTexBalancedDelimited, readTexControlSequence, skipTexComment, skipTexWhitespaceAndComments } from "../parser/tex-lexical.js";
import { loadTexLanguageHyphenation } from "./knuth-plass/languages/registry.js";
import { texLength, type TexLength } from "./tex/coordinates.js";
import { computerModernTexMetricProvider } from "./tex/fonts/computer-modern.js";
import { encodedTexFontFace, loadEncodedTexFontFamily, type EncodedTexFontId } from "./tex/fonts/encoded-fonts.js";
import {
  mayLoadTexFontPackage,
  texEngineMagicComment,
  texPreambleEngine,
  texPreambleFontPackages,
  texPreambleLanguageSetup,
  type TexEngineName,
  type TexPackageLoad,
  type TexPreambleFontPackages,
  type TexPreambleLanguageSetup,
} from "./tex/fonts/preamble-fonts.js";
import {
  texFileFontFaceFont,
  texFileFontFilesMissingMessage,
  texFileFontMainFaces,
  texFileFontPackageOfRole,
  texFileFontUnavailableMessage,
  type TexFileFontRole,
  type TexFileFontShape,
} from "./tex/fonts/tex-file-faces.js";
import { loadTexFileFonts, texFileFontFailure, texFileFontsAvailable, type TexFileFontId } from "./tex/fonts/tex-file-fonts.js";
import { luaLatexDefaultTextFontProfile, type TexTextFontProfile } from "./tex/fonts/text-profile.js";
import type { ResolvedTexFont } from "./tex/fonts/types.js";
import type { SimpleTexFontState } from "./tex/ir.js";

/**
 * The text fonts of a TikZ document (a standalone or article document whose
 * body is TikZ), from its preamble, as pdfLaTeX sets node text: the font
 * packages whose faces are read from the TeX installation (times, helvet,
 * courier, newtxtext, mathptmx's and txfonts' text families, inconsolata),
 * T1 and T2A text in the vendored EC and LH faces, and babel's Russian.
 * Node text inherits them as TeX's does; a node's own family (\rmfamily,
 * \sffamily, \ttfamily) is resolved through them. Under LuaLaTeX and
 * XeLaTeX these packages name families TU has no faces of, and the
 * document keeps Latin Modern. Math fonts are not changed (mathptmx's,
 * txfonts' and newtxmath's math families are not implemented).
 */
export interface TikzDocumentFonts {
  /** The same for documents whose preambles select the same fonts. */
  readonly key: string;
  readonly engine: TexEngineName;
  readonly packages: TexPreambleFontPackages | null;
  readonly language: TexPreambleLanguageSetup;
  /** The family \familydefault names: \rmdefault unless the preamble redefines it (`\renewcommand{\familydefault}{\sfdefault}`). */
  readonly familyDefault: TexFileFontRole;
  readonly textFontProfile: TexTextFontProfile;
  /** Loads the faces text is mostly set in (and the language's patterns) before a render lays nodes out. */
  readonly preload: () => Promise<void>;
  /** The package faces text has asked for, with the family each is of, for reporting the ones the installation lacks. */
  readonly requestedFaces: ReadonlyMap<TexFileFontId, TexFileFontRole>;
}

interface TexPreambleScan {
  readonly preamble: string;
  readonly documentClass: string | null;
  readonly loads: readonly TexPackageLoad[];
  readonly directlua: boolean;
  readonly familyDefault: TexFileFontRole;
}

const BEGIN_DOCUMENT = "\\begin{document}";

/**
 * The preamble of a LaTeX document: everything before its \begin{document}
 * (none for a bare picture), its class, and its literal \usepackage and
 * \RequirePackage lines, one load per package name, and a literal
 * \renewcommand of \familydefault to \sfdefault or \ttdefault. Comments are
 * skipped; loads through macros or input files are not followed.
 */
function scanTexPreamble(source: string): TexPreambleScan | null {
  let documentClass: string | null = null;
  const loads: TexPackageLoad[] = [];
  let directlua = false;
  let familyDefault: TexFileFontRole = "rm";
  let cursor = 0;
  while (cursor < source.length) {
    const char = source.charAt(cursor);
    if (char === "%") {
      cursor = skipTexComment(source, cursor);
      continue;
    }
    if (char !== "\\") {
      cursor += 1;
      continue;
    }
    const command = readTexControlSequence(source, cursor);
    if (!command) break;
    cursor = command.to;
    if (command.raw === "\\begin" && source.startsWith("{document}", skipTexWhitespaceAndComments(source, cursor))) {
      return { preamble: source.slice(0, command.from), documentClass, loads, directlua, familyDefault };
    }
    if (command.raw === "\\directlua") directlua = true;
    if (command.raw === "\\renewcommand") {
      const family = /^\*?\s*(?:\{\s*\\familydefault\s*\}|\\familydefault)\s*\{\s*\\(rm|sf|tt)default\s*\}/u.exec(source.slice(cursor, cursor + 64))?.[1];
      if (family === "rm" || family === "sf" || family === "tt") familyDefault = family;
      continue;
    }
    if (command.raw !== "\\usepackage" && command.raw !== "\\RequirePackage" && command.raw !== "\\documentclass") continue;
    let next = skipTexWhitespaceAndComments(source, cursor);
    const optional = readTexBalancedDelimited(source, next, "[", "]");
    if (optional) next = skipTexWhitespaceAndComments(source, optional.to);
    const required = readTexBalancedDelimited(source, next, "{", "}");
    if (!required) continue;
    cursor = required.to;
    const list = (span: Span) => source.slice(span.from + 1, span.to - 1).replace(/%[^\n]*/gu, "").split(",").map(part => part.trim()).filter(Boolean);
    if (command.raw === "\\documentclass") {
      documentClass ??= list(required)[0] ?? null;
      continue;
    }
    const options = optional ? list(optional) : [];
    const span = { from: command.from, to: required.to };
    for (const name of list(required)) loads.push({ name, options, span });
  }
  return null;
}

/** The fonts of documents by preamble (recent ones), and the fonts objects by what they select, so equal setups share profiles and text engines. */
const byPreamble = new Map<string, TikzDocumentFonts | null>();
const byKey = new Map<string, TikzDocumentFonts>();
const PREAMBLE_CACHE_LIMIT = 16;

/**
 * The text fonts a TikZ document's preamble selects, or null when it
 * selects none the preview renders differently from Latin Modern (no
 * preamble, a Beamer deck, which sets its own, or only packages without
 * text fonts).
 */
export function tikzDocumentFonts(source: string): TikzDocumentFonts | null {
  const begin = source.indexOf(BEGIN_DOCUMENT);
  if (begin < 0) return null;
  // The preamble ends at the first \begin{document} unless that one is in a comment.
  const head = source.slice(0, begin + BEGIN_DOCUMENT.length);
  if (byPreamble.has(head)) {
    const known = byPreamble.get(head) ?? null;
    byPreamble.delete(head);
    byPreamble.set(head, known);
    return known;
  }
  const scan = scanTexPreamble(head) ?? scanTexPreamble(source);
  const fonts = scan ? documentFonts(scan) : null;
  byPreamble.set(head, fonts);
  if (byPreamble.size > PREAMBLE_CACHE_LIMIT) byPreamble.delete(byPreamble.keys().next().value ?? "");
  return fonts;
}

function documentFonts(scan: TexPreambleScan): TikzDocumentFonts | null {
  if (scan.documentClass === "beamer") return null;
  if (!mayLoadTexFontPackage(scan.preamble) && !/fontenc|babel/u.test(scan.preamble) && scan.familyDefault === "rm") return null;
  let engine: TexEngineName | undefined;
  const engineOf = () => engine ??= texPreambleEngine(texEngineMagicComment(scan.preamble), scan.directlua, scan.loads.map(load => load.name));
  const packages = texPreambleFontPackages(scan.loads, engineOf);
  const language = texPreambleLanguageSetup(scan.loads, engineOf);
  // T2A has no Times or Helvetica: the packages' families fall back to T2A's default, cmr.
  const usable = language.textEncoding?.encoding === "T2A" ? null : packages;
  const familyDefault = scan.familyDefault;
  if (!usable && !language.textEncoding && !language.hyphenation && !language.frenchSpacing && familyDefault === "rm") return null;
  const key = JSON.stringify([usable?.setup ?? null, language.textEncoding ? [language.textEncoding.encoding, language.textEncoding.romanOnly] : null,
    language.hyphenation, language.frenchSpacing, familyDefault]);
  const shared = byKey.get(key);
  // Each document reports at its own \usepackage lines; the profile is shared.
  if (shared) return { ...shared, engine: engineOf(), packages: usable, language };
  const requestedFaces = new Map<TexFileFontId, TexFileFontRole>();
  const fonts: TikzDocumentFonts = {
    key,
    engine: engineOf(),
    packages: usable,
    language,
    familyDefault,
    textFontProfile: createTikzDocumentTextFontProfile(key, usable, language, familyDefault, requestedFaces),
    preload: () => preloadDocumentFonts(usable, language),
    requestedFaces,
  };
  byKey.set(key, fonts);
  return fonts;
}

function fontRole(state: SimpleTexFontState): TexFileFontRole {
  return state.family === "sans" ? "sf" : state.family === "typewriter" ? "tt" : "rm";
}

function fontShape(state: SimpleTexFontState): TexFileFontShape {
  return state.shape === "italic" ? "it" : state.shape === "slanted" ? "sl" : state.shape === "small-caps" ? "sc" : "n";
}

function createTikzDocumentTextFontProfile(
  key: string,
  packages: TexPreambleFontPackages | null,
  language: TexPreambleLanguageSetup,
  familyDefault: TexFileFontRole,
  requestedFaces: Map<TexFileFontId, TexFileFontRole>
): TexTextFontProfile {
  const base = luaLatexDefaultTextFontProfile;
  const encoding = language.textEncoding;
  // \normalfont (and text in no family) is \familydefault's family.
  const normalized = (state: SimpleTexFontState): SimpleTexFontState => state.family !== "normal" || familyDefault === "rm" ? state
    : { ...state, family: familyDefault === "sf" ? "sans" : "typewriter" };
  // A family a package sets is in its faces (\bfdefault is b), when the
  // platform can read them; the article class's \familydefault is \rmdefault.
  const packageFace = (state: SimpleTexFontState, atPt: number) => {
    if (!packages || !texFileFontsAvailable()) return null;
    const role = fontRole(state);
    const face = texFileFontFaceFont(packages.setup, role, state.series === "bold" ? "b" : "m", fontShape(state), atPt);
    if (face && !requestedFaces.has(face.id)) requestedFaces.set(face.id, role);
    return face;
  };
  // Other families under T1 or T2A are the EC or LH face NFSS picks.
  const encodedFace = (state: SimpleTexFontState, atPt: number): EncodedTexFontId | null => {
    if (!encoding) return null;
    const family = encoding.romanOnly || fontRole(state) === "rm" ? "cmr" : fontRole(state) === "tt" ? "cmtt" : "cmss";
    return encodedTexFontFace(encoding.encoding, family, state.series === "bold" ? "bx" : "m", fontShape(state), atPt) ?? null;
  };
  return {
    ...base,
    id: `tikz-document-${key}`,
    label: "TikZ document preamble fonts",
    ...(language.frenchSpacing ? { babelFrenchSpacing: true } : {}),
    ...(language.hyphenation ? { hyphenationLanguage: language.hyphenation } : {}),
    resolveTextFontId(requested, atPt) {
      const state = normalized(requested);
      const size = Number(state.sizePt ?? atPt ?? 10);
      return packageFace(state, size)?.id ?? encodedFace(state, size) ?? base.resolveTextFontId(state, atPt);
    },
    resolveTextFont(requested, atPt, metricProvider = computerModernTexMetricProvider): ResolvedTexFont {
      const state = normalized(requested);
      const size: TexLength = state.sizePt ?? atPt;
      const color = state.color ? { color: state.color } : {};
      const face = packageFace(state, Number(size));
      if (face) {
        return {
          ...metricProvider.resolveFont({ fontId: face.id, atPt: texLength(face.atPt) }),
          // A scaled face is still the font of the size asked for.
          ...(face.atPt !== Number(size) ? { sizePt: size } : {}),
          ...color,
        };
      }
      const encoded = encodedFace(state, Number(size));
      if (encoded) return { ...metricProvider.resolveFont({ fontId: encoded, atPt: size }), ...color };
      return base.resolveTextFont(state, size, metricProvider);
    },
  };
}

function preloadDocumentFonts(packages: TexPreambleFontPackages | null, language: TexPreambleLanguageSetup): Promise<void> {
  const loads: Promise<void>[] = [];
  if (packages && texFileFontsAvailable()) loads.push(loadTexFileFonts(texFileFontMainFaces(packages.setup, 10).keys()));
  const encoding = language.textEncoding;
  if (encoding) {
    for (const family of encoding.romanOnly ? ["cmr"] as const : ["cmr", "cmss", "cmtt"] as const) loads.push(loadEncodedTexFontFamily(encoding.encoding, family));
  }
  if (language.hyphenation) loads.push(loadTexLanguageHyphenation(language.hyphenation));
  return Promise.all(loads).then(() => {});
}

/**
 * Warnings at a TikZ document's font packages: without a TeX installation
 * to read their faces from, at each \usepackage; with one, at the package
 * that set a family whose face the installation lacks (a missing TFM or
 * Type 1 file), once a load has tried it. Latin Modern sets that text.
 */
export function tikzDocumentFontDiagnostics(source: string): Diagnostic[] {
  const fonts = tikzDocumentFonts(source);
  const packages = fonts?.packages;
  if (!fonts || !packages) return [];
  if (!texFileFontsAvailable()) {
    return packages.uses.map(use => ({ severity: "warning", code: "font-package-unavailable", span: use.span, message: texFileFontUnavailableMessage(use.name) }));
  }
  const faces = new Map([...texFileFontMainFaces(packages.setup, 10), ...fonts.requestedFaces]);
  const diagnostics: Diagnostic[] = [];
  const reported = new Set<string>();
  for (const [id, role] of faces) {
    const failure = texFileFontFailure(id);
    if (failure === undefined) continue;
    const use = texFileFontPackageOfRole(packages.uses, role);
    if (!use || reported.has(`${use.span.from}:${failure}`)) continue;
    reported.add(`${use.span.from}:${failure}`);
    diagnostics.push({ severity: "warning", code: "font-package-files-missing", span: use.span, message: texFileFontFilesMissingMessage(use.name, failure) });
  }
  return diagnostics;
}

/** The text engine options of a TikZ document (createTexNodeTextEngine's): its preamble's fonts, or none for Latin Modern. */
export function tikzDocumentTextEngineOptions(source: string): {
  readonly textFontProfile?: TexTextFontProfile;
  readonly serifFamily?: "normal";
  readonly preloadFonts?: () => Promise<void>;
} {
  const fonts = tikzDocumentFonts(source);
  // A node in no family is in \familydefault's (TikZ does not tell it from \rmfamily).
  return fonts ? { textFontProfile: fonts.textFontProfile, serifFamily: "normal", preloadFonts: fonts.preload } : {};
}
