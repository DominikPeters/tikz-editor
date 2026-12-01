import { texLength, type TexLength } from "../coordinates.js";
import { COMPUTER_MODERN_OT1_FONTS } from "../fonts/computer-modern-table.js";
import { pdfLatexTextFontFace, type PdfLatexTextFamily, type PdfLatexTextSeries, type PdfLatexTextShape } from "../fonts/pdflatex-text-fonts.js";
import { texFileFontId, texFileFontsAvailable } from "../fonts/tex-file-fonts.js";
import type { GeneratedTexFont, ResolvedTexFont } from "../fonts/types.js";
import type { TexMathAlphabetFontRequest, TexMathFontProfile, TexMathFontRequest } from "./font-profile.js";

/**
 * lmodern.sty's math fonts, as pdfLaTeX sets them: \SetSymbolFont makes the
 * operators OT1/lmr/m/n (bx/n in the bold version), the letters OML/lmm
 * (lmmi, lmmib), the symbols OMS/lmsy (lmsy, lmbsy) and the large symbols
 * OMX/lmex, whose omxlmex.fd declares `<->sfixed*lmex10`: lmex10 at 10pt at
 * every size. \mathbf is OT1/lmr/bx/n, \mathit lmr/m/it (bx/it), \mathsf
 * lmss/m/n (bx/n) and \mathtt lmtt/m/n. Their .fd files declare size ranges,
 * so the range's design is loaded at the size asked for (no nearest-size
 * substitution as with Computer Modern's discrete sizes).
 *
 * The fonts are read from the TeX installation (tex-file-fonts.ts), keyed by
 * slot as the Computer Modern math tables are. A profile wrapped here
 * replaces the Computer Modern fonts that its own rules and the layout's
 * LaTeX defaults choose (cmmi, cmsy, cmex, cmr, cmbx, cmti, cmss, cmtt and
 * the bold math fonts) with the Latin Modern fonts of the same roles: the
 * alphabets and bold symbols of amsbsy and bm (loaded after lmodern) too.
 * While a font loads, or without an installation, the Computer Modern font
 * of its design sets the math.
 */

type SizeRanges = readonly (readonly [number, number])[];

/** omllmm.fd, omslmsy.fd: `<-5.5>` 5, `<5.5-6.5>` 6, …, `<9.5-11>` 10 (lmsy10 from 9.5pt up), `<11->` lmmi12. */
const LMMI_SIZES: SizeRanges = [[0, 5], [5.5, 6], [6.5, 7], [7.5, 8], [8.5, 9], [9.5, 10], [11, 12]];
const LMSY_SIZES: SizeRanges = [[0, 5], [5.5, 6], [6.5, 7], [7.5, 8], [8.5, 9], [9.5, 10]];
/** OML/lmm/b/it and OMS/lmsy/b/n: `<-6>` 5, `<6-8>` 7, `<8->` 10. */
const BOLD_SIZES: SizeRanges = [[0, 5], [6, 7], [8, 10]];

function design(ranges: SizeRanges, atPt: number): number {
  let found = ranges[0]?.[1] ?? 10;
  for (const [from, size] of ranges) if (from <= atPt + 1e-9) found = size;
  return found;
}

/** TeX's names for the math parameters of family 2 (fontdimen 8–22) and family 3 (8–13). */
const SYMBOLS_PARAMS = ["num1", "num2", "num3", "denom1", "denom2", "sup1", "sup2", "sup3", "sub1", "sub2", "supdrop", "subdrop", "delim1", "delim2", "axisheight"] as const;
const EXTENSION_PARAMS = ["defaultrulethickness", "bigopspacing1", "bigopspacing2", "bigopspacing3", "bigopspacing4", "bigopspacing5"] as const;

const named = new WeakMap<GeneratedTexFont, GeneratedTexFont>();

/** A symbol or extension font read from a TFM, with its math parameters under the names the math layout reads. */
function withMathParameterNames(font: ResolvedTexFont, names: readonly string[]): ResolvedTexFont {
  const data = font.data;
  const first = names[0];
  if (first === undefined || data.fontdimen[first] !== undefined || data.fontdimen.param8 === undefined) return font;
  let renamed = named.get(data);
  if (!renamed) {
    const fontdimen = { ...data.fontdimen };
    names.forEach((name, index) => {
      const value = data.fontdimen[`param${index + 8}`];
      if (value !== undefined) fontdimen[name] = value;
    });
    const withNames: GeneratedTexFont = { ...data, fontdimen };
    named.set(data, withNames);
    renamed = withNames;
  }
  return { ...font, data: renamed };
}

/** The Computer Modern design that sets a Latin Modern font while it loads: the same design, else the family's 10pt one. */
function standIn(name: string, fallback: string): string {
  if (Object.hasOwn(COMPUTER_MODERN_OT1_FONTS, name)) return name;
  return Object.hasOwn(COMPUTER_MODERN_OT1_FONTS, fallback) ? fallback : "cmr10";
}

function resolveFile(profile: TexMathFontProfile, tfm: string, cmName: string, atPt: number, params?: readonly string[]): ResolvedTexFont {
  // The OT1 text faces are keyed by slot here, as math reads them: a load of their own.
  const id = texFileFontId(tfm, "U", standIn(cmName, cmName.replace(/\d+$/u, "10")), true, undefined, tfm.startsWith("rm-") ? "math" : undefined);
  const font = profile.metricProvider.resolveFont({ fontId: id, atPt: texLength(atPt) });
  return params ? withMathParameterNames(font, params) : font;
}

function lmFamilyFont(profile: TexMathFontProfile, family: PdfLatexTextFamily, series: PdfLatexTextSeries, shape: PdfLatexTextShape, atPt: number, cmName: string): ResolvedTexFont | null {
  const face = pdfLatexTextFontFace("OT1", family, series, shape, atPt);
  return face ? resolveFile(profile, face.tfm, cmName, face.atPt) : null;
}

const CM_TEXT_FACES: readonly (readonly [RegExp, PdfLatexTextFamily, PdfLatexTextSeries, PdfLatexTextShape])[] = [
  [/^cmr\d+$/u, "lmr", "m", "n"],
  [/^cmbx\d+$/u, "lmr", "bx", "n"],
  [/^cmti\d+$/u, "lmr", "m", "it"],
  [/^cmbxti\d+$/u, "lmr", "bx", "it"],
  [/^cmss\d+$/u, "lmss", "m", "n"],
  [/^cmssbx\d+$/u, "lmss", "bx", "n"],
  [/^cmtt\d+$/u, "lmtt", "m", "n"],
];

/**
 * The Latin Modern font of a Computer Modern math font's role, at the size
 * `atPt` the math style asks for; other fonts (AMS, the Beamer text faces)
 * are kept.
 */
function latinModernFont(profile: TexMathFontProfile, font: ResolvedTexFont, atPt: number): ResolvedTexFont {
  const id = font.id;
  const math = /^cm(mib|bsy|mi|sy|ex)\d+$/u.exec(id)?.[1];
  switch (math) {
    case "mi": return resolveFile(profile, `lmmi${design(LMMI_SIZES, atPt)}`, id, atPt);
    case "mib": return resolveFile(profile, `lmmib${design(BOLD_SIZES, atPt)}`, id, atPt);
    case "sy": return resolveFile(profile, `lmsy${design(LMSY_SIZES, atPt)}`, id, atPt, SYMBOLS_PARAMS);
    case "bsy": return resolveFile(profile, `lmbsy${design(BOLD_SIZES, atPt)}`, id, atPt, SYMBOLS_PARAMS);
    case "ex": return resolveFile(profile, "lmex10", id, 10, EXTENSION_PARAMS);
    case undefined: break;
    default: break;
  }
  const text = CM_TEXT_FACES.find(([pattern]) => pattern.test(id));
  return (text ? lmFamilyFont(profile, text[1], text[2], text[3], atPt, id) : null) ?? font;
}

const wrapped = new WeakMap<TexMathFontProfile, TexMathFontProfile>();

/** `profile` with lmodern's math fonts in place of Computer Modern's (the same profile without a TeX installation to read them from). */
export function withLatinModernMathFonts(profile: TexMathFontProfile): TexMathFontProfile {
  const known = wrapped.get(profile);
  if (known) return known;
  const styleAtPt = (request: TexMathFontRequest): TexLength => profile.resolveMathStyleAtPt(request.style, texLength(request.baseAtPt ?? 10));
  const result: TexMathFontProfile = Object.freeze({
    ...profile,
    resolveMathFont(request: TexMathFontRequest): ResolvedTexFont {
      const font = profile.resolveMathFont(request);
      return texFileFontsAvailable() ? latinModernFont(profile, font, styleAtPt(request)) : font;
    },
    resolveBoldMathFont(request: TexMathFontRequest): ResolvedTexFont | null {
      const font = profile.resolveBoldMathFont?.(request) ?? null;
      return font && texFileFontsAvailable() ? latinModernFont(profile, font, styleAtPt(request)) : font;
    },
    resolveMathAlphabetFont(request: TexMathAlphabetFontRequest): ResolvedTexFont | null {
      const font = profile.resolveMathAlphabetFont?.(request) ?? null;
      return font && texFileFontsAvailable() ? latinModernFont(profile, font, profile.resolveMathStyleAtPt(request.style, request.baseAtPt)) : font;
    },
    replaceDefaultMathFont(font: ResolvedTexFont, atPt: TexLength): ResolvedTexFont {
      const replaced = profile.replaceDefaultMathFont?.(font, atPt) ?? font;
      return texFileFontsAvailable() ? latinModernFont(profile, replaced, atPt) : replaced;
    },
  });
  wrapped.set(profile, result);
  wrapped.set(result, result);
  return result;
}
