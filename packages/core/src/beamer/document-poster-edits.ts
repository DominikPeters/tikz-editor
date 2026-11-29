import type { Span } from "../ast/types.js";
import { tikz, userText, type TikzFragment } from "../edit/fragment.js";
import { shortestDecimal } from "../edit/format.js";
import { parseOptionListRaw } from "../options/parse.js";
import { rewriteBeamerOptions } from "./option-edits.js";
import { scanBeamerPoster, type BeamerPosterSettings, type BeamerPosterSize } from "./poster.js";
import { preambleCommandScope, type BeamerPreambleEditBlocker } from "./preamble-edit-context.js";
import type { BeamerStructuralEdit } from "./structural-edit.js";
import { beamerControlSequencesIn, beamerOptionalArgumentAfter, beamerRequiredArgumentAfter, beamerSourceValueTokens, createBeamerSyntaxContext } from "./syntax.js";
import type { BeamerDocumentModel } from "./types.js";

/**
 * The poster page in the document inspector (design/beamerposter.md, Poster
 * editing): beamerposter's `size`, `orientation` and `scale` options, and
 * `width`/`height` in cm for a custom size. Values are strings as the
 * inspector holds them; null removes `scale` (back to 1).
 */
export type DeckPosterPageKey = "size" | "orientation" | "scale" | "width" | "height";
export type DeckPosterEditAction = { kind: "deckSetPosterPage"; key: DeckPosterPageKey; value: string | null };

export function isDeckPosterEditAction(action: { kind: string }): action is DeckPosterEditAction {
  return action.kind === "deckSetPosterPage";
}

const SIZES: readonly BeamerPosterSize[] = ["a0b", "a0", "a1", "a2", "a3", "a4", "custom"];
const TEX_POINTS_PER_CM = 72.27 / 2.54;
/** Custom sizes are written to a tenth of a millimetre. */
const CM_TOLERANCE = 0.005;

type PosterLoadCommand = { span: Span; options: { span: Span; contentSpan: Span } | null; names: Span };

/** The document's own `\usepackage[...]{beamerposter}` at the poster's load, if that is what loads it. */
function directPosterLoad(document: BeamerDocumentModel, poster: BeamerPosterSettings): PosterLoadCommand | { blocked: BeamerPreambleEditBlocker } {
  const context = createBeamerSyntaxContext(document.source);
  const limit = document.preamble.span.to;
  let load: PosterLoadCommand | null = null;
  for (const command of beamerControlSequencesIn(context, document.preamble.span)) {
    const scope = preambleCommandScope(document, { from: command.from, to: command.to }, context);
    if (command.name === "PassOptionsToPackage" && scope !== "macro") {
      const options = beamerRequiredArgumentAfter(context, command.to, limit);
      const names = options ? beamerRequiredArgumentAfter(context, options.span.to, limit) : null;
      if (names && /\bbeamerposter\b/u.test(beamerSourceValueTokens(context, names))) {
        return { blocked: { reason: "Some poster options are passed to beamerposter separately. Edit them in Source.", span: { from: command.from, to: names.span.to } } };
      }
      continue;
    }
    if (command.from !== poster.span.from || (command.name !== "usepackage" && command.name !== "RequirePackage")) continue;
    const options = beamerOptionalArgumentAfter(context, command.to, limit);
    const names = beamerRequiredArgumentAfter(context, options?.span.to ?? command.to, limit);
    if (!names) break;
    const packages = beamerSourceValueTokens(context, names).split(",").map(name => name.trim()).filter(Boolean);
    if (packages.length !== 1 || packages[0] !== "beamerposter") {
      return { blocked: { reason: "These options are shared with other packages. Edit them in Source.", span: poster.span } };
    }
    load = { span: { from: command.from, to: names.span.to }, options: options ? { span: options.span, contentSpan: options.contentSpan } : null, names: names.span };
  }
  if (!load) return { blocked: { reason: "beamerposter is loaded by a theme, package or included file. Edit its options there.", span: poster.span } };
  const raw = load.options ? document.source.slice(load.options.contentSpan.from, load.options.contentSpan.to) : "";
  if (/[\\#]/u.test(raw.replace(/%[^\n]*/gu, ""))) {
    return { blocked: { reason: "The poster options use macros. Edit them in Source.", span: load.span } };
  }
  return load;
}

/** A later `\setlength{\paperwidth}` or `{\paperheight}` sets the page instead of the options. */
function laterPaperAssignment(document: BeamerDocumentModel, poster: BeamerPosterSettings): Span | null {
  const context = createBeamerSyntaxContext(document.source);
  const limit = document.preamble.span.to;
  for (const command of beamerControlSequencesIn(context, { from: poster.span.to, to: limit })) {
    if (command.name !== "setlength" && command.name !== "addtolength" && command.name !== "geometry") continue;
    if (preambleCommandScope(document, { from: command.from, to: command.to }, context) === "macro") continue;
    const target = beamerRequiredArgumentAfter(context, command.to, limit);
    const text = target ? beamerSourceValueTokens(context, target) : "";
    if (command.name === "geometry" ? /paper|width|height|landscape|portrait/u.test(text) : /^\s*\\paper(?:width|height)\s*$/u.test(text)) {
      return { from: command.from, to: target?.span.to ?? command.to };
    }
  }
  return null;
}

/** Why one of the poster's page settings cannot be written here, or null. */
export function posterPageEditBlocker(document: BeamerDocumentModel, poster: BeamerPosterSettings, key: DeckPosterPageKey): BeamerPreambleEditBlocker | null {
  const load = directPosterLoad(document, poster);
  if ("blocked" in load) return load.blocked;
  if (key === "scale") return null;
  const later = laterPaperAssignment(document, poster);
  return later ? { reason: "The page size is set again later in the preamble. Edit it in Source.", span: later } : null;
}

export function posterCm(points: number): number {
  return Number(shortestDecimal(points / TEX_POINTS_PER_CM, CM_TOLERANCE));
}

function positiveNumber(value: string | null): number | null {
  if (value === null || !/^\s*(?:\d+(?:\.\d*)?|\.\d+)\s*$/u.test(value)) return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

const formatCm = (value: number) => shortestDecimal(value, CM_TOLERANCE);

export function planDeckPosterEdit(document: BeamerDocumentModel, action: DeckPosterEditAction): { edits: BeamerStructuralEdit[] } | { reason: string } {
  const poster = scanBeamerPoster(document);
  if (!poster) return { reason: "This document does not load beamerposter." };
  const blocked = posterPageEditBlocker(document, poster, action.key);
  if (blocked) return blocked;
  const load = directPosterLoad(document, poster);
  if ("blocked" in load) return load.blocked;
  const custom = poster.size === "custom";
  const widthCm = posterCm(poster.geometryPaper.widthPt);
  const heightCm = posterCm(poster.geometryPaper.heightPt);
  // Option values to write, by key; null removes the key.
  const changes = new Map<string, string | null>();
  const value = action.value?.trim().toLowerCase() ?? null;
  switch (action.key) {
    case "size": {
      const size = SIZES.find(candidate => candidate === value);
      if (!size) return { reason: "This poster size is not supported." };
      if (size === poster.size) return { edits: [] };
      changes.set("size", size);
      // A custom size starts from the current page; width and height mean nothing for the others.
      if (size === "custom") { changes.set("width", formatCm(widthCm)); changes.set("height", formatCm(heightCm)); }
      else { changes.set("width", null); changes.set("height", null); }
      break;
    }
    case "orientation": {
      if (value !== "portrait" && value !== "landscape") return { reason: "Choose portrait or landscape." };
      if (custom) {
        // beamerposter assigns a custom size after the orientation swap: the orientation is the shape.
        if ((value === "portrait") === (widthCm < heightCm) || widthCm === heightCm) return { edits: [] };
        changes.set("width", formatCm(heightCm));
        changes.set("height", formatCm(widthCm));
        break;
      }
      if ((value === "portrait") === poster.portrait) return { edits: [] };
      changes.set("orientation", value);
      break;
    }
    case "width":
    case "height": {
      const cm = positiveNumber(action.value);
      if (cm === null) return { reason: "Enter a positive length in centimetres." };
      if (!custom) {
        changes.set("size", "custom");
        changes.set("width", formatCm(action.key === "width" ? cm : widthCm));
        changes.set("height", formatCm(action.key === "height" ? cm : heightCm));
      } else changes.set(action.key, formatCm(cm));
      break;
    }
    case "scale": {
      if (action.value === null || action.value.trim() === "") { changes.set("scale", null); break; }
      const scale = positiveNumber(action.value);
      if (scale === null) return { reason: "Enter a positive scale." };
      changes.set("scale", shortestDecimal(scale, 0.0005));
      break;
    }
  }
  return { edits: optionEdits(document.source, load, changes) };
}

function optionEdits(source: string, load: PosterLoadCommand, changes: ReadonlyMap<string, string | null>): BeamerStructuralEdit[] {
  const text = (key: string, value: string): TikzFragment => tikz`${userText(key, "inspector-value")}=${userText(value, "inspector-value")}`;
  const additions = [...changes].filter((change): change is [string, string] => change[1] !== null);
  if (!load.options) {
    if (additions.length === 0) return [];
    const list = additions.map(([key, value]) => text(key, value));
    const joined = list.slice(1).reduce<TikzFragment>((all, part) => tikz`${all},${part}`, list[0] ?? tikz``);
    return [{ span: { from: load.names.from, to: load.names.from }, insert: tikz`[${joined}]` }];
  }
  const entries = parseOptionListRaw(`[${source.slice(load.options.contentSpan.from, load.options.contentSpan.to)}]`, load.options.contentSpan.from - 1).entries;
  const keyOf = (index: number) => {
    const entry = entries[index];
    return entry && entry.kind !== "unknown" ? entry.key.trim().toLowerCase() : null;
  };
  // The last entry of a key is the one that counts: rewrite it, drop the others.
  const lastIndex = new Map<string, number>();
  entries.forEach((_entry, index) => { const key = keyOf(index); if (key !== null && changes.has(key)) lastIndex.set(key, index); });
  const replacements = [...lastIndex].flatMap(([key, index]) => {
    const next = changes.get(key);
    return next == null ? [] : [{ index, text: text(key, next) }];
  });
  // New entries follow the list's own spacing: Gemini writes `size=custom,width=118.9`.
  const content = source.slice(load.options.contentSpan.from, load.options.contentSpan.to);
  const separator = /,[ \t]/u.test(content) ? ", " : ",";
  const appended = additions.filter(([key]) => !lastIndex.has(key)).map(([key, value]) => text(key, value));
  const append = appended.length === 0 ? undefined : appended.slice(1).reduce<TikzFragment>((all, part) => separator === "," ? tikz`${all},${part}` : tikz`${all}, ${part}`, appended[0] ?? tikz``);
  return rewriteBeamerOptions(source, load.options, (_entry, index) => {
    const key = keyOf(index);
    if (key === null || !changes.has(key)) return true;
    return lastIndex.get(key) === index && changes.get(key) != null;
  }, replacements, append, separator);
}
