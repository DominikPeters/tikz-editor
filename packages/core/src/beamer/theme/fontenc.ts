import type { BeamerDocumentModel } from "../types.js";
import { createBeamerSyntaxContext } from "../syntax.js";
import { beamerTexEngine } from "../compile.js";
import {
  mayLoadTexFontPackage,
  texPreambleFontPackages,
  texPreambleLanguageSetup,
  type TexFontPackageLoad,
  type TexPackageLoad,
  type TexPreambleFontPackages,
  type TexPreambleLanguageSetup,
  type TexPreambleTextEncoding,
} from "../../text/tex/fonts/preamble-fonts.js";

/**
 * The text encoding a deck's preamble selects, when it is one whose fonts
 * the preview has (the EC and LH fonts of T1 and T2A), and whether its
 * families are all Computer Modern Roman (text/tex/fonts/preamble-fonts.ts).
 */
export type BeamerTextEncoding = TexPreambleTextEncoding;

export type BeamerLanguageSetup = TexPreambleLanguageSetup;

/** The package loads of a deck's preamble, literal \usepackage and \RequirePackage lines, in order. */
function beamerPreamblePackageLoads(document: BeamerDocumentModel): TexPackageLoad[] {
  const preamble = document.preamble.span;
  const context = createBeamerSyntaxContext(document.source);
  const loads: TexPackageLoad[] = [];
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
      loads.push({ name, options, span });
    }
  }
  return loads;
}

/**
 * The preamble's text encoding: fontenc's last option, or T2A for a babel
 * main language written in Cyrillic, under pdfLaTeX (texPreambleLanguageSetup).
 */
export function scanBeamerTextEncoding(document: BeamerDocumentModel): BeamerTextEncoding | null {
  return scanBeamerLanguageSetup(document).textEncoding;
}

/** The preamble's text encoding (above), and what babel's main language changes in text layout. */
export function scanBeamerLanguageSetup(document: BeamerDocumentModel): BeamerLanguageSetup {
  const preamble = document.preamble.span;
  if (!/fontenc|babel/u.test(document.source.slice(preamble.from, preamble.to))) return { textEncoding: null, frenchSpacing: false, hyphenation: null };
  return texPreambleLanguageSetup(beamerPreamblePackageLoads(document), () => beamerTexEngine(document.source));
}

/** A font package a preamble loads (times, helvet, newtxtext, …), at its \usepackage. */
export type BeamerFontPackageUse = TexFontPackageLoad;

export type BeamerFontPackages = TexPreambleFontPackages;

/**
 * The pdfLaTeX font packages whose faces the preview reads from a TeX
 * installation, as the deck's literal \usepackage lines load them
 * (texPreambleFontPackages): only pdfLaTeX decks in OT1 or T1 use them.
 */
export function scanBeamerFontPackages(document: BeamerDocumentModel): BeamerFontPackages | null {
  const preamble = document.preamble.span;
  if (!mayLoadTexFontPackage(document.source.slice(preamble.from, preamble.to))) return null;
  return texPreambleFontPackages(beamerPreamblePackageLoads(document), () => beamerTexEngine(document.source));
}
