import { COMPUTER_MODERN_OT1_FONTS } from "./computer-modern-table.js";
import { PDFLATEX_TEXT_BEAMER_SHAPES, PDFLATEX_TEXT_DECLARED_SIZES, PDFLATEX_TEXT_SHAPES } from "./data/pdflatex-text/index.generated.js";
import { texFileFontId, type TexFileFontId } from "./tex-file-fonts.js";

/**
 * The fonts pdfLaTeX sets OT1 text in: Computer Modern's (cmr10, cmss10 at
 * 10.95pt, cmti7, …), and with lmodern Latin Modern's Type 1 fonts in OT1
 * and T1 (rm-lmr10, ec-lmss10, …), whose heights and depths are their TFMs'
 * rather than the outlines' that LuaLaTeX reads from the OpenType fonts.
 * They are read from the TeX installation the platform offers, as font
 * packages' faces are (tex-file-fonts.ts: the TFM, and the Type 1 font and
 * encoding pdftex.map names); only which face NFSS loads is generated here.
 */
export type PdfLatexTextEncoding = "OT1" | "T1";
export type PdfLatexTextFamily = "cmr" | "cmss" | "cmtt" | "lmr" | "lmss" | "lmtt";
export type PdfLatexTextSeries = "m" | "b" | "bx";
export type PdfLatexTextShape = "n" | "it" | "sl" | "sc";

/**
 * The face pdfLaTeX loads for an NFSS font (its TFM name) and the size it is
 * loaded at: Computer Modern's families declare sizes (the nearest is
 * loaded, the lower on a tie, at that size: \Huge's 24.88pt above 24.88pt in
 * article), Latin Modern's size ranges (the range's face at the size asked
 * for). `documentClass` "beamer" takes beamerbasefont.sty's own OT1 cmr and
 * cmss declarations. T1's Computer Modern faces are the EC fonts
 * (encoded-fonts.ts).
 */
export function pdfLatexTextFontFace(
  encoding: PdfLatexTextEncoding,
  family: PdfLatexTextFamily,
  series: PdfLatexTextSeries,
  shape: PdfLatexTextShape,
  atPt: number,
  documentClass: "standard" | "beamer" = "standard"
): { readonly tfm: string; readonly atPt: number } | undefined {
  const latinModern = family.startsWith("lm");
  if (encoding === "T1" && !latinModern) return undefined;
  const key = `${family}/${series}/${shape}`;
  const runs = (documentClass === "beamer" && Object.hasOwn(PDFLATEX_TEXT_BEAMER_SHAPES, key) ? PDFLATEX_TEXT_BEAMER_SHAPES[key] : undefined)
    ?? (Object.hasOwn(PDFLATEX_TEXT_SHAPES, key) ? PDFLATEX_TEXT_SHAPES[key] : undefined);
  if (!runs) return undefined;
  let size = atPt;
  if (!latinModern) {
    const declared = PDFLATEX_TEXT_DECLARED_SIZES[documentClass][family] ?? PDFLATEX_TEXT_DECLARED_SIZES.standard[family] ?? [];
    let best: number | undefined;
    for (const candidate of declared) if (best === undefined || Math.abs(candidate - atPt) < Math.abs(best - atPt)) best = candidate;
    if (best !== undefined) size = best;
  }
  let face: string | undefined;
  for (const [from, name] of runs) if (from <= size + 1e-9) face = name;
  if (!face) return undefined;
  return { tfm: latinModern ? `${encoding === "T1" ? "ec" : "rm"}-${face}` : face, atPt: size };
}

/**
 * The font read from the TeX installation for a face (above): keyed through
 * its encoding's slot table (OT1's accented letters as \accent composites),
 * set in the Latin Modern face of its design while it loads or when it
 * cannot be read, and never hyphenated in the typewriter families
 * (\hyphenchar -1 in ot1cmtt.fd, ot1lmtt.fd and t1lmtt.fd).
 */
export function pdfLatexTextFontId(tfm: string): TexFileFontId {
  const typewriter = /^(?:(?:rm|ec)-lmt|cm(?:tt|itt|sltt|tcsc))/u.test(tfm);
  return texFileFontId(tfm, tfm.startsWith("ec-") ? "T1" : "OT1", pdfLatexTextFontStandIn(tfm), !typewriter);
}

const CM_LM_NAMES: readonly (readonly [RegExp, string])[] = [
  [/^cmbxti/u, "lmbxi"], [/^cmbxsl/u, "lmbxo"], [/^cmssbx/u, "lmssbx"], [/^cmssi/u, "lmsso"], [/^cmsltt/u, "lmtto"],
  [/^cmitt/u, "lmtti"], [/^cmtcsc/u, "lmtcsc"], [/^cmcsc/u, "lmcsc"], [/^cmti/u, "lmri"], [/^cmsl/u, "lmro"], [/^cm/u, "lm"],
];

/** Latin Modern's Type 1 faces by the OpenType faces of their designs. */
const LM_OPENTYPE: readonly (readonly [RegExp, (size: string) => string])[] = [
  [/^lmr(\d+)$/u, size => `lmroman${size}-regular`],
  [/^lmri(\d+)$/u, size => `lmroman${size}-italic`],
  [/^lmro(\d+)$/u, size => `lmromanslant${size}-regular`],
  [/^lmcsc10$/u, () => "lmromancaps10-regular"],
  [/^lmbx(\d+)$/u, size => `lmroman${size}-bold`],
  [/^lmbxi10$/u, () => "lmroman10-bolditalic"],
  [/^lmbxo10$/u, () => "lmromanslant10-bold"],
  [/^lmbo?10$/u, () => "lmromandemi10-regular"],
  [/^lmss(\d+)$/u, size => `lmsans${size}-regular`],
  [/^lmsso(\d+)$/u, size => `lmsans${size}-oblique`],
  [/^lmssbx10$/u, () => "lmsans10-bold"],
  [/^lmssbo10$/u, () => "lmsans10-boldoblique"],
  [/^lmtt(\d+)$/u, size => `lmmono${size}-regular`],
  [/^lmtti10$/u, () => "lmmono10-italic"],
  [/^lmtto10$/u, () => "lmmonoslant10-regular"],
  [/^lmtcsc10$/u, () => "lmmonocaps10-regular"],
  [/^lmtk10$/u, () => "lmmonolt10-bold"],
  [/^lmtko10$/u, () => "lmmonolt10-boldoblique"],
];

/** The vendored Latin Modern face of a TFM's design (Computer Modern's counterpart for cm faces). */
export function pdfLatexTextFontStandIn(tfm: string): string {
  let face = /^(?:rm|ec)-/u.test(tfm) ? tfm.slice(3) : undefined;
  if (face === undefined) {
    const rule = CM_LM_NAMES.find(([pattern]) => pattern.test(tfm));
    face = rule ? tfm.replace(rule[0], rule[1]) : tfm;
  }
  for (const [pattern, name] of LM_OPENTYPE) {
    const match = pattern.exec(face);
    if (!match) continue;
    const openType = name(match[1] ?? "");
    return Object.hasOwn(COMPUTER_MODERN_OT1_FONTS, openType) ? openType : "lmroman10-regular";
  }
  return "lmroman10-regular";
}
