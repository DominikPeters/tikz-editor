import { describe, expect, it } from "vitest";
import { computeSnapshot } from "../packages/app/src/compute.js";
import { executeDocumentEdit } from "../packages/app/src/edit-execution.js";
import { getActiveDocument } from "../packages/app/src/store/document-sessions.js";
import { editorReducer, makeInitialState } from "../packages/app/src/store/reducer.js";
import { plotDataContext } from "../packages/app/src/ui/plot-data/usePlotDataContext.js";
import { collectAxes } from "../packages/core/src/ast/walk.js";
import { readPlotDataGrid, type PlotDataChange } from "../packages/core/src/edit/pgfplots/plot-data.js";
import { applySourcePatches, composeSourcePatches, invertSourcePatches } from "../packages/core/src/edit/source-patches.js";
import { makeRng } from "./differential/compute-fuzz.js";

type Rows = string[][];
type RootIndex = 0 | 1;
type TableKind = "inline-row-breaks" | "shared-newlines";
type Edit = { change: PlotDataChange; rows: Rows };

const wrapPicture = (plot: string, options = "") => [
  "\\begin{tikzpicture}", "% Keep this comment 🌱", `\\begin{axis}[${options}]`, plot, "\\end{axis}", "\\end{tikzpicture}"
].join("\n");

const initialCoordinates: Rows = [
  ["alpha", "1", "0", "0.1", "a"], ["beta", "3", "0", "0.2", "b"], ["gamma", "5", "0", "0.3", "c"]
];
const initialTable: Rows = [["1", "100"], ["2", "200"], ["3", "300"]];

function pictureSource(tableKind: TableKind): [string, string] {
  const coordinates = initialCoordinates.map(([x, y, ex, ey, meta]) => `    (${x},${y}) +- (${ex},${ey}) [${meta}]`).join("\n");
  const first = wrapPicture(
    `  \\addplot[error bars/.cd,y dir=both,y explicit] coordinates {\n${coordinates}\n  };`,
    "symbolic x coords={alpha,beta,gamma},xtick=data"
  );
  const second = tableKind === "inline-row-breaks"
    ? wrapPicture(["  \\addplot table[col sep=comma,row sep=crcr,x=trial,y=value] {",
      ...[["trial", "value"], ...initialTable].map((row) => `    ${row.join(",")} \\\\`), "  };"].join("\n"))
    : wrapPicture("  \\addplot table[x=trial,y=value] {\\readings};").replace("\\begin{axis}", [
      "\\pgfplotstableread{", "trial value", ...initialTable.map((row) => row.join(" ")), "}\\readings", "\\begin{axis}"
    ].join("\n"));
  return [first, second];
}

function generatedEdit(root: RootIndex, rows: Rows, rng: () => number, serial: number, kind: "paste" | "delete" | "set" | "invalid"): Edit {
  const index = (count: number) => Math.floor(rng() * count);
  const positive = () => String(10 + index(900));
  switch (kind) {
    case "paste": {
      // Most pastes cross the end of the grid and grow it. Some overwrite a
      // block in the middle. Category names make the axis options grow too.
      const at = rng() < 0.7 ? rows.length - 1 : index(rows.length);
      const values = Array.from({ length: 2 + index(2) }, (_, i) => root === 0
        ? [`category${serial}_${i}`, positive(), "0", `0.${1 + index(8)}`, `meta${serial}_${i}`]
        : [String(1 + serial * 4 + i), positive()]);
      const next = [...rows];
      next.splice(at, values.length, ...values);
      return { change: { type: "paste", row: at, column: 0, values }, rows: next };
    }
    case "delete": {
      if (rows.length === 1) return generatedEdit(root, rows, rng, serial, "paste");
      const start = index(rows.length);
      const adjacent = (start + 1) % rows.length;
      const remove = rows.length > 2 && rng() < 0.65 ? [adjacent, start] : [start];
      return { change: { type: "deleteRows", rows: remove }, rows: rows.filter((_row, i) => !remove.includes(i)) };
    }
    case "set": {
      const at = index(rows.length);
      const value = String(1000 + serial);
      const next = rows.map((cells, i) => i === at ? cells.map((cell, column) => column === 1 ? value : cell) : cells);
      return { change: { type: "set", row: at, column: 1, value }, rows: next };
    }
    case "invalid":
      return { change: { type: "deleteRows", rows: rows.map((_row, i) => i) }, rows };
  }
}

describe("seeded pgfplots data editing sequences", () => {
  it.each([
    { seed: 11, document: "article", table: "inline-row-breaks" },
    { seed: 44, document: "article", table: "shared-newlines" },
    { seed: 63, document: "article", table: "inline-row-breaks" },
    { seed: 137, document: "beamer", table: "shared-newlines" },
    { seed: 293, document: "beamer", table: "inline-row-breaks" },
    { seed: 20261129, document: "beamer", table: "inline-row-breaks" }
  ] as const)("$document $table seed $seed", async ({ seed, document, table }) => {
    const rng = makeRng(seed);
    const roots = document === "article"
      ? ["figure:0", "figure:1"] as const : ["frame:0:tikzpicture:0", "frame:1:tikzpicture:0"] as const;
    const parts = pictureSource(table);
    const source = "\\pgfplotsset{compat=1.18}\n" + (document === "article"
      ? parts.join("\n% Between the two pictures\n")
      : `\\documentclass{beamer}\n\\usepackage{pgfplots}\n\\begin{document}\n${parts.map((picture) => `\\begin{frame}\n${picture}\n\\end{frame}`).join("\n")}\n\\end{document}`);
    let state = editorReducer(makeInitialState(), { type: "NEW_DOCUMENT", source, title: "pgfplots sequence" });
    let root: RootIndex = 0;
    let cursor = 0;
    const history = [{ source, rows: [initialCoordinates, initialTable] as [Rows, Rows] }];
    const trace: string[] = [];

    async function settle() {
      const id = `${document}-${seed}-${trace.length}`;
      const snapshot = (await computeSnapshot({ id, documentId: state.activeDocumentId, source: state.source,
        sourceRevision: state.sourceRevision, activeRootId: state.activeRootId })).snapshot;
      state = editorReducer(state, { type: "COMPUTE_REQUESTED", requestId: id });
      state = editorReducer(state, { type: "SNAPSHOT_READY", requestId: id, snapshot });
    }

    function currentPlot() {
      const doc = getActiveDocument(state);
      const context = { ...doc, documentId: doc.id };
      const data = plotDataContext(context);
      const figure = data.parseOptions.preparedParse.result.figure;
      const plot = collectAxes(figure.body)[0]?.body.find((item) => item.kind === "AddPlot");
      if (!plot) throw new Error("The active picture has no parsed plot.");
      return { context, data, figure, plotId: plot.id };
    }

    state = editorReducer(state, { type: "SET_ACTIVE_ROOT", rootId: roots[root] });
    await settle();
    // Ensure coverage of both roots, history across root switches, an edit
    // after undo that discards redo, and an edit rejected without a patch.
    const prefix = ["paste", "switch", "paste", "switch", "undo", "redo", "delete", "undo", "set", "redo", "invalid", "switch", "delete"] as const;
    const choices = ["paste", "paste", "delete", "delete", "set", "switch", "undo", "redo", "invalid"] as const;
    for (let i = 0; i < 36; i += 1) {
      const current = history[cursor];
      if (!current) throw new Error("Missing expected history state.");
      const kind = prefix[i] ?? choices[Math.floor(rng() * choices.length)] ?? "set";
      trace.push(`${roots[root]} ${kind}`);
      try {
        if (kind === "switch") {
          root = root === 0 ? 1 : 0;
          state = editorReducer(state, { type: "SET_ACTIVE_ROOT", rootId: roots[root] });
        } else if (kind === "undo" || kind === "redo") {
          state = editorReducer(state, { type: kind === "undo" ? "UNDO" : "REDO" });
          cursor = kind === "undo" ? Math.max(0, cursor - 1) : Math.min(history.length - 1, cursor + 1);
        } else {
          const { change, rows: editedRows } = generatedEdit(root, current.rows[root], rng, i, kind);
          trace[trace.length - 1] += ` ${JSON.stringify(change)}`;
          const { context, figure, plotId } = currentPlot();
          const action = { kind: "editPlotData", plotId, change } as const;
          const preflight = executeDocumentEdit(context, action);
          const before = state;
          state = editorReducer(state, { type: "APPLY_EDIT_ACTION", action });
          if (kind === "invalid") {
            expect(preflight.kind).toBe("unsupported");
            expect(state.sourceRevision).toBe(before.sourceRevision);
          } else {
            expect(preflight.kind === "unsupported" ? preflight.reason : preflight.kind).toBe("success");
            if (preflight.kind !== "success") throw new Error("Edit was not applied.");
            expect(state.source).toBe(preflight.newSource);
            expect(state.sourceRevision).toBe(before.sourceRevision + 1);
            expect(state.lastEditPatchBaseRevision).toBe(before.sourceRevision);
            const patches = state.lastEditPatches ?? [];
            expect(patches.length).toBeGreaterThan(0);
            expect(applySourcePatches(before.source, patches)).toEqual({ kind: "success", source: state.source });
            expect(applySourcePatches(state.source, invertSourcePatches(before.source, patches))).toEqual({ kind: "success", source: before.source });
            for (const patch of patches) {
              expect(patch.oldSpan.from).toBeGreaterThanOrEqual(figure.span.from);
              expect(patch.oldSpan.to).toBeLessThanOrEqual(figure.span.to);
              expect(state.source.slice(patch.newSpan.from, patch.newSpan.to)).toBe(patch.replacement);
            }
            const rows: [Rows, Rows] = [...current.rows];
            rows[root] = editedRows;
            cursor += 1;
            history.splice(cursor, history.length - cursor, { rows, source: state.source });
          }
        }
        const expected = history[cursor];
        if (!expected) throw new Error("Missing expected result.");
        expect(state.source).toBe(expected.source);
        expect(state.historyIndex).toBe(cursor - 1);
        expect(state.history).toHaveLength(history.length - 1);
        expect(state.activeRootId).toBe(roots[root]);
        await settle();
        const { data, plotId } = currentPlot();
        const grid = readPlotDataGrid(data.source, plotId, data.parseOptions);
        expect(grid).toMatchObject({ kind: root === 0 ? "coordinates" : "table", rows: expected.rows[root] });
        if (root === 0 && grid.kind === "coordinates") {
          for (const [category] of expected.rows[root]) expect(grid.categories).toContain(category);
        }
        const { parseResult, semanticResult } = state.snapshot;
        if (!parseResult || !semanticResult) throw new Error("The active picture did not render.");
        expect([...parseResult.diagnostics, ...semanticResult.diagnostics].filter((diagnostic) =>
          diagnostic.severity === "error" || diagnostic.code === "unsupported-pgfplots-plot"
        )).toEqual([]);
      } catch (error) {
        throw new Error(`Seed ${seed}, ${document}/${table}, operation ${i + 1}\n${trace.join("\n")}`, { cause: error });
      }
    }
    const composed = composeSourcePatches(source, state.history.slice(0, cursor).map((entry) => entry.forward));
    expect(applySourcePatches(source, composed)).toEqual({ kind: "success", source: state.source });
    expect(applySourcePatches(state.source, invertSourcePatches(source, composed))).toEqual({ kind: "success", source });
  }, 30_000);
});
