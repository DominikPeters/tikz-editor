import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { collectAxes } from "../../packages/core/src/ast/walk.js";
import { readPlotDataGrid } from "../../packages/core/src/edit/pgfplots/plot-data.js";
import { computeSnapshot } from "../../packages/app/src/compute.js";
import { makeInitialState } from "../../packages/app/src/store/reducer.js";
import type { EditorStore } from "../../packages/app/src/store/store.js";
import { executeDocumentEdit } from "../../packages/app/src/edit-execution.js";
import { plotDataContext } from "../../packages/app/src/ui/plot-data/usePlotDataContext.js";
import { PlotDataPanel } from "../../packages/app/src/ui/plot-data/PlotDataPanel.js";
import { PlotDataSection } from "../../packages/app/src/ui/plot-data/PlotDataSection.js";

const store = vi.hoisted(() => ({ state: null as EditorStore | null }));
vi.mock("../../packages/app/src/store/store", () => ({
  useEditorStore: (selector: (state: EditorStore) => unknown) => {
    if (!store.state) throw new Error("Missing test state");
    return selector(store.state);
  }
}));

const chart = (value: number) => `\\begin{tikzpicture}\\begin{axis}\\addplot coordinates {(0,${String(value)}) (1,${String(value + 1)})};\\end{axis}\\end{tikzpicture}`;
const article = `${chart(1)}\n${chart(20)}`;
const deck = `\\documentclass{beamer}\n\\usepackage{pgfplots}\n\\begin{document}\n\\begin{frame}${chart(1)}\\end{frame}\n\\begin{frame}${chart(20)}\\end{frame}\n\\end{document}`;

beforeEach(() => { store.state = null; });

describe("plot data follows the selected picture", () => {
  it("does not reuse the previous picture's parse while a root switch is pending", async () => {
    const { snapshot } = await computeSnapshot({ id: "previous-picture", source: article, activeRootId: "figure:0" });
    const context = { documentId: "root-switch", sourceRevision: 0, source: article, activeRootId: "figure:1", snapshot };
    const data = plotDataContext(context);
    const axis = collectAxes(data.parseOptions.preparedParse.result.figure.body)[0];
    if (!axis) throw new Error("Missing chart");
    const plotId = `${axis.id}:plot:0`;
    expect(readPlotDataGrid(data.source, plotId, data.parseOptions)).toMatchObject({ rows: [["0", "20"], ["1", "21"]] });
    expect(executeDocumentEdit(context, { kind: "editPlotData", plotId, change: { type: "set", row: 0, column: 1, value: "99" } }).kind).toBe("unsupported");
  });

  it.each([["article", article, "figure:1"], ["Beamer", deck, "frame:1:tikzpicture:0"]])("%s panel, summary, preflight and edits agree", async (_name, source, activeRootId) => {
    const { snapshot } = await computeSnapshot({ id: "plot-data-context", source, activeRootId });
    const initial = makeInitialState();
    store.state = { ...initial, source, activeRootId, snapshot, dispatch: vi.fn() };
    const context = { documentId: initial.activeDocumentId, sourceRevision: 0, source, activeRootId, snapshot };
    const parse = snapshot.parseResult;
    if (!parse) throw new Error("Missing picture parse");
    const axis = collectAxes(parse.figure.body)[0];
    if (!axis) throw new Error("Missing chart");
    const plotId = `${axis.id}:plot:0`;
    const data = plotDataContext(context);
    expect(readPlotDataGrid(data.source, plotId, data.parseOptions)).toMatchObject({ rows: [["0", "20"], ["1", "21"]] });
    const html = renderToStaticMarkup(createElement(PlotDataPanel, { plotId, onClose: () => {} }));
    expect(html).toContain(">20</span>");
    expect(html).toContain(">21</span>");
    expect(renderToStaticMarkup(createElement(PlotDataSection, { plotId, onOpen: () => {} }))).toContain("2 points");
    const changed = executeDocumentEdit(data.editContext, { kind: "editPlotData", plotId, change: { type: "set", row: 0, column: 1, value: "99" } });
    expect(changed.kind === "success" ? changed.newSource : changed.kind).toBe(source.replace("(0,20)", "(0,99)"));
  });
});
