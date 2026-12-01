import type { Span } from "../../../ast/types.js";
import { readTexBalancedDelimited, readTexControlSequence, skipTexComment, skipTexWhitespaceAndComments } from "../../../parser/tex-lexical.js";
import type { TexHyphenationLanguage } from "../../knuth-plass/languages/registry.js";
import type { TexMathFontPackageUse } from "../math/package-fonts.js";
import { encodedTexFontFaceAt, loadEncodedTexFontFamily, type EncodedTexFontId } from "./encoded-fonts.js";
import { pdfLatexTextFontFace, pdfLatexTextFontId, pdfLatexTextFontStandIn } from "./pdflatex-text-fonts.js";
import { loadTexFileFonts, texFileFontId, texFileFontsAvailable, type TexFileFontId } from "./tex-file-fonts.js";
import {
  isTexFileFontPackage,
  texFileFontPackageUse,
  texFileFontSetup,
  type TexFileFontFamilyDefault,
  texFileFontFamilyFilesMissingMessage,
  texFileFontFamilyKind,
  texFileFontFamilyUnavailableMessage,
  texFileFontFamilyUnknownMessage,
  texFileFontFilesMissingMessage,
  texFileFontOptionIgnoredMessage,
  texFileFontPackageOfRole,
  texFileFontUnavailableMessage,
  type TexFileFontPackageUse,
  type TexFileFontRole,
  type TexFileFontSetup,
  type TexFileFontStep,
} from "./tex-file-faces.js";

/**
 * What a LaTeX preamble's package loads mean for its text fonts: the engine
 * it is compiled with, its text encoding (fontenc, babel's Cyrillic
 * languages) and the pdfLaTeX font packages whose faces are read from a TeX
 * installation. Shared by Beamer decks and TikZ documents, which find the
 * loads each in their own way.
 */
export type TexEngineName = "pdflatex" | "xelatex" | "lualatex";

/** One package of a `\usepackage[options]{a,b}` (or \RequirePackage): a load per name, each with the command's span and options. */
export interface TexPackageLoad {
  readonly name: string;
  readonly options: readonly string[];
  readonly span: Span;
}

/** What a preamble's text declares about fonts, read lexically (TikZ documents; Beamer decks read theirs from the syntax index). */
export interface TexPreambleScan {
  /** The text before \begin{document}, or all the text scanned when it has none. */
  readonly preamble: string;
  /** Whether the scan stopped at \begin{document}. */
  readonly beginDocument: boolean;
  readonly documentClass: string | null;
  readonly loads: readonly TexPackageLoad[];
  readonly directlua: boolean;
  /** The family \familydefault names: \rmdefault unless a literal `\renewcommand{\familydefault}{\sfdefault}` (or \ttdefault) changes it. */
  readonly familyDefault: "rm" | "sf" | "tt";
  /** The families it names by hand (\rmdefault, \sfdefault, \ttdefault and \familydefault), in order. */
  readonly defaults: readonly TexFamilyDefaultLoad[];
}

/**
 * A family named by hand, `\renewcommand{\rmdefault}{ptm}` (or \def), with
 * the command it sets (`\rmdefault`) and its span; for \familydefault,
 * `family` is the role its value names (`\sfdefault`: sf).
 */
export type TexFamilyDefaultLoad = TexFileFontFamilyDefault & { readonly command: string; readonly span: Span };

const FAMILY_DEFAULT_ROLES: Readonly<Record<string, TexFamilyDefaultLoad["role"]>> = {
  "\\rmdefault": "rm",
  "\\sfdefault": "sf",
  "\\ttdefault": "tt",
  "\\familydefault": "family",
};

const RENEWED_FAMILY_DEFAULT = /^\*?\s*(?:\{\s*(\\(?:rm|sf|tt|family)default)\s*\}|(\\(?:rm|sf|tt|family)default))\s*\{\s*([A-Za-z0-9]+|\\(?:rm|sf|tt)default)\s*\}/u;
const DEFINED_FAMILY_DEFAULT = /^\s*(\\(?:rm|sf|tt|family)default)\s*\{\s*([A-Za-z0-9]+|\\(?:rm|sf|tt)default)\s*\}/u;

/**
 * The family default a \renewcommand or \def (ending at `cursor`) sets,
 * when its value is literal: a family name for \rmdefault, \sfdefault and
 * \ttdefault, \rmdefault, \sfdefault or \ttdefault for \familydefault.
 */
function readTexFamilyDefault(text: string, command: { readonly from: number; readonly raw: string }, cursor: number): TexFamilyDefaultLoad | null {
  const head = text.slice(cursor, cursor + 80);
  const defined = command.raw === "\\def" ? DEFINED_FAMILY_DEFAULT.exec(head) : null;
  const renewed = command.raw === "\\def" ? null : RENEWED_FAMILY_DEFAULT.exec(head);
  const match = defined ?? renewed;
  const name = defined ? defined[1] : renewed ? renewed[1] ?? renewed[2] : undefined;
  const value = defined ? defined[2] : renewed?.[3];
  const role = name !== undefined && Object.hasOwn(FAMILY_DEFAULT_ROLES, name) ? FAMILY_DEFAULT_ROLES[name] : undefined;
  if (!match || !name || !value || !role) return null;
  const reference = /^\\(rm|sf|tt)default$/u.exec(value)?.[1];
  if ((role === "family") !== (reference !== undefined)) return null;
  return { role, family: reference ?? value, command: name, span: { from: command.from, to: cursor + match[0].length } };
}

/**
 * Reads a preamble up to its \begin{document} (or the end of `text`): its
 * class, its literal \usepackage and \RequirePackage lines, one load per
 * package name, \directlua, and a literal \renewcommand of \familydefault.
 * Comments are skipped; loads through macros or input files are not followed.
 */
export function scanTexPreamble(text: string): TexPreambleScan {
  let documentClass: string | null = null;
  const loads: TexPackageLoad[] = [];
  let directlua = false;
  let familyDefault: TexPreambleScan["familyDefault"] = "rm";
  const defaults: TexFamilyDefaultLoad[] = [];
  const list = (span: Span) => text.slice(span.from + 1, span.to - 1).replace(/%[^\n]*/gu, "").split(",").map(part => part.trim()).filter(Boolean);
  let cursor = 0;
  while (cursor < text.length) {
    const char = text.charAt(cursor);
    if (char === "%") {
      cursor = skipTexComment(text, cursor);
      continue;
    }
    if (char !== "\\") {
      cursor += 1;
      continue;
    }
    const command = readTexControlSequence(text, cursor);
    if (!command) break;
    cursor = command.to;
    if (command.raw === "\\begin" && text.startsWith("{document}", skipTexWhitespaceAndComments(text, cursor))) {
      return { preamble: text.slice(0, command.from), beginDocument: true, documentClass, loads, directlua, familyDefault, defaults };
    }
    if (command.raw === "\\directlua") directlua = true;
    if (command.raw === "\\renewcommand" || command.raw === "\\def") {
      const set = readTexFamilyDefault(text, command, cursor);
      if (set) {
        defaults.push(set);
        if (set.role === "family" && (set.family === "rm" || set.family === "sf" || set.family === "tt")) familyDefault = set.family;
        cursor = set.span.to;
      }
      continue;
    }
    if (command.raw !== "\\usepackage" && command.raw !== "\\RequirePackage" && command.raw !== "\\documentclass") continue;
    let next = skipTexWhitespaceAndComments(text, cursor);
    const optional = readTexBalancedDelimited(text, next, "[", "]");
    if (optional) next = skipTexWhitespaceAndComments(text, optional.to);
    const required = readTexBalancedDelimited(text, next, "{", "}");
    if (!required) continue;
    cursor = required.to;
    if (command.raw === "\\documentclass") {
      documentClass ??= list(required)[0] ?? null;
      continue;
    }
    const options = optional ? list(optional) : [];
    const span = { from: command.from, to: required.to };
    for (const name of list(required)) loads.push({ name, options, span });
  }
  return { preamble: text, beginDocument: false, documentClass, loads, directlua, familyDefault, defaults };
}

const UNICODE_PACKAGES = new Set(["fontspec", "unicode-math", "polyglossia", "xeCJK", "xltxtra", "mathspec"]);
const LUA_PACKAGES = new Set(["luacode", "luatexja", "luatexja-fontspec", "lua-ul", "luamplib", "lua-visual-debug", "emoji"]);

/** The engine a `% !TEX program = …` line names, as TeXShop, TeXstudio and LaTeX Workshop read it. */
export function texEngineMagicComment(text: string): TexEngineName | undefined {
  return texEngineMagicCommentAt(text)?.engine;
}

/** The magic comment's engine (above) and its line's span, where a problem with the engine's fonts is reported. */
export function texEngineMagicCommentAt(text: string): { readonly engine: TexEngineName; readonly span: Span } | undefined {
  const match = /^[ \t]*%[ \t]*!\s*TeX\s+(?:TS-)?program\s*=\s*([\w-]+)/imu.exec(text);
  const magic = match?.[1]?.toLowerCase();
  if (!match || !magic) return undefined;
  const engine = magic.includes("lua") ? "lualatex" : magic.includes("xe") ? "xelatex" : "pdflatex";
  const from = match.index + (match[0].length - match[0].trimStart().length);
  return { engine, span: { from, to: match.index + match[0].length } };
}

/**
 * The engine a preamble asks for: its magic comment; else LuaLaTeX for
 * \directlua or Lua packages, XeLaTeX for system fonts (fontspec and its
 * kin), pdfLaTeX otherwise.
 */
export function texPreambleEngine(magic: TexEngineName | undefined, directlua: boolean, packageNames: Iterable<string>): TexEngineName {
  if (magic) return magic;
  if (directlua) return "lualatex";
  let unicode = false;
  for (const name of packageNames) {
    if (LUA_PACKAGES.has(name)) return "lualatex";
    if (UNICODE_PACKAGES.has(name)) unicode = true;
  }
  return unicode ? "xelatex" : "pdflatex";
}

/**
 * The text encoding a preamble selects, when the preview sets its text in
 * the fonts pdfLaTeX loads for it rather than in LuaLaTeX's Latin Modern:
 * T1's EC and T2A's LH faces, and, in a document that names pdfLaTeX (its
 * `% !TEX program` line), OT1's Computer Modern faces and lmodern's Latin
 * Modern Type 1 faces in OT1 and T1, with their TFM metrics.
 */
export interface TexPreambleTextEncoding {
  readonly encoding: "OT1" | "T1" | "T2A";
  /**
   * lmodern makes the families Latin Modern's, which T2A does not have:
   * NFSS substitutes T2A's default family, cmr, for sans and typewriter
   * text alike.
   */
  readonly romanOnly: boolean;
  /** lmodern makes the families Latin Modern's (OT1 and T1, in a document that names pdfLaTeX). */
  readonly latinModern?: boolean;
  /** lmodern's `nomath` option: math keeps Computer Modern's fonts. */
  readonly latinModernNoMath?: boolean;
  /**
   * The document names pdfLaTeX: Latin Modern families (lmodern's, or named
   * by hand) are its Type 1 faces with their TFM metrics.
   */
  readonly pdfLatex?: boolean;
  /** The `% !TEX program` line that names pdfLaTeX, where it is reported that its fonts cannot be read. */
  readonly program?: Span;
  /** The \usepackage that selects it (fontenc, babel, lmodern), when one does. */
  readonly span?: Span;
}

export interface TexPreambleLanguageSetup {
  readonly textEncoding: TexPreambleTextEncoding | null;
  /** babel's \frenchspacing (its Cyrillic languages select it, under every engine). */
  readonly frenchSpacing: boolean;
  /** The main language's hyphenation patterns, when not English's. */
  readonly hyphenation: TexHyphenationLanguage | null;
}

/** babel's names for languages written in Cyrillic, whose captions and hyphenation want T2A. */
const CYRILLIC_LANGUAGES = new Set(["russian", "ukrainian", "belarusian", "bulgarian", "serbianc", "macedonian"]);

/**
 * \usepackage[…]{fontenc} makes its last option the default encoding, and
 * a babel language written in Cyrillic, when it is the main (last) language,
 * selects T2A (babel loads T2A for it if fontenc did not). With lmodern,
 * T1 text is Latin Modern's own T1 fonts, which the preview's Latin Modern
 * faces stand for unless the document names pdfLaTeX; T2A text is all cmr
 * (`romanOnly`).
 *
 * Only pdfLaTeX reads input through these encodings. LuaLaTeX and XeLaTeX
 * look an 8-bit font's glyphs up by Unicode code point, so Cyrillic is
 * missing from T2A text there and Latin is set in Latin Modern anyway (the
 * kernel's default families): the preview's Latin Modern faces, which have
 * no Cyrillic, already show that.
 *
 * A document that names no engine is set as LuaLaTeX sets its OT1 text, in
 * the OpenType Latin Modern faces. One whose `% !TEX program` line names
 * pdfLaTeX (`explicit`) is set as pdfLaTeX sets it: OT1 text in Computer
 * Modern, and lmodern's in Latin Modern's Type 1 faces, each with its TFM's
 * metrics, read from the TeX installation (texEncodedTextFace).
 */
export function texPreambleLanguageSetup(
  loads: readonly TexPackageLoad[],
  engine: () => TexEngineName,
  explicit?: { readonly engine: TexEngineName; readonly span: Span }
): TexPreambleLanguageSetup {
  let encoding: { name: string; span: Span } | null = null;
  let mainLanguage: { name: string; span: Span } | null = null;
  let lmodern: Span | null = null;
  let noMath = false;
  for (const load of loads) {
    if (load.name === "lmodern") {
      lmodern = load.span;
      noMath = load.options.includes("nomath");
    }
    if (load.name === "fontenc") {
      const last = load.options.at(-1);
      if (last) encoding = { name: last, span: load.span };
    }
    if (load.name === "babel") {
      const main = load.options.find(option => option.startsWith("main="))?.slice(5).trim() ??
        load.options.filter(option => !option.includes("=")).at(-1);
      if (main) mainLanguage = { name: main, span: load.span };
    }
  }
  const cyrillic = mainLanguage !== null && CYRILLIC_LANGUAGES.has(mainLanguage.name);
  // pdfTeX hyphenates Russian with ruhyphen (through T2A), LuaTeX and XeTeX
  // with hyph-ru; the other Cyrillic languages' patterns are not vendored.
  const hyphenation = mainLanguage?.name !== "russian" ? null : engine() === "pdflatex" ? "ru-t2a" : "ru";
  const t2a = cyrillic ? mainLanguage : encoding?.name === "T2A" ? encoding : null;
  const pdfLatex = explicit?.engine === "pdflatex";
  const named = pdfLatex ? { pdfLatex: true, program: explicit.span } : {};
  let textEncoding: TexPreambleTextEncoding | null = null;
  if (t2a && engine() === "pdflatex") {
    textEncoding = { encoding: "T2A", romanOnly: lmodern !== null, ...named, span: t2a.span };
  } else if (encoding?.name === "T1" && (lmodern === null || pdfLatex) && engine() === "pdflatex") {
    textEncoding = { encoding: "T1", romanOnly: false, ...(lmodern ? { latinModern: true, ...(noMath ? { latinModernNoMath: true } : {}) } : {}), ...named, span: encoding.span };
  } else if (pdfLatex && (encoding === null || encoding.name === "OT1")) {
    const span = encoding?.span ?? lmodern;
    textEncoding = { encoding: "OT1", romanOnly: false, ...(lmodern ? { latinModern: true, ...(noMath ? { latinModernNoMath: true } : {}) } : {}), ...named, ...(span ? { span } : {}) };
  }
  return { textEncoding, frenchSpacing: cyrillic, hyphenation };
}

/** The NFSS families whose faces the preview has under a text encoding: Computer Modern's and Latin Modern's. */
export type TexEncodedFontFamily = "cmr" | "cmss" | "cmtt" | "lmr" | "lmss" | "lmtt";

/** Whether a family named by hand (\renewcommand{\sfdefault}{lmss}) is one of them. */
export function isTexEncodedFontFamily(family: string | undefined): family is TexEncodedFontFamily {
  return family === "cmr" || family === "cmss" || family === "cmtt" || family === "lmr" || family === "lmss" || family === "lmtt";
}

/**
 * Whether math is set in lmodern's math fonts (lmmi, lmsy, lmex, and its
 * families' OT1 faces for operators and alphabets), read from the TeX
 * installation: lmodern without `nomath`, in a document that names pdfLaTeX.
 */
export function texLatinModernMath(encoding: Pick<TexPreambleTextEncoding, "latinModern" | "latinModernNoMath" | "pdfLatex"> | null | undefined): boolean {
  return encoding?.pdfLatex === true && encoding.latinModern === true && encoding.latinModernNoMath !== true;
}

/** Whether pdfLaTeX's faces under `encoding` are read from the TeX installation: OT1's Computer Modern and Latin Modern's Type 1 faces. */
export function texEncodingReadsTexFiles(encoding: TexPreambleTextEncoding): boolean {
  return encoding.pdfLatex === true && (encoding.encoding === "OT1" || encoding.latinModern === true);
}

/**
 * The face pdfLaTeX sets a role's text in under `encoding`, and the size it
 * is loaded at: the EC or LH face of T1 and T2A, or, in a document that
 * names pdfLaTeX, OT1's Computer Modern face or Latin Modern's Type 1 face,
 * read from the TeX installation (pdflatex-text-fonts.ts); the family is the
 * role's (`named`, a family named by hand or a package's), else the
 * encoding's default (lmodern's, or cmr for every role in T2A with it).
 * Null where the preview's OpenType Latin Modern faces set the text: Latin
 * Modern without pdfLaTeX named, and the faces read from a TeX installation
 * when the platform offers none.
 */
export function texEncodedTextFace(
  encoding: TexPreambleTextEncoding,
  role: "rm" | "sf" | "tt",
  series: "m" | "b" | "bx",
  shape: "n" | "it" | "sl" | "sc",
  atPt: number,
  documentClass: "standard" | "beamer" = "standard",
  named?: string
): { readonly id: EncodedTexFontId | TexFileFontId; readonly atPt: number } | null {
  const own = role === "rm" ? "r" : role === "sf" ? "ss" : "tt";
  const family: TexEncodedFontFamily = isTexEncodedFontFamily(named) ? named
    : encoding.romanOnly ? "cmr" : encoding.latinModern ? `lm${own}` : `cm${own}`;
  const latinModern = family.startsWith("lm");
  if (latinModern || encoding.encoding === "OT1") {
    // T2A has no Latin Modern; without pdfLaTeX named, LuaLaTeX's OpenType faces.
    if (encoding.encoding === "T2A" || encoding.pdfLatex !== true || !texFileFontsAvailable()) return null;
    const face = pdfLatexTextFontFace(encoding.encoding, family, series, shape, atPt, documentClass);
    return face ? { id: pdfLatexTextFontId(face.tfm), atPt: face.atPt } : null;
  }
  return encodedTexFontFaceAt(encoding.encoding, family === "cmss" ? "cmss" : family === "cmtt" ? "cmtt" : "cmr", series, shape, atPt, documentClass) ?? null;
}

/**
 * \textquotesingle's and \textasciigrave's TS1 face in Latin Modern under
 * pdfLaTeX (lmodern's, or a family named by hand): ts1lmr.fd and its kin
 * declare the faces of OT1's tables with ts1- for rm- (ts1-lmr10), keyed by
 * slot, the symbol's code. Null for other families.
 */
export function texEncodedCompanionFace(
  encoding: TexPreambleTextEncoding,
  role: "rm" | "sf" | "tt",
  bold: boolean,
  shape: "n" | "it" | "sl" | "sc",
  atPt: number,
  documentClass: "standard" | "beamer" = "standard",
  named?: string
): { readonly id: TexFileFontId; readonly atPt: number } | null {
  if (encoding.pdfLatex !== true || encoding.encoding === "T2A" || !texFileFontsAvailable()) return null;
  const own = role === "rm" ? "r" : role === "sf" ? "ss" : "tt";
  const family = isTexEncodedFontFamily(named) ? named : named === undefined && encoding.latinModern === true ? `lm${own}` as const : undefined;
  if (!family?.startsWith("lm")) return null;
  const face = pdfLatexTextFontFace("OT1", family, bold ? "bx" : "m", shape, atPt, documentClass);
  if (!face) return null;
  return { id: texFileFontId(face.tfm.replace(/^rm-/u, "ts1-"), "U", pdfLatexTextFontStandIn(face.tfm), true), atPt: face.atPt };
}

/** The faces text is mostly set in under `encoding`, at `atPt`: each role's upright, bold and italic. */
export function texEncodedTextMainFaces(encoding: TexPreambleTextEncoding, roles: Iterable<"rm" | "sf" | "tt">, atPt: number, documentClass: "standard" | "beamer" = "standard"): Map<string, "rm" | "sf" | "tt"> {
  const faces = new Map<string, "rm" | "sf" | "tt">();
  for (const role of roles) {
    for (const [series, shape] of [["m", "n"], ["bx", "n"], ["m", "it"]] as const) {
      const face = texEncodedTextFace(encoding, role, series, shape, atPt, documentClass);
      if (face && !faces.has(face.id)) faces.set(face.id, role);
    }
  }
  return faces;
}

/** Loads the faces text is mostly set in under `encoding` (above: those read from the TeX installation, or the EC/LH family modules). */
export function loadTexEncodedTextFaces(encoding: TexPreambleTextEncoding, roles: Iterable<"rm" | "sf" | "tt">, atPt: number, documentClass: "standard" | "beamer" = "standard"): Promise<void> {
  const faces = texEncodedTextMainFaces(encoding, roles, atPt, documentClass);
  const files = [...faces.keys()].filter(id => id.startsWith("tex:"));
  const loads: Promise<void>[] = [loadTexFileFonts(files)];
  if (encoding.encoding !== "OT1") {
    const families = new Set([...faces].filter(([id]) => !id.startsWith("tex:"))
      .map(([, role]) => encoding.romanOnly || role === "rm" ? "cmr" as const : role === "tt" ? "cmtt" as const : "cmss" as const));
    for (const family of families) loads.push(loadEncodedTexFontFamily(encoding.encoding, family));
  }
  return Promise.all(loads).then(() => {});
}

/** How a preview reports that it cannot read pdfLaTeX's text fonts: there is no TeX installation. */
export function texPdfLatexFontsUnavailableMessage(): string {
  return "pdfLaTeX's text fonts are not available to this preview, which reads them from a TeX installation; Latin Modern is used instead.";
}

/** How a preview reports a pdfLaTeX text font the TeX installation lacks (`failure` as "cmr10.pfb not found"). */
export function texPdfLatexFontsFilesMissingMessage(failure: string, source = "the TeX installation"): string {
  return `pdfLaTeX's text fonts: ${failure} in ${source}. Latin Modern is used instead.`;
}

/** A font package a preamble loads (times, helvet, …), at its \usepackage. */
export type TexFontPackageLoad = TexFileFontPackageUse & { readonly span: Span };

export interface TexPreambleFontPackages {
  /** The families the packages set, under the preamble's encoding (OT1 or T1). */
  readonly setup: TexFileFontSetup;
  readonly uses: readonly TexFontPackageLoad[];
  /** The families named by hand (\rmdefault, \sfdefault, \ttdefault, \familydefault). */
  readonly defaults: readonly TexFamilyDefaultLoad[];
  /** The package loads and families named by hand, in order. */
  readonly steps: readonly (TexFontPackageLoad | TexFamilyDefaultLoad)[];
}

/** Whether a preamble's text may load one of the symbol-font packages (a quick test before scanning it). */
export function mayLoadTexMathFontPackage(preamble: string): boolean {
  return /bbm|dsfont|bbold|pifont/u.test(preamble);
}

/** The symbol-font packages (bbm, dsfont, bbold, pifont) among a preamble's loads, in order, at their \usepackage. */
export function texPreambleMathFontPackageUses(loads: readonly TexPackageLoad[]): TexMathFontPackageUse[] {
  return loads.flatMap(({ name, options, span }) => name === "bbm" || name === "dsfont" || name === "bbold" || name === "pifont"
    ? [{ name, options, from: span.from, to: span.to }] : []);
}

/** Whether a preamble's text may load one of the font packages or name a family by hand (a quick test before scanning it). */
export function mayLoadTexFontPackage(preamble: string): boolean {
  return /times|helvet|newtxtext|courier|mathptmx|txfonts|inconsolata|zi4|\\(?:rm|sf|tt|family)default/u.test(preamble);
}

/**
 * The pdfLaTeX font packages whose faces the preview reads from a TeX
 * installation, as literal \usepackage lines load them, and the families
 * the preamble names by hand (`defaults`, \renewcommand{\rmdefault}{ptm}),
 * in order: each sets the families it names (times \rmdefault, \sfdefault
 * and \ttdefault, helvet \sfdefault, newtxtext all three and
 * \familydefault, …), and lmodern, which sets all three, undoes those before
 * it. Only pdfLaTeX documents in OT1 (no fontenc) or T1 use these fonts:
 * under LuaLaTeX and XeLaTeX the packages name families TU has no faces of,
 * and NFSS substitutes Latin Modern; T2A has no Times or Helvetica either.
 * Null when neither a package nor a family named by hand sets a family.
 */
export function texPreambleFontPackages(loads: readonly TexPackageLoad[], engine: () => TexEngineName, defaults: readonly TexFamilyDefaultLoad[] = []): TexPreambleFontPackages | null {
  let steps: (TexFontPackageLoad | TexFamilyDefaultLoad)[] = [];
  let encoding = "OT1";
  const at = (item: { readonly load: TexPackageLoad } | { readonly set: TexFamilyDefaultLoad }) => "load" in item ? item.load.span.from : item.set.span.from;
  const ordered = [...loads.map(load => ({ load })), ...defaults.map(set => ({ set }))].sort((left, right) => at(left) - at(right));
  for (const item of ordered) {
    if ("set" in item) {
      steps.push(item.set);
      continue;
    }
    const { load } = item;
    if (load.name === "fontenc") encoding = load.options.at(-1) ?? encoding;
    if (load.name === "lmodern") steps = [];
    if (!isTexFileFontPackage(load.name)) continue;
    steps.push({ ...texFileFontPackageUse(load.name, load.options), span: load.span });
  }
  const uses = steps.filter((step): step is TexFontPackageLoad => !("role" in step));
  const families = steps.filter((step): step is TexFamilyDefaultLoad => "role" in step);
  if (steps.length === 0 || (encoding !== "OT1" && encoding !== "T1")) return null;
  if (engine() !== "pdflatex") return null;
  const setup = texFileFontSetup(steps.map((step): TexFileFontStep => step), encoding);
  return setup ? { setup, uses, defaults: families, steps } : null;
}

/**
 * The package or \renewcommand that set a role's family (the last one
 * naming it; newtxtext sets \rmdefault at the end of the preamble), where a
 * problem with that family's faces is reported.
 */
export function texPreambleFontFamilySetter(packages: TexPreambleFontPackages, role: TexFileFontRole): TexFontPackageLoad | TexFamilyDefaultLoad | undefined {
  if (role === "rm") {
    const newtxtext = [...packages.uses].reverse().find(use => use.name === "newtxtext");
    if (newtxtext) return newtxtext;
  }
  for (const step of [...packages.steps].reverse()) {
    if ("role" in step) {
      if (step.role === role) return step;
    } else if (texFileFontPackageOfRole([step], role)) return step;
  }
  return undefined;
}

/** A problem with a preamble's text font packages or the families it names by hand, at the \usepackage or \renewcommand. */
export interface TexPreambleFontWarning {
  /** An option the preview does not apply; fonts it cannot read (no TeX installation); a family it has no faces of; a face the installation lacks. */
  readonly kind: "option-ignored" | "unavailable" | "family-unknown" | "files-missing";
  readonly span: Span;
  readonly message: string;
}

/**
 * What a preview says about a preamble's font packages before it loads a
 * face: options it does not apply, at each \usepackage; without a TeX
 * installation, each package and each family named by hand whose faces it
 * would read from one; a family named by hand that it has no faces of (the
 * current fonts set its text).
 */
export function texPreambleFontWarnings(packages: TexPreambleFontPackages, available: boolean): TexPreambleFontWarning[] {
  const warnings: TexPreambleFontWarning[] = [];
  for (const use of packages.uses) {
    for (const option of use.ignored ?? []) warnings.push({ kind: "option-ignored", span: use.span, message: texFileFontOptionIgnoredMessage(use.name, option) });
  }
  if (!available) for (const use of packages.uses) warnings.push({ kind: "unavailable", span: use.span, message: texFileFontUnavailableMessage(use.name) });
  for (const set of packages.defaults) {
    // Only the family each role ends up with is set.
    if (set.role === "family" || texPreambleFontFamilySetter(packages, set.role) !== set) continue;
    const kind = texFileFontFamilyKind(packages.setup, set.family);
    if (kind === null) warnings.push({ kind: "family-unknown", span: set.span, message: texFileFontFamilyUnknownMessage(set.command, set.family) });
    else if (kind === "tex-file" && !available) warnings.push({ kind: "unavailable", span: set.span, message: texFileFontFamilyUnavailableMessage(set.command, set.family) });
  }
  return warnings.sort((left, right) => left.span.from - right.span.from);
}

/**
 * Warnings at the package or \renewcommand that set a family whose face the
 * TeX installation lacks (a missing TFM or Type 1 file), once a load has
 * tried it: `faces` are the faces asked for, with the role each is of.
 */
export function texPreambleFontFileWarnings(
  packages: TexPreambleFontPackages,
  faces: Iterable<readonly [string, TexFileFontRole]>,
  failure: (id: string) => string | undefined,
  source: string
): TexPreambleFontWarning[] {
  const warnings: TexPreambleFontWarning[] = [];
  const reported = new Set<string>();
  for (const [id, role] of faces) {
    const missing = failure(id);
    if (missing === undefined) continue;
    const setter = texPreambleFontFamilySetter(packages, role);
    if (!setter || reported.has(`${setter.span.from}:${missing}`)) continue;
    reported.add(`${setter.span.from}:${missing}`);
    warnings.push({
      kind: "files-missing",
      span: setter.span,
      message: "role" in setter
        ? texFileFontFamilyFilesMissingMessage(setter.command, setter.family, missing, source)
        : texFileFontFilesMissingMessage(setter.name, missing, source),
    });
  }
  return warnings;
}
