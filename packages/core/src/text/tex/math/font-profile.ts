import {
  computerModernTexMetricProvider,
  type DefaultComputerModernMathFont,
} from "../fonts/computer-modern.js";
import {
  luaLatexDefaultTextFontProfile,
  type TexTextFontProfile,
} from "../fonts/text-profile.js";
import { texLength, type TexLength } from "../coordinates.js";
import type {
  ResolvedTexFont,
  TexMetricProvider,
} from "../fonts/types.js";
import type {
  TexMathAlphabetCommand,
  TexMathStyle,
} from "./ir.js";
import type { TexMathFontPackages } from "./package-fonts.js";

export type TexMathFontFamily =
  | "operators"
  | "letters"
  | "symbols"
  | "extension"
  | "amsSymbolsA"
  | "amsSymbolsB";

export interface TexMathFontRequest {
  readonly family: TexMathFontFamily;
  readonly style: TexMathStyle;
  readonly baseAtPt?: number;
  /**
   * The source symbol whose TeX math family is being resolved.
   *
   * Most math font profiles only need the family. Classes such as Beamer,
   * however, redeclare literal Latin letters and digits through dedicated
   * symbol fonts while leaving Greek letters in the ordinary `letters`
   * family. Keeping the symbol available here models that distinction
   * without assigning a fake global family to either set of glyphs.
   */
  readonly symbolText?: string;
}

export interface TexMathAlphabetFontRequest {
  readonly alphabet: TexMathAlphabetCommand;
  readonly style: TexMathStyle;
  readonly baseAtPt: TexLength;
  readonly text: string;
  /** The bold math version (\boldmath, amsbsy's \boldsymbol): the alphabet's \SetMathAlphabet{..}{bold} font. */
  readonly mathVersion?: "bold";
}

export interface TexMathFontManifestEntry {
  readonly family: TexMathFontFamily;
  readonly text: DefaultComputerModernMathFont;
  readonly script: DefaultComputerModernMathFont;
  readonly scriptscript: DefaultComputerModernMathFont;
}

export interface TexMathParameters {
  readonly axisHeight: TexLength;
  readonly num1: TexLength;
  readonly num2: TexLength;
  readonly num3: TexLength;
  readonly denom1: TexLength;
  readonly denom2: TexLength;
  readonly sup1: TexLength;
  readonly sup2: TexLength;
  readonly sup3: TexLength;
  readonly sub1: TexLength;
  readonly sub2: TexLength;
  readonly supDrop: TexLength;
  readonly subDrop: TexLength;
  readonly delim1: TexLength;
  readonly delim2: TexLength;
  readonly defaultRuleThickness: TexLength;
  readonly bigOpSpacing1: TexLength;
  readonly bigOpSpacing2: TexLength;
  readonly bigOpSpacing3: TexLength;
  readonly bigOpSpacing4: TexLength;
  readonly bigOpSpacing5: TexLength;
  readonly stackNumUp: TexMathStyleParameterValues;
  readonly stackDenomDown: TexMathStyleParameterValues;
  readonly stackVGap: TexMathStyleParameterValues;
}

export interface TexMathStyleParameterValues {
  readonly display: TexLength;
  readonly text: TexLength;
  readonly script: TexLength;
  readonly scriptscript: TexLength;
}

export interface TexMathLayoutParameters {
  /** LaTeX's current `\strutbox` height used by array-like environments. */
  readonly arrayStrutHeight: TexLength;
  /** LaTeX's current `\strutbox` depth used by array-like environments. */
  readonly arrayStrutDepth: TexLength;
  /** Current surrounding `\baselineskip` used by AMS display alignments. */
  readonly alignedBaselineSkip: TexLength;
  /** Current `\lineskip` before amsmath applies `\openup\jot`. */
  readonly alignedLineSkip: TexLength;
  /** Current `\lineskiplimit` before amsmath applies `\openup\jot`. */
  readonly alignedLineSkipLimit: TexLength;
  /** AMS alignment `\jot`, applied through `\openup`. */
  readonly alignedJot: TexLength;
}

/**
 * The NFSS shape declarations that select Computer Modern designs: LaTeX's
 * own `.fd` files (discrete sizes), or `type1cm.sty`, which redeclares the
 * CM shapes with size ranges that round down to a design size and scale it
 * (beamerposter loads it).
 */
export type TexComputerModernSizeDeclarations = "latex" | "type1cm";

export interface TexMathFontProfile {
  /** amsfonts replaces wide accents above a text-font width threshold. */
  readonly amsWideAccents?: boolean;
  /** LaTeX 2026-06-01 centers arrays on the text axis; earlier kernels use the ambient math style. */
  readonly arrayAxisStyle?: "ambient" | "text";
  /** Locally inherited LaTeX arraystretch; cases resets it to 1.2. */
  readonly arrayStretch?: number;
  /** Absent: LaTeX's `.fd` files. */
  readonly computerModernSizes?: TexComputerModernSizeDeclarations;
  readonly id: string;
  readonly label: string;
  readonly engine: "lualatex";
  readonly preamble: readonly string[];
  readonly textFontProfile: TexTextFontProfile;
  readonly metricProvider: TexMetricProvider;
  readonly manifest: readonly TexMathFontManifestEntry[];
  readonly parameters: TexMathParameters;
  readonly layoutParameters: TexMathLayoutParameters;
  readonly resolveMathFontId: (
    family: TexMathFontFamily,
    style: TexMathStyle
  ) => DefaultComputerModernMathFont;
  /**
   * Resolve TeX's text/script/scriptscript font size for the active text size.
   *
   * LaTeX declares exact math sizes for its standard text sizes and only uses
   * the 0.7/0.5 fallback ratios for undeclared sizes.
   */
  readonly resolveMathStyleAtPt: (
    style: TexMathStyle,
    baseAtPt: TexLength
  ) => TexLength;
  readonly resolveMathFont: (request: TexMathFontRequest) => ResolvedTexFont;
  /** A class can redeclare bold symbol families independently of normal math. */
  readonly resolveBoldMathFont?: (request: TexMathFontRequest) => ResolvedTexFont | null;
  /**
   * Optional class/package override for math alphabets such as `\mathbf`.
   * Returning null retains the profile-independent LaTeX alphabet mapping.
   */
  readonly resolveMathAlphabetFont?: (
    request: TexMathAlphabetFontRequest
  ) => ResolvedTexFont | null;
  /**
   * A package's math fonts in place of a font of LaTeX's own defaults that
   * the layout chooses (a default alphabet's, the bold version's): lmodern's
   * (latin-modern-math.ts). `atPt` is the math style's size.
   */
  readonly replaceDefaultMathFont?: (font: ResolvedTexFont, atPt: TexLength) => ResolvedTexFont;
  /** What symbol-font packages (bbold, dsfont's `sans`) change in math alphabets (package-fonts.ts). */
  readonly mathFontPackages?: TexMathFontPackages;
  /** Set on the bold math version of a profile (boldMathVersion): math alphabets take their bold fonts. */
  readonly mathVersion?: "bold";
}

const defaultManifest = [
  {
    family: "operators",
    text: "cmr10",
    script: "cmr7",
    scriptscript: "cmr5",
  },
  {
    family: "letters",
    text: "cmmi10",
    script: "cmmi7",
    scriptscript: "cmmi5",
  },
  {
    family: "symbols",
    text: "cmsy10",
    script: "cmsy7",
    scriptscript: "cmsy5",
  },
  {
    family: "extension",
    text: "cmex10",
    script: "cmex10",
    scriptscript: "cmex10",
  },
] as const satisfies readonly TexMathFontManifestEntry[];

const amsMathManifest = [
  ...defaultManifest.slice(0, 3),
  {
    family: "extension",
    text: "cmex10",
    script: "cmex7",
    scriptscript: "cmex7",
  },
  {
    family: "amsSymbolsA",
    text: "msam10",
    script: "msam7",
    scriptscript: "msam5",
  },
  {
    family: "amsSymbolsB",
    text: "msbm10",
    script: "msbm7",
    scriptscript: "msbm5",
  },
] as const satisfies readonly TexMathFontManifestEntry[];

export function luaLatexDefaultMathFontId(
  family: TexMathFontFamily,
  style: TexMathStyle
): DefaultComputerModernMathFont {
  return resolveManifestFontId(defaultManifest, family, style);
}

export function luaLatexAmsMathFontId(
  family: TexMathFontFamily,
  style: TexMathStyle
): DefaultComputerModernMathFont {
  return resolveManifestFontId(amsMathManifest, family, style);
}

function resolveManifestFontId(
  manifest: readonly TexMathFontManifestEntry[],
  family: TexMathFontFamily,
  style: TexMathStyle
): DefaultComputerModernMathFont {
  const entry = manifest.find((item) => item.family === family);
  if (!entry) {
    throw new Error(`Unknown TeX math font family '${family}'.`);
  }
  if (style === "script") {
    return entry.script;
  }
  if (style === "scriptscript") {
    return entry.scriptscript;
  }
  return entry.text;
}

function createComputerModernMathFontProfile(options: {
  readonly id: string;
  readonly label: string;
  readonly preamble: readonly string[];
  readonly manifest: readonly TexMathFontManifestEntry[];
  readonly resolveMathFontId: (family: TexMathFontFamily, style: TexMathStyle) => DefaultComputerModernMathFont;
  readonly amsFontSelection?: boolean;
  readonly amsWideAccents?: boolean;
  readonly computerModernSizes?: TexComputerModernSizeDeclarations;
}): TexMathFontProfile {
  const sizes = options.computerModernSizes ?? "latex";
  return {
    ...(sizes === "type1cm" ? { computerModernSizes: sizes } : {}),
    id: options.id,
    label: options.label,
    engine: "lualatex",
    preamble: options.preamble,
    amsWideAccents: options.amsWideAccents ?? false,
    textFontProfile: luaLatexDefaultTextFontProfile,
    metricProvider: computerModernTexMetricProvider,
    manifest: options.manifest,
    parameters: createLuaLatexDefaultMathParameters(computerModernTexMetricProvider),
    layoutParameters: {
      arrayStrutHeight: texLength(8.399963),
      arrayStrutDepth: texLength(3.600037),
      alignedBaselineSkip: texLength(12),
      alignedLineSkip: texLength(1),
      alignedLineSkipLimit: texLength(0),
      alignedJot: texLength(3),
    },
    resolveMathFontId: options.resolveMathFontId,
    resolveMathStyleAtPt: luaLatexMathStyleAtPt,
    resolveMathFont: ({ family, style, baseAtPt: requestedBaseAtPt }) => {
      const baseAtPt = texLength(requestedBaseAtPt ?? 10);
      const atPt = mathFontAtPt(
        family,
        options.resolveMathFontId(family, style),
        style,
        baseAtPt,
        luaLatexMathStyleAtPt,
        sizes
      );
      // LaTeX's .fd files declare discrete sizes: NFSS loads the nearest one.
      const loadedAtPt = sizes === "latex" && (family === "operators" || family === "letters" || family === "symbols")
        ? nearestNfssSize(atPt, LATEX_COMPUTER_MODERN_SIZES) : atPt;
      const fontId = resolveComputerModernMathOpticalFont(
        family,
        loadedAtPt,
        options.amsFontSelection ?? false,
        sizes
      );
      return computerModernTexMetricProvider.resolveFont({ fontId, atPt: loadedAtPt });
    },
  };
}

export const luaLatexDefaultMathFontProfile: TexMathFontProfile = createComputerModernMathFontProfile({
  id: "lualatex-default-math",
  label: "LuaLaTeX Default Computer Modern Math",
  preamble: [],
  manifest: defaultManifest,
  resolveMathFontId: luaLatexDefaultMathFontId,
});

export const luaLatexAmsMathFontProfile: TexMathFontProfile = createComputerModernMathFontProfile({
  id: "lualatex-ams-math",
  label: "LuaLaTeX AMS Computer Modern Math",
  preamble: [String.raw`\usepackage{amsmath,amssymb}`],
  manifest: amsMathManifest,
  resolveMathFontId: luaLatexAmsMathFontId,
  amsFontSelection: true,
  amsWideAccents: true,
});

export const defaultTexMathFontProfile = luaLatexDefaultMathFontProfile;

export const luaLatexType1cmMathFontProfile: TexMathFontProfile = createComputerModernMathFontProfile({
  id: "lualatex-default-math-type1cm",
  label: "LuaLaTeX Default Computer Modern Math (type1cm)",
  preamble: [String.raw`\usepackage{type1cm}`],
  manifest: defaultManifest,
  resolveMathFontId: luaLatexDefaultMathFontId,
  computerModernSizes: "type1cm",
});

export const luaLatexAmsType1cmMathFontProfile: TexMathFontProfile = createComputerModernMathFontProfile({
  id: "lualatex-ams-math-type1cm",
  label: "LuaLaTeX AMS Computer Modern Math (type1cm)",
  preamble: [String.raw`\usepackage{amsmath,amssymb}`, String.raw`\usepackage{type1cm}`],
  manifest: amsMathManifest,
  resolveMathFontId: luaLatexAmsMathFontId,
  amsFontSelection: true,
  amsWideAccents: true,
  computerModernSizes: "type1cm",
});

function mathFontAtPt(
  family: TexMathFontFamily,
  fontId: DefaultComputerModernMathFont,
  style: TexMathStyle,
  baseAtPt: TexLength,
  resolveMathStyleAtPt: TexMathFontProfile["resolveMathStyleAtPt"],
  sizes: TexComputerModernSizeDeclarations
): TexLength {
  // type1cm declares `<->cmex10`, scaled to each style's size.
  if (family === "extension" && fontId === "cmex10" && sizes !== "type1cm") {
    return texLength(baseAtPt);
  }
  return resolveMathStyleAtPt(style, baseAtPt);
}

/**
 * Apply the optical-size rules from LaTeX's Computer Modern `.fd` files.
 *
 * A math style first chooses an actual point size through `\DeclareMathSizes`;
 * NFSS then chooses the design for that size. Those are distinct operations:
 * at a 10.95 pt text size, for example, script math is 8 pt and uses `cmmi8`,
 * not `cmmi7` enlarged to 8 pt.
 */
export function resolveComputerModernMathOpticalFont(
  family: TexMathFontFamily,
  atPt: TexLength,
  amsFontSelection: boolean,
  sizes: TexComputerModernSizeDeclarations = "latex"
): DefaultComputerModernMathFont {
  if (sizes === "type1cm") return type1cmMathOpticalFont(family, atPt);
  if (family === "operators") {
    if (atPt < 5.5) return "cmr5";
    if (atPt < 6.5) return "cmr6";
    if (atPt < 7.5) return "cmr7";
    if (atPt < 8.5) return "cmr8";
    if (atPt < 9.5) return "cmr9";
    if (atPt < 11.5) return "cmr10";
    if (atPt < 15.84) return "cmr12";
    return "cmr17";
  }
  if (family === "letters") {
    if (atPt < 5.5) return "cmmi5";
    if (atPt < 6.5) return "cmmi6";
    if (atPt < 7.5) return "cmmi7";
    if (atPt < 8.5) return "cmmi8";
    if (atPt < 9.5) return "cmmi9";
    if (atPt < 11.5) return "cmmi10";
    return "cmmi12";
  }
  if (family === "symbols") {
    if (atPt < 5.5) return "cmsy5";
    if (atPt < 6.5) return "cmsy6";
    if (atPt < 7.5) return "cmsy7";
    if (atPt < 8.5) return "cmsy8";
    if (atPt < 9.5) return "cmsy9";
    return "cmsy10";
  }
  if (family === "extension") {
    // amsfonts.sty: <-7.5>cmex7 <7.5-8.5>cmex8 <8.5-9.5>cmex9 <9.5->cmex10.
    if (!amsFontSelection) return "cmex10";
    if (atPt < 7.5) return "cmex7";
    if (atPt < 8.5) return "cmex8";
    if (atPt < 9.5) return "cmex9";
    return "cmex10";
  }
  if (family === "amsSymbolsA") {
    if (atPt < 6) return "msam5";
    if (atPt < 8) return "msam7";
    return "msam10";
  }
  if (atPt < 6) return "msbm5";
  if (atPt < 8) return "msbm7";
  return "msbm10";
}

/**
 * `type1cm.sty` (v0.04): `<a-b>` covers a <= size < b, and the design is
 * scaled to the requested size. It declares OMX/cmex as `<->cmex10` and
 * replaces amsfonts' cmex7-9 ranges, which beamer loads first.
 */
function type1cmMathOpticalFont(
  family: TexMathFontFamily,
  atPt: TexLength
): DefaultComputerModernMathFont {
  if (family === "operators") {
    if (atPt < 6) return "cmr5";
    if (atPt < 7) return "cmr6";
    if (atPt < 8) return "cmr7";
    if (atPt < 9) return "cmr8";
    if (atPt < 10) return "cmr9";
    if (atPt < 12) return "cmr10";
    if (atPt < 17) return "cmr12";
    return "cmr17";
  }
  if (family === "letters") {
    if (atPt < 6) return "cmmi5";
    if (atPt < 7) return "cmmi6";
    if (atPt < 8) return "cmmi7";
    if (atPt < 9) return "cmmi8";
    if (atPt < 10) return "cmmi9";
    if (atPt < 12) return "cmmi10";
    return "cmmi12";
  }
  if (family === "symbols") {
    if (atPt < 6) return "cmsy5";
    if (atPt < 7) return "cmsy6";
    if (atPt < 8) return "cmsy7";
    if (atPt < 9) return "cmsy8";
    if (atPt < 10) return "cmsy9";
    return "cmsy10";
  }
  if (family === "extension") return "cmex10";
  if (family === "amsSymbolsA") return atPt < 7 ? "msam5" : atPt < 10 ? "msam7" : "msam10";
  return atPt < 7 ? "msbm5" : atPt < 10 ? "msbm7" : "msbm10";
}

/** type1cm's OML/cmm/b/it and OMS/cmsy/b/n: `<-7>` 5, `<7-10>` 7, `<10->` 10. */
export function resolveType1cmBoldMathOpticalFont(
  family: "letters" | "symbols",
  atPt: TexLength
): "cmmib5" | "cmmib7" | "cmmib10" | "cmbsy5" | "cmbsy7" | "cmbsy10" {
  const design = atPt < 7 ? 5 : atPt < 10 ? 7 : 10;
  return family === "letters" ? `cmmib${design}` : `cmbsy${design}`;
}

/** type1cm's OT1/cmss/m/n, which replaces beamerbasefont.sty's discrete sizes. */
export function resolveType1cmSansMathOpticalFont(atPt: TexLength): "cmss8" | "cmss9" | "cmss10" | "cmss12" | "cmss17" {
  return atPt < 9 ? "cmss8" : atPt < 10 ? "cmss9" : atPt < 12 ? "cmss10" : atPt < 17 ? "cmss12" : "cmss17";
}

/**
 * The design and size NFSS loads for a math alphabet's font at a math
 * style's size: `fontId` names the alphabet's design family (cmr, cmti,
 * cmbx, cmtt, cmss, msam/msbm, eufm/eufb, rsfs, with any design number),
 * chosen here by the shape's size declarations. LaTeX's ot1cmr.fd,
 * ot1cmtt.fd and ot1cmss.fd (which beamerbasefont.sty repeats, adding sizes
 * outside 5-24.88pt) and ursfs.fd declare discrete sizes, so a size they lack
 * loads the nearest one; umsa.fd, umsb.fd and ueuf.fd declare ranges.
 * type1cm.sty replaces the CM shapes with ranges, each design scaled to the
 * size. At 10.95pt, script \mathit is cmti8 and scriptscript \mathbf cmbx6.
 */
export function resolveComputerModernAlphabetFont(
  fontId: string,
  atPt: TexLength,
  sizes: TexComputerModernSizeDeclarations = "latex"
): { readonly fontId: string; readonly atPt: TexLength } {
  const prefix = /^(cmr|cmti|cmbx|cmtt|cmss|cmmib|cmbsy|msam|msbm|eufm|eufb|rsfs)\d+$/u.exec(fontId)?.[1];
  if (prefix === undefined) return { fontId, atPt };
  if (sizes === "type1cm") {
    switch (prefix) {
      case "cmr": return { fontId: resolveComputerModernMathOpticalFont("operators", atPt, false, "type1cm"), atPt };
      case "cmss": return { fontId: resolveType1cmSansMathOpticalFont(atPt), atPt };
      case "cmmib": return { fontId: resolveType1cmBoldMathOpticalFont("letters", atPt), atPt };
      case "cmbsy": return { fontId: resolveType1cmBoldMathOpticalFont("symbols", atPt), atPt };
      case "cmti": return { fontId: `cmti${atPt < 8 ? 7 : atPt < 9 ? 8 : atPt < 10 ? 9 : atPt < 12 ? 10 : 12}`, atPt };
      case "cmbx": return { fontId: `cmbx${atPt < 6 ? 5 : atPt < 7 ? 6 : atPt < 8 ? 7 : atPt < 9 ? 8 : atPt < 10 ? 9 : atPt < 12 ? 10 : 12}`, atPt };
      case "cmtt": return { fontId: `cmtt${atPt < 9 ? 8 : atPt < 10 ? 9 : atPt < 12 ? 10 : 12}`, atPt };
      // type1cm leaves rsfs alone.
      case "rsfs": return resolveComputerModernAlphabetFont(fontId, atPt, "latex");
      default: return { fontId: `${prefix}${atPt < 7 ? 5 : atPt < 10 ? 7 : 10}`, atPt };
    }
  }
  switch (prefix) {
    case "msam":
    case "msbm":
    case "eufm":
    case "eufb":
      // <-6> 5, <6-8> 7, <8-> 10.
      return { fontId: `${prefix}${atPt < 6 ? 5 : atPt < 8 ? 7 : 10}`, atPt };
    default:
      break;
  }
  const loaded = nearestNfssSize(atPt, LATEX_COMPUTER_MODERN_SIZES);
  const design = (cuts: readonly (readonly [number, number])[], last: number) => cuts.find(([below]) => loaded < below)?.[1] ?? last;
  switch (prefix) {
    // omlcmm.fd's OML/cmm/b/it and omscmsy.fd's OMS/cmsy/b/n:
    // <5><6><7><8><9> gen*cmmib (gen*cmbsy), <10->...<24.88> cmmib10 (cmbsy10).
    case "cmmib":
    case "cmbsy": return { fontId: `${prefix}${design([[5.5, 5], [6.5, 6], [7.5, 7], [8.5, 8], [9.5, 9]], 10)}`, atPt: loaded };
    case "cmr": return { fontId: resolveComputerModernMathOpticalFont("operators", loaded, false), atPt: loaded };
    // <-7> cmti7, <8> cmti8, <9> cmti9, <10><10.95> cmti10, <12-> cmti12.
    case "cmti": return { fontId: `cmti${design([[7.5, 7], [8.5, 8], [9.5, 9], [11.5, 10]], 12)}`, atPt: loaded };
    // <-9> gen*cmbx (cmbx5 below 5pt), <10><10.95> cmbx10, <12-> cmbx12.
    case "cmbx": return { fontId: `cmbx${design([[5.5, 5], [6.5, 6], [7.5, 7], [8.5, 8], [9.5, 9], [11.5, 10]], 12)}`, atPt: loaded };
    // <-8> cmtt8, <9> cmtt9, <10><10.95> cmtt10, <12-> cmtt12.
    case "cmtt": return { fontId: `cmtt${design([[8.5, 8], [9.5, 9], [11.5, 10]], 12)}`, atPt: loaded };
    // <-8> cmss8, <9> cmss9, <10><10.95> cmss10, <12><14.4> cmss12, <17.28-> cmss17.
    case "cmss": return { fontId: `cmss${design([[8.5, 8], [9.5, 9], [11.5, 10], [15.84, 12]], 17)}`, atPt: loaded };
    // <5><6> rsfs5, <7> rsfs7, <8-> rsfs10.
    default: return { fontId: `rsfs${design([[6.5, 5], [7.5, 7]], 10)}`, atPt: loaded };
  }
}

/** The sizes LaTeX's omlcmm.fd, omscmsy.fd and ot1cmr.fd declare. */
export const LATEX_COMPUTER_MODERN_SIZES: readonly number[] = [5, 6, 7, 8, 9, 10, 10.95, 12, 14.4, 17.28, 20.74, 24.88];

/**
 * NFSS size substitution for a shape with discrete sizes: a requested size
 * it does not declare loads the nearest declared one (a tie the smaller), so
 * 11.8pt symbols are `cmsy10 at 12pt` and 16pt letters `cmmi12 at 17.28pt`
 * (LuaLaTeX, artifacts/poster-fixes/offsets/cmsizes).
 */
export function nearestNfssSize(atPt: TexLength, sizes: readonly number[]): TexLength {
  const requested = Math.round(atPt * 65536);
  // Outside the declared sizes NFSS would also substitute the end one; the
  // editor keeps scaling there, so that tiny and huge synthetic sizes stay
  // proportional (beamerposter decks reach large sizes through type1cm).
  const first = sizes[0]; const lastSize = sizes.at(-1);
  if (first === undefined || lastSize === undefined || requested < Math.round(first * 65536) || requested > Math.round(lastSize * 65536)) return atPt;
  let best = atPt;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const size of sizes) {
    const distance = Math.abs(Math.round(size * 65536) - requested);
    if (distance === 0) return atPt;
    if (distance < bestDistance) { best = texLength(size); bestDistance = distance; }
  }
  return best;
}

const latexDeclaredMathSizes = [
  { text: 5, script: 5, scriptscript: 5 },
  { text: 6, script: 5, scriptscript: 5 },
  { text: 7, script: 5, scriptscript: 5 },
  { text: 8, script: 6, scriptscript: 5 },
  { text: 9, script: 6, scriptscript: 5 },
  { text: 10, script: 7, scriptscript: 5 },
  { text: 10.95, script: 8, scriptscript: 6 },
  { text: 12, script: 8, scriptscript: 6 },
  { text: 14.4, script: 10, scriptscript: 7 },
  { text: 17.28, script: 12, scriptscript: 10 },
  { text: 20.74, script: 14.4, scriptscript: 12 },
  { text: 24.88, script: 20.74, scriptscript: 17.28 },
] as const;

/**
 * The default declarations from LaTeX's `fontmath.ltx`.
 *
 * NFSS keys these declarations by the exact current font size. The small
 * tolerance only absorbs decimal representation at our typed-point boundary.
 */
export function luaLatexMathStyleAtPt(
  style: TexMathStyle,
  baseAtPt: TexLength
): TexLength {
  if (style === "display" || style === "text") {
    return texLength(baseAtPt);
  }
  const declaration = latexDeclaredMathSizes.find(
    (entry) => Math.abs(entry.text - baseAtPt) < 0.005
  );
  if (declaration) {
    return texLength(
      style === "script" ? declaration.script : declaration.scriptscript
    );
  }
  return texLength(baseAtPt * mathStyleScale(style));
}

function createLuaLatexDefaultMathParameters(
  metricProvider: TexMetricProvider
): TexMathParameters {
  const symbols = metricProvider.resolveFont({ fontId: "cmsy10", atPt: texLength(10) });
  const extension = metricProvider.resolveFont({ fontId: "cmex10", atPt: texLength(10) });
  return {
    axisHeight: requiredFontdimen(symbols, "axisheight"),
    num1: requiredFontdimen(symbols, "num1"),
    num2: requiredFontdimen(symbols, "num2"),
    num3: requiredFontdimen(symbols, "num3"),
    denom1: requiredFontdimen(symbols, "denom1"),
    denom2: requiredFontdimen(symbols, "denom2"),
    sup1: requiredFontdimen(symbols, "sup1"),
    sup2: requiredFontdimen(symbols, "sup2"),
    sup3: requiredFontdimen(symbols, "sup3"),
    sub1: requiredFontdimen(symbols, "sub1"),
    sub2: requiredFontdimen(symbols, "sub2"),
    supDrop: requiredFontdimen(symbols, "supdrop"),
    subDrop: requiredFontdimen(symbols, "subdrop"),
    delim1: requiredFontdimen(symbols, "delim1"),
    delim2: requiredFontdimen(symbols, "delim2"),
    defaultRuleThickness: requiredFontdimen(extension, "defaultrulethickness"),
    bigOpSpacing1: requiredFontdimen(extension, "bigopspacing1"),
    bigOpSpacing2: requiredFontdimen(extension, "bigopspacing2"),
    bigOpSpacing3: requiredFontdimen(extension, "bigopspacing3"),
    bigOpSpacing4: requiredFontdimen(extension, "bigopspacing4"),
    bigOpSpacing5: requiredFontdimen(extension, "bigopspacing5"),
    stackNumUp: texMathStyleParameterValues({
      display: 6.76508,
      text: 4.4373,
      script: 3.29843,
      scriptscript: 2.52066,
    }),
    stackDenomDown: texMathStyleParameterValues({
      display: 6.85951,
      text: 3.44841,
      script: 2.4095,
      scriptscript: 2.65953,
    }),
    stackVGap: texMathStyleParameterValues({
      display: 2.79985,
      text: 1.19994,
      script: 1.01994,
      scriptscript: 0.72853,
    }),
  };
}

function requiredFontdimen(font: ResolvedTexFont, name: string): TexLength {
  const value = font.data.fontdimen[name];
  if (value === undefined) {
    throw new Error(`Font '${font.id}' is missing required math fontdimen '${name}'.`);
  }
  return texLength(value);
}

function texMathStyleParameterValues(values: {
  readonly display: number;
  readonly text: number;
  readonly script: number;
  readonly scriptscript: number;
}): TexMathStyleParameterValues {
  return {
    display: texLength(values.display),
    text: texLength(values.text),
    script: texLength(values.script),
    scriptscript: texLength(values.scriptscript),
  };
}

function mathStyleScale(style: TexMathStyle): number {
  if (style === "script") {
    return 0.7;
  }
  if (style === "scriptscript") {
    return 0.5;
  }
  return 1;
}

/** What LaTeX's `\textsuperscript` and `\textsubscript` read from the math fonts at a text size. */
export interface TexTextScriptMetrics {
  /** `\sf@size`: fontmath.ltx's declared script size, else 0.7 of the text size. */
  readonly scriptSizePt: TexLength;
  /** `\Umathsupshiftup\textstyle`: sup2 of the text-size symbol font. */
  readonly supShiftUp: TexLength;
  /** `\Umathsupbottommin\textstyle`: a quarter of its x-height. */
  readonly supBottomMin: TexLength;
  /** `\Umathsubshiftdown\textstyle`: sub1. */
  readonly subShiftDown: TexLength;
  /** `\Umathsubtopmax\textstyle`: four fifths of the x-height. */
  readonly subTopMax: TexLength;
}

/**
 * LuaTeX derives these text-style parameters from a TFM symbol font's
 * fontdimens (5 x-height, 14 sup2, 16 sub1); latex.ltx's pdfTeX branch of
 * `\textsuperscript@offset` uses the same quantities.
 */
export function texTextScriptMetrics(profile: TexMathFontProfile, atPt: TexLength): TexTextScriptMetrics {
  const symbols = profile.resolveMathFont({ family: "symbols", style: "text", baseAtPt: atPt });
  const dimen = (name: string) => (symbols.data.fontdimen[name] ?? 0) * symbols.atPt;
  const xHeight = Math.abs(dimen("xheight"));
  return {
    scriptSizePt: profile.resolveMathStyleAtPt("script", atPt),
    supShiftUp: texLength(dimen("sup2")),
    supBottomMin: texLength(xHeight / 4),
    subShiftDown: texLength(dimen("sub1")),
    subTopMax: texLength(xHeight * 4 / 5),
  };
}
