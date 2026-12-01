import { texLength, type TexLength } from "../coordinates.js";
import { isBbmTexFontId } from "../fonts/bbm-fonts.js";
import { texFileFontId, texFileFontSourceLabel } from "../fonts/tex-file-fonts.js";
import type { ResolvedTexFont, TexMetricProvider } from "../fonts/types.js";
import type { TexMathAlphabetCommand } from "./ir.js";
import type { TexMathFontProfile } from "./font-profile.js";
import { mayLoadTexMathFontPackage, scanTexPreamble, texPreambleMathFontPackageUses } from "../fonts/preamble-fonts.js";
import { withLatinModernMathFonts } from "./latin-modern-math.js";

/**
 * Math alphabets and symbol fonts of LaTeX packages whose fonts are U-encoded
 * (a slot per character, no text encoding): bbm (\mathbbm, \mathbbmss,
 * \mathbbmtt; fonts vendored as traced outlines, bbm-fonts.ts), dsfont
 * (\mathds), bbold (which redeclares \mathbb) and pifont (\ding,
 * \Pisymbol); the last three are read from the TeX installation
 * (tex-file-fonts.ts), with a Computer Modern or AMS stand-in without one.
 */

/** What a preamble's packages change in existing math alphabets. */
export interface TexMathFontPackages {
  /**
   * lmodern (under pdfLaTeX, without `nomath`): the math fonts are Latin
   * Modern's, read from the TeX installation (latin-modern-math.ts).
   */
  readonly latinModern?: boolean;
  /** bbold: `\mathbb` is U/bbold (digits, Greek capitals and letters). */
  readonly bbold?: boolean;
  /** dsfont's `sans` option: `\mathds` is U/dsss rather than U/dsrom. */
  readonly dsfontSans?: boolean;
}

/** The packages a preamble loads, as literal `\usepackage` lines name them (in a TikZ document or a deck). */
export interface TexMathFontPackageUse {
  readonly name: "bbm" | "dsfont" | "bbold" | "pifont";
  readonly options: readonly string[];
  /** Offsets of the `\usepackage` command in the scanned text. */
  readonly from: number;
  readonly to: number;
}

/**
 * The symbol-font packages a preamble loads, in order. Comments are skipped;
 * loads through macros or files are not followed.
 */
export function scanTexMathFontPackageUses(preamble: string): TexMathFontPackageUse[] {
  if (!mayLoadTexMathFontPackage(preamble)) return [];
  return texPreambleMathFontPackageUses(scanTexPreamble(preamble).loads);
}

/**
 * What the packages change: bbold declares `\mathbb` as its own alphabet
 * (amsfonts declares it only where it is undefined, so bbold wins in either
 * order), and dsfont's `sans` option selects the sans serif double-stroke
 * font.
 */
export function texMathFontPackagesFromUses(uses: readonly TexMathFontPackageUse[]): TexMathFontPackages | null {
  let bbold = false;
  let dsfontSans = false;
  for (const use of uses) {
    if (use.name === "bbold") bbold = true;
    if (use.name === "dsfont" && use.options.includes("sans")) dsfontSans = true;
  }
  if (!bbold && !dsfontSans) return null;
  return { ...(bbold ? { bbold: true } : {}), ...(dsfontSans ? { dsfontSans: true } : {}) };
}

/** A math font profile whose alphabets follow the packages (the same profile when there are none). */
const packagedProfiles = new WeakMap<TexMathFontProfile, Map<string, TexMathFontProfile>>();
export function withTexMathFontPackages(profile: TexMathFontProfile, packages: TexMathFontPackages | null | undefined): TexMathFontProfile {
  if (!packages || profile.mathFontPackages) return profile;
  const key = JSON.stringify(packages);
  let byKey = packagedProfiles.get(profile);
  if (!byKey) packagedProfiles.set(profile, byKey = new Map<string, TexMathFontProfile>());
  let packaged = byKey.get(key);
  if (!packaged) {
    const withPackages = Object.freeze({ ...profile, mathFontPackages: packages });
    byKey.set(key, packaged = packages.latinModern === true ? withLatinModernMathFonts(withPackages) : withPackages);
  }
  return packaged;
}

/** The commands through which a document uses each package's fonts read from a TeX installation. */
const PACKAGE_COMMANDS: Readonly<Record<"dsfont" | "bbold" | "pifont", RegExp>> = {
  dsfont: /\\mathds(?![A-Za-z])/u,
  bbold: /\\(?:mathbb|textbb|bbfamily)(?![A-Za-z])/u,
  pifont: /\\(?:ding|Pisymbol|Pifont|dingline|dingfill|Pifill|Piline)(?![A-Za-z])/u,
};

/** The fonts of a package, as tex-file-fonts.ts declares them. */
const PACKAGE_FONTS: Readonly<Record<"dsfont" | "bbold" | "pifont", readonly string[]>> = {
  dsfont: ["dsrom8", "dsrom10", "dsrom12", "dsss8", "dsss10", "dsss12"],
  bbold: ["bbold5", "bbold6", "bbold7", "bbold8", "bbold9", "bbold10", "bbold12", "bbold17"],
  pifont: ["pzdr", "psyr"],
};

export interface TexMathFontPackageWarning {
  readonly use: TexMathFontPackageUse;
  /** `unavailable`: the platform reads no TeX installation; `missing`: the installation lacks a file. */
  readonly kind: "unavailable" | "missing";
  readonly message: string;
}

/**
 * Warnings at the `\usepackage` of dsfont, bbold and pifont when the
 * document uses their commands (`body`) but their fonts cannot be read:
 * without a TeX installation (the web preview), or when it lacks a file,
 * which shows once a render has tried to load the font. A stand-in draws
 * the symbols meanwhile (resolveTexMathPackageAlphabetFont).
 */
export function texMathFontPackageWarnings(
  uses: readonly TexMathFontPackageUse[],
  body: string,
  failure: (fontId: string) => string | undefined,
  available: boolean
): TexMathFontPackageWarning[] {
  const warnings: TexMathFontPackageWarning[] = [];
  const reported = new Set<string>();
  for (const use of uses) {
    if (use.name === "bbm" || reported.has(use.name) || !PACKAGE_COMMANDS[use.name].test(body)) continue;
    reported.add(use.name);
    if (!available) {
      warnings.push({ use, kind: "unavailable",
        message: `The fonts of the package '${use.name}' are not available to this preview, which reads them from a TeX installation; its symbols are drawn in a substitute font.` });
      continue;
    }
    const failures = new Set(PACKAGE_FONTS[use.name].map(name => failure(`tex:${name}`)).filter((text): text is string => text !== undefined));
    for (const text of failures) {
      warnings.push({ use, kind: "missing", message: `Package '${use.name}': ${text} in ${texFileFontSourceLabel()}. Its symbols are drawn in a substitute font.` });
    }
  }
  return warnings;
}

/** The package alphabets this module resolves (`mathbb` only under bbold). */
export type TexMathPackageAlphabet = "mathbbm" | "mathbbmss" | "mathbbmtt" | "mathds" | "pzd" | "psy";

export function isTexMathPackageAlphabet(alphabet: TexMathAlphabetCommand | undefined): alphabet is TexMathPackageAlphabet {
  return alphabet === "mathbbm" || alphabet === "mathbbmss" || alphabet === "mathbbmtt" || alphabet === "mathds" ||
    alphabet === "pzd" || alphabet === "psy";
}

type SizeTable = readonly (readonly [number, string])[];

// The .fd files' size declarations (ubbm.fd, ubbmss.fd, ubbmtt.fd,
// Ubbold.fd): a size they do not list loads the nearest one they do (NFSS's
// size substitution).
const BBM_SIZES: SizeTable = [[5, "bbm5"], [6, "bbm6"], [7, "bbm7"], [8, "bbm8"], [9, "bbm9"], [10, "bbm10"], [10.95, "bbm10"],
  [12, "bbm12"], [14.4, "bbm12"], [17.28, "bbm17"], [20.74, "bbm17"], [24.88, "bbm17"]];
const BBMSS_SIZES: SizeTable = [[5, "bbmss8"], [6, "bbmss8"], [7, "bbmss8"], [8, "bbmss8"], [9, "bbmss9"], [10, "bbmss10"], [10.95, "bbmss10"],
  [12, "bbmss12"], [14.4, "bbmss12"], [17.28, "bbmss17"], [20.74, "bbmss17"], [24.88, "bbmss17"]];
// The bold math version (\boldmath): ubbm.fd's U/bbm/bx/n and ubbmss.fd's
// U/bbmss/bx/n; \mathbbmtt has no bold version.
const BBMBX_SIZES: SizeTable = [[5, "bbmbx5"], [6, "bbmbx6"], [7, "bbmbx7"], [8, "bbmbx8"], [9, "bbmbx9"], [10, "bbmbx10"], [10.95, "bbmbx10"],
  [12, "bbmbx12"], [14.4, "bbmbx12"], [17.28, "bbmbx12"], [20.74, "bbmbx12"], [24.88, "bbmbx12"]];
const BBMSSBX_SIZES: SizeTable = [5, 6, 7, 8, 9, 10, 10.95, 12, 14.4, 17.28, 20.74, 24.88].map(size => [size, "bbmssbx10"] as const);
const BBMTT_SIZES: SizeTable = [[5, "bbmtt8"], [6, "bbmtt8"], [7, "bbmtt8"], [8, "bbmtt8"], [9, "bbmtt9"], [10, "bbmtt10"], [10.95, "bbmtt10"],
  [12, "bbmtt12"], [14.4, "bbmtt12"], [17.28, "bbmtt12"], [20.74, "bbmtt12"], [24.88, "bbmtt12"]];
const BBOLD_SIZES: SizeTable = [[5, "bbold5"], [6, "bbold6"], [7, "bbold7"], [8, "bbold8"], [9, "bbold9"], [10, "bbold10"], [10.95, "bbold10"],
  [12, "bbold12"], [14.4, "bbold12"], [17.28, "bbold17"], [20.74, "bbold17"], [24.88, "bbold17"]];

/**
 * The design NFSS loads at `atPt`, and the size it loads it at: the nearest
 * declared size, beyond the table's ends too (pdfLaTeX sets \mathbbm at 30pt
 * at 24.88pt, while Computer Modern keeps scaling in the editor, see
 * nearestNfssSize, as type1cm makes it in TeX).
 */
function sizedDesign(table: SizeTable, atPt: TexLength): { readonly design: string; readonly atPt: TexLength } {
  const requested = Math.round(atPt * 65536);
  let best = table[0];
  for (const entry of table) {
    if (!best || Math.abs(Math.round(entry[0] * 65536) - requested) < Math.abs(Math.round(best[0] * 65536) - requested)) best = entry;
  }
  if (!best) return { design: "", atPt };
  return { design: best[1], atPt: Math.round(best[0] * 65536) === requested ? atPt : texLength(best[0]) };
}

/** Udsrom.fd and Udsss.fd: `<-10>` 8, `<10-12>` 10, `<12->` 12; a range scales the design to the size. */
function dsfontDesign(sans: boolean, atPt: TexLength): string {
  const design = atPt < 10 ? 8 : atPt < 12 ? 10 : 12;
  return `${sans ? "dsss" : "dsrom"}${design}`;
}

/** The character codes an alphabet applies to: math characters of class 7 (letters, digits, and for bbold the Greek capitals). */
const GREEK_CAPITALS = ["\\Gamma", "\\Delta", "\\Theta", "\\Lambda", "\\Xi", "\\Pi", "\\Sigma", "\\Upsilon", "\\Phi", "\\Psi", "\\Omega"];

/** The slot a symbol takes in a package alphabet, or null when the alphabet does not apply to it (it keeps its math font). */
export function texMathPackageAlphabetCode(alphabet: TexMathAlphabetCommand, text: string, packages: TexMathFontPackages | undefined): number | null {
  if (alphabet === "pzd" || alphabet === "psy") return text.length === 1 ? text.charCodeAt(0) : null;
  if (/^[A-Za-z0-9]$/u.test(text)) return text.charCodeAt(0);
  // \Gamma is mathchar "7000: under bbold's \mathbb, slot 0 of bbold (its Γ).
  if (alphabet === "mathbb" && packages?.bbold === true) {
    const index = GREEK_CAPITALS.indexOf(text);
    if (index >= 0) return index;
  }
  return null;
}

export interface TexMathPackageAlphabetFont {
  readonly font: ResolvedTexFont;
  /** The slot drawn, which a stand-in may map to its own. */
  readonly code: number;
}

/** Fonts declared once: `texFileFontId` keeps the first declaration. */
function fileFont(tfm: string, standIn: string): string {
  return texFileFontId(tfm, "U", standIn, false);
}

/**
 * The font and slot a package alphabet sets `code` in at `atPt` (in the bold
 * math version when `bold`: bbm's bold designs), or null when
 * the font lacks the character (TeX leaves it out: "Missing character").
 * While a font loads, or without a TeX installation to read it from, a
 * stand-in sets the character: Computer Modern for bbm; AMS blackboard bold
 * for dsfont's and bbold's capitals, Roman for their other characters; and
 * for dingbats a check mark, a cross or a bullet from the AMS and Computer
 * Modern symbol fonts.
 */
export function resolveTexMathPackageAlphabetFont(
  alphabet: TexMathPackageAlphabet | "mathbb",
  code: number,
  atPt: TexLength,
  packages: TexMathFontPackages | undefined,
  metricProvider: TexMetricProvider,
  bold = false
): TexMathPackageAlphabetFont | null {
  let fontId: string;
  let loadAtPt = atPt;
  switch (alphabet) {
    case "mathbbm":
    case "mathbbmss":
    case "mathbbmtt": {
      const table = alphabet === "mathbbm" ? bold ? BBMBX_SIZES : BBM_SIZES : alphabet === "mathbbmss" ? bold ? BBMSSBX_SIZES : BBMSS_SIZES : BBMTT_SIZES;
      const sized = sizedDesign(table, atPt);
      fontId = sized.design;
      loadAtPt = sized.atPt;
      break;
    }
    case "mathds":
      fontId = fileFont(dsfontDesign(packages?.dsfontSans === true, atPt), "msbm10");
      break;
    case "mathbb": {
      const sized = sizedDesign(BBOLD_SIZES, atPt);
      fontId = fileFont(sized.design, "msbm10");
      loadAtPt = sized.atPt;
      break;
    }
    case "pzd":
      fontId = fileFont("pzdr", "cmsy10");
      break;
    case "psy":
      fontId = fileFont("psyr", "cmsy10");
      break;
  }
  const font = metricProvider.resolveFont({ fontId, atPt: texLength(loadAtPt) });
  if (font.id === fontId || isBbmTexFontId(fontId)) {
    // The font itself (or bbm's Computer Modern stand-in, which has its characters).
    return font.data.chars[String(code)] ? { font, code } : null;
  }
  return standInGlyph(alphabet, code, font, atPt, metricProvider);
}

function standInGlyph(
  alphabet: TexMathAlphabetCommand,
  code: number,
  standIn: ResolvedTexFont,
  atPt: TexLength,
  metricProvider: TexMetricProvider
): TexMathPackageAlphabetFont | null {
  if (alphabet === "pzd" || alphabet === "psy") {
    // ✓ and ✔ (51, 52), ✕ to ✘ (53–56): the AMS check mark and the cross; anything else a bullet.
    if (alphabet === "pzd" && (code === 51 || code === 52)) return { font: metricProvider.resolveFont({ fontId: "msam10", atPt }), code: 0x58 };
    if (alphabet === "pzd" && code >= 53 && code <= 56) return { font: standIn, code: 2 };
    return { font: standIn, code: 15 };
  }
  if (code >= 65 && code <= 90 && standIn.data.chars[String(code)]) return { font: standIn, code };
  const roman = metricProvider.resolveFont({ fontId: "cmr10", atPt });
  return roman.data.chars[String(code)] ? { font: roman, code } : null;
}
