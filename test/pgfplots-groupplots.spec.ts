// pgfplots groupplots (behaviour AD): the group's AST, incremental parsing,
// placement, diagnostics and the editing basics (cells as axes, moving the
// group, resizing a cell, the group inspector).
import { describe, expect, it } from "vitest";

import type { AxisStatement, GroupPlotStatement, Statement } from "../packages/core/src/ast/types.js";
import { collectAxes, walkStatements } from "../packages/core/src/ast/walk.js";
import { applyEditAction, type EditAction } from "../packages/core/src/edit/actions.js";
import { GROUP_CELL_MOVE_REASON, readAxisEditInfo } from "../packages/core/src/edit/pgfplots/axis-actions.js";
import { buildGroupPlotInspectorDescriptor } from "../packages/core/src/edit/pgfplots/group-inspector.js";
import { buildPgfplotsInspectorDescriptor } from "../packages/core/src/edit/pgfplots/inspector.js";
import { resolvePropertyTarget } from "../packages/core/src/edit/property-target.js";
import { createIncrementalParseSession } from "../packages/core/src/parser/incremental.js";
import { parseTikz } from "../packages/core/src/parser/index.js";
import { groupCellPosition, groupDescriptionKeys, readGroupStyle, DEFAULT_GROUP_STYLE } from "../packages/core/src/pgfplots/group-plot.js";
import { parseOptionListRaw } from "../packages/core/src/options/parse.js";
import { evaluateTikzFigure } from "../packages/core/src/semantic/evaluate.js";
import type { ScenePath } from "../packages/core/src/semantic/types.js";

const picture = (body: string) => `\\pgfplotsset{compat=1.18}\n\\begin{tikzpicture}\n${body}\n\\end{tikzpicture}`;

const GROUP = picture(String.raw`\begin{groupplot}[group style={group size=2 by 2}, width=4cm, height=3cm]
\pgfplotsset{every axis title/.append style={font=\small}}
\nextgroupplot[title=A]
\addplot coordinates {(0,0) (1,1) (2,0.5)};
\draw (axis cs:0,0) -- (axis cs:1,1);
\nextgroupplot
\addplot coordinates {(0,1) (2,0)};
\addplot coordinates {(0,0.5) (2,0.7)};
\nextgroupplot[height=4cm]
\addplot {x};
\nextgroupplot
\addplot coordinates {(0,0) (1,2)};
\end{groupplot}
\draw (group c1r1.east) -- (group c2r1.west);`);

function evaluate(source: string) {
  const parsed = parseTikz(source, { includeContextDefinitions: true });
  return { parsed, result: evaluateTikzFigure(parsed.figure, source) };
}

function groupOf(source: string): GroupPlotStatement {
  // Edit actions read ids from a parse with the document's context definitions.
  const group = parseTikz(source, { includeContextDefinitions: true }).figure.body.find((statement): statement is GroupPlotStatement & Statement => statement.kind === "GroupPlot");
  if (!group) throw new Error("no group");
  return group;
}

function apply(source: string, action: Record<string, unknown>) {
  return applyEditAction(source, evaluate(source).result.editHandles, action as unknown as EditAction);
}

function succeed(source: string, action: Record<string, unknown>): string {
  const result = apply(source, action);
  if (result.kind !== "success" && result.kind !== "partial") throw new Error(`edit failed: ${result.kind === "error" ? result.message : result.reason}`);
  return result.newSource;
}

const slice = (source: string, span: { from: number; to: number }) => source.slice(span.from, span.to);

describe("groupplots: parsing", () => {
  it("reads the group, its preamble and one axis per cell", () => {
    const group = groupOf(GROUP);
    expect(group.id).toMatch(/^group:\d+$/u);
    expect(group.terminated).toBe(true);
    expect(group.preamble.map((item) => item.kind)).toEqual(["PgfplotsSet"]);
    expect(group.cells).toHaveLength(4);
    expect(group.cells.map((cell) => cell.groupCell)).toEqual([0, 1, 2, 3].map((index) => ({ groupId: group.id, index })));
    for (const cell of group.cells) {
      expect(cell.kind).toBe("Axis");
      expect(cell.id).toMatch(/^axis:\d+$/u);
      expect(slice(GROUP, cell.beginSpan)).toBe("\\nextgroupplot");
      expect(cell.endSpan).toBeUndefined();
    }
    expect(slice(GROUP, group.cells[0]!.optionsSpan!)).toBe("[title=A]");
    expect(group.cells[1]!.optionsSpan).toBeUndefined();
    // Plot ids stay axis:N:plot:M, numbered per cell.
    expect(group.cells[1]!.body.filter((item) => item.kind === "AddPlot").map((item) => item.id)).toEqual([`${group.cells[1]!.id}:plot:0`, `${group.cells[1]!.id}:plot:1`]);
    // The cell spans the \nextgroupplot through its last item.
    expect(slice(GROUP, group.cells[3]!.span).trim()).toBe("\\nextgroupplot\n\\addplot coordinates {(0,0) (1,2)};");
    // Walks see the cells (and their TikZ statements) as axes.
    const body = parseTikz(GROUP, { includeContextDefinitions: true }).figure.body;
    expect(collectAxes(body).map((axis) => axis.id)).toEqual(group.cells.map((cell) => cell.id));
    const kinds: string[] = [];
    walkStatements(body, { onStatement: (statement) => kinds.push(statement.kind) });
    expect(kinds).toEqual(["PgfplotsSet", "GroupPlot", "PgfplotsSet", "Axis", "Path", "Axis", "Axis", "Axis", "Path"]);
  });

  it("parses without errors, and a missing \\end is reported", () => {
    expect(parseTikz(GROUP).diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const open = parseTikz(GROUP.replace("\\end{groupplot}", ""), { recover: true });
    expect(open.diagnostics.some((d) => d.code === "unterminated-environment")).toBe(true);
  });

  it("reads \\nextgroupplot as a cell only directly in the group", () => {
    const source = picture(String.raw`\begin{groupplot}[group style={group size=2 by 1}]
\nextgroupplot \addplot coordinates {(0,0) (1,1)};
\foreach \k in {1} {\nextgroupplot \addplot coordinates {(0,0) (1,\k)};}
\end{groupplot}`);
    const group = groupOf(source);
    expect(group.cells).toHaveLength(1);
    const { result } = evaluate(source);
    expect(result.diagnostics.map((d) => d.code)).toContain("pgfplots-nextgroupplot-not-in-group");
  });
});

describe("groupplots: incremental parsing matches a full parse", () => {
  const edits: Array<{ name: string; next: string; strategy?: "incremental" | "full" }> = [
    { name: "a coordinate in a cell", next: GROUP.replace("(2,0.5)", "(2,0.7)"), strategy: "incremental" },
    { name: "a cell's options", next: GROUP.replace("[title=A]", "[title=B]"), strategy: "incremental" },
    { name: "the group options", next: GROUP.replace("width=4cm", "width=5cm"), strategy: "incremental" },
    { name: "a TikZ statement in a cell", next: GROUP.replace("(axis cs:1,1)", "(axis cs:2,1)"), strategy: "incremental" },
    { name: "the statement after the group", next: GROUP.replace("(group c2r1.west);", "(group c2r2.west);"), strategy: "incremental" },
    { name: "options added to a cell", next: GROUP.replace("\\nextgroupplot\n\\addplot coordinates {(0,1)", "\\nextgroupplot[ymin=0]\n\\addplot coordinates {(0,1)") },
    { name: "a \\nextgroupplot added", next: GROUP.replace("\\end{groupplot}", "\\nextgroupplot\n\\addplot {x^2};\n\\end{groupplot}") },
    { name: "a \\nextgroupplot removed", next: GROUP.replace("\\nextgroupplot[height=4cm]\n", "") },
    { name: "a plot added to a cell", next: GROUP.replace("\\addplot {x};", "\\addplot {x};\n\\addplot {2*x};") },
    { name: "the group end deleted", next: GROUP.replace("\\end{groupplot}", "") }
  ];
  for (const edit of edits) {
    it(`after editing ${edit.name}`, () => {
      expect(edit.next).not.toBe(GROUP);
      const session = createIncrementalParseSession();
      session.prime(parseTikz(GROUP), { sourceRevision: 1 });
      const result = session.evaluate({ source: edit.next, sourceRevision: 2, inferChanges: true });
      const full = parseTikz(edit.next);
      expect(result.parse.figure).toEqual(full.figure);
      expect(result.parse.diagnostics).toEqual(full.diagnostics);
      if (edit.strategy) expect(result.stats.strategy).toBe(edit.strategy);
    });
  }
});

describe("groupplots: group style and placement (AD1-AD5)", () => {
  it("reads the group keys with their documented initial values", () => {
    expect(readGroupStyle([]).style).toEqual(DEFAULT_GROUP_STYLE);
    expect(DEFAULT_GROUP_STYLE.horizontalSep).toBeCloseTo(28.45274, 4);
    const { style, problems } = readGroupStyle([parseOptionListRaw("[group style={group size=3 by 2, horizontal sep=2em, vertical sep=0pt, x descriptions at=edge bottom, ylabels at=edge right, group name=g}]")]);
    expect(style).toMatchObject({ columns: 3, rows: 2, horizontalSep: 20, verticalSep: 0, xlabelsAt: "edge bottom", xticklabelsAt: "edge bottom", ylabelsAt: "edge right", yticklabelsAt: "all", name: "g" });
    expect(problems).toEqual([]);
    expect(readGroupStyle([parseOptionListRaw("[group/columns=4, group/rows=2]")]).style).toMatchObject({ columns: 4, rows: 2 });
    expect(readGroupStyle([parseOptionListRaw("[group style={group size=two by 1}]")]).problems.map((p) => p.kind)).toEqual(["invalid"]);
  });

  it("numbers cells row by row and gives the description switches by edge", () => {
    expect([0, 1, 2, 3, 4].map((k) => groupCellPosition(k, 2))).toEqual([{ column: 1, row: 1 }, { column: 2, row: 1 }, { column: 1, row: 2 }, { column: 2, row: 2 }, { column: 1, row: 3 }]);
    const style = { ...DEFAULT_GROUP_STYLE, columns: 2, rows: 2, xlabelsAt: "edge top" as const, yticklabelsAt: "edge left" as const };
    expect(groupDescriptionKeys(style, 1, 1)).toEqual(["xticklabel pos=right"]);
    expect(groupDescriptionKeys(style, 2, 2)).toEqual(["xlabel={}", "yticklabels={}"]);
  });

  it("places cells by their neighbour's box anchors (E28 a-default)", () => {
    const source = picture(String.raw`\begin{groupplot}[group style={group size=2 by 2}]
\nextgroupplot \addplot coordinates {(0,0) (1,1) (2,0.5)};
\nextgroupplot \addplot coordinates {(0,0) (1,1) (2,0.5)};
\nextgroupplot \addplot coordinates {(0,0) (1,1) (2,0.5)};
\nextgroupplot \addplot coordinates {(0,0) (1,1) (2,0.5)};
\end{groupplot}`);
    const { parsed, result } = evaluate(source);
    const cells = collectAxes(parsed.figure.body);
    const boxes = cells.map((cell) => readAxisEditInfo(result.scene.elements, cell.id)!.box);
    // Measured: c2r1 box x from 223.451, c1r2 box top at -28.453 (1cm below), boxes 195 x 162.
    expect(boxes[0]).toMatchObject({ x0: 0, y0: 0 });
    expect(boxes[1]!.x0).toBeCloseTo(223.451, 2);
    expect(boxes[2]!.y1).toBeCloseTo(-28.453, 2);
    expect(boxes[3]!.x0).toBeCloseTo(223.451, 2);
    expect(boxes[3]!.y0).toBeCloseTo(-190.451, 2);
    // The group's edit carrier unites the cells' bounding boxes.
    const carrier = result.scene.elements.find((element): element is ScenePath => element.kind === "Path" && element.pgfplotsGroup !== undefined);
    expect(carrier?.pgfplotsGroup?.cellIds).toEqual(cells.map((cell) => cell.id));
    // (Text metrics here are the fallback engine's; the oracle comparison checks the measured boxes.)
    const infos = cells.map((cell) => readAxisEditInfo(result.scene.elements, cell.id)!);
    expect(carrier?.pgfplotsGroup?.bounds?.minY).toBeCloseTo(Math.min(...infos.map((i) => i.frame.f + i.bbox.minY)), 6);
    expect(carrier?.pgfplotsGroup?.bounds?.maxX).toBeCloseTo(Math.max(...infos.map((i) => i.frame.e + i.bbox.maxX)), 6);
  });

  it("warns about cells beyond the grid and adds their plots to the last cell (AD5)", () => {
    const source = picture(String.raw`\begin{groupplot}[group style={group size=2 by 1}]
\nextgroupplot \addplot coordinates {(0,0) (1,1)};
\nextgroupplot \addplot coordinates {(0,0) (1,1)};
\nextgroupplot[title=Ignored] \addplot coordinates {(0,1) (1,0)};
\end{groupplot}`);
    const { result } = evaluate(source);
    expect(result.diagnostics.map((d) => d.code)).toContain("pgfplots-group-too-many-cells");
    // The last cell draws both plot lines (its own and the extra cell's).
    const cells = groupOf(source).cells;
    const lines = (axisId: string) => result.scene.elements.filter((element) => element.kind === "Path" && element.sourceRef.sourceId.startsWith(`${axisId}:plot:`) && element.id.includes("line")).length;
    expect(lines(cells[0]!.id)).toBe(1);
    expect(lines(cells[1]!.id) + lines(cells[2]!.id)).toBe(2);
  });

  it("reports a cell name that the next cell cannot be placed by (AD3)", () => {
    const source = picture(String.raw`\begin{groupplot}[group style={group size=2 by 1}]
\nextgroupplot[name=left] \addplot coordinates {(0,0) (1,1)};
\nextgroupplot \addplot coordinates {(0,0) (1,1)};
\end{groupplot}`);
    expect(evaluate(source).result.diagnostics.filter((d) => d.severity === "error").map((d) => d.code)).toEqual(["pgfplots-group-cell-name"]);
  });
});

describe("groupplots: editing basics", () => {
  const cellIds = (source: string) => groupOf(source).cells.map((cell) => cell.id);

  it("a cell is an axis target whose options are the \\nextgroupplot's", () => {
    const [first, second] = cellIds(GROUP);
    const target = resolvePropertyTarget(GROUP, second!, {});
    expect(target.kind === "found" ? target.target.kind : null).toBe("pgfplots-axis");
    const titled = succeed(GROUP, { kind: "setProperty", elementId: second, level: "command", key: "title", value: "B" });
    expect(titled).toContain("\\nextgroupplot[title=B]\n\\addplot coordinates {(0,1) (2,0)};");
    const retitled = succeed(GROUP, { kind: "setProperty", elementId: first, level: "command", key: "title", value: "Z" });
    expect(retitled).toContain("\\nextgroupplot[title=Z]");
    // The axis inspector works for a cell; the group inspector for the group.
    expect(buildPgfplotsInspectorDescriptor(GROUP, second!, evaluate(GROUP).result.scene.elements)?.elementKind).toBe("axis");
    expect(buildPgfplotsInspectorDescriptor(GROUP, `${second!}:plot:1`, evaluate(GROUP).result.scene.elements)?.elementKind).toBe("plot");
  });

  it("shows a cell's inherited width and height as the group writes them", () => {
    const sizeFields = (source: string, id: string) => {
      const props = buildPgfplotsInspectorDescriptor(source, id, evaluate(source).result.scene.elements)?.sections.flatMap((section) => section.properties) ?? [];
      return Object.fromEntries(props.filter((p) => p.id === "pgfplots-width" || p.id === "pgfplots-height").map((p) => [p.id, p.kind === "text" ? p.placeholder : null]));
    };
    const [first] = cellIds(GROUP);
    expect(sizeFields(GROUP, first!)).toEqual({ "pgfplots-width": "4cm", "pgfplots-height": "3cm" });
    // A cell's own height wins; the width is still the group's.
    const own = GROUP.replace("\\nextgroupplot[title=A", "\\nextgroupplot[height=5cm, title=A");
    expect(sizeFields(own, cellIds(own)[0]!)).toMatchObject({ "pgfplots-width": "4cm" });
  });

  it("refuses to move a cell, and moves the group by its first cell's at", () => {
    const [, second] = cellIds(GROUP);
    const refused = apply(GROUP, { kind: "moveElements", elementIds: [second], delta: { x: 10, y: 0 } });
    expect(refused.kind).toBe("unsupported");
    expect(refused.kind === "unsupported" ? refused.reason : "").toBe(GROUP_CELL_MOVE_REASON);
    const group = groupOf(GROUP);
    const moved = succeed(GROUP, { kind: "moveElements", elementIds: [group.id], delta: { x: 28.452756, y: -14.226378 } });
    expect(moved).toContain("\\nextgroupplot[title=A, at={(1cm,-0.5cm)}]");
    const before = evaluate(GROUP); const after = evaluate(moved);
    for (const id of cellIds(GROUP)) {
      const a = readAxisEditInfo(before.result.scene.elements, id)!; const b = readAxisEditInfo(after.result.scene.elements, id)!;
      const shift = (info: typeof a) => ({ x: info.frame.e + info.box.x0, y: info.frame.f + info.box.y0 });
      expect(shift(b).x - shift(a).x).toBeCloseTo(28.452756, 3);
      expect(shift(b).y - shift(a).y).toBeCloseTo(-14.226378, 3);
    }
    expect(apply(GROUP, { kind: "resizeElement", elementId: group.id, role: "right", newWorld: { x: 0, y: 0 } }).kind).toBe("unsupported");
  });

  it("resizes a cell by its own width, without an at", () => {
    const [, second] = cellIds(GROUP);
    const info = readAxisEditInfo(evaluate(GROUP).result.scene.elements, second!)!;
    const right = info.frame.e + info.bbox.maxX;
    const resized = succeed(GROUP, { kind: "resizeElement", elementId: second, role: "right", newWorld: { x: right + 28.452756, y: 0 }, referenceBounds: { minX: info.frame.e + info.bbox.minX, minY: info.frame.f + info.bbox.minY, maxX: right, maxY: info.frame.f + info.bbox.maxY } });
    const cell = groupOf(resized).cells[1] as AxisStatement;
    expect(slice(resized, cell.optionsSpan!)).toMatch(/^\[width=5cm(, height=3cm)?\]$/u);
    expect(resized).not.toContain("at={");
  });

  it("deletes a cell with its plots", () => {
    const [, , third] = cellIds(GROUP);
    const deleted = succeed(GROUP, { kind: "deleteElement", elementId: third });
    expect(groupOf(deleted).cells).toHaveLength(3);
    expect(deleted).not.toContain("\\addplot {x};");
  });

  it("the group inspector shows the grid and writes group style keys", () => {
    const group = groupOf(GROUP);
    const descriptor = buildGroupPlotInspectorDescriptor(GROUP, group.id, evaluate(GROUP).result.scene.elements);
    expect(descriptor?.elementKind).toBe("group");
    const fields = Object.fromEntries((descriptor?.sections ?? []).flatMap((section) => section.properties).map((property) => [property.id, property]));
    expect(fields["pgfplots-group-columns"]).toMatchObject({ value: "2", placeholder: "1" });
    expect(fields["pgfplots-group-horizontal-sep"]).toMatchObject({ value: "", placeholder: "1cm" });
    expect(fields["pgfplots-group-xlabels-at"]).toMatchObject({ value: "all" });
    expect(fields["pgfplots-group-width"]).toMatchObject({ value: "4cm" });
    const write = (key: string, value: string) => succeed(GROUP, { kind: "setProperty", elementId: group.id, level: "command", key, value });
    const columns = (fields["pgfplots-group-columns"] as { write: { key: string } }).write.key;
    expect(write(columns, "3")).toContain("group style={group size=3 by 2}");
    const sep = (fields["pgfplots-group-horizontal-sep"] as { write: { key: string } }).write.key;
    expect(write(sep, "2cm")).toContain("group style={group size=2 by 2, horizontal sep=2cm}");
    const xlabels = (fields["pgfplots-group-xlabels-at"] as { write: { key: string } }).write.key;
    const edged = write(xlabels, "edge bottom");
    expect(edged).toContain("group style={group size=2 by 2, xlabels at=edge bottom}");
    expect(succeed(edged, { kind: "setProperty", elementId: group.id, level: "command", key: xlabels, value: "all" })).toContain("group style={group size=2 by 2}");
    expect(write("width", "5cm")).toContain("width=5cm, height=3cm]");
  });
});
