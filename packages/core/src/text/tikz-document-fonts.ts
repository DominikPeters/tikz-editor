import type { Span } from "../ast/types.js";
import type { Diagnostic } from "../diagnostics/types.js";
import { loadTexLanguageHyphenation } from "./knuth-plass/languages/registry.js";
import { texLength, type TexLength } from "./tex/coordinates.js";
import { computerModernTexMetricProvider } from "./tex/fonts/computer-modern.js";
import { encodedTexFontFace, loadEncodedTexFontFamily, type EncodedTexFontId } from "./tex/fonts/encoded-fonts.js";
import {
  mayLoadTexFontPackage,
  mayLoadTexMathFontPackage,
  scanTexPreamble,
  texEngineMagicComment,
  texPreambleEngine,
  texPreambleFontPackages,
  texPreambleLanguageSetup,
  texPreambleMathFontPackageUses,
  type TexEngineName,
  type TexPreambleFontPackages,
  type TexPreambleLanguageSetup,
  type TexPreambleScan,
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
import { loadTexFileFonts, texFileFontFailure, texFileFontsAvailable, texFileFontSourceLabel, type TexFileFontId } from "./tex/fonts/tex-file-fonts.js";
import { luaLatexDefaultTextFontProfile, type TexTextFontProfile } from "./tex/fonts/text-profile.js";
import type { ResolvedTexFont } from "./tex/fonts/types.js";
import type { SimpleTexFontState } from "./tex/ir.js";
import { texMathFontPackagesFromUses, texMathFontPackageWarnings, type TexMathFontPackageUse } from "./tex/math/package-fonts.js";
import type { NodeTextDocumentFonts } from "./types.js";

/**
 * The fonts of a TikZ document (a standalone or article document whose body
 * is TikZ, or a bare picture with \usepackage lines before it), from one
 * scan of its preamble, as pdfLaTeX sets node text and math:
 *
 * - text: the font packages whose faces are read from the TeX installation
 *   (times, helvet, courier, newtxtext, mathptmx's and txfonts' text
 *   families, inconsolata), T1's EC and T2A's LH faces, babel's Russian,
 *   and \familydefault set to \sfdefault, as a text font profile. Node text
 *   inherits them; a node's own family (\rmfamily, \sffamily, \ttfamily) is
 *   resolved through them. Under LuaLaTeX and XeLaTeX the font packages
 *   name families TU has no faces of, and the text stays Latin Modern.
 * - math: what the symbol-font packages (bbm, dsfont, bbold, pifont) change
 *   in math alphabets, under every engine. Math fonts of mathptmx, txfonts
 *   and newtxmath are not implemented.
 *
 * The evaluator puts it on each node text request (`documentFonts`).
 */
export interface TikzDocumentFonts extends NodeTextDocumentFonts {
  readonly engine: TexEngineName;
  /** The text font packages, when pdfLaTeX's OT1 or T1 sets their faces. */
  readonly packages: TexPreambleFontPackages | null;
  readonly language: TexPreambleLanguageSetup;
  /** The family \familydefault names. */
  readonly familyDefault: TexFileFontRole;
  /** The symbol-font packages the preamble loads, at their \usepackage. */
  readonly mathFontPackageUses: readonly TexMathFontPackageUse[];
  /** Loads the faces text is mostly set in (and the language's patterns) before a render lays nodes out. */
  readonly preload: () => Promise<void>;
  /** The package faces text has asked for, with the family each is of, for reporting the ones the installation lacks. */
  readonly requestedFaces: ReadonlyMap<TexFileFontId, TexFileFontRole>;
}

const BEGIN_DOCUMENT = "\\begin{document}";

/** The fonts of documents by preamble (recent ones), and the shared parts by what they select, so equal selections share profiles and layout caches. */
const byPreamble = new Map<string, TikzDocumentFonts | null>();
const byKey = new Map<string, Pick<TikzDocumentFonts, "key" | "textFontProfile" | "serifFamily" | "mathFontPackages" | "preload" | "requestedFaces">>();
const PREAMBLE_CACHE_LIMIT = 16;

/**
 * The fonts a TikZ document's preamble selects (above): the text before its
 * \begin{document}, or, without one, before the picture at `pictureFrom`.
 * Null when it selects nothing the preview sets differently from Latin
 * Modern and Computer Modern, and for a Beamer deck, which sets its own.
 */
export function tikzDocumentFonts(source: string, pictureFrom = 0): TikzDocumentFonts | null {
  const begin = source.indexOf(BEGIN_DOCUMENT);
  // The preamble ends at the first \begin{document} unless that one is in a comment.
  const head = begin >= 0 ? source.slice(0, begin + BEGIN_DOCUMENT.length) : source.slice(0, Math.max(0, pictureFrom));
  if (head.length === 0) return null;
  if (byPreamble.has(head)) {
    const known = byPreamble.get(head) ?? null;
    byPreamble.delete(head);
    byPreamble.set(head, known);
    return known;
  }
  let scan = scanTexPreamble(head);
  if (begin >= 0 && !scan.beginDocument) scan = scanTexPreamble(source);
  const fonts = documentFonts(scan);
  byPreamble.set(head, fonts);
  if (byPreamble.size > PREAMBLE_CACHE_LIMIT) byPreamble.delete(byPreamble.keys().next().value ?? "");
  return fonts;
}

function documentFonts(scan: TexPreambleScan): TikzDocumentFonts | null {
  if (scan.documentClass === "beamer") return null;
  const mayChangeText = mayLoadTexFontPackage(scan.preamble) || /fontenc|babel/u.test(scan.preamble) || scan.familyDefault !== "rm";
  const mathFontPackageUses = mayLoadTexMathFontPackage(scan.preamble) ? texPreambleMathFontPackageUses(scan.loads) : [];
  if (!mayChangeText && mathFontPackageUses.length === 0) return null;
  let engine: TexEngineName | undefined;
  const engineOf = () => engine ??= texPreambleEngine(texEngineMagicComment(scan.preamble), scan.directlua, scan.loads.map(load => load.name));
  const packages = mayChangeText ? texPreambleFontPackages(scan.loads, engineOf) : null;
  const language: TexPreambleLanguageSetup = mayChangeText ? texPreambleLanguageSetup(scan.loads, engineOf) : { textEncoding: null, frenchSpacing: false, hyphenation: null };
  // T2A has no Times or Helvetica: the packages' families fall back to T2A's default, cmr.
  const usable = language.textEncoding?.encoding === "T2A" ? null : packages;
  const familyDefault = scan.familyDefault;
  const changesText = usable !== null || language.textEncoding !== null || language.hyphenation !== null || language.frenchSpacing || familyDefault !== "rm";
  const mathFontPackages = texMathFontPackagesFromUses(mathFontPackageUses);
  // A package whose fonts the picture may use (bbm, pifont) changes no alphabet, but is reported at.
  if (!changesText && mathFontPackageUses.length === 0) return null;
  const key = JSON.stringify([usable?.setup ?? null, language.textEncoding ? [language.textEncoding.encoding, language.textEncoding.romanOnly] : null,
    language.hyphenation, language.frenchSpacing, familyDefault, mathFontPackages]);
  let shared = byKey.get(key);
  if (!shared) {
    const requestedFaces = new Map<TexFileFontId, TexFileFontRole>();
    shared = {
      key,
      ...(changesText ? {
        textFontProfile: createTikzDocumentTextFontProfile(key, usable, language, familyDefault, requestedFaces),
        // A node in no family is in \familydefault's (TikZ does not tell it from \rmfamily).
        serifFamily: "normal" as const,
      } : {}),
      ...(mathFontPackages ? { mathFontPackages } : {}),
      preload: () => preloadDocumentFonts(usable, language),
      requestedFaces,
    };
    byKey.set(key, shared);
  }
  // Each document reports at its own \usepackage lines; the profile is shared.
  return { ...shared, engine: engineOf(), packages: usable, language, familyDefault, mathFontPackageUses };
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
 * Warnings at a TikZ document's font packages whose fonts the preview
 * cannot read. Text font packages: without a TeX installation, at each
 * \usepackage; with one, at the package that set a family whose face the
 * installation lacks (a missing TFM or Type 1 file), once a load has tried
 * it; Latin Modern sets that text. Symbol-font packages: when the picture
 * (`figureSpan`) uses their commands; a substitute draws the symbols.
 */
export function tikzDocumentFontDiagnostics(source: string, figureSpan: Span): Diagnostic[] {
  const fonts = tikzDocumentFonts(source, figureSpan.from);
  if (!fonts) return [];
  const diagnostics: Diagnostic[] = [];
  const available = texFileFontsAvailable();
  const packages = fonts.packages;
  if (packages && !available) {
    for (const use of packages.uses) diagnostics.push({ severity: "warning", code: "tex-font-unavailable", span: use.span, message: texFileFontUnavailableMessage(use.name) });
  } else if (packages) {
    const reported = new Set<string>();
    for (const [id, role] of new Map([...texFileFontMainFaces(packages.setup, 10), ...fonts.requestedFaces])) {
      const failure = texFileFontFailure(id);
      if (failure === undefined) continue;
      const use = texFileFontPackageOfRole(packages.uses, role);
      if (!use || reported.has(`${use.span.from}:${failure}`)) continue;
      reported.add(`${use.span.from}:${failure}`);
      diagnostics.push({ severity: "warning", code: "tex-font-files-missing", span: use.span, message: texFileFontFilesMissingMessage(use.name, failure, texFileFontSourceLabel()) });
    }
  }
  if (fonts.mathFontPackageUses.length > 0) {
    for (const warning of texMathFontPackageWarnings(fonts.mathFontPackageUses, source.slice(figureSpan.from, figureSpan.to), texFileFontFailure, available)) {
      diagnostics.push({ severity: "warning", code: warning.kind === "unavailable" ? "tex-font-unavailable" : "tex-font-files-missing",
        message: warning.message, span: { from: warning.use.from, to: warning.use.to } });
    }
  }
  return diagnostics;
}

/** Loads a TikZ document's main faces before a render lays its nodes out (they otherwise load on first use, and the render repeats). */
export function preloadTikzDocumentFonts(source: string): Promise<void> {
  return tikzDocumentFonts(source)?.preload() ?? Promise.resolve();
}
