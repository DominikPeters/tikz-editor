import { TEX_FILE_FONT_PACKAGES, TEX_FILE_FONT_SCALES, TEX_FILE_FONT_SHAPES } from "./data/tex-file-faces.generated.js";

/**
 * The pdfLaTeX font packages whose faces are read from a TeX installation
 * (tex-file-fonts.ts), and the face NFSS loads for each family they set, as
 * scripts/generate-tex-file-font-data.mjs probed it from pdfLaTeX.
 */
export type TexFileFontPackage = "times" | "helvet" | "newtxtext";
export type TexFileFontEncoding = "OT1" | "T1";
export type TexFileFontRole = "rm" | "sf" | "tt";
export type TexFileFontSeries = "m" | "b" | "bx";
export type TexFileFontShape = "n" | "it" | "sl" | "sc";

export function isTexFileFontPackage(name: string): name is TexFileFontPackage {
  return Object.hasOwn(TEX_FILE_FONT_PACKAGES, name);
}

/** A package as a preamble loads it; `scaled` is helvet's key (`scaled` alone is .95). */
export interface TexFileFontPackageUse {
  readonly name: TexFileFontPackage;
  readonly scaled?: string;
}

/**
 * The text families after a preamble's font packages: \rmdefault,
 * \sfdefault and \ttdefault where a package changed them, whether
 * \familydefault became \rmdefault (newtxtext does so, also in Beamer), and
 * the factor NFSS scales a family by.
 */
export interface TexFileFontSetup {
  readonly encoding: TexFileFontEncoding;
  readonly families: Readonly<Partial<Record<TexFileFontRole, string>>>;
  readonly familyDefault?: "rm";
  readonly scales: Readonly<Record<string, string>>;
  /** The packages, in loading order. */
  readonly packages: readonly TexFileFontPackage[];
}

/** What the packages set, applied in loading order (each package sets the families it names). */
export function texFileFontSetup(uses: readonly TexFileFontPackageUse[], encoding: TexFileFontEncoding): TexFileFontSetup | null {
  if (uses.length === 0) return null;
  const families: Partial<Record<TexFileFontRole, string>> = {};
  const scales: Record<string, string> = {};
  let familyDefault: "rm" | undefined;
  for (const use of uses) {
    const entry = TEX_FILE_FONT_PACKAGES[use.name];
    if (!entry) continue;
    for (const role of ["rm", "sf", "tt"] as const) {
      const family = entry[role];
      if (family === undefined) continue;
      families[role] = family;
      const scale = Object.hasOwn(TEX_FILE_FONT_SCALES, family) ? TEX_FILE_FONT_SCALES[family] : undefined;
      if (scale !== undefined) scales[family] = scale;
    }
    // newtxtext's \renewcommand{\familydefault}{\rmdefault}.
    if (entry.familyDefault === "rm") familyDefault = "rm";
    // helvet's `scaled` key sets the factor its .fd files load phv with.
    if (use.name === "helvet" && use.scaled !== undefined) scales.phv = use.scaled;
  }
  return {
    encoding,
    families,
    ...(familyDefault ? { familyDefault } : {}),
    scales,
    packages: uses.map(use => use.name),
  };
}

/**
 * TeX's `<factor><dimen>` (scan_dimen with an internal dimension): the
 * factor's decimals rounded to 2^-16 as round_decimals does, then
 * xn_over_d. NFSS's `s*[factor]` loads a face at this size, in sp.
 */
export function texScaledSizeSp(sizePt: number, factor: string): number {
  const [integer = "0", fraction = ""] = factor.trim().split(".");
  let a = 0;
  for (const digit of fraction.slice(0, 17).split("").reverse()) a = Math.floor((a + Number(digit) * 2 ** 17) / 10);
  const f = Math.floor((a + 1) / 2);
  const v = Math.round(sizePt * 65_536);
  return (Number(integer) || 0) * v + Math.floor((v * f) / 65_536);
}

/** A face NFSS loads: its TFM, and the size it is loaded at (the requested size, or scaled). */
export interface TexFileFontFace {
  readonly tfm: string;
  readonly atPt: number;
  readonly encoding: TexFileFontEncoding;
  readonly role: TexFileFontRole;
  /** False for a family whose faces have \hyphenchar -1 (Courier, newtxtext's typewriter): TeX never hyphenates them. */
  readonly hyphenates: boolean;
}

const UNHYPHENATED_FAMILIES = new Set(Object.values(TEX_FILE_FONT_PACKAGES).flatMap(entry => entry.noHyphenation ?? []));

/**
 * The face of `family` (an NFSS family a package sets, as `phv`) in a
 * series and shape at a size, as NFSS loads it: the .fd's face for the
 * shape (or the substitution it names), scaled by the family's factor.
 */
export function texFileFontFace(
  setup: TexFileFontSetup,
  role: TexFileFontRole,
  series: TexFileFontSeries,
  shape: TexFileFontShape,
  sizePt: number
): TexFileFontFace | null {
  const family = setup.families[role];
  if (family === undefined) return null;
  const key = `${setup.encoding}/${family}/${series}/${shape}`;
  const entry = Object.hasOwn(TEX_FILE_FONT_SHAPES, key) ? TEX_FILE_FONT_SHAPES[key] : undefined;
  if (entry === undefined) return null;
  let tfm: string | undefined;
  if (typeof entry === "string") tfm = entry;
  else {
    let best: readonly [number, string] | undefined;
    for (const sized of entry) if (!best || Math.abs(sized[0] - sizePt) < Math.abs(best[0] - sizePt)) best = sized;
    tfm = best?.[1];
  }
  if (tfm === undefined) return null;
  const scale = setup.scales[family];
  const atPt = scale === undefined ? sizePt : texScaledSizeSp(sizePt, scale) / 65_536;
  return { tfm, atPt, encoding: setup.encoding, role, hyphenates: !UNHYPHENATED_FAMILIES.has(family) };
}
