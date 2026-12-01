import type { TexCompanionSymbol } from "../ir.js";
import {
  TEX_FILE_FONT_BARE,
  TEX_FILE_FONT_COMPANION,
  TEX_FILE_FONT_COMPANION_CM,
  TEX_FILE_FONT_COMPANION_CM_SIZES,
  TEX_FILE_FONT_COMPANION_SUBSTITUTES,
  TEX_FILE_FONT_DERIVED,
  TEX_FILE_FONT_PACKAGES,
  TEX_FILE_FONT_SCALES,
  TEX_FILE_FONT_SHAPES,
  type TexFileFontRenameRules,
} from "./data/tex-file-faces.generated.js";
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
 * A package as a preamble loads it, from its options: the factor of its
 * `scaled` key (helvet's, inconsolata's, newtxtext's), the variant its
 * options select (inconsolata's `varl`, `var0` and `varqu`: its faces' names
 * end in this number instead of 0), and what its other options change.
 */
export interface TexFileFontPackageUse {
  readonly name: TexFileFontPackage;
  readonly scaled?: string;
  readonly variant?: number;
  /** Options that rename its faces (inconsolata's `narrow`, newtxtext's `largesc`). */
  readonly renames?: readonly string[];
  /** The spacing option its families are loaded with (the generated table's key: `mono`, `narrow`, `mono,narrow`, `tighter`, `looser`). */
  readonly spacing?: string;
  /** \fontdimen values its keys set (inconsolata's `spacing`, newtxtext's `stretch`, …), as factors of the face's quad. */
  readonly fontdimens?: Readonly<Record<string, number>>;
  /** newtxtext's figure style (`tlf`, `lf`, `tosf`, `osf`), and the ratio of qhv to its scale. */
  readonly figures?: string;
  readonly helvratio?: string;
  /** Families the package leaves alone (newtxtext's `nohelv` and `nott`). */
  readonly omit?: readonly TexFileFontRole[];
  /** inconsolata's `nott`: Inconsolata is \rmdefault rather than \ttdefault. */
  readonly roman?: boolean;
  /** inconsolata's `hyphenate` and `nott`: its faces keep \hyphenchar. */
  readonly hyphenate?: boolean;
  /** inconsolata's `noupquote`: upquote is not loaded. */
  readonly noUpquote?: boolean;
  /** Options the preview does not apply, as written. */
  readonly ignored?: readonly string[];
}

/** newtxtext's options that change nothing pdfLaTeX sets (fontspec's, superiors', theorem-free ones). */
const NEWTXTEXT_NO_EFFECT = new Set(["type1", "type1text", "nofontspec", "no-math", "otfmath", "defaultfeatures", "spcfactor", "oldSS",
  "slashedzero", "newsu", "babel", "defaultsups", "supscaled", "supscale", "supsraised", "supLspaced", "supRspaced", "supspaced", "supscolor"]);
/** The \fontdimen a spacing key sets, by key. */
const SPACING_KEYS: Readonly<Record<string, string>> = { spacing: "space", stretch: "stretch", shrink: "shrink", extrasp: "extraspace" };
/** inconsolata's spacing keys' values without one. */
const ZI4_SPACING_DEFAULTS: Readonly<Record<string, string>> = { spacing: ".5em", stretch: ".25em", shrink: ".167em", extrasp: ".167em" };

/** An xkeyval boolean (`osf`, `osf=true`, `osf=false`); null for another value. */
function texBooleanOption(value: string | undefined): boolean | null {
  if (value === undefined || value === "true") return true;
  return value === "false" ? false : null;
}

/** A length in em as a factor of the quad, as the packages' load code sets a \fontdimen; null for other units. */
function texEmFactor(value: string): number | null {
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+))\s*em$/u.exec(value.trim());
  return match ? Number(match[1]) : null;
}

/** A package's use from its options; `ignored` lists those the preview does not apply. */
export function texFileFontPackageUse(name: TexFileFontPackage, options: readonly string[]): TexFileFontPackageUse {
  const entry = TEX_FILE_FONT_PACKAGES[name];
  let scaled: string | undefined;
  let variant = 0;
  const renames = new Set<string>();
  const fontdimens: Record<string, number> = {};
  const ignored: string[] = [];
  const omit = new Set<TexFileFontRole>();
  let spacing: string | undefined;
  let mono = false;
  let narrow = false;
  let lining = true;
  let tabular = true;
  let helvratio: string | undefined;
  let roman = false;
  let hyphenate = false;
  let noUpquote = false;
  for (const raw of options) {
    const option = raw.trim();
    if (!option) continue;
    const equals = option.indexOf("=");
    const key = (equals < 0 ? option : option.slice(0, equals)).trim();
    const value = equals < 0 ? undefined : option.slice(equals + 1).trim().replace(/^\{(.*)\}$/su, "$1");
    const flag = texBooleanOption(value);
    let applied = true;
    if ((key === "scaled" || key === "scale") && entry?.scaled && (value === undefined ? name !== "newtxtext" : /^\d*\.?\d+$/u.test(value))) {
      scaled = value ?? entry.scaled.bare ?? "1";
    } else if (entry?.variants && Object.hasOwn(entry.variants, key) && value === undefined) {
      variant += entry.variants[key] ?? 0;
    } else if (name === "inconsolata" || name === "zi4") {
      if (key === "mono" && value === undefined) mono = true;
      else if (key === "narrow" && value === undefined) { narrow = true; renames.add("narrow"); }
      else if (key === "nott" && value === undefined) { roman = true; hyphenate = true; mono = false; }
      else if (key === "hyphenate" && value === undefined) hyphenate = true;
      else if (key === "noupquote" && value === undefined) noUpquote = true;
      else if (Object.hasOwn(SPACING_KEYS, key) && texEmFactor(value ?? ZI4_SPACING_DEFAULTS[key] ?? "") !== null) {
        fontdimens[SPACING_KEYS[key] ?? key] = texEmFactor(value ?? ZI4_SPACING_DEFAULTS[key] ?? "") ?? 0;
      } else applied = false;
    } else if (name === "newtxtext") {
      if ((key === "lining" || key === "lf") && flag !== null) lining = flag;
      else if ((key === "oldstyle" || key === "osf") && flag !== null) lining = !flag;
      else if ((key === "tabular" || key === "t") && flag !== null) tabular = flag;
      else if ((key === "proportional" || key === "p") && flag !== null) tabular = !flag;
      else if (key === "helvratio" && (value === undefined || /^\d*\.?\d+$/u.test(value))) helvratio = value ?? "0.94";
      else if ((key === "nohelv" || key === "nott") && flag !== null) {
        if (flag) omit.add(key === "nohelv" ? "sf" : "tt");
      } else if (key === "largesc" && flag !== null) {
        if (flag) renames.add("largesc");
        else renames.delete("largesc");
      } else if ((key === "tighter" || key === "looser") && value === undefined) {
        // Each sets all three of the interword space's values.
        spacing = key;
        for (const dimen of ["space", "stretch", "shrink"]) delete fontdimens[dimen];
      } else if ((key === "spacing" || key === "stretch" || key === "shrink") && value !== undefined && texEmFactor(value) !== null) {
        fontdimens[SPACING_KEYS[key] ?? key] = texEmFactor(value) ?? 0;
      } else if (!NEWTXTEXT_NO_EFFECT.has(key)) applied = false;
    } else applied = false;
    if (!applied) ignored.push(option);
  }
  if (name === "inconsolata" || name === "zi4") {
    const key = [mono && "mono", narrow && "narrow"].filter(Boolean).join(",");
    if (key) spacing = key;
  }
  const figures = name === "newtxtext" ? `${tabular ? "t" : ""}${lining ? "lf" : "osf"}` : undefined;
  return {
    name,
    ...(scaled !== undefined ? { scaled } : {}),
    ...(variant !== 0 ? { variant } : {}),
    ...(renames.size > 0 ? { renames: [...renames] } : {}),
    ...(spacing !== undefined ? { spacing } : {}),
    ...(Object.keys(fontdimens).length > 0 ? { fontdimens } : {}),
    ...(figures !== undefined && figures !== "tlf" ? { figures } : {}),
    ...(helvratio !== undefined ? { helvratio } : {}),
    ...(omit.size > 0 ? { omit: [...omit] } : {}),
    ...(roman ? { roman } : {}),
    ...(hyphenate ? { hyphenate } : {}),
    ...(noUpquote ? { noUpquote } : {}),
    ...(ignored.length > 0 ? { ignored } : {}),
  };
}

/** A family named by hand: `\renewcommand{\rmdefault}{ptm}` (role rm), or \familydefault naming \sfdefault (role family, family sf). */
export interface TexFileFontFamilyDefault {
  readonly role: TexFileFontRole | "family";
  readonly family: string;
}

/** What a preamble does to the text families, in order: package loads and families named by hand. */
export type TexFileFontStep = TexFileFontPackageUse | TexFileFontFamilyDefault;

const isFamilyDefault = (step: TexFileFontStep): step is TexFileFontFamilyDefault => "role" in step;

/**
 * The text families after a preamble's font packages and the families it
 * names by hand: \rmdefault, \sfdefault and \ttdefault where they changed,
 * the family \familydefault names when it changed (newtxtext makes it
 * \rmdefault, also in Beamer), and how the families' .fd files load their
 * faces with the packages' options: the factor NFSS scales a family by, the
 * variant, renaming rules and \fontdimen values of its faces.
 */
export interface TexFileFontSetup {
  readonly encoding: TexFileFontEncoding;
  readonly families: Readonly<Partial<Record<TexFileFontRole, string>>>;
  readonly familyDefault?: TexFileFontRole;
  readonly scales: Readonly<Record<string, string>>;
  /** The variant a family's faces are loaded in (inconsolata's options), when not 0. */
  readonly variants?: Readonly<Record<string, number>>;
  /** Rules that rename a family's faces (inconsolata's `narrow`, newtxtext's `largesc`). */
  readonly renames?: Readonly<Record<string, TexFileFontRenameRules>>;
  /** Shapes (`series/shape`) a family's .fd substitutes from another family's, which its scale does not reach. */
  readonly unscaled?: Readonly<Record<string, readonly string[]>>;
  /** \fontdimen values a family's load code sets, as factors of the face's quad. */
  readonly fontdimens?: Readonly<Record<string, Readonly<Record<string, number>>>>;
  /** Families whose faces keep \hyphenchar (inconsolata's `hyphenate`). */
  readonly hyphenate?: readonly string[];
  /** Families named by hand whose package is not loaded: their .fd files' own faces. */
  readonly bare?: readonly string[];
  /** The packages, in loading order. */
  readonly packages: readonly TexFileFontPackage[];
}

/** The families a package's faces belong to (those it sets, and newtxtext's figure families). */
function packageFamilies(name: TexFileFontPackage): string[] {
  const entry = TEX_FILE_FONT_PACKAGES[name];
  if (!entry) return [];
  return [...new Set([entry.rm, entry.sf, entry.tt, ...Object.values(entry.figures ?? {})].filter((family): family is string => family !== undefined))];
}

/** \strip@pt of a dimension in sp: \the's digits without "pt" and a trailing ".0" (print_scaled). */
function texStripPt(sp: number): string {
  let s = 10 * (sp % 65_536) + 5;
  let out = `${Math.floor(sp / 65_536)}.`;
  let delta = 10;
  do {
    if (delta > 65_536) s = s + 0x8000 - 50_000;
    out += String.fromCharCode(48 + Math.floor(s / 65_536));
    s = 10 * (s % 65_536);
    delta *= 10;
  } while (s > delta);
  return out.replace(/\.0$/u, "");
}

/** The factor newtxtext loads qhv at: `\@tempdima=<scale>\p@ \@tempdima=<helvratio>\@tempdima`, then \strip@pt. */
export function texNewtxtextHelveticaFactor(scale: string, helvratio: string): string {
  return texStripPt(texScaledSizeSp(texScaledSizeSp(1, scale) / 65_536, helvratio));
}

/**
 * What the steps set, in order: each package sets the families it names
 * (newtxtext its roman family at the end of the preamble, and
 * \familydefault to \rmdefault unless it then names \sfdefault or
 * \ttdefault), and a family named by hand replaces the role's. A family's
 * factor, variant, names and spacing are its .fd file's, which read what
 * the loaded packages' options defined, whenever they were loaded: they
 * stay when a later package names the family again (helvet's `scaled`
 * survives times).
 */
export function texFileFontSetup(steps: readonly TexFileFontStep[], encoding: TexFileFontEncoding): TexFileFontSetup | null {
  if (steps.length === 0) return null;
  const families: Partial<Record<TexFileFontRole, string>> = {};
  let familyDefault: TexFileFontRole | undefined;
  let newtxtext: TexFileFontPackageUse | undefined;
  const uses: TexFileFontPackageUse[] = [];
  for (const step of steps) {
    if (isFamilyDefault(step)) {
      if (step.role !== "family") families[step.role] = step.family;
      else if (step.family === "rm" || step.family === "sf" || step.family === "tt") familyDefault = step.family;
      continue;
    }
    const entry = TEX_FILE_FONT_PACKAGES[step.name];
    if (!entry) continue;
    uses.push(step);
    for (const role of ["rm", "sf", "tt"] as const) {
      const family = entry[role];
      if (family === undefined || step.omit?.includes(role)) continue;
      // newtxtext sets \rmdefault at the end of the preamble (below).
      if (entry.figures && role === "rm") continue;
      families[step.roman && role === "tt" ? "rm" : role] = family;
    }
    // newtxtext's \renewcommand{\familydefault}{\rmdefault}.
    if (entry.familyDefault === "rm") familyDefault = "rm";
    if (entry.figures) newtxtext = step;
  }
  if (newtxtext) {
    const figures = TEX_FILE_FONT_PACKAGES[newtxtext.name]?.figures;
    const roman = figures?.[newtxtext.figures ?? "tlf"];
    if (roman !== undefined) families.rm = roman;
    if (familyDefault !== "sf" && familyDefault !== "tt") familyDefault = "rm";
  }
  const loaded = new Set(uses.flatMap(use => packageFamilies(use.name)));
  const scales: Record<string, string> = {};
  const variants: Record<string, number> = {};
  const renames: Record<string, (readonly [string, string])[]> = {};
  const unscaled: Record<string, readonly string[]> = {};
  const fontdimens: Record<string, Record<string, number>> = {};
  const hyphenate = new Set<string>();
  const inUse = new Set(Object.values(families));
  for (const family of inUse) {
    if (Object.hasOwn(TEX_FILE_FONT_SCALES, family)) scales[family] = TEX_FILE_FONT_SCALES[family] ?? "1";
  }
  for (const use of uses) {
    const entry = TEX_FILE_FONT_PACKAGES[use.name];
    if (!entry) continue;
    const own = packageFamilies(use.name);
    for (const [family, factor] of Object.entries(entry.scales ?? {})) scales[family] = factor;
    // A `scaled` key sets the factor the package's .fd files load its families with.
    if (entry.scaled && use.scaled !== undefined) {
      for (const family of own) {
        const base = TEX_FILE_FONT_DERIVED[family]?.from ?? family;
        if (!entry.scaled.families.includes(base)) continue;
        scales[family] = use.scaled;
        const shapes = entry.scaled.unscaled?.[`${encoding}/${base}`];
        if (shapes) unscaled[family] = shapes;
      }
    }
    if (entry.helvratio && (use.scaled !== undefined || use.helvratio !== undefined)) {
      scales[entry.helvratio.family] = texNewtxtextHelveticaFactor(use.scaled ?? "1", use.helvratio ?? entry.helvratio.ratio);
    }
    const variantFamily = entry.tt ?? entry.sf ?? entry.rm;
    if (entry.variants && use.variant !== undefined && variantFamily !== undefined) variants[variantFamily] = use.variant;
    for (const option of use.renames ?? []) {
      const rename = entry.renames?.[option];
      for (const family of rename?.families ?? []) (renames[family] ??= []).push(...rename?.rules ?? []);
    }
    if (entry.spacing) {
      const dimens = { ...entry.spacing.options[use.spacing ?? ""], ...use.fontdimens };
      if (Object.keys(dimens).length > 0) for (const family of entry.spacing.families) fontdimens[family] = dimens;
    }
    if (use.hyphenate) for (const family of own) hyphenate.add(family);
  }
  const pick = <Value>(record: Record<string, Value>) => Object.fromEntries(Object.entries(record).filter(([family]) => inUse.has(family)));
  const bare = [...inUse].filter(family => !loaded.has(family) && isTexFileFontFamily(family));
  const optional = {
    variants: pick(variants),
    renames: pick(renames),
    unscaled: pick(unscaled),
    fontdimens: pick(fontdimens),
  };
  return {
    encoding,
    families,
    ...(familyDefault ? { familyDefault } : {}),
    scales: pick(scales),
    ...Object.fromEntries(Object.entries(optional).filter(([, value]) => Object.keys(value).length > 0)),
    ...([...hyphenate].some(family => inUse.has(family)) ? { hyphenate: [...hyphenate].filter(family => inUse.has(family)) } : {}),
    ...(bare.length > 0 ? { bare } : {}),
    packages: uses.map(use => use.name),
  };
}

/** Whether the preview has the faces of an NFSS family (a family a package sets, named by hand or not). */
export function isTexFileFontFamily(family: string): boolean {
  return Object.hasOwn(TEX_FILE_FONT_SHAPES, `T1/${family}/m/n`) || Object.hasOwn(TEX_FILE_FONT_DERIVED, family);
}

/** The Computer Modern and Latin Modern families, which the preview sets without a TeX installation. */
const COMPUTER_MODERN_FAMILIES = new Set(["cmr", "cmss", "cmtt", "lmr", "lmss", "lmtt"]);

/**
 * How a setup's family is set: in faces read from a TeX installation, in
 * Computer Modern or Latin Modern (vendored), or not at all (a family the
 * preview has no faces of, or newtxtext's figure families without it).
 */
export function texFileFontFamilyKind(setup: TexFileFontSetup, family: string): "tex-file" | "computer-modern" | null {
  if (COMPUTER_MODERN_FAMILIES.has(family)) return "computer-modern";
  if (!isTexFileFontFamily(family)) return null;
  return Object.hasOwn(TEX_FILE_FONT_DERIVED, family) && setup.bare?.includes(family) ? null : "tex-file";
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
  /** What sets this face apart from its TFM as other setups load it (its \fontdimen values, \hyphenchar), for its font id. */
  readonly loadKey?: string;
}

const UNHYPHENATED_FAMILIES = new Set(Object.values(TEX_FILE_FONT_PACKAGES).flatMap(entry => entry.noHyphenation ?? []));

const renamed = (face: string, rules: TexFileFontRenameRules) => rules.reduce((name, [pattern, replacement]) => name.replace(new RegExp(pattern, "u"), replacement), face);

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
  const derived = Object.hasOwn(TEX_FILE_FONT_DERIVED, family) ? TEX_FILE_FONT_DERIVED[family] : undefined;
  const bare = setup.bare?.includes(family) ?? false;
  // A figure family's .fd without newtxtext's options is not in the table.
  if (derived && bare) return null;
  const base = derived?.from ?? family;
  const key = `${setup.encoding}/${base}/${series}/${shape}`;
  const entry = bare && Object.hasOwn(TEX_FILE_FONT_BARE, key) ? TEX_FILE_FONT_BARE[key]
    : Object.hasOwn(TEX_FILE_FONT_SHAPES, key) ? TEX_FILE_FONT_SHAPES[key] : undefined;
  if (entry === undefined) return null;
  let tfm: string | undefined;
  if (typeof entry === "string") tfm = entry;
  else {
    let best: readonly [number, string] | undefined;
    for (const sized of entry) if (!best || Math.abs(sized[0] - sizePt) < Math.abs(best[0] - sizePt)) best = sized;
    tfm = best?.[1];
  }
  if (tfm === undefined) return null;
  if (derived) tfm = renamed(tfm, derived.rules);
  const variant = setup.variants?.[family];
  if (variant !== undefined) tfm = tfm.replace(/-0$/u, `-${variant}`);
  const rules = setup.renames?.[family];
  if (rules) tfm = renamed(tfm, rules);
  const scale = setup.unscaled?.[family]?.includes(`${series}/${shape}`) ? undefined : setup.scales[family];
  const atPt = scale === undefined ? sizePt : texScaledSizeSp(sizePt, scale) / 65_536;
  const fontdimens = setup.fontdimens?.[family];
  const unhyphenated = UNHYPHENATED_FAMILIES.has(base);
  const hyphenates = !unhyphenated || (setup.hyphenate?.includes(family) ?? false);
  const loadKey = [
    ...Object.entries(fontdimens ?? {}).map(([name, factor]) => `${name}=${factor}`),
    ...(hyphenates && unhyphenated ? ["hyphenchar"] : []),
  ].join(",");
  return {
    tfm,
    atPt,
    encoding: setup.encoding,
    role,
    hyphenates,
    ...(fontdimens ? { fontdimens } : {}),
    ...(loadKey ? { loadKey } : {}),
  };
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
  return { id: texFileFontId(face.tfm, face.encoding, standIn, face.hyphenates, face.fontdimens, face.loadKey), atPt: face.atPt };
}

/** The package among `uses` that set `role`'s family (the last one naming it), where a face of that family is reported. */
export function texFileFontPackageOfRole<Use extends TexFileFontPackageUse>(uses: readonly Use[], role: TexFileFontRole): Use | undefined {
  return [...uses].reverse().find(use => {
    const entry = TEX_FILE_FONT_PACKAGES[use.name];
    if (!entry) return false;
    if (role === "rm" && use.roman) return true;
    if (use.omit?.includes(role) || (use.roman && role === "tt")) return false;
    return entry[role] !== undefined;
  });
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

/** How a preview reports a package option it does not apply. */
export function texFileFontOptionIgnoredMessage(name: string, option: string): string {
  return `Package '${name}': option '${option}' is not applied in this preview.`;
}

/** How a preview reports a family named by hand (`command` as \rmdefault) whose faces it cannot read from a TeX installation. */
export function texFileFontFamilyUnavailableMessage(command: string, family: string): string {
  return `The fonts of the family '${family}' that ${command} names are not available to this preview, which reads them from a TeX installation; the current fonts are used instead.`;
}

/** How a preview reports a family named by hand that it has no faces of. */
export function texFileFontFamilyUnknownMessage(command: string, family: string): string {
  return `The font family '${family}' that ${command} names is not available in this preview; the current fonts are used instead.`;
}

/** How a preview reports a face, of a family named by hand, the TeX installation lacks. */
export function texFileFontFamilyFilesMissingMessage(command: string, family: string, failure: string, source = "the TeX installation"): string {
  return `Font family '${family}' (${command}): ${failure} in ${source}. Latin Modern is used instead.`;
}

/** The TS1 symbols the preview sets in TS1 faces, by the TS1 slot each is in. */
const COMPANION_SLOTS: Readonly<Record<Exclude<TexCompanionSymbol, "visiblespace">, number>> = { quotesingle: 39, asciigrave: 96 };
/** The series and shapes of the generated TS1 table's faces, in its order (\bfdefault is b). */
const COMPANION_SHAPE_KEYS = ["m/n", "m/it", "m/sl", "m/sc", "b/n", "b/it", "b/sl", "b/sc"];

/**
 * The TS1 (textcomp) face LaTeX sets `symbol` in, from text in the NFSS
 * family `family` (as `zi4` or `cmtt`) at a size, as a font keyed by slot
 * (`tex:ts1-zi4r`): the family's TS1 face, scaled as its text faces; for a
 * symbol the family's encoding subset lacks, that of the family LaTeX
 * substitutes (\ttsubstdefault, cmtt, when the family is \ttdefault, and so
 * on) at the size; Computer Modern's tc* faces for cm families. Null for a
 * family with no TS1 face here (Latin Modern's). `standIn` sets the symbol
 * (by its Unicode character) until the face has loaded, or when it cannot be.
 */
export function texFileFontCompanionFont(
  setup: TexFileFontSetup | null,
  family: string,
  bold: boolean,
  shape: TexFileFontShape,
  sizePt: number,
  symbol: TexCompanionSymbol,
  standIn: string
): { readonly id: TexFileFontId; readonly atPt: number; readonly slot: number } | null {
  // \asciispace is the current font's own slot 32, not a TS1 symbol.
  if (symbol === "visiblespace") return null;
  const series = bold ? "b" : "m";
  const index = COMPANION_SHAPE_KEYS.indexOf(`${series}/${shape}`);
  const derivedFrom = Object.hasOwn(TEX_FILE_FONT_DERIVED, family) ? TEX_FILE_FONT_DERIVED[family]?.from : undefined;
  const own = derivedFrom ?? family;
  const entry = Object.hasOwn(TEX_FILE_FONT_COMPANION, own) ? TEX_FILE_FONT_COMPANION[own] : undefined;
  const slot = COMPANION_SLOTS[symbol];
  if (entry && !entry.lacks?.includes(symbol)) {
    const tfm = entry.faces[index];
    if (tfm === undefined) return null;
    const scale = setup?.scales[family];
    const atPt = scale === undefined ? sizePt : texScaledSizeSp(sizePt, scale) / 65_536;
    return { id: texFileFontId(tfm, "U", standIn, true), atPt, slot };
  }
  let cm = family;
  if (entry) {
    // The substitute: \rmsubstdefault when the family is \rmdefault's, and so on.
    const role = (["rm", "sf", "tt"] as const).find(each => setup?.families[each] === family);
    cm = TEX_FILE_FONT_COMPANION_SUBSTITUTES[role ?? "other"] ?? "cmr";
  }
  const prefix = Object.hasOwn(TEX_FILE_FONT_COMPANION_CM, `${cm}/${series}/${shape}`) ? TEX_FILE_FONT_COMPANION_CM[`${cm}/${series}/${shape}`] : undefined;
  const sizes = Object.hasOwn(TEX_FILE_FONT_COMPANION_CM_SIZES, cm) ? TEX_FILE_FONT_COMPANION_CM_SIZES[cm] : undefined;
  if (prefix === undefined || !sizes) return null;
  let best: readonly [number, string] | undefined;
  for (const sized of sizes) if (!best || Math.abs(sized[0] - sizePt) < Math.abs(best[0] - sizePt)) best = sized;
  return best ? { id: texFileFontId(`${prefix}${best[1]}`, "U", standIn, true), atPt: sizePt, slot } : null;
}
