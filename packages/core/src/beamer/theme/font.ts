import {
  computerModernTexMetricProvider,
  luaLatexAmsMathFontProfile,
  luaLatexAmsType1cmMathFontProfile,
  luaLatexDefaultTextFontProfile,
  resolveType1cmSansMathOpticalFont,
  nearestNfssSize,
  texLength,
  type ResolvedTexFont,
  type SimpleTexFontState,
  type TexLength,
  type TexMathFontProfile,
  type TexMetricProvider,
  type TexTextFontProfile,
} from "../../text/tex/index.js";
import type { BeamerThemeFont } from "./types.js";
import { TexWeightedLruCache } from "../../text/tex/cache.js";
import type { DefaultComputerModernTextFont } from "../../text/tex/fonts/computer-modern.js";
import { encodedTexFontFace } from "../../text/tex/fonts/encoded-fonts.js";
import { loadTexLanguageHyphenation } from "../../text/knuth-plass/languages/registry.js";
import { texFileFontCompanionFont, texFileFontFaceFont, texFileFontFamilyKind, texFileFontMainFaces, texFileFontStandInFace, type TexFileFontRole } from "../../text/tex/fonts/tex-file-faces.js";
import {
  loadTexEncodedTextFaces,
  texEncodedCompanionFace,
  texEncodedTextFace,
  texEncodedTextMainFaces,
  texEncodingReadsTexFiles,
  texEngineMagicCommentAt,
  texLatinModernMath,
  texPdfLatexFontsFilesMissingMessage,
  texPreambleFontFileWarnings,
} from "../../text/tex/fonts/preamble-fonts.js";
import { loadTexFileFonts, texFileFontFailure, texFileFontsAvailable, texFileFontSourceLabel, type TexFileFontId } from "../../text/tex/fonts/tex-file-fonts.js";
import type { Diagnostic } from "../../diagnostics/types.js";
import type { BeamerDocumentModel } from "../types.js";
import { scanBeamerFontPackages, scanBeamerMathFontPackages } from "./fontenc.js";
import { texMathFontPackageWarnings } from "../../text/tex/math/package-fonts.js";
import { withLatinModernMathFonts } from "../../text/tex/math/latin-modern-math.js";

const mathProfiles = new TexWeightedLruCache<string, TexMathFontProfile>(64, 64 * 4096);

/**
 * Loads the T1/T2A families a theme's roles set text in (OT1's and Latin
 * Modern's faces at the role's size, in a deck that names pdfLaTeX), the
 * typewriter family, and the main language's hyphenation patterns, before a
 * render lays the frame out. Other families (\textrm in a sans deck, T2A's
 * small caps, which come from cmr) and faces load when first used, and the
 * render after that sets them.
 */
export function loadBeamerThemeEncodedFonts(fonts: Readonly<Record<string, BeamerThemeFont>>): Promise<void> {
  const loads: Promise<void>[] = [];
  for (const role of Object.values(fonts)) {
    if (role.hyphenation) loads.push(loadTexLanguageHyphenation(role.hyphenation));
    const encoding = role.textEncoding;
    if (encoding) loads.push(loadTexEncodedTextFaces(encoding, beamerRoleEncodedFamilies(role, encoding), role.sizePt, "beamer"));
  }
  loads.push(loadTexFileFonts(beamerThemePackageFonts(fonts)));
  return Promise.all(loads).then(() => {});
}

/** The families of a role's text under its encoding: its own, and the typewriter family's. */
function beamerRoleEncodedFamilies(role: BeamerThemeFont, encoding: NonNullable<BeamerThemeFont["textEncoding"]>): ("rm" | "sf" | "tt")[] {
  const own = encoding.romanOnly || role.family === "serif" ? "rm" : role.family === "monospace" ? "tt" : "sf";
  return encoding.romanOnly ? [own] : [own, "tt"];
}

/**
 * The faces of font packages (times, helvet, newtxtext) a theme's roles set
 * text in: each role's family, upright and bold, and its italic, at the
 * role's size; other faces load when first used.
 */
function beamerThemePackageFonts(fonts: Readonly<Record<string, BeamerThemeFont>>): Set<string> {
  return new Set(beamerThemePackageFaces(fonts).keys());
}

/** The package faces a theme's roles set text in (above), with the family each is of. */
function beamerThemePackageFaces(fonts: Readonly<Record<string, BeamerThemeFont>>): Map<TexFileFontId, TexFileFontRole> {
  const faces = new Map<TexFileFontId, TexFileFontRole>();
  for (const role of Object.values(fonts)) {
    const setup = role.textPackages;
    if (!setup) continue;
    const family: TexFileFontRole = role.family === "serif" ? "rm" : role.family === "monospace" ? "tt" : "sf";
    for (const [id, face] of texFileFontMainFaces(setup, role.sizePt, [family])) faces.set(id, face);
  }
  return faces;
}

/**
 * A warning at a font package's \usepackage for each of its faces the TeX
 * installation could not supply (a missing TFM or Type 1 file: the package
 * is not installed, or only partly), once the render's preload has tried
 * them. The face's Latin Modern stand-in keeps setting its text. A face
 * belongs to the last package (or \\renewcommand) that set its family.
 */
export function beamerPackageFontFileDiagnostics(document: BeamerDocumentModel, fonts: Readonly<Record<string, BeamerThemeFont>>): Diagnostic[] {
  const diagnostics = beamerPdfLatexFontFileDiagnostics(document, fonts);
  const faces = beamerThemePackageFaces(fonts);
  if (![...faces.keys()].some(id => texFileFontFailure(id) !== undefined)) return diagnostics;
  const packages = scanBeamerFontPackages(document);
  if (!packages) return diagnostics;
  return [...diagnostics, ...texPreambleFontFileWarnings(packages, faces, texFileFontFailure, texFileFontSourceLabel())
    .map((warning): Diagnostic => ({ severity: "warning", code: "beamer-font-files-missing", span: warning.span, message: warning.message }))];
}

/**
 * A warning at the `% !TEX program` line when the TeX installation lacks a
 * file of pdfLaTeX's OT1 or Latin Modern faces the roles set text in, once
 * the render's preload has tried them; their Latin Modern stand-ins set it.
 */
function beamerPdfLatexFontFileDiagnostics(document: BeamerDocumentModel, fonts: Readonly<Record<string, BeamerThemeFont>>): Diagnostic[] {
  let missing: string | undefined;
  for (const role of Object.values(fonts)) {
    const encoding = role.textEncoding;
    if (!encoding || !texEncodingReadsTexFiles(encoding)) continue;
    for (const id of texEncodedTextMainFaces(encoding, beamerRoleEncodedFamilies(role, encoding), role.sizePt, "beamer").keys()) missing ??= texFileFontFailure(id);
  }
  if (missing === undefined) return [];
  const program = texEngineMagicCommentAt(document.source.slice(0, document.preamble.span.to));
  return program ? [{ severity: "warning", code: "beamer-font-files-missing", span: program.span, message: texPdfLatexFontsFilesMissingMessage(missing, texFileFontSourceLabel()) }] : [];
}

/**
 * Warnings at the \usepackage of dsfont, bbold and pifont when the deck uses
 * their commands but the preview cannot read their fonts from a TeX
 * installation (none, or a file it lacks, once a render has tried it).
 */
export function beamerMathFontPackageDiagnostics(document: BeamerDocumentModel): Diagnostic[] {
  const { uses } = scanBeamerMathFontPackages(document);
  if (uses.length === 0) return [];
  return texMathFontPackageWarnings(uses, document.source.slice(document.preamble.span.to), texFileFontFailure, texFileFontsAvailable()).map(warning => ({
    severity: "warning",
    code: warning.kind === "unavailable" ? "beamer-font-unavailable" : "beamer-font-files-missing",
    message: warning.message,
    span: { from: warning.use.from, to: warning.use.to },
  }));
}

/**
 * Adapt a resolved Beamer font role to the generic LuaLaTeX text frontend.
 *
 * In Beamer, `normal` family means the role's inherited family (normally
 * sans), whereas the generic text profile's normal family is Roman.
 */
export function createBeamerTexTextFontProfile(
  role: BeamerThemeFont
): TexTextFontProfile {
  // The resolver closes over an owned snapshot, not the mutable theme role.
  role = { ...role };
  const normalize = (state: SimpleTexFontState): SimpleTexFontState => {
    if (state.family !== "normal") {
      return state;
    }
    return {
      ...state,
      family:
        role.family === "serif"
          ? "roman"
          : role.family === "monospace"
            ? "typewriter"
            : "sans",
      series:
        state.series === "medium" && role.series === "bold"
          ? "bold"
          : state.series,
      shape:
        state.shape === "upright" && role.shape !== "upright"
          ? role.shape
          : state.shape,
    };
  };
  // TU/lmr optical ranges from tulmr.fd (the same ranges as the generic
  // profile's luaLatexDefaultFontIdForState).
  const romanFontId = (state: SimpleTexFontState, atPt: number): DefaultComputerModernTextFont | null => {
    if (state.family !== "roman") return null;
    const size = atPt < 5.5 ? 5 : atPt < 6.5 ? 6 : atPt < 7.5 ? 7 : atPt < 8.5 ? 8 : atPt < 9.5 ? 9 : atPt < 11 ? 10 : atPt < 15 ? 12 : 17;
    if (state.series === "bold") return state.shape === "upright" ? `lmroman${size === 17 ? 12 : size}-bold` : null;
    if (state.shape === "upright") return `lmroman${size}-regular`;
    if (state.shape === "italic") return `lmroman${atPt < 7.5 ? 7 : atPt < 8.5 ? 8 : atPt < 9.5 ? 9 : atPt < 11 ? 10 : 12}-italic`;
    if (state.shape === "slanted") return `lmromanslant${atPt < 8.5 ? 8 : atPt < 9.5 ? 9 : atPt < 11 ? 10 : atPt < 15 ? 12 : 17}-regular`;
    return null;
  };
  // A fontspec family (runtime OpenType faces) replaces the role's own
  // family; slanted text uses the italic face, as fontspec's FakeSlant does not apply.
  const runtimeFace = (state: SimpleTexFontState): `otf:${string}` | null => {
    const typeface = role.typeface;
    if (typeof typeface !== "object") return null;
    const family = role.family === "serif" ? "roman" : role.family === "monospace" ? "typewriter" : "sans";
    if (state.family !== family) return null;
    const italic = state.shape === "italic" || state.shape === "slanted";
    return state.series === "bold" ? italic ? typeface.boldItalic : typeface.bold : italic ? typeface.italic : typeface.upright;
  };
  // Under T1 or T2A (fontenc, or babel for a Cyrillic language), text is set
  // in the EC or LH face NFSS picks, and in a deck that names pdfLaTeX OT1
  // text in Computer Modern's (lmodern's: Latin Modern's Type 1 faces), with
  // the face's size where NFSS loads another (cmss10 at 10.95pt for 11pt); a
  // fontspec family or Fira stays first. \textquotesingle and \textasciigrave
  // without their TS1 face keep the Latin Modern stand-in's own glyphs.
  const encodedFace = (state: SimpleTexFontState, atPt: number): ReturnType<typeof texEncodedTextFace> => {
    const encoding = role.textEncoding;
    if (!encoding || runtimeFace(state)) return null;
    if (role.typeface === "fira" && state.family === "sans") return null;
    if (state.textCompanion !== undefined && state.textCompanion !== "visiblespace") return null;
    const familyRole: TexFileFontRole = state.family === "roman" ? "rm" : state.family === "typewriter" ? "tt" : "sf";
    const shape = state.shape === "italic" ? "it" : state.shape === "slanted" ? "sl" : state.shape === "small-caps" ? "sc" : "n";
    return texEncodedTextFace(encoding, familyRole, state.series === "bold" ? "bx" : "m", shape, atPt, "beamer", role.textPackages?.families[familyRole]);
  };
  // A family a font package (times, helvet, newtxtext) sets is in its faces,
  // read from the TeX installation; Beamer's \bfdefault is b.
  const packageFace = (state: SimpleTexFontState, atPt: number) => {
    const setup = role.textPackages;
    if (!setup || runtimeFace(state)) return null;
    if (role.typeface === "fira" && state.family === "sans") return null;
    const family: TexFileFontRole = state.family === "roman" ? "rm" : state.family === "typewriter" ? "tt" : "sf";
    const shape = state.shape === "italic" ? "it" : state.shape === "slanted" ? "sl" : state.shape === "small-caps" ? "sc" : "n";
    return texFileFontFaceFont(setup, family, state.series === "bold" ? "b" : "m", shape, atPt);
  };
  // \textquotesingle and \textasciigrave are in the family's TS1 face: a
  // font package family's, or under T1 and T2A Computer Modern's tc* faces;
  // in Latin Modern (OT1, lmodern) and fontspec faces the face's own
  // straight quote and grave stand in.
  const companionFace = (state: SimpleTexFontState, atPt: number) => {
    const symbol = state.textCompanion;
    if (!symbol || runtimeFace(state) || !texFileFontsAvailable()) return null;
    if (role.typeface === "fira" && state.family === "sans") return null;
    const familyRole: TexFileFontRole = state.family === "roman" ? "rm" : state.family === "typewriter" ? "tt" : "sf";
    const setup = role.textPackages;
    const named = setup?.families[familyRole];
    const encoding = role.textEncoding;
    // Latin Modern under pdfLaTeX: its own TS1 faces.
    const shapeName = state.shape === "italic" ? "it" : state.shape === "slanted" ? "sl" : state.shape === "small-caps" ? "sc" : "n";
    const latinModern = encoding && symbol !== "visiblespace"
      ? texEncodedCompanionFace(encoding, familyRole, state.series === "bold", shapeName, atPt, "beamer", named) : null;
    if (latinModern) return latinModern;
    let family: string | null = null;
    if (named !== undefined && setup && texFileFontFamilyKind(setup, named) === "tex-file") family = named;
    else if (encoding && encoding.latinModern !== true && !named?.startsWith("lm")) family = encoding.romanOnly || familyRole === "rm" ? "cmr" : familyRole === "tt" ? "cmtt" : "cmss";
    if (family === null) return null;
    const shape = state.shape === "italic" ? "it" : state.shape === "slanted" ? "sl" : state.shape === "small-caps" ? "sc" : "n";
    const standInRole: TexFileFontRole = family === "cmr" ? "rm" : family === "cmss" ? "sf" : family === "cmtt" ? "tt" : familyRole;
    return texFileFontCompanionFont(setup ?? null, family, state.series === "bold", shape, atPt, symbol,
      texFileFontStandInFace(standInRole, state.series === "bold", shape === "it" || shape === "sl", false));
  };
  const resolveFont = (state: SimpleTexFontState, atPt: TexLength, metricProvider: TexMetricProvider | undefined): ResolvedTexFont => {
    const normalized = normalize(state);
    atPt = state.sizePt ?? atPt;
    const fromPackage = companionFace(normalized, Number(atPt)) ?? packageFace(normalized, atPt);
    if (fromPackage) return {
      ...(metricProvider ?? computerModernTexMetricProvider).resolveFont({ fontId: fromPackage.id, atPt: texLength(fromPackage.atPt) }),
      // A scaled face is still the font of the size asked for.
      ...(fromPackage.atPt !== Number(atPt) ? { sizePt: atPt } : {}),
      ...(state.color ? { color: state.color } : {}),
    };
    const encoded = encodedFace(normalized, Number(atPt));
    if (encoded) return {
      ...(metricProvider ?? computerModernTexMetricProvider).resolveFont({ fontId: encoded.id, atPt: texLength(encoded.atPt) }),
      // A face NFSS loads at another size is still the font of the size asked for.
      ...(encoded.atPt !== Number(atPt) ? { sizePt: atPt } : {}),
      ...(state.color ? { color: state.color } : {}),
    };
    const roman = romanFontId(normalized, atPt);
    if (roman) return {
      ...(metricProvider ?? computerModernTexMetricProvider).resolveFont({ fontId: roman, atPt }),
      ...(state.color ? { color: state.color } : {}),
    };
    const runtime = runtimeFace(normalized);
    if (runtime) return {
      ...(metricProvider ?? computerModernTexMetricProvider).resolveFont({ fontId: runtime, atPt }),
      ...(state.color ? { color: state.color } : {}),
    };
    if (role.typeface === "fira" && normalized.family === "sans") {
      const italic = normalized.shape === "italic" || normalized.shape === "slanted";
      const face = normalized.series === "bold" ? italic ? "italic" : "regular" : italic ? "lightitalic" : "light";
      return {
        ...(metricProvider ?? computerModernTexMetricProvider).resolveFont({ fontId: `firasans-${face}`, atPt }),
        ...(state.color ? { color: state.color } : {}),
      };
    }
    return luaLatexDefaultTextFontProfile.resolveTextFont(
      normalize(state),
      atPt,
      metricProvider
    );
  };
  return {
    ...luaLatexDefaultTextFontProfile,
    defaultFontState: { ...luaLatexDefaultTextFontProfile.defaultFontState, emphasisStyle: "beamer" },
    ...(role.frenchSpacing ? { babelFrenchSpacing: true } : {}),
    // Beamer loads amsmath, whose amsgen.sty redefines \frenchspacing.
    amsFrenchSpacing: true,
    ...(role.hyphenation ? { hyphenationLanguage: role.hyphenation } : {}),
    id: `lualatex-beamer-${typeof role.typeface === "object" ? role.typeface.upright : role.typeface ?? "lm"}-${role.family}-${role.series}-${role.shape}${role.textEncoding ? `-${role.textEncoding.encoding}${role.textEncoding.romanOnly ? "-cmr" : ""}${role.textEncoding.latinModern ? "-lm" : ""}${role.textEncoding.pdfLatex ? "-pdflatex" : ""}` : ""}${role.textPackages ? `-${JSON.stringify(role.textPackages)}` : ""}${role.frenchSpacing ? "-frenchspacing" : ""}${role.hyphenation ? `-hyph-${role.hyphenation}` : ""}`,
    label: `LuaLaTeX Beamer ${role.family}`,
    resolveTextFontId(state, atPt) {
      const normalized = normalize(state);
      const fromPackage = companionFace(normalized, Number(state.sizePt ?? atPt ?? role.sizePt)) ?? packageFace(normalized, state.sizePt ?? atPt ?? role.sizePt);
      if (fromPackage) return fromPackage.id;
      const encoded = encodedFace(normalized, Number(state.sizePt ?? atPt ?? role.sizePt));
      if (encoded) return encoded.id;
      const roman = romanFontId(normalized, state.sizePt ?? atPt ?? role.sizePt);
      if (roman) return roman;
      const runtime = runtimeFace(normalized);
      if (runtime) return runtime;
      if (role.typeface === "fira" && normalized.family === "sans") {
        const italic = normalized.shape === "italic" || normalized.shape === "slanted";
        return `firasans-${normalized.series === "bold" ? italic ? "italic" : "regular" : italic ? "lightitalic" : "light"}`;
      }
      return luaLatexDefaultTextFontProfile.resolveTextFontId(
        normalize(state),
        atPt
      );
    },
    resolveTextFont(state, atPt, metricProvider) {
      // Beamer text drops characters its font lacks, as TeX does, and the
      // frame warns about them (render.ts), rather than failing the paragraph.
      return { ...resolveFont(state, atPt, metricProvider), dropMissingCharacters: true };
    },
  };
}

/**
 * The fonts a TikZ picture's node text is set in when the picture is in a
 * frame (createTexNodeTextEngine's options): the role's math fonts, and its
 * text fonts, which node text inherits as in TeX (a font package's faces,
 * T1/T2A, a fontspec family), each node's own family resolved through them.
 */
export function beamerTikzTextFonts(role: BeamerThemeFont): { readonly mathFontProfile: TexMathFontProfile; readonly textFontProfile: TexTextFontProfile } {
  const mathFontProfile = createBeamerTexMathFontProfile(role);
  return { mathFontProfile, textFontProfile: mathFontProfile.textFontProfile };
}

/**
 * Reproduce Beamer's default sans-math substitutions.
 *
 * `beamerbasefont.sty` replaces the operators symbol font with `cmss`, then
 * declares literal digits and Latin letters through the active sans text
 * family. It deliberately leaves Greek letters, symbols, large operators,
 * and AMS symbols in their ordinary Computer Modern math families.
 */
/** beamerbasefont.sty's OT1/cmss/m/n sizes. */
const BEAMER_CMSS_SIZES: readonly number[] = [3, 4, 5, 6, 7, 8, 9, 10, 10.95, 12, 14.4, 17.28, 20.74, 24.88, 29.86, 35.83, 42.99, 51.59];

/**
 * Whether math letters are sansmathaccent's OT1/mathkerncmss/m/sl.
 * beamerbasefont.sty loads sansmathaccent, which at \begin{document}
 * redeclares the pureletters symbol font as that face when
 * \mathfamilydefault is cmss: under pdfLaTeX, Beamer's sans math with the
 * sans family left at cmss, whatever \encodingdefault is (T1, T2A, or OT1
 * with a font package that keeps cmss). The face has cmssi's metrics, so
 * its letters are not T1's ecsi. Latin Modern (lmodern) and LuaLaTeX's
 * sans family is lmss, which keeps Beamer's own declaration.
 */
function beamerMathkernCmssLetters(role: BeamerThemeFont): boolean {
  if (role.suppressMathReplacements || (role.mathFamily ?? role.family) !== "sans") return false;
  return beamerPdfLatexCmFamily(role, "sf");
}

/**
 * Whether the deck is set by pdfLaTeX with `family` (\sfdefault or
 * \rmdefault) left at Computer Modern's cmss or cmr: T1 or T2A without
 * lmodern, OT1 with a font package that sets the other families, or OT1 in
 * a deck that names pdfLaTeX, without lmodern.
 */
function beamerPdfLatexCmFamily(role: BeamerThemeFont, family: "rm" | "sf"): boolean {
  if (typeof role.typeface === "object" || role.typeface === "fira") return false;
  const pdfLatex = role.textEncoding ? !role.textEncoding.romanOnly && role.textEncoding.latinModern !== true : role.textPackages !== undefined;
  return pdfLatex && role.textPackages?.families[family] === undefined;
}

/**
 * beamerbasefont.sty's \beamer@font@check: when \mathfamilydefault is cmr
 * (the serif font theme under pdfLaTeX, \rmdefault left at cmr), or with
 * lmodern and serif math, Beamer makes none of its math font replacements,
 * as the professionalfonts theme (lmodern's own math fonts, lmmi and the
 * like, then set the math: latin-modern-math.ts). Only a deck that names
 * pdfLaTeX has lmodern's families in its roles.
 */
function beamerSuppressesMathReplacements(role: BeamerThemeFont): boolean {
  return role.suppressMathReplacements === true || (role.mathFamily === "serif" && beamerPdfLatexCmFamily(role, "rm")) ||
    (role.mathFamily === "serif" && role.textEncoding?.latinModern === true);
}

/**
 * The face of beamerbasefont.sty's \mathbf, \mathfamilydefault/\bfdefault/n
 * with \bfdefault b, which a math alphabet takes without NFSS's text series
 * fallback to bx. The EC and LH cmss families have no b series, so under T1
 * and T2A \mathbf is T1/cmss/m/n (ecss: "Font shape T1/cmss/b/n undefined");
 * Latin Modern's TU/lmr/b/n is lmromandemi; elsewhere b is the bold face
 * (TU/lmss/b/n is lmss/bx/n, beamerbasefont.sty's OT1/cmss/b/n cmss/bx/n, a
 * font package's b its bold).
 */
function beamerMathBoldFace(role: BeamerThemeFont): "medium" | "lmromandemi" | "bold" {
  const family = role.mathFamily ?? role.family;
  if (family === "sans" && role.textEncoding && role.textEncoding.encoding !== "OT1" && !role.textEncoding.romanOnly && beamerPdfLatexCmFamily(role, "sf")) return "medium";
  if (family === "serif" && role.typeface === undefined && !role.textEncoding && !role.textPackages) return "lmromandemi";
  return "bold";
}

/**
 * ot1mathkerncmss.fd's sizes of the m/sl shape, or of the bold version's
 * bx/sl (mathkerncmssxi: virtual fonts over ecso and cmssbx10), loaded at
 * the size asked for.
 */
function mathkernCmssLetterFont(atPt: number, bold = false): string {
  const design = atPt < 8.5 ? 8 : atPt < 9.5 ? 9 : atPt < 11.5 ? 10 : atPt < 15.7 ? 12 : 17;
  return `mathkerncmss${bold ? "xi" : "i"}${design}`;
}

/**
 * The face of a Beamer math font declared with \bfdefault (b) in the bold
 * math version, \encodingdefault/`family`/b/`shape`: bold \mathrm
 * (\rmdefault), \mathsf, \mathtt, and \mathit and the letters
 * (\mathfamilydefault, it). A math font takes NFSS's shape substitution, not
 * the text series fallback to bx: under T1 and T2A, cmr/b is ecrb/larb (b/it
 * substitutes b/n), and cmss and cmtt, which have no b, are m/n (ecss,
 * ectt). Latin Modern's TU/lmr/b/n is lmromandemi10; TU/lmss and TU/lmtt
 * substitute bx and declare b (lmsans10-bold and -boldoblique, lmmonolt10);
 * a font package's b is its bold; TU/lmr/b/it is b/sl, lmromandemi10-oblique.
 * Null where the deck's fonts keep LaTeX's standard alphabets (fontspec, Fira).
 */
function beamerMathBSeriesFont(
  role: BeamerThemeFont,
  textFontProfile: TexTextFontProfile,
  family: "roman" | "sans" | "typewriter",
  italic: boolean,
  atPt: TexLength
): ResolvedTexFont | null {
  if (typeof role.typeface === "object" || role.typeface === "fira") return null;
  const nfssFamily = family === "roman" ? "rm" : family === "sans" ? "sf" : "tt";
  const encoding = role.textEncoding;
  if (encoding && (encoding.encoding === "OT1" || encoding.latinModern === true) && role.textPackages?.families[nfssFamily] === undefined) {
    // OT1's and Latin Modern's b: beamerbasefont.sty's cmr/b/n (cmb10) and
    // cmss/b (cmss/bx/n), ot1cmtt.fd's m for b; lmr/b (lmb10, lmbo10),
    // lmss/b (lmssbx10, lmssbo10), lmtt/b (lmtk10, lmtko10).
    const face = texEncodedTextFace(encoding, nfssFamily, "b", italic ? "it" : "n", Number(atPt), "beamer");
    if (face) return { ...computerModernTexMetricProvider.resolveFont({ fontId: face.id, atPt: texLength(face.atPt) }), ...(face.atPt !== Number(atPt) ? { sizePt: atPt } : {}), dropMissingCharacters: true };
  }
  if (encoding && encoding.encoding !== "OT1" && role.textPackages?.families[nfssFamily] === undefined) {
    const cmFamily = encoding.romanOnly || family === "roman" ? "cmr" : family === "sans" ? "cmss" : "cmtt";
    const face = cmFamily === "cmr"
      ? encodedTexFontFace(encoding.encoding, "cmr", "b", "n", atPt, "beamer")
      : encodedTexFontFace(encoding.encoding, cmFamily, "m", "n", atPt, "beamer");
    return face ? { ...computerModernTexMetricProvider.resolveFont({ fontId: face, atPt }), dropMissingCharacters: true } : null;
  }
  if (family === "roman" && !encoding && !role.textPackages) {
    // TU/lmr/b/it substitutes b/sl: lmromandemi10-oblique at every size.
    return computerModernTexMetricProvider.resolveFont({ fontId: italic ? "lmromandemi10-oblique" : "lmromandemi10-regular", atPt });
  }
  return textFontProfile.resolveTextFont(
    { ...textFontProfile.defaultFontState, family, series: "bold", shape: italic ? "italic" : "upright" },
    atPt,
    computerModernTexMetricProvider
  );
}

export function createBeamerTexMathFontProfile(
  role: BeamerThemeFont
): TexMathFontProfile {
  const key = Number.isFinite(role.lineHeightPt) && !Object.is(role.lineHeightPt, -0)
    ? JSON.stringify([role.typeface, role.family, role.series, role.shape, role.lineHeightPt, role.suppressMathReplacements, role.mathFamily, role.computerModernSizes ?? "latex", role.textEncoding, role.textPackages, role.frenchSpacing, role.hyphenation, role.mathFontPackages])
    : null;
  if (key !== null) {
    const cached = mathProfiles.get(key);
    if (cached) return cached;
  }
  role = { ...role };
  if (beamerSuppressesMathReplacements(role)) role.suppressMathReplacements = true;
  const type1cm = role.computerModernSizes === "type1cm";
  const base = type1cm ? luaLatexAmsType1cmMathFontProfile : luaLatexAmsMathFontProfile;
  const textFontProfile = createBeamerTexTextFontProfile(role);
  const mathLettersProfile = role.mathFamily ? createBeamerTexTextFontProfile({ ...role, family: role.mathFamily }) : textFontProfile;
  const mathkernLetters = beamerMathkernCmssLetters(role);
  const mathBoldFace = beamerMathBoldFace(role);
  const mathFamily = role.mathFamily ?? role.family;
  const mathLettersFamily = mathFamily === "serif" ? "roman" : mathFamily === "monospace" ? "typewriter" : "sans";
  // \mathbf, and in the bold version the numbers: \mathfamilydefault/\bfdefault/n.
  const mathbfFont = (atPt: TexLength): ResolvedTexFont => mathBoldFace === "lmromandemi"
    ? computerModernTexMetricProvider.resolveFont({ fontId: "lmromandemi10-regular", atPt })
    : mathLettersProfile.resolveTextFont(
      { ...textFontProfile.defaultFontState, family: "normal", series: mathBoldFace === "medium" ? "medium" : "bold", shape: "upright" },
      atPt,
      computerModernTexMetricProvider
    );
  const beamerProfile: TexMathFontProfile = {
    ...base,
    id: `${base.id}-beamer-${role.family}-${role.series}-${role.shape}${role.suppressMathReplacements ? "-professional" : ""}-${role.mathFamily ?? "default"}${mathkernLetters ? "-mathkerncmss" : ""}`,
    label: `${base.label} with Beamer font substitutions`,
    textFontProfile,
    ...(role.mathFontPackages ? { mathFontPackages: role.mathFontPackages } : {}),
    layoutParameters: {
      arrayStrutHeight: texLength(role.lineHeightPt * 0.7),
      arrayStrutDepth: texLength(role.lineHeightPt * 0.3),
      alignedBaselineSkip: texLength(role.lineHeightPt),
      alignedLineSkip: base.layoutParameters.alignedLineSkip,
      alignedLineSkipLimit: base.layoutParameters.alignedLineSkipLimit,
      alignedJot: base.layoutParameters.alignedJot,
    },
    resolveMathFont(request) {
      if (role.suppressMathReplacements) return base.resolveMathFont(request);
      const baseAtPt = texLength(request.baseAtPt ?? 10);
      const atPt = base.resolveMathStyleAtPt(request.style, baseAtPt);
      if (/^[A-Za-z]$/.test(request.symbolText ?? "")) {
        if (mathkernLetters) {
          return computerModernTexMetricProvider.resolveFont({ fontId: mathkernCmssLetterFont(atPt), atPt });
        }
        return mathLettersProfile.resolveTextFont(
          {
            ...textFontProfile.defaultFontState,
            family: "normal",
            series: "medium",
            shape: "italic",
          },
          atPt,
          computerModernTexMetricProvider
        );
      }
      if (/^[0-9]$/.test(request.symbolText ?? "")) {
        return mathLettersProfile.resolveTextFont(
          {
            ...textFontProfile.defaultFontState,
            family: "normal",
            series: "medium",
            shape: "upright",
          },
          atPt,
          computerModernTexMetricProvider
        );
      }
      if (request.family === "operators") {
        if (role.mathFamily === "serif") return base.resolveMathFont(request);
        // beamerbasefont.sty installs these NFSS sizes for cmss, and NFSS loads
        // the nearest one (11.8pt is cmss12 at 12pt); type1cm, loaded later,
        // replaces them with its scaled ranges.
        const loadedAtPt = type1cm ? atPt : nearestNfssSize(atPt, BEAMER_CMSS_SIZES);
        return computerModernTexMetricProvider.resolveFont({
          fontId: type1cm ? resolveType1cmSansMathOpticalFont(atPt) : loadedAtPt <= 8 ? "cmss8" : loadedAtPt <= 9 ? "cmss9" :
            loadedAtPt < 12 ? "cmss10" : loadedAtPt < 17.28 ? "cmss12" : "cmss17",
          atPt: loadedAtPt,
        });
      }
      return base.resolveMathFont(request);
    },
    resolveBoldMathFont(request) {
      if (role.suppressMathReplacements) return base.resolveBoldMathFont?.(request) ?? null;
      const atPt = base.resolveMathStyleAtPt(request.style, texLength(request.baseAtPt ?? 10));
      // The bold version's numbers and pureletters (beamerbasefont.sty):
      // \mathfamilydefault/\bfdefault/n, \mathbf's font, and /it, or
      // sansmathaccent's mathkerncmss/bx/sl. Greek and symbol families
      // retain their genuine CM faces.
      if (/^[0-9]$/.test(request.symbolText ?? "")) return mathbfFont(atPt);
      if (/^[A-Za-z]$/.test(request.symbolText ?? "")) {
        if (mathkernLetters) return computerModernTexMetricProvider.resolveFont({ fontId: mathkernCmssLetterFont(atPt, true), atPt });
        return beamerMathBSeriesFont(role, mathLettersProfile, mathLettersFamily, true, atPt);
      }
      if (role.mathFamily === "serif") return base.resolveBoldMathFont?.(request) ?? null;
      if (request.family !== "operators") return null;
      return computerModernTexMetricProvider.resolveFont({
        fontId: "cmssbx10",
        atPt: base.resolveMathStyleAtPt(request.style, texLength(request.baseAtPt ?? 10)),
      });
    },
    resolveMathAlphabetFont(request) {
      if (role.suppressMathReplacements) return base.resolveMathAlphabetFont?.(request) ?? null;
      if (!/^[A-Za-z0-9]$/.test(request.text)) return base.resolveMathAlphabetFont?.(request) ?? null;
      const atPt = base.resolveMathStyleAtPt(request.style, request.baseAtPt);
      if (request.mathVersion === "bold" || request.alphabet === "boldmathrm") {
        // beamerbasefont.sty's bold version declares the alphabets with
        // \bfdefault (b): \mathrm \rmdefault/b/n, \mathsf and \mathtt
        // \sfdefault and \ttdefault /b/n, \mathit \mathfamilydefault/b/it;
        // \mathbf is the same font in both versions.
        const alphabet = request.alphabet === "boldmathrm" ? "mathrm" : request.alphabet;
        const font = alphabet === "mathrm" ? beamerMathBSeriesFont(role, textFontProfile, "roman", false, atPt)
          : alphabet === "mathsf" ? beamerMathBSeriesFont(role, textFontProfile, "sans", false, atPt)
            : alphabet === "mathtt" ? beamerMathBSeriesFont(role, textFontProfile, "typewriter", false, atPt)
              : alphabet === "mathit" ? beamerMathBSeriesFont(role, mathLettersProfile, mathLettersFamily, true, atPt)
                : alphabet === "mathbf" ? mathbfFont(atPt) : undefined;
        if (font) return font;
        if (alphabet === "mathrm" || alphabet === "mathsf" || alphabet === "mathtt" || alphabet === "mathit") return base.resolveMathAlphabetFont?.(request) ?? null;
      }
      // beamerbasefont.sty declares \mathit as \mathfamilydefault/m/it,
      // \mathsf as \sfdefault/m/n and \mathtt as \ttdefault/m/n, all in
      // \encodingdefault: the text faces at the math style's size (T1's ecsi,
      // ecss and ectt; Latin Modern's lmsans oblique, lmsans and lmmono).
      // A fontspec family or Fira keeps the standard alphabets.
      if ((request.alphabet === "mathit" || request.alphabet === "mathsf" || request.alphabet === "mathtt") && typeof role.typeface !== "object" && role.typeface !== "fira") {
        return (request.alphabet === "mathit" ? mathLettersProfile : textFontProfile).resolveTextFont(
          {
            ...textFontProfile.defaultFontState,
            family: request.alphabet === "mathit" ? "normal" : request.alphabet === "mathsf" ? "sans" : "typewriter",
            series: "medium",
            shape: request.alphabet === "mathit" ? "italic" : "upright",
          },
          atPt,
          computerModernTexMetricProvider
        );
      }
      if (request.alphabet !== "mathbf" && request.alphabet !== "mathrm" && request.alphabet !== "boldsymbol" && request.alphabet !== "bm") {
        return base.resolveMathAlphabetFont?.(request) ?? null;
      }
      if (request.alphabet === "mathbf") return mathbfFont(atPt);
      return mathLettersProfile.resolveTextFont(
        {
          ...textFontProfile.defaultFontState,
          // beamerbasefont.sty resets \mathrm to the current Roman text
          // family; its \mathbf declaration uses the active math family.
          family: request.alphabet === "mathrm" ? "roman" : "normal",
          series: request.alphabet === "mathrm" ? "medium" : "bold",
          shape: (request.alphabet === "boldsymbol" || request.alphabet === "bm") && /^[A-Za-z]$/.test(request.text) ? "italic" : "upright",
        },
        atPt,
        computerModernTexMetricProvider
      );
    },
  };
  // lmodern's math fonts, under pdfLaTeX, where Beamer leaves Computer Modern's.
  const profile = texLatinModernMath(role.textEncoding) ? withLatinModernMathFonts(beamerProfile) : beamerProfile;
  if (key !== null) {
    Object.freeze(textFontProfile);
    Object.freeze(beamerProfile.layoutParameters);
    Object.freeze(profile);
    mathProfiles.set(key, profile, 4096);
  }
  return profile;
}
