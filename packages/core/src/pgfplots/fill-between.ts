/**
 * `\addplot fill between [of=A and B, <options>]` (the `fillbetween` library;
 * behaviour AE in design/pgfplots-behaviour.md): reading its options, the
 * axis model its style is resolved with, the style lists of each segment,
 * and the region built from the two named paths.
 *
 * From the pgfplots manual (pgfplots.libs.fillbetween.tex) and experiment E28;
 * no pgfplots source was read.
 */
import type { AddPlotStatement, AxisBodyItem, AxisStatement, PlotFillBetweenInput, Span } from "../ast/types.js";
import { parseOptionListRaw, parseStyleValueAsOptionList } from "../options/parse.js";
import type { OptionListAst } from "../options/types.js";
import {
  connectInnerMovetos, isClosedPath, joinPaths, pathDirection, pathIntersections, pathToCommands, reversePath, softClipPath, splitPathAt,
  type FbCommand, type FbPath, type FbRect
} from "./fill-between-geometry.js";
import { cloneStyleRegistry } from "./keys.js";
import type { AxisModel } from "./model.js";

/** A soft clip argument as written (manual `fill between/soft clip`). */
export type SoftClipArgument =
  | { kind: "domain"; from: string; to: string }
  | { kind: "domain y"; from: string; to: string }
  | { kind: "rectangle"; first: string; second: string }
  | { kind: "path"; name: string };

export type FillBetweenSpec = {
  first: string;
  second: string;
  split: boolean;
  reverse: "auto" | "true" | "false";
  innerMoveto: "connect" | "keep";
  /** Soft clips of the first and the second path (`soft clip` sets both). */
  softClip: { first: SoftClipArgument | null; second: SoftClipArgument | null };
  /** `on layer`: `pre main` (initially) or empty behave alike (E28 `onlayer-empty`); anything else is not supported. */
  layer: string;
  /** Segment styles from the options: `every segment`, `every odd segment`, `every even segment`, `every last segment`, `every segment no <i>`. */
  segmentStyles: Map<string, OptionListAst[]>;
};

export type FillBetweenProblem = { severity: "error" | "warning"; code: string; message: string; span: Span };

const PREFIX = /^\/tikz\/fill between\//u;
const SEGMENT_STYLE = /^(every segment|every odd segment|every even segment|every last segment|every segment no \d+)\/\.(style|append style|prefix style)$/u;

/** Reads the option list of `fill between`. Problems are TeX errors (unknown keys, no `of`) or keys the editor does not draw. */
export function readFillBetweenSpec(input: PlotFillBetweenInput): { spec: FillBetweenSpec | null; problems: FillBetweenProblem[] } {
  const problems: FillBetweenProblem[] = [];
  const spec: FillBetweenSpec = {
    first: input.of?.first.raw ?? "", second: input.of?.second.raw ?? "", split: false, reverse: "auto", innerMoveto: "connect",
    softClip: { first: null, second: null }, layer: "pre main", segmentStyles: new Map()
  };
  for (const entry of input.options?.entries ?? []) {
    if (entry.kind === "unknown") continue;
    const key = entry.key.trim().replace(/\s+/gu, " ").replace(PREFIX, "");
    const value = entry.kind === "kv" ? entry.valueRaw.trim() : null;
    const unwrap = (text: string) => text.replace(/^\{([\s\S]*)\}$/u, "$1").trim();
    const style = SEGMENT_STYLE.exec(key);
    if (style) {
      const name = style[1] ?? "";
      const list = (entry.kind === "kv" ? parseStyleValueAsOptionList(entry.valueRaw, entry.valueSpan?.from ?? 0) : null) ?? parseOptionListRaw("[]");
      const existing = spec.segmentStyles.get(name) ?? [];
      spec.segmentStyles.set(name, style[2] === "style" ? [list] : style[2] === "append style" ? [...existing, list] : [list, ...existing]);
      continue;
    }
    switch (key) {
      case "of":
        if (!input.of) problems.push({ severity: "error", code: "pgfplots-fill-between-of", message: "`of` needs two path names joined by `and`.", span: entry.span });
        continue;
      case "split": {
        const text = value === null ? "true" : unwrap(value);
        if (text !== "true" && text !== "false") problems.push({ severity: "warning", code: "invalid-pgfplots-value:fill between/split", message: `Cannot read \`split=${text}\`.`, span: entry.span });
        spec.split = text === "true";
        continue;
      }
      case "reverse": {
        const text = value === null ? "true" : unwrap(value);
        if (text === "auto" || text === "true" || text === "false") spec.reverse = text;
        else problems.push({ severity: "warning", code: "invalid-pgfplots-value:fill between/reverse", message: `Cannot read \`reverse=${text}\`.`, span: entry.span });
        continue;
      }
      case "inner moveto": {
        const text = unwrap(value ?? "");
        if (text === "connect" || text === "keep") spec.innerMoveto = text;
        else problems.push({ severity: "warning", code: "invalid-pgfplots-value:fill between/inner moveto", message: `Cannot read \`inner moveto=${text}\`.`, span: entry.span });
        continue;
      }
      case "soft clip": case "soft clip first": case "soft clip second": {
        const argument = readSoftClip(unwrap(value ?? ""));
        if (!argument) { problems.push({ severity: "warning", code: `invalid-pgfplots-value:fill between/${key}`, message: `Cannot read \`${key}\`.`, span: entry.span }); continue; }
        if (key !== "soft clip second") spec.softClip.first = argument;
        if (key !== "soft clip first") spec.softClip.second = argument;
        continue;
      }
      case "on layer":
        spec.layer = unwrap(value ?? "");
        continue;
      default:
        // TeX stops on keys `fill between` does not know (E28 `result-stream`: "I do not know the key").
        problems.push({ severity: "error", code: `pgfplots-fill-between-unknown-key:${key}`, message: `\`fill between\` has no key \`${key}\`.`, span: entry.span });
    }
  }
  if (!input.of) {
    if (!(input.options?.entries ?? []).some((entry) => entry.kind !== "unknown" && entry.key.trim().replace(PREFIX, "") === "of")) {
      problems.push({ severity: "error", code: "pgfplots-fill-between-of", message: "`fill between` needs `of=A and B`.", span: input.span });
    }
    return { spec: null, problems };
  }
  return { spec, problems };
}

function readSoftClip(text: string): SoftClipArgument | null {
  const domain = /^domain(\s+y)?\s*=\s*([\s\S]+?)\s*:\s*([\s\S]+)$/u.exec(text);
  if (domain) return { kind: domain[1] ? "domain y" : "domain", from: domain[2] ?? "", to: domain[3] ?? "" };
  const rectangle = /^(\([\s\S]*?\))\s*rectangle\s*(\([\s\S]*\))$/u.exec(text);
  if (rectangle) return { kind: "rectangle", first: rectangle[1] ?? "", second: rectangle[2] ?? "" };
  if (/^[^(){}=]+$/u.test(text) && text.length > 0) return { kind: "path", name: text };
  return null;
}

/**
 * The axis model a fill between plot's style is resolved with: TeX applies
 * neither `every axis plot`, `every axis plot post`, `every axis plot no <i>`
 * nor plot keys given to the axis (E28 `every-axis-plot`, `post`, `plot-no`),
 * but `every fill between plot` = `area legend, fill` (manual) before the
 * cycle list entry and the options.
 */
export function fillBetweenAxisModel(axis: AxisModel, withFill: boolean): AxisModel {
  const styles = cloneStyleRegistry(axis.styles);
  for (const name of styles.keys()) if (name === "every axis plot post" || /^every axis plot no \d+$/u.test(name)) styles.delete(name);
  styles.set("every axis plot", withFill ? [parseOptionListRaw("[area legend,fill]")] : []);
  const { bar: _bar, ...rest } = axis;
  return { ...rest, styles, plotDefaults: [] };
}

/**
 * The option lists of segment `index` of `count`, after the plot style
 * (manual `every segment`: every segment, the options, every segment no i,
 * every odd/even segment, every last segment; E28 `seg-style-cycle`: the
 * cycle list entry comes with the options, after `every segment`).
 */
export function segmentStyleLists(spec: FillBetweenSpec, plotOptions: OptionListAst | null, index: number, count: number): OptionListAst[] {
  const styles = spec.segmentStyles;
  return [
    parseOptionListRaw("[fill]"),
    ...(styles.get("every segment") ?? []),
    ...(plotOptions ? [plotOptions] : []),
    ...(styles.get(`every segment no ${String(index)}`) ?? []),
    ...(styles.get(index % 2 === 1 ? "every odd segment" : "every even segment") ?? []),
    ...(index === count - 1 ? styles.get("every last segment") ?? [] : [])
  ];
}

const NAME_PATH_KEYS = new Set(["name path", "name path global", "name path local"]);

/** The `name path` values an axis body item writes (an `\addplot`'s options, a TikZ path's options). */
export function pathNamesDefinedBy(item: AxisBodyItem): string[] {
  const lists: Array<OptionListAst | undefined> = item.kind === "AddPlot"
    ? [item.options, ...(item.extraOptions ?? []).map((extra) => extra.options)]
    : item.kind === "Path" ? [item.options, ...item.items.flatMap((entry) => (entry.kind === "PathOption" ? [entry.options] : []))] : [];
  return lists.flatMap((list) => list?.entries ?? []).flatMap((entry) => {
    if (entry.kind !== "kv" || !NAME_PATH_KEYS.has(entry.key.trim().replace(/\s+/gu, " ").replace(/^\/tikz\//u, ""))) return [];
    const name = entry.valueRaw.trim().replace(/^\{([\s\S]*)\}$/u, "$1").trim();
    return name.length > 0 ? [name] : [];
  });
}

/** The fill between plots of an axis that use a name written by one of `ids` and by no other item of the axis. */
export function fillsUsingDeleted(axis: AxisStatement, ids: ReadonlySet<string>): AddPlotStatement[] {
  const kept = new Set(axis.body.filter((item) => !ids.has(item.id)).flatMap(pathNamesDefinedBy));
  const lost = new Set(axis.body.filter((item) => ids.has(item.id)).flatMap(pathNamesDefinedBy).filter((name) => !kept.has(name)));
  return axis.body.filter((item): item is AddPlotStatement => item.kind === "AddPlot" && item.input.kind === "fillBetween" && !ids.has(item.id)
    && item.input.of !== undefined && (lost.has(item.input.of.first.raw) || lost.has(item.input.of.second.raw)));
}

/** Whether a fill between plot of the axis uses a name `item` writes. */
export function isUsedByFillBetween(axis: AxisStatement, item: AxisBodyItem): boolean {
  const names = new Set(pathNamesDefinedBy(item));
  return names.size > 0 && axis.body.some((other) => other.kind === "AddPlot" && other.input.kind === "fillBetween" && other.input.of !== undefined
    && (names.has(other.input.of.first.raw) || names.has(other.input.of.second.raw)));
}

export type FillBetweenRegion = { kind: "segments"; segments: FbCommand[][] } | { kind: "unsupported"; code: string; message: string };

/**
 * The filled region(s) (E28): A, then B — reversed when both run the same way
 * (`reverse=auto` compares the first two points of each) — joined by a
 * lineto and closed. With `split`, one closed path per piece between two
 * consecutive intersections, A's piece then B's piece backwards; no
 * intersection gives no path at all (E28 `split-none`). Soft clips cut the
 * inputs first (after `inner moveto=connect`).
 */
export function fillBetweenRegion(first: FbPath, second: FbPath, spec: FillBetweenSpec, clips: { first: FbRect | null; second: FbRect | null }): FillBetweenRegion {
  if (isClosedPath(first) || isClosedPath(second)) {
    return { kind: "unsupported", code: "unsupported-pgfplots-fill-between-closed", message: "Closed paths in `fill between` are not supported." };
  }
  let a = spec.innerMoveto === "connect" ? connectInnerMovetos(first) : first;
  let b = spec.innerMoveto === "connect" ? connectInnerMovetos(second) : second;
  const auto = pathDirection(a) === pathDirection(b);
  const reverse = spec.reverse === "auto" ? auto : spec.reverse === "true";
  if (spec.split && reverse !== auto) {
    // E28 `split-rev-false`: TeX pairs the outer pieces in a way not reproduced here.
    return { kind: "unsupported", code: "unsupported-pgfplots-fill-between-split-reverse", message: "`split` with this `reverse` is not supported." };
  }
  if (clips.first) a = softClipPath(a, clips.first);
  if (clips.second) b = softClipPath(b, clips.second);
  if (!spec.split) return { kind: "segments", segments: a.length === 0 && b.length === 0 ? [] : [pathToCommands(joinPaths(a, reverse ? reversePath(b) : b), true)] };
  // B oriented like A: its pieces pair with A's in order.
  const along = reverse ? b : reversePath(b);
  const hits = pathIntersections(a, along);
  if (hits.length === 0) return { kind: "segments", segments: [] };
  const piecesA = splitPathAt(a, hits.map((hit) => hit.first), hits.map((hit) => hit.point));
  const byB = [...hits].sort((p, q) => p.second - q.second);
  const piecesB = splitPathAt(along, byB.map((hit) => hit.second), byB.map((hit) => hit.point));
  // A crossing at an end of the first path leaves an empty piece there: that segment is not drawn
  // and not numbered (E28 `a-starts-on-b`: B's piece before the crossing is dropped with it).
  const segments = piecesA.flatMap((piece, index) => (piece.some((sub) => sub.segments.length > 0)
    ? [pathToCommands(joinPaths(piece.filter((sub) => sub.segments.length > 0), reversePath(piecesB[index] ?? [])), true)]
    : []));
  return { kind: "segments", segments };
}
