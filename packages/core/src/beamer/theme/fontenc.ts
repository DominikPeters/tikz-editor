import { texMathFontPackagesFromUses, type TexMathFontPackageUse, type TexMathFontPackages } from "../../text/tex/math/package-fonts.js";
import type { BeamerDocumentModel } from "../types.js";
import { createBeamerSyntaxContext } from "../syntax.js";
import { beamerTexEngine } from "../compile.js";
import {
  mayLoadTexFontPackage,
  mayLoadTexMathFontPackage,
  texPreambleMathFontPackageUses,
  texPreambleFontPackages,
  texEngineMagicCommentAt,
  texPreambleLanguageSetup,
  type TexFamilyDefaultLoad,
  type TexFontPackageLoad,
  type TexPackageLoad,
  type TexPreambleFontPackages,
  type TexPreambleLanguageSetup,
  type TexPreambleTextEncoding,
} from "../../text/tex/fonts/preamble-fonts.js";

/**
 * The text encoding a deck's preamble selects, when the preview sets its
 * text in the fonts pdfLaTeX loads for it (the EC and LH fonts of T1 and
 * T2A; in a deck that names pdfLaTeX, OT1's Computer Modern fonts and
 * lmodern's Type 1 fonts), and whether its families are all Computer Modern
 * Roman (text/tex/fonts/preamble-fonts.ts).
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
 * main language written in Cyrillic, under pdfLaTeX, and OT1 in a deck whose
 * `% !TEX program` line names pdfLaTeX (texPreambleLanguageSetup).
 */
export function scanBeamerTextEncoding(document: BeamerDocumentModel): BeamerTextEncoding | null {
  return scanBeamerLanguageSetup(document).textEncoding;
}

/** The preamble's text encoding (above), and what babel's main language changes in text layout. */
export function scanBeamerLanguageSetup(document: BeamerDocumentModel, before?: number): BeamerLanguageSetup {
  const preamble = document.preamble.span;
  const text = document.source.slice(preamble.from, preamble.to);
  const magic = texEngineMagicCommentAt(document.source.slice(0, preamble.to));
  // `before`: what the packages loaded up to there select (a theme's lengths in em and ex).
  const setup = /fontenc|babel/u.test(text) || magic?.engine === "pdflatex"
    ? texPreambleLanguageSetup(before === undefined ? beamerPreamblePackageLoads(document) : beamerPreamblePackageLoads(document).filter(load => load.span.from < before), () => beamerTexEngine(document.source), magic)
    : { textEncoding: null, frenchSpacing: false, hyphenation: null };
  if (!/frenchspacing/u.test(text)) return setup;
  // \frenchspacing or \nonfrenchspacing in the preamble, outside a group or
  // definition, holds for the document (the last one).
  const { syntax } = createBeamerSyntaxContext(document.source);
  const declaration = syntax.controlsIn(preamble).filter(control =>
    (control.name === "frenchspacing" || control.name === "nonfrenchspacing") &&
    !syntax.groups.some(group => group.span.from < control.span.from && control.span.to <= group.span.to)).at(-1);
  return declaration ? { ...setup, frenchSpacing: declaration.name === "frenchspacing" } : setup;
}

/** A font package a preamble loads (times, helvet, newtxtext, …), at its \usepackage. */
export type BeamerFontPackageUse = TexFontPackageLoad;

export type BeamerFontPackages = TexPreambleFontPackages;

/**
 * The symbol-font packages (bbm, dsfont, bbold, pifont) a deck's preamble
 * loads, with their \usepackage spans in the deck, and what they change in
 * math alphabets. Their fonts are the same under every engine.
 */
export function scanBeamerMathFontPackages(document: BeamerDocumentModel): { readonly uses: readonly TexMathFontPackageUse[]; readonly packages: TexMathFontPackages | null } {
  const preamble = document.preamble.span;
  if (!mayLoadTexMathFontPackage(document.source.slice(preamble.from, preamble.to))) return { uses: [], packages: null };
  const uses = texPreambleMathFontPackageUses(beamerPreamblePackageLoads(document));
  return { uses, packages: texMathFontPackagesFromUses(uses) };
}

/**
 * The pdfLaTeX font packages whose faces the preview reads from a TeX
 * installation, as the deck's literal \usepackage lines load them
 * (texPreambleFontPackages): only pdfLaTeX decks in OT1 or T1 use them.
 */
export function scanBeamerFontPackages(document: BeamerDocumentModel, before?: number): BeamerFontPackages | null {
  const preamble = document.preamble.span;
  if (!mayLoadTexFontPackage(document.source.slice(preamble.from, preamble.to))) return null;
  // `before`: what the packages and definitions up to there select (a theme's lengths in em and ex).
  const loads = beamerPreamblePackageLoads(document), defaults = beamerFamilyDefaults(document);
  return texPreambleFontPackages(before === undefined ? loads : loads.filter(load => load.span.from < before), () => beamerTexEngine(document.source),
    before === undefined ? defaults : defaults.filter(entry => entry.span.from < before));
}

const BEAMER_FAMILY_DEFAULT_ROLES: Readonly<Record<string, TexFamilyDefaultLoad["role"]>> = { "\\rmdefault": "rm", "\\sfdefault": "sf", "\\ttdefault": "tt", "\\familydefault": "family" };

/**
 * The families a deck's preamble names by hand, `\renewcommand{\sfdefault}{phv}`
 * or `\def\sfdefault{phv}` with a literal family name, and \familydefault
 * set to \rmdefault, \sfdefault or \ttdefault.
 */
function beamerFamilyDefaults(document: BeamerDocumentModel): TexFamilyDefaultLoad[] {
  return document.preamble.macroDefinitions.flatMap((definition): TexFamilyDefaultLoad[] => {
    const role = Object.hasOwn(BEAMER_FAMILY_DEFAULT_ROLES, definition.nameRaw) ? BEAMER_FAMILY_DEFAULT_ROLES[definition.nameRaw] : undefined;
    if (!role || definition.span.from < document.preamble.span.from || definition.span.to > document.preamble.span.to) return [];
    const value = definition.kind === "MacroCommandDefinition" ? definition.arity === 0 && definition.commandRaw === "\\renewcommand" ? definition.bodyRaw : undefined
      : definition.kind === "MacroDefinition" && !definition.parameterCount && !definition.expandValue ? definition.valueRaw : undefined;
    const family = value?.replace(/[{}\s]/gu, "");
    if (!family) return [];
    const reference = /^\\(rm|sf|tt)default$/u.exec(family)?.[1];
    if (role === "family") return reference ? [{ role, family: reference, command: definition.nameRaw, span: definition.span }] : [];
    return /^[A-Za-z0-9]+$/u.test(family) ? [{ role, family, command: definition.nameRaw, span: definition.span }] : [];
  });
}
