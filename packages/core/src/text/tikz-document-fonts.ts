import type { Span } from "../ast/types.js";
import type { Diagnostic } from "../diagnostics/types.js";
import { loadTexLanguageHyphenation } from "./knuth-plass/languages/registry.js";
import { texLength, type TexLength } from "./tex/coordinates.js";
import { computerModernTexMetricProvider } from "./tex/fonts/computer-modern.js";
import {
  mayLoadTexFontPackage,
  mayLoadTexMathFontPackage,
  scanTexPreamble,
  texEngineMagicCommentAt,
  texEncodingReadsTexFiles,
  texEncodedTextMainFaces,
  texPdfLatexFontsFilesMissingMessage,
  texPdfLatexFontsUnavailableMessage,
  texPreambleEngine,
  texPreambleFontPackages,
  texPreambleLanguageSetup,
  texEncodedTextFace,
  texLatinModernMath,
  texEncodedCompanionFace,
  loadTexEncodedTextFaces,
  texPreambleFontFileWarnings,
  texPreambleFontWarnings,
  texPreambleMathFontPackageUses,
  type TexEngineName,
  type TexPreambleFontPackages,
  type TexPreambleLanguageSetup,
  type TexPreambleScan,
} from "./tex/fonts/preamble-fonts.js";
import {
  texFileFontCompanionFont,
  texFileFontFaceFont,
  texFileFontFamilyKind,
  texFileFontMainFaces,
  texFileFontStandInFace,
  type TexFileFontRole,
  type TexFileFontShape,
} from "./tex/fonts/tex-file-faces.js";
import { isTexFileFontId, loadTexFileFonts, texFileFontFailure, texFileFontsAvailable, texFileFontSourceLabel, type TexFileFontId } from "./tex/fonts/tex-file-fonts.js";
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
 *   name families TU has no faces of, and the text stays Latin Modern. OT1
 *   text is set as LuaLaTeX sets it (Latin Modern's OpenType faces) unless
 *   the document names pdfLaTeX (`% !TEX program = pdflatex`): then in
 *   Computer Modern, or with lmodern in Latin Modern's Type 1 faces, with
 *   their TFM metrics.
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
  /** pdfLaTeX's OT1 and Latin Modern faces text has asked for, read from the TeX installation, for reporting the ones it lacks. */
  readonly requestedPdfLatexFaces: ReadonlySet<TexFileFontId>;
}

const BEGIN_DOCUMENT = "\\begin{document}";

/** The fonts of documents by preamble (recent ones), and the shared parts by what they select, so equal selections share profiles and layout caches. */
const byPreamble = new Map<string, TikzDocumentFonts | null>();
const byKey = new Map<string, Pick<TikzDocumentFonts, "key" | "textFontProfile" | "serifFamily" | "mathFontPackages" | "preload" | "requestedFaces" | "requestedPdfLatexFaces">>();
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

/** Packages and classes that load amsgen.sty (latex: \show\frenchspacing gives 1006 after them). */
const AMSGEN_PACKAGES = new Set(["amsmath", "amstext", "amsbsy", "amsopn", "amscd", "amsthm", "mathtools"]);
const AMSGEN_CLASSES = new Set(["amsart", "amsbook", "amsproc"]);

function loadsAmsgen(scan: TexPreambleScan): boolean {
  return AMSGEN_CLASSES.has(scan.documentClass ?? "") || scan.loads.some(load => AMSGEN_PACKAGES.has(load.name));
}

function documentFonts(scan: TexPreambleScan): TikzDocumentFonts | null {
  if (scan.documentClass === "beamer") return null;
  const magic = texEngineMagicCommentAt(scan.preamble);
  const mayChangeText = magic?.engine === "pdflatex" || mayLoadTexFontPackage(scan.preamble) || /fontenc|babel/u.test(scan.preamble) || scan.familyDefault !== "rm";
  const mathFontPackageUses = mayLoadTexMathFontPackage(scan.preamble) ? texPreambleMathFontPackageUses(scan.loads) : [];
  const ams = loadsAmsgen(scan);
  if (!mayChangeText && mathFontPackageUses.length === 0 && !ams) return null;
  let engine: TexEngineName | undefined;
  const engineOf = () => engine ??= texPreambleEngine(magic?.engine, scan.directlua, scan.loads.map(load => load.name));
  const packages = mayChangeText ? texPreambleFontPackages(scan.loads, engineOf, scan.defaults) : null;
  const language: TexPreambleLanguageSetup = mayChangeText ? texPreambleLanguageSetup(scan.loads, engineOf, magic) : { textEncoding: null, frenchSpacing: false, hyphenation: null };
  // T2A has no Times or Helvetica: the packages' families fall back to T2A's default, cmr.
  const usable = language.textEncoding?.encoding === "T2A" ? null : packages;
  // newtxtext makes \familydefault \rmdefault unless the preamble then names \sfdefault or \ttdefault.
  const familyDefault = usable?.setup.familyDefault ?? scan.familyDefault;
  const changesText = usable !== null || language.textEncoding !== null || language.hyphenation !== null || language.frenchSpacing || familyDefault !== "rm";
  const usedPackages = texMathFontPackagesFromUses(mathFontPackageUses);
  // lmodern's math fonts, under pdfLaTeX.
  const mathFontPackages = texLatinModernMath(language.textEncoding) ? { ...usedPackages, latinModern: true } : usedPackages;
  // A package whose fonts the picture may use (bbm, pifont) changes no alphabet, but is reported at.
  if (!changesText && mathFontPackageUses.length === 0 && !ams) return null;
  const key = JSON.stringify([usable?.setup ?? null, language.textEncoding
    ? [language.textEncoding.encoding, language.textEncoding.romanOnly, language.textEncoding.latinModern === true, language.textEncoding.pdfLatex === true] : null,
    language.hyphenation, language.frenchSpacing, familyDefault, mathFontPackages, ams]);
  let shared = byKey.get(key);
  if (!shared) {
    const requestedFaces = new Map<TexFileFontId, TexFileFontRole>();
    const requestedPdfLatexFaces = new Set<TexFileFontId>();
    // amsmath's amsgen.sty redefines \frenchspacing (codes 1006 to 1001).
    const profile = changesText ? createTikzDocumentTextFontProfile(key, usable, language, familyDefault, requestedFaces, requestedPdfLatexFaces)
      : ams ? { ...luaLatexDefaultTextFontProfile, id: `tikz-document-${key}` } : null;
    shared = {
      key,
      ...(profile ? {
        textFontProfile: ams ? { ...profile, amsFrenchSpacing: true } : profile,
        // A node in no family is in \familydefault's; an explicit \rmfamily is in \rmdefault's (NodeTextFontFamily "roman").
        serifFamily: "normal" as const,
      } : {}),
      ...(mathFontPackages ? { mathFontPackages } : {}),
      preload: () => preloadDocumentFonts(usable, language),
      requestedFaces,
      requestedPdfLatexFaces,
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
  requestedFaces: Map<TexFileFontId, TexFileFontRole>,
  requestedPdfLatexFaces: Set<TexFileFontId>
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
  // A family no package or encoded face sets: Latin Modern's OpenType face
  // of the family's style; a cm or lm family named for another role
  // (\renewcommand{\ttdefault}{lmr}) keeps its own style.
  const fallback = (state: SimpleTexFontState): { readonly state: SimpleTexFontState } => {
    const named = packages?.setup.families[fontRole(state)];
    const known = named !== undefined && Object.hasOwn(COMPUTER_MODERN_FAMILIES, named) ? COMPUTER_MODERN_FAMILIES[named] : undefined;
    return { state: known ? { ...state, family: known.family } : state };
  };
  // \textquotesingle and \textasciigrave are in the family's TS1 face: a
  // package family's, or under T1 and T2A (and OT1 under pdfLaTeX) Computer
  // Modern's tc* faces. In Latin Modern (OT1, lmodern) the face's own
  // straight quote and grave stand in.
  const companionFace = (state: SimpleTexFontState, atPt: number) => {
    const symbol = state.textCompanion;
    if (!symbol || !texFileFontsAvailable()) return null;
    const role = fontRole(state);
    const named = packages?.setup.families[role];
    // Latin Modern under pdfLaTeX: its own TS1 faces.
    const latinModern = encoding && symbol !== "visiblespace"
      ? texEncodedCompanionFace(encoding, role, state.series === "bold", fontShape(state), atPt, "standard", named) : null;
    if (latinModern) return latinModern;
    let family: string | null = null;
    if (named !== undefined && packages && texFileFontFamilyKind(packages.setup, named) === "tex-file") family = named;
    else if (encoding && encoding.latinModern !== true && !named?.startsWith("lm")) {
      family = named !== undefined && Object.hasOwn(COMPUTER_MODERN_FAMILIES, named) ? named
        : encoding.romanOnly || role === "rm" ? "cmr" : role === "tt" ? "cmtt" : "cmss";
    }
    if (family === null) return null;
    const style = Object.hasOwn(COMPUTER_MODERN_FAMILIES, family) ? COMPUTER_MODERN_FAMILIES[family]?.family : undefined;
    const standInRole = style === "roman" ? "rm" : style === "sans" ? "sf" : style === "typewriter" ? "tt" : role;
    const italic = state.shape === "italic" || state.shape === "slanted";
    return texFileFontCompanionFont(packages?.setup ?? null, family, state.series === "bold", fontShape(state), atPt, symbol,
      texFileFontStandInFace(standInRole, state.series === "bold", italic, false));
  };
  // Under T1 and T2A the EC or LH face NFSS picks; in a document that names
  // pdfLaTeX, OT1's Computer Modern face and Latin Modern's Type 1 faces (a
  // family named by hand as well), with the size NFSS loads them at.
  // \textquotesingle and \textasciigrave without their TS1 face keep the Latin
  // Modern stand-in's own glyphs.
  const encodedFace = (state: SimpleTexFontState, atPt: number) => {
    if (!encoding || (state.textCompanion !== undefined && state.textCompanion !== "visiblespace")) return null;
    const role = fontRole(state);
    const face = texEncodedTextFace(encoding, role, state.series === "bold" ? "bx" : "m", fontShape(state), atPt, "standard", packages?.setup.families[role]);
    if (face && isTexFileFontId(face.id)) requestedPdfLatexFaces.add(face.id);
    return face;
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
      const companion = companionFace(state, size)?.id;
      if (companion) return companion;
      const packaged = packageFace(state, size)?.id;
      if (packaged) return packaged;
      return encodedFace(state, size)?.id ?? base.resolveTextFontId(fallback(state).state, atPt);
    },
    resolveTextFont(requested, atPt, metricProvider = computerModernTexMetricProvider): ResolvedTexFont {
      const state = normalized(requested);
      const size: TexLength = state.sizePt ?? atPt;
      const color = state.color ? { color: state.color } : {};
      const face = companionFace(state, Number(size)) ?? packageFace(state, Number(size));
      if (face) {
        return {
          ...metricProvider.resolveFont({ fontId: face.id, atPt: texLength(face.atPt) }),
          // A scaled face is still the font of the size asked for.
          ...(face.atPt !== Number(size) ? { sizePt: size } : {}),
          ...color,
        };
      }
      const encoded = encodedFace(state, Number(size));
      if (encoded) {
        return {
          ...metricProvider.resolveFont({ fontId: encoded.id, atPt: texLength(encoded.atPt) }),
          // A face NFSS loads at another size is still the font of the size asked for.
          ...(encoded.atPt !== Number(size) ? { sizePt: size } : {}),
          ...color,
        };
      }
      return base.resolveTextFont(fallback(state).state, size, metricProvider);
    },
  };
}

/** The Computer Modern and Latin Modern families a preamble may name by hand, by the style they are in. */
const COMPUTER_MODERN_FAMILIES: Readonly<Record<string, { readonly family: "roman" | "sans" | "typewriter" }>> = {
  cmr: { family: "roman" },
  cmss: { family: "sans" },
  cmtt: { family: "typewriter" },
  lmr: { family: "roman" },
  lmss: { family: "sans" },
  lmtt: { family: "typewriter" },
};

function preloadDocumentFonts(packages: TexPreambleFontPackages | null, language: TexPreambleLanguageSetup): Promise<void> {
  const loads: Promise<void>[] = [];
  if (packages && texFileFontsAvailable()) loads.push(loadTexFileFonts(texFileFontMainFaces(packages.setup, 10).keys()));
  const encoding = language.textEncoding;
  if (encoding) loads.push(loadTexEncodedTextFaces(encoding, encoding.romanOnly ? ["rm"] : ["rm", "sf", "tt"], 10));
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
const TEX_FONT_WARNING_CODES = {
  "option-ignored": "tex-font-option-ignored",
  unavailable: "tex-font-unavailable",
  "family-unknown": "tex-font-family-unknown",
  "files-missing": "tex-font-files-missing",
} as const;

export function tikzDocumentFontDiagnostics(source: string, figureSpan: Span): Diagnostic[] {
  const fonts = tikzDocumentFonts(source, figureSpan.from);
  if (!fonts) return [];
  const diagnostics: Diagnostic[] = [];
  const available = texFileFontsAvailable();
  const packages = fonts.packages;
  if (packages) {
    const warnings = [
      ...texPreambleFontWarnings(packages, available),
      ...(available ? texPreambleFontFileWarnings(packages, new Map([...texFileFontMainFaces(packages.setup, 10), ...fonts.requestedFaces]), texFileFontFailure, texFileFontSourceLabel()) : []),
    ];
    for (const warning of warnings) diagnostics.push({ severity: "warning", code: TEX_FONT_WARNING_CODES[warning.kind], span: warning.span, message: warning.message });
  }
  const encoding = fonts.language.textEncoding;
  if (encoding?.program && texEncodingReadsTexFiles(encoding)) {
    // pdfLaTeX's OT1 or Latin Modern faces: Latin Modern's OpenType faces set
    // the text without a TeX installation, its stand-ins for a face it lacks.
    if (!available) {
      diagnostics.push({ severity: "warning", code: "tex-font-unavailable", span: encoding.program, message: texPdfLatexFontsUnavailableMessage() });
    } else {
      const faces = [...texEncodedTextMainFaces(encoding, encoding.romanOnly ? ["rm"] : ["rm", "sf", "tt"], 10).keys(), ...fonts.requestedPdfLatexFaces];
      const missing = faces.map(texFileFontFailure).find(failure => failure !== undefined);
      if (missing !== undefined) {
        diagnostics.push({ severity: "warning", code: "tex-font-files-missing", span: encoding.program, message: texPdfLatexFontsFilesMissingMessage(missing, texFileFontSourceLabel()) });
      }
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
