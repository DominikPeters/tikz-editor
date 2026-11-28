/**
 * The groupplots library (behaviour AD): `\begin{groupplot}[group style={…},
 * <axis options>] \nextgroupplot[<cell options>] … \end{groupplot}`.
 *
 * Each cell is an axis evaluated by evaluate-axis.ts with the options
 * [group options] [`group/every plot`] [placement] [cell options] (AD1), placed
 * by its neighbour's box anchors (AD2) and registered as the node
 * `<group name> c<column>r<row>` (AD3).
 */
import type { AxisBodyItem, AxisStatement, GroupPlotStatement, Span, Statement } from "../ast/types.js";
import { isAxisCommand } from "../ast/walk.js";
import { worldBounds, worldPoint, type WorldBounds } from "../coords/points.js";
import { pt } from "../coords/scalars.js";
import { parseOptionListRaw } from "../options/parse.js";
import type { OptionEntry, OptionListAst } from "../options/types.js";
import { currentFrame, popFrame, pushFrame, type SemanticContext } from "../semantic/context.js";
import { makePath } from "../semantic/path/elements.js";
import { applyMatrix, inverseMatrix } from "../semantic/transform.js";
import type { SceneElement } from "../semantic/types.js";
import {
  childFrame,
  evaluateAxisStatement,
  listAxisEvaluations,
  readPgfplotsSettings,
  registerEvaluatedAxisNode,
  transformBox,
  type AxisEvaluation,
  type AxisHost
} from "./evaluate-axis.js";
import { createInitialStyleRegistry, expandPgfplotsOptions, normalizePgfplotsKey } from "./keys.js";
import { readLength, stripBraces } from "./model.js";

export type GroupEdge = "all" | "edge bottom" | "edge top" | "edge left" | "edge right";

/** The `group/…` keys (manual libs.groupplots.tex, with their documented initial values). */
export type GroupStyle = {
  columns: number;
  rows: number;
  /** `horizontal sep`, `vertical sep` (initially 1cm), pt. */
  horizontalSep: number;
  verticalSep: number;
  xlabelsAt: GroupEdge;
  ylabelsAt: GroupEdge;
  xticklabelsAt: GroupEdge;
  yticklabelsAt: GroupEdge;
  /** `group name` (initially `group`). */
  name: string;
};

const ONE_CM = 28.45274;

export const DEFAULT_GROUP_STYLE: GroupStyle = {
  columns: 1, rows: 1, horizontalSep: ONE_CM, verticalSep: ONE_CM,
  xlabelsAt: "all", ylabelsAt: "all", xticklabelsAt: "all", yticklabelsAt: "all", name: "group"
};

type GroupProblem = { key: string; value: string; span: Span; kind: "invalid" | "unsupported" };

/** The group's keys from the settings in effect and the group options, in order. */
export function readGroupStyle(lists: readonly OptionListAst[]): { style: GroupStyle; problems: GroupProblem[] } {
  const style: GroupStyle = { ...DEFAULT_GROUP_STYLE };
  const problems: GroupProblem[] = [];
  const registry = createInitialStyleRegistry();
  const count = (raw: string): number | null => {
    const n = Number(stripBraces(raw));
    return Number.isInteger(n) && n >= 1 ? n : null;
  };
  const edge = (raw: string, allowed: readonly GroupEdge[]): GroupEdge | null => {
    const text = stripBraces(raw).replace(/\s+/gu, " ") as GroupEdge;
    return allowed.includes(text) ? text : null;
  };
  const X_EDGES: readonly GroupEdge[] = ["all", "edge bottom", "edge top"];
  const Y_EDGES: readonly GroupEdge[] = ["all", "edge left", "edge right"];
  expandPgfplotsOptions(lists, registry, (use) => {
    if (!use.key.startsWith("group/")) return;
    const key = use.key.slice("group/".length);
    const value = use.value ?? "";
    const bad = (kind: GroupProblem["kind"] = "invalid") => { problems.push({ key: use.key, value, span: use.origin.span, kind }); };
    switch (key) {
      case "group size": {
        const match = /^\s*(\d+)\s*by\s*(\d+)\s*$/u.exec(stripBraces(value));
        if (!match) { bad(); return; }
        style.columns = Math.max(1, Number(match[1])); style.rows = Math.max(1, Number(match[2]));
        return;
      }
      case "columns": case "rows": {
        const n = count(value);
        if (n === null) { bad(); return; }
        if (key === "columns") style.columns = n; else style.rows = n;
        return;
      }
      case "horizontal sep": case "vertical sep": {
        const n = readLength(value);
        if (n === null) { bad(); return; }
        if (key === "horizontal sep") style.horizontalSep = n; else style.verticalSep = n;
        return;
      }
      case "xlabels at": case "xticklabels at": case "x descriptions at": {
        const v = edge(value, X_EDGES);
        if (v === null) { bad(); return; }
        if (key !== "xticklabels at") style.xlabelsAt = v;
        if (key !== "xlabels at") style.xticklabelsAt = v;
        return;
      }
      case "ylabels at": case "yticklabels at": case "y descriptions at": {
        const v = edge(value, Y_EDGES);
        if (v === null) { bad(); return; }
        if (key !== "yticklabels at") style.ylabelsAt = v;
        if (key !== "ylabels at") style.yticklabelsAt = v;
        return;
      }
      case "group name":
        style.name = stripBraces(value);
        return;
      // Styles (`every plot`, `empty plot`) are read by each cell's model.
      case "every plot": case "empty plot":
        return;
      default:
        bad("unsupported");
    }
  }, { onStyleDefinition: () => { /* styles: read by the cells */ } });
  return { style, problems };
}

/** Column and row (1-based) of cell `index` in a group with `columns` columns (AD2: rows fill first). */
export function groupCellPosition(index: number, columns: number): { column: number; row: number } {
  return { column: (index % columns) + 1, row: Math.floor(index / columns) + 1 };
}

/** The node name of a cell (manual: `group c<column>r<row>`, `<group name> c..r..`). */
export function groupCellName(style: Pick<GroupStyle, "name">, column: number, row: number): string {
  return `${style.name} c${String(column)}r${String(row)}`;
}

/**
 * AD4: the keys the description switches give a cell, after the group options
 * and before the cell's own (which therefore win).
 */
export function groupDescriptionKeys(style: GroupStyle, column: number, row: number): string[] {
  const keys: string[] = [];
  const x = (at: GroupEdge, remove: string): void => {
    if (at === "edge bottom" && row < style.rows) keys.push(remove);
    if (at === "edge top") keys.push(row > 1 ? remove : "xticklabel pos=right");
  };
  const y = (at: GroupEdge, remove: string): void => {
    if (at === "edge left" && column > 1) keys.push(remove);
    if (at === "edge right") keys.push(column < style.columns ? remove : "yticklabel pos=right");
  };
  x(style.xlabelsAt, "xlabel={}");
  x(style.xticklabelsAt, "xticklabels={}");
  y(style.ylabelsAt, "ylabel={}");
  y(style.yticklabelsAt, "yticklabels={}");
  return [...new Set(keys)];
}

export type GroupPlotEvaluation = {
  groupId: string;
  style: GroupStyle;
  /** The evaluated cells in order, with their grid position (cells beyond the grid are merged, AD5). */
  cells: Array<{ axisId: string; column: number; row: number; name: string }>;
  /** The union of the cells' bounding boxes, in world coordinates. */
  bounds: WorldBounds | null;
};

const groupEvaluations = new WeakMap<SemanticContext, GroupPlotEvaluation[]>();

export function listGroupPlotEvaluations(context: SemanticContext): readonly GroupPlotEvaluation[] {
  return groupEvaluations.get(context) ?? [];
}

/** Evaluates a group plot: its preamble, then each cell as an axis; returns the scene elements in paint order. */
export function evaluateGroupPlotStatement(group: GroupPlotStatement, context: SemanticContext, host: AxisHost): SceneElement[] {
  const elements: SceneElement[] = [];
  const outer = currentFrame(context);
  // The environment is a TeX group: settings made in it end with it.
  pushFrame(context, childFrame(outer, {}));
  try {
    for (const item of group.preamble) {
      if (isAxisCommand(item)) {
        host.diagnostics.push({ severity: "warning", code: "pgfplots-group-command-before-cell", message: "Not drawn: before the first `\\nextgroupplot`.", span: item.span });
        continue;
      }
      // TikZ before the first cell is drawn in the picture (E28 `c-tikz-before-first`); `\pgfplotsset` holds for every cell.
      elements.push(...host.evaluateStatement(item as Statement));
    }
    const groupOptions = group.options ?? parseOptionListRaw("[]");
    const { style, problems } = readGroupStyle([...readPgfplotsSettings(context), groupOptions]);
    for (const problem of problems) {
      host.diagnostics.push(problem.kind === "invalid"
        ? { severity: "warning", code: `invalid-pgfplots-value:${problem.key}`, message: `Cannot read \`${problem.key}=${problem.value}\`; it is ignored.`, span: problem.span }
        : { severity: "warning", code: `unsupported-pgfplots-key:${problem.key}`, message: `pgfplots key \`${problem.key}\` is not supported yet; it is ignored.`, span: problem.span });
    }
    host.markFeature("pgfplots_groupplots", "supported");
    const capacity = style.columns * style.rows;
    if (group.cells.length > capacity) {
      const first = group.cells[capacity];
      if (first) host.diagnostics.push({ severity: "warning", code: "pgfplots-group-too-many-cells", message: `More cells than the group size (${String(style.columns)} by ${String(style.rows)}); the plots after this go to the previous cell.`, span: first.beginSpan });
    }
    // AD1: `name` and `at` of the group options reach no cell (the placement sets them).
    const shared = groupOptions.entries.filter((entry) => entry.kind === "unknown" || !/^(?:\/pgfplots\/)?(?:name|at)$/u.test(normalizePgfplotsKey(entry.key)));
    const synthetic = context.source.length + 1_000_000;
    const syntheticEntries = (keys: readonly string[]): OptionEntry[] => (keys.length === 0 ? [] : parseOptionListRaw(`[${keys.join(",")}]`, synthetic).entries);
    const cells = group.cells.slice(0, capacity).map((cell, index) => {
      // AD5: the bodies of cells beyond the grid join the last cell.
      if (index !== capacity - 1 || group.cells.length <= capacity) return cell;
      const extra = group.cells.slice(capacity).flatMap((excess): AxisBodyItem[] => excess.body);
      return { ...cell, body: [...cell.body, ...extra], span: { from: cell.span.from, to: group.cells[group.cells.length - 1]?.span.to ?? cell.span.to } };
    });
    const T = currentFrame(context).transform;
    const inverse = inverseMatrix(T) ?? T;
    const toLocal = (evaluation: AxisEvaluation, q: { x: number; y: number }) => {
      const w = applyMatrix(evaluation.frameTransform, worldPoint(pt(q.x), pt(q.y)));
      const l = applyMatrix(inverse, w);
      return { x: l.x, y: l.y };
    };
    const evaluated: Array<AxisEvaluation | null> = [];
    const record: GroupPlotEvaluation = { groupId: group.id, style, cells: [], bounds: null };
    cells.forEach((cell, index) => {
      const { column, row } = groupCellPosition(index, style.columns);
      // AD2: the first cell at the origin (its anchor from the options, initially south west); the
      // others by their neighbour's box: in the first row west at its east + (horizontal sep, 0),
      // below it north at the south of the cell above - (0, vertical sep).
      const neighbour = index === 0 ? null : row === 1 ? evaluated[index - 1] : evaluated[index - style.columns];
      let at = { x: 0, y: 0 };
      if (neighbour) {
        const { x0, y0, x1, y1 } = neighbour.layout.box;
        if (row === 1) { const e = toLocal(neighbour, { x: x1, y: (y0 + y1) / 2 }); at = { x: e.x + style.horizontalSep, y: e.y }; }
        else { const s = toLocal(neighbour, { x: (x0 + x1) / 2, y: y0 }); at = { x: s.x, y: s.y - style.verticalSep }; }
      }
      const placementKeys = [...(index === 0 ? [] : [`anchor=${row === 1 ? "west" : "north"}`]), ...groupDescriptionKeys(style, column, row)];
      const own = cell.options?.entries ?? [];
      const entries = [...shared, ...syntheticEntries(["group/every plot", ...placementKeys]), ...own];
      const options: OptionListAst = { span: cell.optionsSpan ?? { from: cell.beginSpan.to, to: cell.beginSpan.to }, raw: `[${entries.map((entry) => entry.raw).join(",")}]`, entries };
      const ownAt = own.some((entry) => entry.kind !== "unknown" && /^(?:\/pgfplots\/)?at$/u.test(normalizePgfplotsKey(entry.key)));
      const before = listAxisEvaluations(context).length;
      const axis: AxisStatement = { ...cell, options };
      elements.push(...evaluateAxisStatement(axis, context, host, ownAt ? undefined : { at }));
      const list = listAxisEvaluations(context);
      const evaluation = list.length > before ? list[list.length - 1] ?? null : null;
      evaluated.push(evaluation);
      const name = groupCellName(style, column, row);
      // AD3: a `name=` of the cell's own replaces the cell's name (TeX then cannot place the next cell by it, E28 `f-cell-name-fresh`).
      const ownName = own.find((entry) => entry.kind === "kv" && /^(?:\/pgfplots\/)?name$/u.test(normalizePgfplotsKey(entry.key)));
      if (ownName && index + 1 < cells.length) {
        host.diagnostics.push({ severity: "error", code: "pgfplots-group-cell-name", message: `\`name\` replaces \`${name}\`, which places the next cell; TeX stops there.`, span: ownName.span });
      }
      if (evaluation) {
        if (!ownName) registerEvaluatedAxisNode(context, name, evaluation);
        const box = transformBox(evaluation.layout.bbox, (q) => applyMatrix(evaluation.frameTransform, worldPoint(pt(q.x), pt(q.y))));
        record.bounds = record.bounds
          ? worldBounds(pt(Math.min(record.bounds.minX, box.minX)), pt(Math.min(record.bounds.minY, box.minY)), pt(Math.max(record.bounds.maxX, box.maxX)), pt(Math.max(record.bounds.maxY, box.maxY)))
          : box;
      }
      record.cells.push({ axisId: cell.id, column, row, name });
    });
    // The group's editing geometry rides on a carrier that paints nothing (as an axis').
    const carrier = makePath(group.id, "edit", { ...currentFrame(context).style, stroke: null, fill: null, drawExplicit: false, markerStart: null, markerEnd: null }, currentFrame(context).styleChain, group.span);
    carrier.commands = [];
    carrier.editCarrier = true;
    carrier.pictureSizeRelevant = false;
    carrier.pgfplotsGroup = { groupId: group.id, cellIds: record.cells.map((cell) => cell.axisId), ...(record.bounds ? { bounds: { minX: record.bounds.minX, minY: record.bounds.minY, maxX: record.bounds.maxX, maxY: record.bounds.maxY } } : {}) };
    elements.unshift(carrier);
    const list = groupEvaluations.get(context) ?? [];
    list.push(record);
    groupEvaluations.set(context, list);
  } finally {
    popFrame(context);
  }
  return elements;
}
