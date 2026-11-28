// The fillbetween library (design/pgfplots-behaviour.md section AE): parsing
// of `\addplot fill between[...]`, the region and its segments, soft clips,
// diagnostics for what TeX rejects or the editor does not draw, the export
// library line, and the plot-data cache (a fill follows its named plots).
// Expected regions are the TeX digests of experiment E30
// (scripts/pgfplots-oracle/experiments/e30-cases.ts), in data units.
import { describe, expect, it } from "vitest";

import type { AddPlotStatement, AxisStatement } from "../packages/core/src/ast/types.js";
import { applyEditAction } from "../packages/core/src/edit/actions.js";
import { FILL_BETWEEN_TYPE_REASON, readChartTypeConversions } from "../packages/core/src/edit/pgfplots/chart-type.js";
import { buildPgfplotsInspectorDescriptor } from "../packages/core/src/edit/pgfplots/inspector.js";
import { createStandaloneLatexExportArtifact } from "../packages/core/src/export/index.js";
import { parseTikz } from "../packages/core/src/parser/index.js";
import { getAxisEvaluations } from "../packages/core/src/pgfplots/evaluate-axis.js";
import { pgfplotsEvaluationCacheStats, resetPgfplotsEvaluationCacheStats } from "../packages/core/src/pgfplots/eval-cache.js";
import { pathFromCommands, pathIntersections, softClipPath } from "../packages/core/src/pgfplots/fill-between-geometry.js";
import { evaluateTikzFigure } from "../packages/core/src/semantic/evaluate.js";
import { applyMatrix, inverseMatrix } from "../packages/core/src/semantic/transform.js";
import type { ScenePath } from "../packages/core/src/semantic/types.js";

const PREAMBLE = "\\pgfplotsset{compat=1.18}\n";
const LIM = "xmin=0,xmax=4,ymin=-1,ymax=4,width=6cm,height=5cm";
const A = "\\addplot[blue,name path=A] coordinates {(0,1) (1,2) (2,1.5) (3,3) (4,2.5)};";
const B = "\\addplot[red,name path=B] coordinates {(0,0) (1,0.5) (2,0) (3,1) (4,0.5)};";

function picture(options: string, body: string): string {
  return `${PREAMBLE}\\begin{tikzpicture}\\begin{axis}[${options}]\n${body}\n\\end{axis}\\end{tikzpicture}`;
}

function render(source: string) {
  const parsed = parseTikz(source, { includeContextDefinitions: true });
  const result = evaluateTikzFigure(parsed.figure, source);
  const axis = getAxisEvaluations(result.scene)[0];
  if (!axis) throw new Error("no axis");
  const inverse = inverseMatrix(axis.frameTransform) ?? axis.frameTransform;
  const r = (v: number) => Math.round(v * 1000) / 1000;
  const toData = (w: { x: number; y: number }) => {
    const q = applyMatrix(inverse, w as never);
    const m = axis.layout.map;
    return `${String(r((q.x - m.origin.x) / m.xUnit.x))},${String(r((q.y - m.origin.y) / m.yUnit.y))}`;
  };
  const fills = result.scene.elements.filter((e): e is ScenePath => e.kind === "Path" && e.id.includes(":fill:") && e.commands.length > 0);
  const text = (path: ScenePath) => path.commands.map((c) => (c.kind === "Z" ? "Z" : `${c.kind}${toData(c.to)}`)).join(" ");
  return { result, axis, fills, text, codes: result.diagnostics.map((d) => d.code ?? "") };
}

describe("fill between: parsing", () => {
  it("reads `fill between` as its own input with `of` split at ` and `", () => {
    const source = picture(LIM, "\\addplot fill between[of=upper curve and {lower curve}, split, soft clip={domain=1:2}, every segment no 1/.style={red}];");
    const parsed = parseTikz(source, { includeContextDefinitions: true });
    const axis = parsed.figure.body.find((s): s is AxisStatement => s.kind === "Axis");
    const plot = axis?.body.find((item): item is AddPlotStatement => item.kind === "AddPlot");
    expect(plot?.input.kind).toBe("fillBetween");
    if (plot?.input.kind !== "fillBetween") return;
    expect(plot.input.of?.first.raw).toBe("upper curve");
    expect(plot.input.of?.second.raw).toBe("lower curve");
    const { first, second } = plot.input.of ?? { first: null, second: null };
    expect(first && source.slice(first.span.from, first.span.to)).toBe("upper curve");
    expect(second && source.slice(second.span.from, second.span.to)).toBe("lower curve");
    expect(plot.input.options?.entries.map((entry) => (entry.kind === "unknown" ? entry.raw : entry.key))).toEqual(["of", "split", "soft clip", "every segment no 1/.style"]);
  });
});

describe("fill between: regions (E30)", () => {
  it("A forward, then B reversed when both run the same way, closed (a-basic)", () => {
    const { fills, text, codes } = render(picture(LIM, `${A}\n${B}\n\\addplot fill between[of=A and B];`));
    expect(codes.filter((code) => code.includes("fill-between"))).toEqual([]);
    expect(fills.map(text)).toEqual(["M0,1 L1,2 L2,1.5 L3,3 L4,2.5 L4,0.5 L3,1 L2,0 L1,0.5 L0,0 Z"]);
    // The cycle list's third entry (brown!60!black), filled, not stroked.
    expect(fills[0]?.style.stroke).toBeNull();
    expect(fills[0]?.style.fill).toBe("#734d26");
  });

  it("does not reverse B when it runs the other way, and `reverse=true` does (a-descending, a-descending-rev-true)", () => {
    const desc = "\\addplot[blue,name path=A] coordinates {(0,1) (2,2) (4,1.5)};\n\\addplot[red,name path=B] coordinates {(4,0) (2,0.5) (0,0)};";
    const auto = render(picture(LIM, `${desc}\n\\addplot[orange] fill between[of=A and B];`));
    expect(auto.fills.map(auto.text)).toEqual(["M0,1 L2,2 L4,1.5 L4,0 L2,0.5 L0,0 Z"]);
    const rev = render(picture(LIM, `${desc}\n\\addplot[orange] fill between[of=A and B,reverse=true];`));
    expect(rev.fills.map(rev.text)).toEqual(["M0,1 L2,2 L4,1.5 L0,0 L2,0.5 L4,0 Z"]);
  });

  it("splits at the intersections, segment styles in the documented order (s-split-3, s-split-none)", () => {
    const zig = "\\addplot[blue,name path=A] coordinates {(0,0) (1,3) (2,0) (3,3) (4,0)};\n\\addplot[red,name path=B] coordinates {(0,1.5) (4,1.5)};";
    const split = render(picture(LIM, `${zig}\n\\addplot[orange] fill between[of=A and B,split,every odd segment/.style={green},every segment no 2/.style={blue}];`));
    expect(split.fills.map(split.text)).toEqual([
      "M0,0 L0.5,1.5 L0,1.5 Z", "M0.5,1.5 L1,3 L1.5,1.5 L0.5,1.5 Z", "M1.5,1.5 L2,0 L2.5,1.5 L1.5,1.5 Z",
      "M2.5,1.5 L3,3 L3.5,1.5 L2.5,1.5 Z", "M3.5,1.5 L4,0 L4,1.5 L3.5,1.5 Z"
    ]);
    expect(split.fills.map((f) => f.style.fill)).toEqual(["#ff8000", "#00ff00", "#0000ff", "#00ff00", "#ff8000"]);
    // No intersection: nothing is filled.
    expect(render(picture(LIM, `${A}\n${B}\n\\addplot[orange] fill between[of=A and B,split];`)).fills).toEqual([]);
  });

  it("soft clips cut the inputs at the rectangle and keep inner movetos (s-softclip-rect)", () => {
    const clip = render(picture(LIM, `${A}\n${B}\n\\addplot[orange] fill between[of=A and B,soft clip={(axis cs:1.5,0.2) rectangle (axis cs:3.2,2.4)}];`));
    expect(clip.fills.map(clip.text)).toEqual(["M1.5,1.75 L2,1.5 L2.6,2.4 L3.2,0.9 L3,1 L2.2,0.2 M1.6,0.2 L1.5,0.25 Z"]);
  });

  it("names a TikZ path in the axis and connects inner movetos (a-baseline, a-jump-named)", () => {
    const base = render(picture(LIM, `${A}\n\\path[name path=axis] (axis cs:0,0) -- (axis cs:4,0);\n\\addplot[gray!40] fill between[of=A and axis];`));
    expect(base.fills.map(base.text)).toEqual(["M0,1 L1,2 L2,1.5 L3,3 L4,2.5 L4,0 L0,0 Z"]);
    const jump = render(picture(LIM, "\\addplot[blue,name path=A,unbounded coords=jump] coordinates {(0,1) (1,2) (2,nan) (3,3) (4,2.5)};\n\\addplot[red,name path=B] coordinates {(0,0) (4,0.5)};\n\\addplot[orange] fill between[of=A and B];"));
    expect(jump.fills.map(jump.text)).toEqual(["M0,1 L1,2 L3,3 L4,2.5 L4,0.5 L0,0 Z"]);
  });

  it("advances the cycle list and leaves `name path` plots unchanged", () => {
    const { result } = render(picture(LIM, "\\addplot+[name path=A] coordinates {(0,1) (4,2.5)};\n\\addplot+[name path=B] coordinates {(0,0) (4,0.5)};\n\\addplot fill between[of=A and B];\n\\addplot+ coordinates {(0,3) (4,3.5)};"));
    const line = (n: number) => result.scene.elements.find((e): e is ScenePath => e.kind === "Path" && e.id.endsWith(`:plot:${String(n)}:line`));
    expect(line(0)?.style.stroke).toBe("#0000ff");
    expect(line(3)?.style.stroke).toBe("#000000"); // the fourth cycle entry: the fill took the third
  });
});

describe("fill between: diagnostics", () => {
  const cases: Array<[string, string, string]> = [
    ["a name defined later (TeX stops)", `${B}\n\\addplot[orange] fill between[of=A and B];\n${A}`, "pgfplots-fill-between-unknown-path"],
    ["an `only marks` plot (TeX stops)", "\\addplot[only marks,name path=A] coordinates {(0,1) (4,2)};\n" + B + "\n\\addplot fill between[of=A and B];", "pgfplots-fill-between-empty-path"],
    ["a key `fill between` does not know (TeX stops)", `${A}\n${B}\n\\addplot fill between[of=A and B,result stream name=R];`, "pgfplots-fill-between-unknown-key:result stream name"],
    ["no `of`", `${A}\n${B}\n\\addplot fill between[split];`, "pgfplots-fill-between-of"],
    ["`on layer=main`", `${A}\n${B}\n\\addplot fill between[of=A and B,on layer=main];`, "unsupported-pgfplots-fill-between-layer"],
    ["a bar plot", "\\addplot[ybar,name path=A] coordinates {(1,1) (2,2)};\n" + B + "\n\\addplot fill between[of=A and B];", "unsupported-pgfplots-fill-between-input:bars"],
    ["a `\\closedcycle` plot", "\\addplot[name path=A] coordinates {(0,1) (4,2)} \\closedcycle;\n" + B + "\n\\addplot fill between[of=A and B];", "unsupported-pgfplots-fill-between-input:closed"],
    ["a plot that is not drawn (its table file is unavailable)", "\\addplot[name path=A] table {missing.dat};\n" + B + "\n\\addplot fill between[of=A and B];", "unsupported-pgfplots-fill-between-input:unavailable"],
    ["`split` against `reverse`", "\\addplot[name path=A] coordinates {(0,0) (4,3)};\n\\addplot[name path=B] coordinates {(0,3) (4,0)};\n\\addplot fill between[of=A and B,split,reverse=false];", "unsupported-pgfplots-fill-between-split-reverse"]
  ];
  it.each(cases)("%s", (_name, body, code) => {
    const { codes, fills } = render(picture(LIM, body));
    expect(codes).toContain(code);
    expect(fills).toEqual([]);
  });

  it("a stacked axis (TeX stops)", () => {
    const { codes } = render(picture(`${LIM},stack plots=y`, `${A}\n${B}\n\\addplot fill between[of=A and B];`));
    expect(codes).toContain("pgfplots-fill-between-stacked");
  });
});

describe("fill between: in a group plot cell (AD)", () => {
  it("fills between named plots of a cell; the picture's other cells are diagnosed for the paint order", () => {
    const source = `${PREAMBLE}\\begin{tikzpicture}\\begin{groupplot}[group style={group size=2 by 1}, xmin=0, xmax=4, ymin=-1, ymax=4]
\\nextgroupplot
\\addplot coordinates {(0,1) (4,2)};
\\nextgroupplot
${A}
${B}
\\addplot[orange] fill between[of=A and B];
\\end{groupplot}\\end{tikzpicture}`;
    const parsed = parseTikz(source, { includeContextDefinitions: true });
    const result = evaluateTikzFigure(parsed.figure, source);
    const fills = result.scene.elements.filter((e): e is ScenePath => e.kind === "Path" && e.id.includes(":fill:") && e.commands.length > 0);
    expect(fills).toHaveLength(1);
    expect(fills[0]?.commands.map((c) => c.kind).join("")).toBe("MLLLLLLLLLZ");
    expect(result.diagnostics.map((d) => d.code)).toContain("unsupported-pgfplots-fill-between-several-axes");
    expect(result.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });
});

describe("fill between: geometry", () => {
  const line = (...points: Array<[number, number]>) => pathFromCommands(points.map(([x, y], i) => ({ kind: i === 0 ? "M" : "L", to: { x, y } }) as const));
  it("finds a crossing once at a vertex and none at a shared start", () => {
    const a = line([0, 0], [20, 20], [40, 0]);
    expect(pathIntersections(a, line([0, 20], [40, 20])).map((hit) => [hit.point.x, hit.point.y])).toEqual([[20, 20]]);
    // A shared start is found but cuts off an empty piece (see fillBetweenRegion).
    expect(pathIntersections(line([0, 0], [40, 40]), line([0, 0], [40, 10])).map((hit) => hit.first)).toEqual([0]);
  });

  it("drops a second crossing within 1pt of the first (PGF's duplicate rule)", () => {
    const hits = pathIntersections(line([0, 0], [10, 10], [10.5, 0]), line([0, 9.8], [20, 9.8]));
    expect(hits).toHaveLength(1);
  });

  it("applies the cuts of one segment in the order the rectangle's edges find them", () => {
    // The line enters through the bottom and leaves through the right edge: the piece runs right edge -> bottom.
    const clipped = softClipPath(line([25, -5], [50, 10]), { x0: 5, y0: 2, x1: 40, y1: 50 });
    expect(clipped.map((sub) => [sub.start, ...sub.segments.map((segment) => segment.to)].map((q) => [Math.round(q.x * 1000) / 1000, Math.round(q.y * 1000) / 1000]))).toEqual([[[40, 4], [36.667, 2]]]);
  });
});

describe("fill between: export and caches", () => {
  it("writes `\\usepgfplotslibrary{fillbetween}` for a picture with a fill", () => {
    const source = `\\begin{tikzpicture}\\begin{axis}\n${A}\n${B}\n\\addplot fill between[of=A and B];\n\\end{axis}\\end{tikzpicture}`;
    const parsed = parseTikz(source, { recover: true });
    const artifact = createStandaloneLatexExportArtifact({ source, activeFigureId: parsed.figures[0]?.id ?? parsed.activeFigureId });
    expect(artifact.text).toContain("\\usepgfplotslibrary{fillbetween}");
  });

  it("follows a named plot's data on a warm evaluation (the plot-data cache keys the plot, the fill is rebuilt)", () => {
    const first = render(picture(LIM, `${A}\n${B}\n\\addplot fill between[of=A and B];`));
    resetPgfplotsEvaluationCacheStats();
    const again = render(picture(LIM, `${A}\n${B}\n\\addplot fill between[of=A and B];`));
    expect(pgfplotsEvaluationCacheStats().hits).toBeGreaterThan(0);
    expect(again.fills.map(again.text)).toEqual(first.fills.map(first.text));
    const changed = render(picture(LIM, `${A.replace("(2,1.5)", "(2,3.5)")}\n${B}\n\\addplot fill between[of=A and B];`));
    expect(changed.fills.map(changed.text)).toEqual(["M0,1 L1,2 L2,3.5 L3,3 L4,2.5 L4,0.5 L3,1 L2,0 L1,0.5 L0,0 Z"]);
  });
});

describe("fill between: editing", () => {
  const SOURCE = picture(LIM, `${A}\n\\addlegendentry{a}\n${B}\n\\addlegendentry{b}\n\\addplot[orange] fill between[of=A and B];\n\\addlegendentry{f}\n\\addplot[green] coordinates {(0,3) (4,3.5)};`);
  const elements = () => {
    const parsed = parseTikz(SOURCE, { includeContextDefinitions: true });
    return evaluateTikzFigure(parsed.figure, SOURCE).scene.elements;
  };

  it("deleting a plot whose name a fill uses deletes the fill and its legend entry too, in one edit", () => {
    const result = applyEditAction(SOURCE, [], { kind: "deleteElements", elementIds: ["axis:1:plot:0"] });
    expect(result.kind).toBe("success");
    if (result.kind !== "success") return;
    expect(result.newSource).not.toContain("fill between");
    expect(result.newSource).not.toContain("\\addlegendentry{f}");
    expect(result.newSource).not.toContain("\\addlegendentry{a}");
    expect(result.newSource).toContain("\\addlegendentry{b}");
    expect(result.newSource).toContain("name path=B");
  });

  it("deleting the fill keeps its plots", () => {
    const result = applyEditAction(SOURCE, [], { kind: "deleteElements", elementIds: ["axis:1:plot:2"] });
    expect(result.kind === "success" && result.newSource.includes("name path=A") && !result.newSource.includes("fill between")).toBe(true);
  });

  it("the chart-type switch refuses the fill and the plots it uses, with a reason", () => {
    const scene = elements();
    const fill = readChartTypeConversions(SOURCE, "axis:1:plot:2", scene);
    expect(fill?.options.every((option) => !option.available)).toBe(true);
    expect(fill?.options.find((option) => !option.available && !option.current)?.reason).toBe(FILL_BETWEEN_TYPE_REASON);
    const named = readChartTypeConversions(SOURCE, "axis:1:plot:0", scene);
    expect(named?.options.filter((option) => !option.current).every((option) => !option.available && option.reason === "Plot is used by `fill between`.")).toBe(true);
    const free = readChartTypeConversions(SOURCE, "axis:1:plot:3", scene);
    expect(free?.options.some((option) => option.available)).toBe(true);
    const axis = readChartTypeConversions(SOURCE, "axis:1", scene);
    expect(axis?.options.some((option) => option.available)).toBe(false);
  });

  it("the plot inspector shows a fixed Type, the fill's colour and opacity, and writes `color`", () => {
    const descriptor = buildPgfplotsInspectorDescriptor(SOURCE, "axis:1:plot:2", elements());
    const properties = descriptor?.sections.flatMap((section) => section.properties) ?? [];
    expect(properties.map((property) => property.id)).toEqual(["pgfplots-plot-type", "pgfplots-plot-color", "pgfplots-plot-fill-opacity", "pgfplots-plot-legend-entry"]);
    const type = properties[0];
    expect(type?.kind === "enum" && type.write.writable).toBe(false);
    const color = properties[1];
    expect(color?.kind === "color" ? color.value : null).toBe("orange");
    const result = applyEditAction(SOURCE, [], { kind: "setProperty", elementId: "axis:1:plot:2", level: "command", key: "color", value: "blue" });
    expect(result.kind === "success" && result.newSource.includes("\\addplot[orange, color=blue] fill between")).toBe(true);
  });
});
