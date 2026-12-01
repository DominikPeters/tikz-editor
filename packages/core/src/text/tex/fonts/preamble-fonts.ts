import type { Span } from "../../../ast/types.js";
import { readTexBalancedDelimited, readTexControlSequence, skipTexComment, skipTexWhitespaceAndComments } from "../../../parser/tex-lexical.js";
import type { TexHyphenationLanguage } from "../../knuth-plass/languages/registry.js";
import type { TexMathFontPackageUse } from "../math/package-fonts.js";
import { isTexFileFontPackage, texFileFontPackageUse, texFileFontSetup, type TexFileFontPackageUse, type TexFileFontSetup } from "./tex-file-faces.js";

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
      return { preamble: text.slice(0, command.from), beginDocument: true, documentClass, loads, directlua, familyDefault };
    }
    if (command.raw === "\\directlua") directlua = true;
    if (command.raw === "\\renewcommand") {
      const family = /^\*?\s*(?:\{\s*\\familydefault\s*\}|\\familydefault)\s*\{\s*\\(rm|sf|tt)default\s*\}/u.exec(text.slice(cursor, cursor + 64))?.[1];
      if (family === "rm" || family === "sf" || family === "tt") familyDefault = family;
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
  return { preamble: text, beginDocument: false, documentClass, loads, directlua, familyDefault };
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

/** Whether a preamble's text may load one of the font packages (a quick test before scanning it). */
export function mayLoadTexFontPackage(preamble: string): boolean {
  return /times|helvet|newtxtext|courier|mathptmx|txfonts|inconsolata|zi4/u.test(preamble);
}

/**
 * The pdfLaTeX font packages whose faces the preview reads from a TeX
 * installation, as literal \usepackage lines load them, in order: each sets
 * the families it names (times \rmdefault, \sfdefault and \ttdefault,
 * helvet \sfdefault, newtxtext all three and \familydefault, …), and
 * lmodern, which sets all three, undoes those before it. Only pdfLaTeX
 * documents in OT1 (no fontenc) or T1 use these fonts: under LuaLaTeX and
 * XeLaTeX the packages name families TU has no faces of, and NFSS
 * substitutes Latin Modern; T2A has no Times or Helvetica either.
 */
export function texPreambleFontPackages(loads: readonly TexPackageLoad[], engine: () => TexEngineName): TexPreambleFontPackages | null {
  let uses: TexFontPackageLoad[] = [];
  let encoding = "OT1";
  for (const load of loads) {
    if (load.name === "fontenc") encoding = load.options.at(-1) ?? encoding;
    if (load.name === "lmodern") uses = [];
    if (!isTexFileFontPackage(load.name)) continue;
    uses.push({ ...texFileFontPackageUse(load.name, load.options), span: load.span });
  }
  if (uses.length === 0 || (encoding !== "OT1" && encoding !== "T1")) return null;
  if (engine() !== "pdflatex") return null;
  const setup = texFileFontSetup(uses, encoding);
  return setup ? { setup, uses } : null;
}
