import type { MappedText } from "../../text/source-map.js";
import type { BeamerDelimitedSourceValue } from "../types.js";
import { fragConcat, fragFromSource, fragGenerated, fragMappedText, fragSlice, TemplateReader, type TemplateFrag } from "./template-lexer.js";
import type { ResolvedBeamerTheme } from "./types.js";

export type BeamerChromeMetadataField = "title" | "author" | "institute" | "date";

const ORDER: readonly BeamerChromeMetadataField[] = ["title", "author", "institute", "date"];

/**
 * The title-page fields a theme's headline, footline and sidebar print. These
 * templates print the short form (`\author[short]{long}`) when there is one,
 * else the long form, so this is where short forms matter.
 * `test/beamer-deck-document-inspector.spec.ts` checks it against the
 * rendered chrome of every catalog theme.
 */
export function beamerChromeMetadataFields(theme: ResolvedBeamerTheme): BeamerChromeMetadataField[] {
  const fields = new Set<BeamerChromeMetadataField>();
  const { footline, headline, sidebar } = theme.templates;
  switch (footline.id) {
    case "beamer/footline/infolines":
      for (const field of ORDER) fields.add(field);
      break;
    case "beamer/footline/split":
      fields.add("author").add("title");
      break;
    case "beamer/footline/miniframes": {
      // The style names its boxes: authorinstitutetitle, institutetitle, ….
      const style = typeof footline.options.style === "string" ? footline.options.style : "empty";
      for (const field of ["author", "institute", "title"] as const) {
        if (style.includes(field)) fields.add(field);
      }
      break;
    }
  }
  if (headline.id === "beamer/headline/tree" || headline.id === "beamer/headline/smoothtree") {
    fields.add("title");
  }
  if (sidebar.id === "beamer/sidebar/navigation" && Number(sidebar.options.widthPt ?? 0) > 0) {
    fields.add("title").add("author");
  }
  return ORDER.filter((field) => fields.has(field));
}

/**
 * How Beamer typesets `\inst` and `\and` (and `\thanks`) in an inserted
 * title-page field (beamerbasetitle.sty):
 * - `author`: `\insertauthor`, `\inst{x}` is `\textsuperscript{x}`, `\and` is `\quad`;
 * - `institute`: `\insertinstitute`, `\inst{x}` is `\textsuperscript{x}\ignorespaces`, `\and` is `\\[1em]`;
 * - `short`: `\insertshortauthor` and `\insertshortinstitute` in head and foot lines,
 *   `\inst` and `\thanks` are gobbled with their argument, `\and` is `\unskip, `.
 */
export type BeamerTitleInsert = "author" | "institute" | "short";

export function beamerTitleInsertFrag(frag: TemplateFrag, insert: BeamerTitleInsert): TemplateFrag {
  if (!/\\(?:inst|and|thanks)(?![A-Za-z@])/u.test(frag.text)) return frag;
  const reader = new TemplateReader(frag);
  const parts: TemplateFrag[] = [];
  let last = 0;
  for (let token = reader.next(); token; token = reader.next()) {
    if (token.kind !== "cs" || (token.name !== "inst" && token.name !== "and" && token.name !== "thanks")) continue;
    if (token.name === "thanks" && insert !== "short") continue;
    if (token.name === "and") {
      if (insert === "short") {
        // \unskip removes the space before \and.
        let end = token.from;
        while (end > last && /\s/u.test(frag.text.charAt(end - 1))) end -= 1;
        parts.push(fragSlice(frag, last, end), fragGenerated(", "));
      } else {
        parts.push(fragSlice(frag, last, token.from), fragGenerated(insert === "institute" ? "\\\\[1em]" : "\\quad "));
      }
      last = token.to;
      continue;
    }
    parts.push(fragSlice(frag, last, token.from));
    if (insert === "short") {
      reader.readGroup();
      last = reader.position;
      continue;
    }
    parts.push(fragGenerated("\\textsuperscript"));
    last = token.to;
    if (insert === "institute") {
      reader.readGroup();
      parts.push(fragSlice(frag, last, reader.position));
      last = reader.position;
      while (last < frag.text.length && /\s/u.test(frag.text.charAt(last))) last += 1;
      reader.position = last;
    }
  }
  parts.push(fragSlice(frag, last, frag.text.length));
  return fragConcat(parts);
}

/** A title-page field as the insert typesets it, mapped to its source. */
export function beamerTitleInsertMapped(value: BeamerDelimitedSourceValue, insert: BeamerTitleInsert): MappedText {
  return fragMappedText(beamerTitleInsertFrag(fragFromSource(value.value, value.contentSpan.from), insert), value.contentSpan, "Beamer title insert");
}

/** `\insertshortauthor`-style plain text, for templates that build their text as a string. */
export function beamerShortInsertText(text: string): string {
  return beamerTitleInsertFrag(fragFromSource(text, null), "short").text;
}
