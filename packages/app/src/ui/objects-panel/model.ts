import type { AddPlotStatement, AxisStatement, GroupPlotStatement, NodeItem, PathStatement, PgfEnvironmentName, ScopeStatement, Statement } from "@tikz-editor/core/ast/types";
import { groupPlotStatements, nestedStatements } from "@tikz-editor/core/ast/walk";
import { groupCellPosition, readGroupStyle } from "@tikz-editor/core/pgfplots/group-plot";
import type { EditAnalysisView } from "@tikz-editor/core/edit/analysis";
import { resolveFigureBoundsState } from "@tikz-editor/core/edit/figure-bounds";
import type { OptionEntry, OptionListAst } from "@tikz-editor/core/options/types";
import type { SceneElement, SceneFigure } from "@tikz-editor/core/semantic/types";
import { AXIS_ELEMENT_KINDS, AXIS_ELEMENT_LABELS } from "@tikz-editor/core/edit/pgfplots/chart-elements";

export type ObjectsPanelNode = {
  id: string;
  writeTargetId: string;
  title: string;
  label: string;
  explicitName: string | null;
  parentKey: string;
  index: number;
  hidden: boolean;
  selected: boolean;
  canRename: boolean;
  canToggleVisibility: boolean;
  canDragReorder: boolean;
  childCount: number;
  children: ObjectsPanelNode[];
};

export type ObjectsPanelModel = {
  nodes: ObjectsPanelNode[];
  byId: Map<string, ObjectsPanelNode>;
};

export function buildObjectsPanelModel(args: {
  analysisView: EditAnalysisView;
  scene: SceneFigure | null;
  selectedIds: ReadonlySet<string>;
}): ObjectsPanelModel {
  const { analysisView, scene, selectedIds } = args;
  const sceneElementsBySourceId = new Map<string, SceneElement[]>();
  for (const element of scene?.elements ?? []) {
    if (element.adornment) {
      continue;
    }
    const list = sceneElementsBySourceId.get(element.sourceRef.sourceId);
    if (list) {
      list.push(element);
    } else {
      sceneElementsBySourceId.set(element.sourceRef.sourceId, [element]);
    }
  }

  const byId = new Map<string, ObjectsPanelNode>();
  const figureBoundsState = resolveFigureBoundsState(analysisView.source, {
    ...(analysisView.activeFigureId === undefined ? {} : { activeFigureId: analysisView.activeFigureId }),
    analysisView
  });
  const boundingBoxSourceId = figureBoundsState.mode === "fixed" ? figureBoundsState.sourceId : null;
  const nodes = analysisView.parseResult.figure.body
    .map((statement) => buildNode(statement, analysisView, sceneElementsBySourceId, selectedIds, byId, boundingBoxSourceId))
    .filter((node): node is ObjectsPanelNode => node != null);

  return { nodes, byId };
}

/** PGF environments read as scopes: `{pgfonlayer}{background}` is "Layer: background". */
const PGF_ENVIRONMENT_LABELS: Record<PgfEnvironmentName, (layer: string) => string> = {
  pgfonlayer: (layer) => layer.length > 0 ? `Layer: ${layer}` : "Layer",
  pgfscope: () => "PGF Scope",
  pgfinterruptboundingbox: () => "Outside Bounding Box",
  pgftransparencygroup: () => "Transparency Group",
  pgflowlevelscope: () => "Low-level Transform",
  pgfviewboxscope: () => "View Box"
};

const AXIS_LABELS: Record<AxisStatement["environment"], string> = {
  axis: "Axis",
  semilogxaxis: "Semilog-x Axis",
  semilogyaxis: "Semilog-y Axis",
  loglogaxis: "Log-log Axis"
};

function buildNode(
  statement: Statement,
  analysisView: EditAnalysisView,
  sceneElementsBySourceId: ReadonlyMap<string, SceneElement[]>,
  selectedIds: ReadonlySet<string>,
  byId: Map<string, ObjectsPanelNode>,
  boundingBoxSourceId: string | null
): ObjectsPanelNode | null {
  if (statement.kind === "GroupPlot") {
    return buildGroupPlotNode(statement, analysisView, sceneElementsBySourceId, selectedIds, byId, boundingBoxSourceId);
  }
  if (statement.kind !== "Path" && statement.kind !== "Scope" && statement.kind !== "Axis") {
    return null;
  }

  // A pgfplots axis is a container like a scope; its children are its plots, then the TikZ statements in it.
  const children = statement.kind !== "Path"
    ? [
        ...(statement.kind === "Axis" ? buildAxisPartNodes(statement, sceneElementsBySourceId, selectedIds, byId) : []),
        ...(statement.kind === "Axis" ? buildPlotNodes(statement, selectedIds, byId) : []),
        ...(nestedStatements(statement) ?? [])
          .map((child) => buildNode(child, analysisView, sceneElementsBySourceId, selectedIds, byId, boundingBoxSourceId))
          .filter((node): node is ObjectsPanelNode => node != null)
      ]
    : [];
  const ref = analysisView.statementSnapshot.byId.get(statement.id);
  if (!ref) {
    return null;
  }
  const options = statement.options;
  const primaryNode = statement.kind === "Path" ? findPrimaryNodeItem(statement) : null;
  const writeTargetId = primaryNode?.id ?? statement.id;
  const displayOptions = primaryNode?.options ?? options;
  const explicitNodeName = primaryNode?.name?.trim();
  const explicitName = explicitNodeName === undefined || explicitNodeName.length === 0 ? readOptionValue(displayOptions, "name") : explicitNodeName;
  const label = statement.id === boundingBoxSourceId
    ? "Bounding Box"
    : deriveStatementLabel(statement, sceneElementsBySourceId.get(statement.id) ?? []);
  const targetResolution = analysisView.resolvePropertyTarget(writeTargetId);
  const siblingCount = analysisView.statementSnapshot.byParentKey.get(ref.parentKey)?.length ?? 0;
  const node: ObjectsPanelNode = {
    id: statement.id,
    writeTargetId,
    title: explicitName ?? label,
    label,
    explicitName,
    parentKey: ref.parentKey,
    index: ref.index,
    hidden: hasOptionFlag(displayOptions, "transparent"),
    selected: selectedIds.has(statement.id),
    canRename: targetResolution.kind === "found",
    canToggleVisibility: targetResolution.kind === "found",
    canDragReorder: siblingCount > 1,
    childCount: children.length,
    children
  };
  byId.set(node.id, node);
  return node;
}

/**
 * A pgfplots group plot: a container whose children are its cells, axes
 * labelled by their place in the grid (`Axis c2r1`, the cell's TeX name).
 * Cells keep their order (the group places them by it).
 */
function buildGroupPlotNode(
  group: GroupPlotStatement,
  analysisView: EditAnalysisView,
  sceneElementsBySourceId: ReadonlyMap<string, SceneElement[]>,
  selectedIds: ReadonlySet<string>,
  byId: Map<string, ObjectsPanelNode>,
  boundingBoxSourceId: string | null
): ObjectsPanelNode | null {
  const ref = analysisView.statementSnapshot.byId.get(group.id);
  if (!ref) return null;
  const { style } = readGroupStyle(group.options ? [group.options] : []);
  const children = groupPlotStatements(group).flatMap((child) => {
    const node = buildNode(child, analysisView, sceneElementsBySourceId, selectedIds, byId, boundingBoxSourceId);
    if (!node) return [];
    if (child.kind === "Axis" && child.groupCell) {
      const { column, row } = groupCellPosition(child.groupCell.index, style.columns);
      const label = `Axis c${String(column)}r${String(row)}`;
      const cell: ObjectsPanelNode = { ...node, title: node.explicitName ?? label, label, canDragReorder: false };
      byId.set(cell.id, cell);
      return [cell];
    }
    return [node];
  });
  const node: ObjectsPanelNode = {
    id: group.id,
    writeTargetId: group.id,
    title: "Group Plot",
    label: "Group Plot",
    explicitName: null,
    parentKey: ref.parentKey,
    index: ref.index,
    hidden: false,
    selected: selectedIds.has(group.id),
    canRename: false,
    canToggleVisibility: false,
    canDragReorder: (analysisView.statementSnapshot.byParentKey.get(ref.parentKey)?.length ?? 0) > 1,
    childCount: children.length,
    children
  };
  byId.set(node.id, node);
  return node;
}

const PLOT_INPUT_LABELS: Record<AddPlotStatement["input"]["kind"], string> = {
  coordinates: "Coordinates",
  expression: "Function",
  parametric: "Parametric",
  table: "Table",
  fillBetween: "Fill between",
  other: "Plot"
};

/** The title, axis labels and legend an axis draws: the parts a click on the canvas drills into (`axis:N:title`, ...). */
function buildAxisPartNodes(
  axis: AxisStatement,
  sceneElementsBySourceId: ReadonlyMap<string, SceneElement[]>,
  selectedIds: ReadonlySet<string>,
  byId: Map<string, ObjectsPanelNode>
): ObjectsPanelNode[] {
  return AXIS_ELEMENT_KINDS.filter((part) => sceneElementsBySourceId.has(`${axis.id}:${part}`)).map((part, index) => {
    const id = `${axis.id}:${part}`;
    const node: ObjectsPanelNode = {
      id,
      writeTargetId: id,
      title: AXIS_ELEMENT_LABELS[part],
      label: AXIS_ELEMENT_LABELS[part],
      explicitName: null,
      parentKey: `${axis.id}:parts`,
      index,
      hidden: false,
      selected: selectedIds.has(id),
      canRename: false,
      canToggleVisibility: false,
      canDragReorder: false,
      childCount: 0,
      children: []
    };
    byId.set(id, node);
    return node;
  });
}

/** The plots of an axis, labelled by input form and legend entry (`Function: $x^2$`); dragging reorders them (legend entries follow). */
function buildPlotNodes(axis: AxisStatement, selectedIds: ReadonlySet<string>, byId: Map<string, ObjectsPanelNode>): ObjectsPanelNode[] {
  const plots = axis.body.filter((item): item is AddPlotStatement => item.kind === "AddPlot");
  return plots.map((plot, index) => {
    const next = axis.body[axis.body.indexOf(plot) + 1];
    const legend = next?.kind === "AddLegendEntry" ? next.text.trim() : "";
    const input = plot.input.kind === "expression"
      ? `${PLOT_INPUT_LABELS.expression} ${plot.input.expression.trim()}`
      : plot.input.kind === "fillBetween" && plot.input.of
        ? `${PLOT_INPUT_LABELS.fillBetween} ${plot.input.of.first.raw} and ${plot.input.of.second.raw}`
        : PLOT_INPUT_LABELS[plot.input.kind];
    const label = legend.length > 0 ? `${input} \u2014 ${legend}` : input;
    const node: ObjectsPanelNode = {
      id: plot.id,
      writeTargetId: plot.id,
      title: label,
      label,
      explicitName: null,
      parentKey: `${axis.id}:plots`,
      index,
      hidden: false,
      selected: selectedIds.has(plot.id),
      canRename: false,
      canToggleVisibility: false,
      canDragReorder: plots.length > 1,
      childCount: 0,
      children: []
    };
    byId.set(node.id, node);
    return node;
  });
}

function deriveStatementLabel(statement: PathStatement | ScopeStatement | AxisStatement, elements: readonly SceneElement[]): string {
  if (statement.kind === "Axis") {
    return AXIS_LABELS[statement.environment];
  }
  if (statement.kind === "Scope") {
    if (statement.environment) {
      return PGF_ENVIRONMENT_LABELS[statement.environment.name](statement.environment.layer ?? "");
    }
    if (hasOptionFlag(statement.options, "on background layer")) {
      return "Background Layer";
    }
    return "Scope";
  }

  if (hasStatementOptionFlag(statement, "matrix") || hasStatementOptionFlag(statement, "matrix of nodes")) {
    return "Matrix";
  }

  const keywordSet = collectPathKeywords(statement);
  const basicLineKeywordCount = countPathKeywords(statement, ["--", "-|", "|-"]);
  const coordinateCount = statement.items.filter((item) => item.kind === "Coordinate").length;

  if (statement.command === "graph" || statement.items.some((item) => item.kind === "GraphOperation")) {
    return "Graph";
  }

  if (statement.items.some((item) => item.kind === "ChildOperation" || item.kind === "EdgeFromParentOperation")) {
    return "Tree";
  }

  if (statement.items.some((item) => item.kind === "PlotOperation") || keywordSet.has("plot")) {
    return "Plot";
  }

  if (keywordSet.has("grid")) {
    return "Grid";
  }

  if (keywordSet.has("arc")) {
    return "Arc";
  }

  if (keywordSet.has("parabola")) {
    return "Parabola";
  }

  if (keywordSet.has("sin")) {
    return "Sine Path";
  }

  if (keywordSet.has("cos")) {
    return "Cosine Path";
  }

  if (keywordSet.has("..")) {
    return "Curve";
  }

  if (statement.items.some((item) => item.kind === "EdgeOperation")) {
    return "Edge";
  }

  if (statement.items.some((item) => item.kind === "ToOperation")) {
    return "Connector";
  }

  for (const element of elements) {
    if (element.kind === "Circle") {
      return "Circle";
    }
    if (element.kind === "Ellipse") {
      return "Ellipse";
    }
    if (element.kind === "Path") {
      if (element.shapeHint === "rectangle") {
        return "Rectangle";
      }
      if (element.shapeHint === "circle") {
        return "Circle";
      }
      if (element.shapeHint === "ellipse") {
        return "Ellipse";
      }
    }
  }

  if (statement.command === "coordinate") {
    return "Coordinate";
  }
  if (statement.command === "node") {
    return "Node";
  }
  if (elements.some((element) => element.kind === "Text")) {
    return "Text";
  }

  if (basicLineKeywordCount > 0) {
    if (keywordSet.has("cycle")) {
      return "Polygon";
    }
    if (keywordSet.has("-|") || keywordSet.has("|-")) {
      return basicLineKeywordCount === 1 && coordinateCount <= 2 ? "Orthogonal Line" : "Orthogonal Path";
    }
    if (basicLineKeywordCount === 1 && coordinateCount <= 2) {
      return "Line";
    }
    return "Polyline";
  }

  return "Path";
}

function collectPathKeywords(statement: PathStatement): Set<string> {
  const keywords = new Set<string>();
  for (const item of statement.items) {
    if (item.kind === "PathKeyword") {
      keywords.add(item.keyword);
    }
  }
  return keywords;
}

function countPathKeywords(statement: PathStatement, keywords: readonly string[]): number {
  const accepted = new Set(keywords);
  let count = 0;
  for (const item of statement.items) {
    if (item.kind === "PathKeyword" && accepted.has(item.keyword)) {
      count += 1;
    }
  }
  return count;
}

function hasStatementOptionFlag(statement: PathStatement, key: string): boolean {
  if (hasOptionFlag(statement.options, key)) {
    return true;
  }
  return statement.items.some((item) => item.kind === "Node" && hasOptionFlag(item.options, key));
}

function findPrimaryNodeItem(statement: PathStatement): NodeItem | null {
  return statement.items.find((item): item is NodeItem => item.kind === "Node") ?? null;
}

function hasOptionFlag(options: OptionListAst | undefined, key: string): boolean {
  const normalized = key.trim().toLowerCase();
  return options?.entries.some((entry) => normalizeEntryKey(entry) === normalized) ?? false;
}

function readOptionValue(options: OptionListAst | undefined, key: string): string | null {
  const normalized = key.trim().toLowerCase();
  for (const entry of options?.entries ?? []) {
    if (entry.kind === "kv" && entry.key.trim().toLowerCase() === normalized) {
      return entry.valueRaw.trim();
    }
  }
  return null;
}

function normalizeEntryKey(entry: OptionEntry): string | null {
  if (entry.kind === "kv" || entry.kind === "flag") {
    return entry.key.trim().toLowerCase();
  }
  return null;
}
