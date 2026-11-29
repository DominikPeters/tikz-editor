import { plainNumber, sourceSlice, tikz, type TikzFragment } from "../edit/fragment.js";
import { requireArrayValue } from "../utils/collections.js";
import type { Span } from "../ast/types.js";
import type { SourcePatch } from "../edit/types.js";
import { POINTER_TOLERANCE_PT, shortestDecimal } from "../edit/format.js";
import { parseTexDimensionExpression } from "../text/tex/dimensions.js";
import { environmentBoundariesOf, readOptionList } from "./deck-edit-actions.js";
import { buildBeamerObjectIndex, type BeamerObjectIndex, type BeamerObjectNode } from "./object-index.js";
import { beamerControlSequencesIn, beamerOptionalArgumentAfter, beamerOverlayArgumentAfter, beamerRequiredArgumentAfter, beamerSourceValueTokens, createBeamerSyntaxContext } from "./syntax.js";
import { preambleCommandScope } from "./preamble-edit-context.js";
import { scanBeamerDocument } from "./scan.js";
import type { BeamerFrameLayout, BeamerRect } from "./types.js";

type NumericValue = { span: Span; value: number };

/**
 * One length a column divider writes: a column's own width, or the `\setlength`
 * of the register several columns share. `perPt` converts points of the
 * length into its authored unit (`0.3\paperwidth` stays a factor of
 * `\paperwidth`); `ratePerPt` is how many points the length changes by for
 * one point of divider movement.
 */
export type BeamerColumnWidthSource = {
  value: NumericValue;
  perPt: number;
  ratePerPt: number;
  /** The register, without backslash, when the width is a register's. */
  register: string | null;
  /** Columns of the row that use the length, weighted by their factor of it. */
  uses: number;
};

export type BeamerColumnDivider = {
  id: string;
  parentId: string;
  leftId: string;
  rightId: string;
  x: number;
  y: number;
  height: number;
  leftWidth: number;
  rightWidth: number;
  /** Empty when `computed` is set. */
  sources: readonly BeamerColumnWidthSource[];
  /** Allowed divider movement in pt, keeping every changed column usable. */
  range: { min: number; max: number };
  /** A width the editor cannot invert: the divider offers this source instead of a drag. */
  computed?: Span;
  /** A handle inside a gutter (an empty column) whose width other gutters share; `leftId` and `rightId` are the gutter. */
  gutter?: true;
};
export type BeamerImageResizeTarget = {
  objectId: string;
  bounds: BeamerRect;
  values: NumericValue[];
  /** A natural-size image gets a scale option; no pixel dimension is baked in. */
  insertScale?: { at: number; prefix: TikzFragment; suffix: TikzFragment };
};

/** Keep whitespace, braces, units, comments, and unrelated options outside the patch. */
function numericValue(source: string, span: Span, scalar = false): NumericValue | null {
  const raw = source.slice(span.from, span.to);
  const match = /^(\s*\{?\s*)([+]?(?:\d+(?:\.\d*)?|\.\d+))(\s*(?:\\[a-zA-Z]+|[a-zA-Z]+)?)(\s*\}?\s*)$/u.exec(raw);
  if (!match || (raw.includes("{") !== raw.includes("}"))) return null;
  const value = Number(match[2]);
  const suffix = requireArrayValue(match, 3).trim();
  if (!(value > 0) || !Number.isFinite(value)) return null;
  if (scalar ? suffix !== "" || Number(raw) !== value : !parseTexDimensionExpression(raw)) return null;
  const from = span.from + requireArrayValue(match, 1).length;
  return { span: { from, to: from + requireArrayValue(match, 2).length }, value };
}

const BUILTIN_WIDTHS = new Set(["textwidth", "linewidth", "columnwidth", "paperwidth", "textheight", "paperheight", "hsize"]);
/** A length register as a column width: `\colwidth`, `0.5\colwidth`. */
const REGISTER_WIDTH = /^\s*\{?\s*((?:\d+(?:\.\d*)?|\.\d+)\s*)?\\([A-Za-z@]+)\s*\}?\s*$/u;

type ColumnWidth =
  | { kind: "length"; key: string; factor: number; value: NumericValue; register: string | null }
  | { kind: "computed"; span: Span };

type RegisterAssignment = { value: NumericValue } | { computed: Span };

let assignmentCache: { source: string; registers: Map<string, RegisterAssignment | null> } | null = null;

/**
 * The one literal top-level `\setlength` of a register in the document's
 * own preamble. Any other assignment (`\addtolength`, one in a group or the
 * body, an expression over other registers) makes the register computed; a
 * register the document never assigns lives in a theme or included file.
 */
function registerAssignment(source: string, name: string): RegisterAssignment | null {
  if (assignmentCache?.source !== source) assignmentCache = { source, registers: new Map() };
  const cache = assignmentCache.registers;
  if (cache.has(name)) return cache.get(name) ?? null;
  const document = scanBeamerDocument(source);
  const context = createBeamerSyntaxContext(source);
  const range = { from: 0, to: source.length };
  const assignments: { command: string; span: Span; value: Span | null; scope: string }[] = [];
  for (const command of beamerControlSequencesIn(context, range)) {
    if (!["setlength", "addtolength", "settowidth", "settoheight", "settodepth", "deflength"].includes(command.name)) continue;
    const target = beamerRequiredArgumentAfter(context, command.to, source.length);
    if (!target || beamerSourceValueTokens(context, target).trim() !== `\\${name}`) continue;
    const value = beamerRequiredArgumentAfter(context, target.span.to, source.length);
    assignments.push({ command: command.name, span: { from: command.from, to: value?.span.to ?? target.span.to }, value: value?.contentSpan ?? null,
      scope: preambleCommandScope(document, { from: command.from, to: command.to }, context) });
  }
  const only = assignments.length === 1 ? assignments[0] : undefined;
  const value = only?.command === "setlength" && only.scope === "top-level" && only.value ? numericValue(source, only.value) : null;
  const result: RegisterAssignment | null = value ? { value }
    : assignments.length > 0 ? { computed: (assignments.find(item => item.command !== "setlength" || item.scope !== "top-level") ?? requireArrayValue(assignments, assignments.length - 1)).span }
    : null;
  cache.set(name, result);
  return result;
}

/** `\newcommand{\separatorcolumn}{\begin{column}{\sepwidth}\end{column}}`: the width inside the macro. */
function macroColumnWidth(source: string, node: BeamerObjectNode): Span | null {
  const name = /^\\[A-Za-z@]+/u.exec(source.slice(node.sourceSpan.from, node.sourceSpan.to))?.[0];
  if (name?.length !== node.sourceSpan.to - node.sourceSpan.from) return null;
  const definition = scanBeamerDocument(source).preamble.macroDefinitions.find(candidate =>
    candidate.kind === "MacroCommandDefinition" && candidate.nameRaw === name && candidate.arity === 0 && candidate.bodySpan);
  const body = definition?.kind === "MacroCommandDefinition" ? definition.bodySpan : undefined;
  if (!body) return null;
  // The body is plain text to the syntax index: read the environment's width argument directly.
  const match = /\\begin\s*\{column\}\s*(?:\[[^\]{}]*\]\s*)?\{([^{}]*)\}/u.exec(source.slice(body.from, body.to));
  if (!match) return null;
  const from = body.from + match.index + match[0].length - 1 - (match[1] ?? "").length;
  return { from, to: from + (match[1] ?? "").length };
}

function columnWidth(source: string, context: ReturnType<typeof createBeamerSyntaxContext>, node: BeamerObjectNode): ColumnWidth | null {
  const pair = environmentBoundariesOf(context, node);
  let span: Span | null;
  if (pair) {
    const optional = beamerOptionalArgumentAfter(context, pair.begin.span.to, node.sourceSpan.to);
    span = beamerRequiredArgumentAfter(context, optional?.span.to ?? pair.begin.span.to, node.sourceSpan.to)?.contentSpan ?? null;
  } else span = macroColumnWidth(source, node);
  if (!span) return null;
  const raw = source.slice(span.from, span.to);
  const register = REGISTER_WIDTH.exec(raw);
  if (register && !BUILTIN_WIDTHS.has(register[2] ?? "")) {
    const name = register[2] ?? "";
    const factor = register[1] === undefined ? 1 : Number(register[1]);
    const assignment = registerAssignment(source, name);
    if (!assignment || "computed" in assignment || !(factor > 0)) return { kind: "computed", span: assignment && "computed" in assignment ? assignment.computed : span };
    return { kind: "length", key: `register:${name}`, factor, value: assignment.value, register: name };
  }
  const literal = numericValue(source, span);
  if (literal) return { kind: "length", key: `literal:${literal.span.from}`, factor: 1, value: literal, register: null };
  // A bare \textwidth or an empty argument has no number to write; anything else is an expression.
  return raw.trim() === "" || /^\s*\{?\s*\\[A-Za-z]+\s*\}?\s*$/u.test(raw) ? null : { kind: "computed", span };
}

/** An empty column, such as Gemini's `\separatorcolumn`: a gutter between content columns. */
function isGutter(node: BeamerObjectNode): boolean {
  return node.childIds.length === 0 && node.bounds.height < 0.5;
}

/**
 * Dividers between adjacent columns, and handles inside gutters. Two
 * columns with widths of their own trade width, so the divider follows the
 * pointer and their sum is kept. A width shared with other columns (a
 * register, or a literal inside a separator macro) changes for all of them:
 * a divider changes the content column's width by the distance dragged, and
 * a gutter's handle changes the gutters' width.
 */
export function beamerColumnDividers(source: string, layout: BeamerFrameLayout, index?: BeamerObjectIndex): BeamerColumnDivider[] {
  const objects = index ?? buildBeamerObjectIndex({ ...layout, source });
  const context = createBeamerSyntaxContext(source);
  const dividers: BeamerColumnDivider[] = [];
  for (const parent of objects.nodes.filter((node) => node.kind === "columns")) {
    const columns = objects.nodes.filter((node) => node.kind === "column" && node.parentId === parent.id)
      .sort((a, b) => a.sourceSpan.from - b.sourceSpan.from);
    const widths = columns.map(column => columnWidth(source, context, column));
    const row = { columns, widths };
    const vertical = { y: parent.bounds.y, height: Math.max(12, parent.bounds.height) };
    for (let i = 1; i < columns.length; i += 1) {
      const a = requireArrayValue(columns, i - 1);
      const b = requireArrayValue(columns, i);
      const left = widths[i - 1];
      const right = widths[i];
      if (!left || !right || a.bounds.width <= 0 || b.bounds.width <= 0) continue;
      const base = { id: `${a.id}/${b.id}`, parentId: parent.id, leftId: a.id, rightId: b.id,
        x: (a.bounds.x + a.bounds.width + b.bounds.x) / 2, ...vertical,
        leftWidth: a.bounds.width, rightWidth: b.bounds.width };
      if (left.kind === "computed" || right.kind === "computed") {
        const span = left.kind === "computed" ? left.span : right.kind === "computed" ? right.span : null;
        if (span) dividers.push({ ...base, sources: [], range: { min: 0, max: 0 }, computed: span });
        continue;
      }
      const own = (width: LengthWidth) => width.register === null && uses(row, width.key) === width.factor;
      if (own(left) && own(right)) {
        dividers.push({ ...base, ...widthChange(row, [[i - 1, 1, left], [i, -1, right]]) });
        continue;
      }
      // The divider is the content column's edge: its right edge when it is on the left.
      const primary = isGutter(a) && !isGutter(b) ? i : i - 1;
      dividers.push({ ...base, ...widthChange(row, [primary === i - 1 ? [primary, 1, left] : [primary, -1, right]]) });
    }
    // A gutter whose width others share has a handle of its own.
    columns.forEach((gutter, j) => {
      const width = widths[j];
      if (!isGutter(gutter) || width?.kind !== "length" || (width.register === null && uses(row, width.key) === width.factor) || gutter.bounds.width <= 0) return;
      dividers.push({ id: `${gutter.id}/gutter`, parentId: parent.id, leftId: gutter.id, rightId: gutter.id, gutter: true,
        x: gutter.bounds.x + gutter.bounds.width / 2, ...vertical, leftWidth: gutter.bounds.width, rightWidth: gutter.bounds.width,
        ...widthChange(row, [[j, 1, width]]) });
    });
  }
  return dividers;
}

type LengthWidth = Extract<ColumnWidth, { kind: "length" }>;
type Row = { columns: readonly BeamerObjectNode[]; widths: readonly (ColumnWidth | null)[] };

/** The row's columns that use a length, weighted by their factor of it. */
function uses(row: Row, key: string): number {
  return row.widths.reduce((sum, width) => sum + (width?.kind === "length" && width.key === key ? width.factor : 0), 0);
}

/**
 * Each listed column's width changes by `sign` × the divider's movement; the
 * lengths behind them change for every column that uses them.
 */
function widthChange(row: Row, changes: readonly (readonly [number, 1 | -1, LengthWidth])[]): Pick<BeamerColumnDivider, "sources" | "range"> {
  const sources = changes.map(([j, sign, width]): BeamerColumnWidthSource => {
    const lengthPt = requireArrayValue(row.columns, j).bounds.width / width.factor;
    return { value: width.value, perPt: width.value.value / lengthPt, ratePerPt: sign / width.factor, register: width.register, uses: uses(row, width.key) };
  });
  // Every column that changes keeps a usable width; a gutter may close.
  let min = -Infinity, max = Infinity;
  row.widths.forEach((width, j) => {
    const k = width?.kind === "length" ? changes.findIndex(([, , changed]) => changed.key === width.key) : -1;
    if (k < 0 || width?.kind !== "length") return;
    const column = requireArrayValue(row.columns, j);
    const perDelta = width.factor * requireArrayValue(sources, k).ratePerPt;
    const limit = ((isGutter(column) ? 0 : Math.min(12, column.bounds.width)) - column.bounds.width) / perDelta;
    if (perDelta > 0) min = Math.max(min, limit); else max = Math.min(max, limit);
  });
  return { sources, range: { min: Math.min(0, min), max: Math.max(0, max) } };
}

export function beamerImageResizeTarget(source: string, layout: BeamerFrameLayout, objectId: string): BeamerImageResizeTarget | null {
  const graphic = layout.graphics.find((item) => item.itemId === objectId && item.visibility === "visible");
  // An unresolved image with only one dimension has no known aspect ratio.
  if (graphic?.asset.status !== "resolved" || graphic.bounds.width <= 0 || graphic.bounds.height <= 0) return null;
  const context = createBeamerSyntaxContext(source);
  const command = context.syntax.controlsIn(graphic.sourceSpan).find((item) => item.name === "includegraphics");
  if (!command) return null;
  // Options follow a star and an overlay specification: `\includegraphics<2->[…]{…}`.
  const commandEnd = command.starSpan?.to ?? command.span.to;
  const afterOverlay = beamerOverlayArgumentAfter(context, commandEnd, graphic.sourceSpan.to)?.span.to ?? commandEnd;
  const optional = beamerOptionalArgumentAfter(context, afterOverlay, graphic.sourceSpan.to);
  // The two-bracket corner form is not a graphicx key list. Inserting scale
  // into its lower-left coordinates would corrupt a valid image command.
  if (optional && beamerOptionalArgumentAfter(context, optional.span.to, graphic.sourceSpan.to)) return null;
  const list = optional ? readOptionList(source, optional) : null;
  const entries = list?.entries ?? [];
  // pdftex and LuaTeX reject these; the preview does not draw them.
  if (entries.some((entry) => ["natwidth", "natheight", "bbllx", "bblly", "bburx", "bbury"].includes(entry.key ?? ""))) return null;
  // A uniform factor commutes with rotation and cropping, so every size key scales.
  const dimensions = entries.filter((entry) => entry.key === "width" || entry.key === "height" || entry.key === "totalheight");
  const sizes = dimensions.length ? dimensions : entries.filter((entry) => entry.key === "scale");
  const values: NumericValue[] = [];
  for (const entry of sizes) {
    const value = entry.valueSpan && numericValue(source, entry.valueSpan, entry.key === "scale");
    if (!value || sizes.filter((other) => other.key === entry.key).length !== 1) return null;
    values.push(value);
  }
  return { objectId, bounds: graphic.bounds, values,
    ...(values.length ? {} : { insertScale: list
      ? { at: list.contentSpan.to, prefix: entries.length ? tikz`, scale=` : tikz`scale=`, suffix: tikz`` }
      : { at: afterOverlay, prefix: tikz`[scale=`, suffix: tikz`]` } }) };
}

function numericPatches(source: string, edits: { span: Span; replacement: TikzFragment }[]): SourcePatch[] {
  let delta = 0;
  return edits.filter((edit) => source.slice(edit.span.from, edit.span.to) !== edit.replacement)
    .sort((a, b) => a.span.from - b.span.from).map((edit) => {
      const from = edit.span.from + delta;
      delta += edit.replacement.length - (edit.span.to - edit.span.from);
      return { oldSpan: edit.span, newSpan: { from, to: from + edit.replacement.length }, replacement: edit.replacement };
    });
}
function formatValue(source: string, numeric: NumericValue, value: number): TikzFragment {
  if (Math.abs(value - numeric.value) < 1e-9) return sourceSlice(source, numeric.span);
  return plainNumber(Number(value.toFixed(6)), "beamer-length", source[numeric.span.from] === ".");
}

/**
 * The divider moved by `deltaPt`. Each length is the shortest decimal, in its
 * authored unit, that keeps every column using it within `tolerancePt` of
 * the width dragged to. Two widths in the same unit that trade the same
 * points keep their exact sum.
 */
export function beamerColumnResizePatches(source: string, divider: BeamerColumnDivider, deltaPt: number, tolerancePt = POINTER_TOLERANCE_PT): SourcePatch[] {
  if (!Number.isFinite(deltaPt) || divider.computed || divider.sources.length === 0) return [];
  const delta = Math.max(divider.range.min, Math.min(divider.range.max, deltaPt));
  if (Math.abs(delta) <= tolerancePt) return [];
  // A length may move every column that uses it, each within the tolerance.
  const next = divider.sources.map((length) =>
    Number(shortestDecimal(length.value.value + delta * length.ratePerPt * length.perPt, tolerancePt / Math.max(1, length.uses) * length.perPt)));
  const [first, second] = divider.sources;
  if (first && second && next.length === 2 && first.uses === 1 && second.uses === 1 && Math.abs(first.ratePerPt + second.ratePerPt) < 1e-9 &&
    Math.abs(first.perPt - second.perPt) <= 1e-9 * Math.max(first.perPt, second.perPt)) {
    const digits = (value: number) => (String(value).split(".")[1] ?? "").length;
    next[1] = Number((first.value.value + second.value.value - requireArrayValue(next, 0)).toFixed(Math.max(digits(requireArrayValue(next, 0)), digits(first.value.value), digits(second.value.value))));
  }
  return numericPatches(source, divider.sources.map((length, k) => ({ span: length.value.span, replacement: formatValue(source, length.value, requireArrayValue(next, k)) })));
}

/**
 * `factor` scales the image about its opposite corner; each number is the
 * shortest decimal that keeps the dragged corner within `tolerancePt` (half
 * a screen pixel at 100% by default).
 */
export function beamerImageResizePatches(source: string, target: BeamerImageResizeTarget, factor: number, tolerancePt = POINTER_TOLERANCE_PT): SourcePatch[] {
  if (!Number.isFinite(factor)) return [];
  const scale = Math.max(Math.min(1, 8 / Math.min(target.bounds.width, target.bounds.height)), Math.min(100, factor));
  const factorTolerance = tolerancePt / Math.hypot(target.bounds.width, target.bounds.height);
  if (Math.abs(scale - 1) <= factorTolerance) return [];
  const edits = target.values.map((value) => ({ span: value.span, replacement: formatScaled(source, value, scale, factorTolerance) }));
  if (target.insertScale) {
    const { at, prefix, suffix } = target.insertScale;
    edits.push({ span: { from: at, to: at }, replacement: tikz`${prefix}${plainNumber(Number(shortestDecimal(scale, factorTolerance)), "beamer-scale")}${suffix}` });
  }
  return numericPatches(source, edits);
}

function formatScaled(source: string, numeric: NumericValue, factor: number, factorTolerance: number): TikzFragment {
  const next = Number(shortestDecimal(numeric.value * factor, numeric.value * factorTolerance));
  if (next === numeric.value) return sourceSlice(source, numeric.span);
  return plainNumber(next, "beamer-length", source[numeric.span.from] === ".");
}
