import type { Span } from "../../../ast/types.js";
import { readTexBalancedDelimited, readTexControlSequence, skipTexComment, skipTexWhitespaceAndComments } from "../../../parser/tex-lexical.js";
import type { TexHyphenationLanguage } from "../../knuth-plass/languages/registry.js";
import type { TexMathFontPackageUse } from "../math/package-fonts.js";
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
  const magic = /^[ \t]*%[ \t]*!\s*TeX\s+(?:TS-)?program\s*=\s*([\w-]+)/imu.exec(text)?.[1]?.toLowerCase();
  if (!magic) return undefined;
  return magic.includes("lua") ? "lualatex" : magic.includes("xe") ? "xelatex" : "pdflatex";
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
 * The text encoding a preamble selects, when it is one whose fonts the
 * preview has (the EC and LH fonts of T1 and T2A), and whether its families
 * are all Computer Modern Roman.
 */
export interface TexPreambleTextEncoding {
  readonly encoding: "T1" | "T2A";
  /**
   * lmodern makes the families Latin Modern's, which T2A does not have:
   * NFSS substitutes T2A's default family, cmr, for sans and typewriter
   * text alike.
   */
  readonly romanOnly: boolean;
  readonly span: Span;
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
 * faces already are, so no encoding is reported; T2A text is all cmr
 * (`romanOnly`).
 *
 * Only pdfLaTeX reads input through these encodings. LuaLaTeX and XeLaTeX
 * look an 8-bit font's glyphs up by Unicode code point, so Cyrillic is
 * missing from T2A text there and Latin is set in Latin Modern anyway (the
 * kernel's default families): the preview's Latin Modern faces, which have
 * no Cyrillic, already show that.
 */
export function texPreambleLanguageSetup(loads: readonly TexPackageLoad[], engine: () => TexEngineName): TexPreambleLanguageSetup {
  let encoding: { name: string; span: Span } | null = null;
  let mainLanguage: { name: string; span: Span } | null = null;
  let lmodern = false;
  for (const load of loads) {
    if (load.name === "lmodern") lmodern = true;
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
  let textEncoding: TexPreambleTextEncoding | null = null;
  if ((t2a || (encoding?.name === "T1" && !lmodern)) && engine() === "pdflatex") {
    if (t2a) textEncoding = { encoding: "T2A", romanOnly: lmodern, span: t2a.span };
    else if (encoding) textEncoding = { encoding: "T1", romanOnly: false, span: encoding.span };
  }
  return { textEncoding, frenchSpacing: cyrillic, hyphenation };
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
