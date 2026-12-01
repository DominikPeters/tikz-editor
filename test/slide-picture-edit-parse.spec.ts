import { describe, expect, it } from "vitest";
import { computeSnapshot } from "../packages/app/src/compute";
import { buildEditParseOptions } from "../packages/app/src/edit-parse-options";
import { buildPgfplotsInspectorDescriptor } from "../packages/core/src/edit/pgfplots/inspector";
import { parseTikzForEdit } from "../packages/core/src/edit/parse-options";
import { createEditGeometrySession } from "../packages/core/src/edit/geometry-session";
import type { SceneText } from "../packages/core/src/semantic/types";
import { createTexNodeTextEngine } from "../packages/core/src/text/tex-node-text-engine";
import { pictureFontEvaluateOptions } from "../packages/app/src/edit-execution";

// A picture opened from a slide is parsed with the rest of the document
// masked, where it is the only figure. Editing must read that picture, not the
// document's first one: the axis of a slide's second picture opens the axis
// inspector (it showed the first picture's paths and a Path inspector).
const SOURCE = String.raw`\documentclass{beamer}
\usepackage{pgfplots}
\pgfplotsset{compat=1.18}
\begin{document}
\begin{frame}
\begin{tikzpicture}\draw (0,0) -- (1,1);\end{tikzpicture}
\begin{tikzpicture}
  \begin{axis}[axis lines=center]
    \addplot[red] {x};
  \end{axis}
\end{tikzpicture}
\end{frame}
\end{document}`;

describe("a slide picture's edit geometry", () => {
  it("measures node text in the frame's fonts, as the slide renders it", async () => {
    // The slide sets the node in 10.95pt T1 sans (ecss1095), the frame's
    // text font; the default engine measured it in 10pt Latin Modern, so a
    // drag or resize saw a node of another width than the one drawn.
    const deck = String.raw`\documentclass{beamer}
\usepackage[T1]{fontenc}
\begin{document}
\begin{frame}
\begin{tikzpicture}\node[draw] (a) {Wide node text $x\text{ab}$};\end{tikzpicture}
\end{frame}
\end{document}`;
    const { snapshot } = await computeSnapshot({ id: "x", kind: "render", source: deck, activeRootId: "frame:0:tikzpicture:0" } as never);
    const parsed = snapshot.parseResult;
    const semantic = snapshot.semanticResult;
    if (!parsed || !semantic) throw new Error("no picture");
    const drawn = semantic.scene.elements.find((element): element is SceneText => element.kind === "Text");
    expect(drawn?.textRenderInfo).toBeDefined();
    const engine = await createTexNodeTextEngine();
    const geometry = createEditGeometrySession({ source: parsed.source, parsed, semantic }, { textEngine: engine, ...pictureFontEvaluateOptions(snapshot) });
    const measured = geometry.measureStatement(parsed.source, drawn?.sourceRef.sourceId ?? "").find((element): element is SceneText => element.kind === "Text");
    expect(measured?.nodeVisualWidth).toBeCloseTo(drawn?.nodeVisualWidth ?? Number.NaN, 6);
    expect(measured?.nodeVisualHeight).toBeCloseTo(drawn?.nodeVisualHeight ?? Number.NaN, 6);
    // Without the frame's fonts the node is narrower.
    const latinModern = createEditGeometrySession({ source: parsed.source, parsed, semantic }, { textEngine: engine })
      .measureStatement(parsed.source, drawn?.sourceRef.sourceId ?? "").find((element): element is SceneText => element.kind === "Text");
    expect(Math.abs((latinModern?.nodeVisualWidth ?? 0) - (drawn?.nodeVisualWidth ?? 0))).toBeGreaterThan(0.5);
  });
});

describe("editing a slide's second picture", () => {
  it("parses the picture the slide id names", async () => {
    const root = "frame:0:tikzpicture:1";
    const { snapshot } = await computeSnapshot({ id: "x", kind: "render", source: SOURCE, activeRootId: root } as never);
    const axisId = snapshot.scene?.elements.map(element => element.sourceRef.sourceId).find(id => /^axis:\d+$/u.test(id));
    expect(axisId).toBeDefined();
    const options = buildEditParseOptions({ documentId: "d", sourceRevision: 1, source: SOURCE, activeRootId: root, snapshot, analysis: "shared" });
    expect(parseTikzForEdit(SOURCE, options).figure.body.map(statement => statement.id)).toContain(axisId);
    expect(buildPgfplotsInspectorDescriptor(SOURCE, axisId!, snapshot.scene?.elements ?? [], options)).not.toBeNull();
    // The shared analysis (inspector queries without a prepared parse) agrees.
    const { analysisSession: _session, preparedParse: _prepared, ...analysisOnly } = options;
    expect(parseTikzForEdit(SOURCE, analysisOnly).figure.body.map(statement => statement.id)).toContain(axisId);
  });
});
