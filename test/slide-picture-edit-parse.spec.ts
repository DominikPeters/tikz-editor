import { describe, expect, it } from "vitest";
import { computeSnapshot } from "../packages/app/src/compute";
import { buildEditParseOptions } from "../packages/app/src/edit-parse-options";
import { buildPgfplotsInspectorDescriptor } from "../packages/core/src/edit/pgfplots/inspector";
import { parseTikzForEdit } from "../packages/core/src/edit/parse-options";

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
