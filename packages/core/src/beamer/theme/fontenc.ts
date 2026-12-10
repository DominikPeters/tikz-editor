import type { Span } from "../../ast/types.js";
import type { BeamerDocumentModel } from "../types.js";
import { createBeamerSyntaxContext } from "../syntax.js";
import { beamerTexEngine } from "../compile.js";
import type { TexHyphenationLanguage } from "../../text/knuth-plass/languages/registry.js";
import { isTexFileFontPackage, texFileFontSetup, type TexFileFontPackageUse, type TexFileFontSetup } from "../../text/tex/fonts/tex-file-faces.js";

/**
 * The text encoding a deck's preamble selects, when it is one whose fonts
 * the preview has (EC for T1, LH for T2A, CB Greek for LGR, VnTeX for T5),
 * and whether its families are all Computer Modern Roman.
 */
export type BeamerTextEncoding = {
  readonly encoding: "T1" | "T2A" | "LGR" | "T5";
  /**
   * lmodern makes the families Latin Modern's, which T2A does not have:
   * NFSS substitutes T2A's default family, cmr, for sans and typewriter
   * text alike.
   */
  readonly romanOnly: boolean;
  readonly span: Span;
};

export type BeamerLanguageSetup = {
  readonly textEncoding: BeamerTextEncoding | null;
  /** babel's \frenchspacing (its Cyrillic and Vietnamese languages select it, under every engine). */
  readonly frenchSpacing: boolean;
  /** The main language's hyphenation patterns, when not English's. */
  readonly hyphenation: TexHyphenationLanguage | null;
};

/** babel's names for languages written in Cyrillic, whose captions and hyphenation want T2A. */
const CYRILLIC_LANGUAGES = new Set(["russian", "ukrainian", "belarusian", "bulgarian", "serbianc", "macedonian"]);
/** babel's names for Greek, which activates LGR. */
const GREEK_LANGUAGES = new Set(["greek", "polutonikogreek", "ancientgreek"]);
/** babel's names for Vietnamese, which activates T5 and \frenchspacing. */
const VIETNAMESE_LANGUAGES = new Set(["vietnamese"]);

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
export function scanBeamerTextEncoding(document: BeamerDocumentModel): BeamerTextEncoding | null {
  return scanBeamerLanguageSetup(document).textEncoding;
}

/** The preamble's text encoding (above), and what babel's main language changes in text layout. */
export function scanBeamerLanguageSetup(document: BeamerDocumentModel): BeamerLanguageSetup {
  const preamble = document.preamble.span;
  if (!/fontenc|babel/u.test(document.source.slice(preamble.from, preamble.to))) return { textEncoding: null, frenchSpacing: false, hyphenation: null };
  const context = createBeamerSyntaxContext(document.source);
  let encoding: { name: string; span: Span } | null = null;
  let mainLanguage: { name: string; span: Span } | null = null;
  let lmodern = false;
  for (const control of context.syntax.controlsIn(preamble)) {
    if (control.name !== "usepackage" && control.name !== "RequirePackage") continue;
    const optional = context.syntax.argumentAfter(control.span.to, "optional", preamble.to);
    const names = context.syntax.argumentAfter(optional?.span.to ?? control.span.to, "required", preamble.to);
    if (names?.complete !== true) continue;
    const span = { from: control.span.from, to: names.span.to };
    const options = optional?.complete === true
      ? document.source.slice(optional.contentSpan.from, optional.contentSpan.to).split(",").map(option => option.trim()).filter(Boolean)
      : [];
    for (const name of document.source.slice(names.contentSpan.from, names.contentSpan.to).split(",").map(part => part.trim())) {
      if (name === "lmodern") lmodern = true;
      if (name === "fontenc") {
        const last = options.at(-1);
        if (last) encoding = { name: last, span };
      }
      if (name === "babel") {
        const main = options.find(option => option.startsWith("main="))?.slice(5).trim() ??
          options.filter(option => !option.includes("=")).at(-1);
        if (main) mainLanguage = { name: main, span };
      }
    }
  }
  const cyrillic = mainLanguage !== null && CYRILLIC_LANGUAGES.has(mainLanguage.name);
  const greek = mainLanguage !== null && GREEK_LANGUAGES.has(mainLanguage.name);
  const vietnamese = mainLanguage !== null && VIETNAMESE_LANGUAGES.has(mainLanguage.name);
  // pdfTeX hyphenates Russian with ruhyphen (through T2A), LuaTeX and XeTeX
  // with hyph-ru; the other non-English languages' patterns are not vendored.
  const hyphenation = mainLanguage?.name !== "russian" ? null : beamerTexEngine(document.source) === "pdflatex" ? "ru-t2a" : "ru";
  const forcedEncoding: { readonly name: "T2A" | "LGR" | "T5"; readonly span: Span } | null = cyrillic && mainLanguage
    ? { name: "T2A", span: mainLanguage.span }
    : greek && mainLanguage
      ? { name: "LGR", span: mainLanguage.span }
      : vietnamese && mainLanguage
        ? { name: "T5", span: mainLanguage.span }
        : encoding?.name === "T2A" || encoding?.name === "LGR" || encoding?.name === "T5"
          ? { name: encoding.name, span: encoding.span }
          : null;
  return {
    textEncoding: textEncoding(document, forcedEncoding, encoding, lmodern),
    frenchSpacing: cyrillic || vietnamese,
    hyphenation,
  };
}

function textEncoding(
  document: BeamerDocumentModel,
  forced: { readonly name: "T2A" | "LGR" | "T5"; readonly span: Span } | null,
  encoding: { name: string; span: Span } | null,
  lmodern: boolean
): BeamerTextEncoding | null {
  if (!forced && (encoding?.name !== "T1" || lmodern)) return null;
  if (beamerTexEngine(document.source) !== "pdflatex") return null;
  if (forced) {
    // Under lmodern, T2A has no Latin Modern faces and falls back to cmr;
    // LGR maps lmss -> gsmn and T5 keeps sans/serif/tt families.
    return { encoding: forced.name, romanOnly: forced.name === "T2A" && lmodern, span: forced.span };
  }
  return encoding ? { encoding: "T1", romanOnly: false, span: encoding.span } : null;
}

/** A font package a preamble loads (times, helvet, newtxtext), at its \usepackage. */
export type BeamerFontPackageUse = TexFileFontPackageUse & { readonly span: Span };

export type BeamerFontPackages = {
  /** The families the packages set, under the deck's encoding (OT1 or T1). */
  readonly setup: TexFileFontSetup;
  readonly uses: readonly BeamerFontPackageUse[];
};

/**
 * The pdfLaTeX font packages whose faces the preview reads from a TeX
 * installation, as literal \usepackage lines load them, in order: each sets
 * the families it names (times \rmdefault, \sfdefault and \ttdefault,
 * helvet \sfdefault, newtxtext all three and \familydefault), and lmodern,
 * which sets all three, undoes those before it. Only pdfLaTeX decks in OT1
 * (no fontenc) or T1 use these fonts: under LuaLaTeX and XeLaTeX the
 * packages name families TU has no faces of, and NFSS substitutes Latin
 * Modern; T2A has no Times or Helvetica either.
 */
export function scanBeamerFontPackages(document: BeamerDocumentModel): BeamerFontPackages | null {
  const preamble = document.preamble.span;
  if (!/times|helvet|newtxtext/u.test(document.source.slice(preamble.from, preamble.to))) return null;
  const context = createBeamerSyntaxContext(document.source);
  let uses: BeamerFontPackageUse[] = [];
  let encoding = "OT1";
  for (const control of context.syntax.controlsIn(preamble)) {
    if (control.name !== "usepackage" && control.name !== "RequirePackage") continue;
    const optional = context.syntax.argumentAfter(control.span.to, "optional", preamble.to);
    const names = context.syntax.argumentAfter(optional?.span.to ?? control.span.to, "required", preamble.to);
    if (names?.complete !== true) continue;
    const span = { from: control.span.from, to: names.span.to };
    const options = optional?.complete === true
      ? document.source.slice(optional.contentSpan.from, optional.contentSpan.to).split(",").map(option => option.trim()).filter(Boolean)
      : [];
    for (const name of document.source.slice(names.contentSpan.from, names.contentSpan.to).split(",").map(part => part.trim())) {
      if (name === "fontenc") encoding = options.at(-1) ?? encoding;
      if (name === "lmodern") uses = [];
      if (!isTexFileFontPackage(name)) continue;
      // helvet's `scaled` key; `scaled` alone is .95.
      const scaled = name === "helvet"
        ? options.map(option => /^scaled\s*(?:=\s*(?<factor>\d*\.?\d+))?$/u.exec(option)).filter(match => match !== null).at(-1)
        : undefined;
      uses.push({ name, span, ...(scaled ? { scaled: scaled.groups?.factor ?? ".95" } : {}) });
    }
  }
  if (uses.length === 0 || (encoding !== "OT1" && encoding !== "T1")) return null;
  if (beamerTexEngine(document.source) !== "pdflatex") return null;
  const setup = texFileFontSetup(uses, encoding);
  return setup ? { setup, uses } : null;
}
