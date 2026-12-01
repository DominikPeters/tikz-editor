import { TEX_FILE_FONT_DIMENS, TEX_FILE_FONT_PACKAGES, TEX_FILE_FONT_SCALES, TEX_FILE_FONT_SHAPES } from "./data/tex-file-faces.generated.js";
import { texFileFontId, type TexFileFontId } from "./tex-file-fonts.js";

/**
 * The pdfLaTeX font packages whose faces are read from a TeX installation
 * (tex-file-fonts.ts), and the face NFSS loads for each family they set, as
 * scripts/generate-tex-file-font-data.mjs probed it from pdfLaTeX.
 */
export type TexFileFontPackage = "times" | "helvet" | "newtxtext" | "courier" | "mathptmx" | "txfonts" | "inconsolata" | "zi4";
export type TexFileFontEncoding = "OT1" | "T1";
export type TexFileFontRole = "rm" | "sf" | "tt";
export type TexFileFontSeries = "m" | "b" | "bx";
export type TexFileFontShape = "n" | "it" | "sl" | "sc";

export function isTexFileFontPackage(name: string): name is TexFileFontPackage {
  return Object.hasOwn(TEX_FILE_FONT_PACKAGES, name);
}

/**
 * A package as a preamble loads it: the factor of its `scaled` key (helvet's,
 * inconsolata's), and the variant its options select (inconsolata's `varl`
 * and `varqu`: its faces' names end in this number instead of 0).
 */
export interface TexFileFontPackageUse {
  readonly name: TexFileFontPackage;
  readonly scaled?: string;
  readonly variant?: number;
}

/** A package's use from its options: `scaled` alone is the package's own factor (helvet's .95); other options are not read. */
export function texFileFontPackageUse(name: TexFileFontPackage, options: readonly string[]): TexFileFontPackageUse {
  const entry = TEX_FILE_FONT_PACKAGES[name];
  let scaled: string | undefined;
  let variant = 0;
  for (const raw of options) {
    const option = raw.trim();
    const scale = /^scaled?\s*(?:=\s*(?<factor>\d*\.?\d+))?$/u.exec(option);
    if (scale && entry?.scaled) scaled = scale.groups?.factor ?? entry.scaled.bare ?? "1";
    const number = entry?.variants && Object.hasOwn(entry.variants, option) ? entry.variants[option] : undefined;
    if (number !== undefined) variant += number;
  }
  return { name, ...(scaled !== undefined ? { scaled } : {}), ...(variant !== 0 ? { variant } : {}) };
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
  /** The variant a family's faces are loaded in (inconsolata's options), when not 0. */
  readonly variants?: Readonly<Record<string, number>>;
  /** The packages, in loading order. */
  readonly packages: readonly TexFileFontPackage[];
}

/**
 * What the packages set, applied in loading order (each package sets the
 * families it names). A family's factor and variant are its .fd file's,
 * which read what the package's options defined: they stay when a later
 * package names the family again (helvet's `scaled` survives times).
 */
export function texFileFontSetup(uses: readonly TexFileFontPackageUse[], encoding: TexFileFontEncoding): TexFileFontSetup | null {
  if (uses.length === 0) return null;
  const families: Partial<Record<TexFileFontRole, string>> = {};
  const scales: Record<string, string> = {};
  const variants: Record<string, number> = {};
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
    // A `scaled` key sets the factor the package's .fd files load its family with.
    if (entry.scaled && use.scaled !== undefined) scales[entry.scaled.family] = use.scaled;
    const variantFamily = entry.tt ?? entry.sf ?? entry.rm;
    if (entry.variants && use.variant !== undefined && variantFamily !== undefined) variants[variantFamily] = use.variant;
  }
  return {
    encoding,
    families,
    ...(familyDefault ? { familyDefault } : {}),
    scales,
    ...(Object.keys(variants).length > 0 ? { variants } : {}),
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
  /** \fontdimen values the family's load code sets, as factors of the face's quad (inconsolata's interword space). */
  readonly fontdimens?: Readonly<Record<string, number>>;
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
  const variant = setup.variants?.[family];
  if (variant !== undefined) tfm = tfm.replace(/-0$/u, `-${variant}`);
  const scale = setup.scales[family];
  const atPt = scale === undefined ? sizePt : texScaledSizeSp(sizePt, scale) / 65_536;
  const fontdimens = Object.hasOwn(TEX_FILE_FONT_DIMENS, family) ? TEX_FILE_FONT_DIMENS[family] : undefined;
  return { tfm, atPt, encoding: setup.encoding, role, hyphenates: !UNHYPHENATED_FAMILIES.has(family), ...(fontdimens ? { fontdimens } : {}) };
}

/** The Latin Modern face that sets a package face's text while it loads, or when the TeX installation lacks it. */
export function texFileFontStandInFace(role: TexFileFontRole, bold: boolean, italic: boolean, smallCaps: boolean): string {
  if (role === "sf") return `lmsans10-${bold ? italic ? "boldoblique" : "bold" : italic ? "oblique" : "regular"}`;
  if (role === "tt") return bold ? "lmmonolt10-bold" : italic ? "lmmono10-italic" : "lmmono10-regular";
  if (smallCaps && !bold) return "lmromancaps10-regular";
  return `lmroman10-${bold ? italic ? "bolditalic" : "bold" : italic ? "italic" : "regular"}`;
}

/** A package face as a font: its id (tex-file-fonts.ts) and the size NFSS loads it at (scaled by its family's factor). */
export function texFileFontFaceFont(
  setup: TexFileFontSetup,
  role: TexFileFontRole,
  series: TexFileFontSeries,
  shape: TexFileFontShape,
  sizePt: number
): { readonly id: TexFileFontId; readonly atPt: number } | null {
  const face = texFileFontFace(setup, role, series, shape, sizePt);
  if (!face) return null;
  const standIn = texFileFontStandInFace(role, series !== "m", shape === "it" || shape === "sl", shape === "sc");
  return { id: texFileFontId(face.tfm, face.encoding, standIn, face.hyphenates, face.fontdimens), atPt: face.atPt };
}

/** The package among `uses` that set `role`'s family (the last one naming it), where a face of that family is reported. */
export function texFileFontPackageOfRole<Use extends TexFileFontPackageUse>(uses: readonly Use[], role: TexFileFontRole): Use | undefined {
  return [...uses].reverse().find(use => TEX_FILE_FONT_PACKAGES[use.name]?.[role] !== undefined);
}

/**
 * The faces a document's text is mostly set in, to load before it is laid
 * out: each family the packages set, upright, bold and italic, at `sizePt`.
 */
export function texFileFontMainFaces(setup: TexFileFontSetup, sizePt: number, roles: readonly TexFileFontRole[] = ["rm", "sf", "tt"]): Map<TexFileFontId, TexFileFontRole> {
  const faces = new Map<TexFileFontId, TexFileFontRole>();
  for (const role of roles) {
    for (const [series, shape] of [["m", "n"], ["b", "n"], ["m", "it"]] as const) {
      const face = texFileFontFaceFont(setup, role, series, shape, sizePt);
      if (face) faces.set(face.id, role);
    }
  }
  return faces;
}

/** How a preview reports a font package it cannot read the faces of. */
export function texFileFontUnavailableMessage(name: string): string {
  return `The fonts of the package '${name}' are not available to this preview, which reads them from a TeX installation; the current fonts are used instead.`;
}

/** How a preview reports a font package's face the TeX installation lacks (`failure` as "ptmr8t.tfm not found"). */
export function texFileFontFilesMissingMessage(name: string, failure: string, source = "the TeX installation"): string {
  return `Package '${name}': ${failure} in ${source}. Latin Modern is used instead.`;
}
