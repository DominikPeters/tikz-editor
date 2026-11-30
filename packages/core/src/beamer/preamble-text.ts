import type { Span } from "../ast/types.js";
import type { TexSyntaxIndex } from "../text/tex/syntax-index.js";

/**
 * Commands whose arguments are definitions or settings, not text a page
 * shows: a template, a macro body or a package option is template code even
 * where the chrome draws text from it.
 */
const NOT_TEXT = new Set([
  "newcommand", "renewcommand", "providecommand", "DeclareRobustCommand", "def", "gdef", "edef", "xdef", "let",
  "newenvironment", "renewenvironment", "setbeamertemplate", "defbeamertemplate", "addtobeamertemplate",
  "setbeamercolor", "setbeamerfont", "setbeamersize", "usepackage", "RequirePackage", "documentclass",
  "usetheme", "usecolortheme", "usefonttheme", "useinnertheme", "useoutertheme", "pgfplotsset", "tikzset",
  "pgfkeys", "definecolor", "colorlet", "input", "include", "newlength", "setlength", "addtolength",
  "AtBeginDocument", "AtEndDocument", "newif", "hypersetup", "graphicspath", "bibliography", "addbibresource",
  "makeatletter", "makeatother", "mode", "newtheorem", "setbeameroption", "logo",
]);

/**
 * The argument of a top-level preamble command (gemini's `\footercontent{…}`)
 * that holds every one of `offsets`, the source letters a chrome paragraph
 * shows; null when they lie elsewhere or in template code.
 */
export function preambleTextArgument(syntax: TexSyntaxIndex, preamble: Span, offsets: readonly number[]): Span | null {
  if (offsets.length === 0 || offsets.some(offset => offset < preamble.from || offset >= preamble.to)) return null;
  let coveredUntil = preamble.from;
  for (const control of syntax.controlsIn(preamble)) {
    // Commands inside an argument read below belong to that argument.
    if (control.span.from < coveredUntil) continue;
    let cursor = control.span.to;
    const required: Span[] = [];
    for (let count = 0; count < 9; count++) {
      const optional = syntax.argumentAfter(cursor, "optional", preamble.to);
      if (optional?.complete) { cursor = optional.span.to; continue; }
      const argument = syntax.argumentAfter(cursor, "required", preamble.to);
      if (!argument?.complete) break;
      required.push(argument.contentSpan);
      cursor = argument.span.to;
    }
    coveredUntil = cursor;
    if (NOT_TEXT.has(control.name)) continue;
    const holder = required.find(span => offsets.every(offset => span.from <= offset && offset < span.to));
    if (holder) return holder;
  }
  return null;
}
